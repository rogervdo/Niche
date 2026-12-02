import {
  fetchDiscoverHistory,
  saveDiscoverBatch,
  type DiscoverTrackPayload,
} from '../api/discoverHistory'

export interface DiscoverTrackRecord extends Required<DiscoverTrackPayload> {
  batchId: string
  servedAt: string
}

const STORAGE_PREFIX = 'niche_discover_history_v1:'
/** Enough to keep dedupe meaningful without crowding localStorage. */
const MAX_RECORDS = 500
const RECENT_ARTIST_DAYS = 30

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`
}

function normalize(value: unknown): DiscoverTrackRecord | null {
  const r = value as DiscoverTrackRecord
  if (
    !r ||
    typeof r.trackId !== 'string' ||
    typeof r.artistId !== 'string' ||
    typeof r.batchId !== 'string' ||
    typeof r.servedAt !== 'string'
  ) {
    return null
  }
  return {
    batchId: r.batchId,
    trackId: r.trackId,
    artistId: r.artistId,
    trackName: typeof r.trackName === 'string' ? r.trackName : '',
    artistName: typeof r.artistName === 'string' ? r.artistName : '',
    albumImageUrl: r.albumImageUrl ?? null,
    previewUrl: r.previewUrl ?? null,
    externalUrl: r.externalUrl ?? null,
    servedAt: r.servedAt,
  }
}

export function loadHistory(userId: string): DiscoverTrackRecord[] {
  if (!userId) return []
  try {
    const raw = localStorage.getItem(storageKey(userId))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .map(normalize)
      .filter((r): r is DiscoverTrackRecord => r !== null)
      .sort((a, b) => b.servedAt.localeCompare(a.servedAt))
  } catch {
    return []
  }
}

/** Newest-first, deduped by track, capped; halves the list if the quota rejects it. */
function writeHistory(userId: string, records: DiscoverTrackRecord[]): void {
  if (!userId) return

  const seen = new Set<string>()
  let list = records
    .filter((r) => {
      if (seen.has(r.trackId)) return false
      seen.add(r.trackId)
      return true
    })
    .slice(0, MAX_RECORDS)

  while (list.length) {
    try {
      localStorage.setItem(storageKey(userId), JSON.stringify(list))
      return
    } catch {
      if (list.length === 1) return
      list = list.slice(0, Math.floor(list.length / 2))
    }
  }
}

/** Tracks already served — hard-excluded from future batches. */
export function servedTrackIds(userId: string): Set<string> {
  return new Set(loadHistory(userId).map((r) => r.trackId))
}

/** Artists served recently — deprioritized, not blocked, in the ranking stage. */
export function servedArtistIdsSince(
  userId: string,
  days = RECENT_ARTIST_DAYS
): Set<string> {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
  const ids = new Set<string>()
  for (const record of loadHistory(userId)) {
    if (new Date(record.servedAt).getTime() >= cutoff) ids.add(record.artistId)
  }
  return ids
}

/** Prefer the server's copy; fall back to whatever is local. */
export async function syncHistory(
  userId: string
): Promise<DiscoverTrackRecord[]> {
  const remote = await fetchDiscoverHistory(userId)
  const local = loadHistory(userId)
  if (!remote) return local

  const remoteRecords = remote
    .map(normalize)
    .filter((r): r is DiscoverTrackRecord => r !== null)
  const merged = [...remoteRecords, ...local].sort((a, b) =>
    b.servedAt.localeCompare(a.servedAt)
  )
  writeHistory(userId, merged)
  return loadHistory(userId)
}

/** Record a freshly generated batch locally, then mirror it to the backend. */
export async function recordBatch(
  userId: string,
  tracks: DiscoverTrackPayload[]
): Promise<DiscoverTrackRecord[]> {
  if (!tracks.length) return []

  const batchId = `b_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 7)}`
  const servedAt = new Date().toISOString()

  const records: DiscoverTrackRecord[] = tracks.map((track) => ({
    batchId,
    trackId: track.trackId,
    artistId: track.artistId,
    trackName: track.trackName,
    artistName: track.artistName,
    albumImageUrl: track.albumImageUrl ?? null,
    previewUrl: track.previewUrl ?? null,
    externalUrl: track.externalUrl ?? null,
    servedAt,
  }))

  writeHistory(userId, [...records, ...loadHistory(userId)])
  void saveDiscoverBatch(userId, batchId, tracks)
  return records
}
