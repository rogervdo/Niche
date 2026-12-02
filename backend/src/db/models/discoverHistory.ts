import { getPool } from '../client.js'

export interface DiscoverTrackInput {
  trackId: string
  artistId: string
  trackName: string
  artistName: string
  albumImageUrl?: string | null
  previewUrl?: string | null
  externalUrl?: string | null
}

export interface DiscoverTrackRecord extends Required<DiscoverTrackInput> {
  batchId: string
  servedAt: Date
}

interface DiscoverTrackRow {
  batch_id: string
  track_id: string
  artist_id: string
  track_name: string
  artist_name: string
  album_image_url: string | null
  preview_url: string | null
  external_url: string | null
  served_at: Date
}

const COLUMNS =
  'batch_id, track_id, artist_id, track_name, artist_name, album_image_url, preview_url, external_url, served_at'

const DEFAULT_LIMIT = 500
const MAX_LIMIT = 2000

function rowToRecord(row: DiscoverTrackRow): DiscoverTrackRecord {
  return {
    batchId: row.batch_id,
    trackId: row.track_id,
    artistId: row.artist_id,
    trackName: row.track_name,
    artistName: row.artist_name,
    albumImageUrl: row.album_image_url,
    previewUrl: row.preview_url,
    externalUrl: row.external_url,
    servedAt: row.served_at,
  }
}

export function clampHistoryLimit(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIMIT
  return Math.min(Math.round(n), MAX_LIMIT)
}

export async function listDiscoverHistory(
  userId: string,
  limit = DEFAULT_LIMIT
): Promise<DiscoverTrackRecord[]> {
  const { rows } = await getPool().query<DiscoverTrackRow>(
    `SELECT ${COLUMNS} FROM discover_tracks
     WHERE user_id = $1
     ORDER BY served_at DESC
     LIMIT $2`,
    [userId, clampHistoryLimit(limit)]
  )
  return rows.map(rowToRecord)
}

/** Inserts a batch, ignoring tracks this user has already been served. */
export async function recordDiscoverBatch(
  userId: string,
  batchId: string,
  tracks: DiscoverTrackInput[]
): Promise<number> {
  const unique = new Map<string, DiscoverTrackInput>()
  for (const track of tracks) {
    if (track?.trackId && !unique.has(track.trackId)) unique.set(track.trackId, track)
  }
  const rows = [...unique.values()]
  if (!rows.length) return 0

  const { rowCount } = await getPool().query(
    `INSERT INTO discover_tracks
       (user_id, batch_id, track_id, artist_id, track_name, artist_name,
        album_image_url, preview_url, external_url)
     SELECT $1, $2, t.track_id, t.artist_id, t.track_name, t.artist_name,
            t.album_image_url, t.preview_url, t.external_url
     FROM unnest(
       $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[]
     ) AS t(track_id, artist_id, track_name, artist_name, album_image_url, preview_url, external_url)
     ON CONFLICT DO NOTHING`,
    [
      userId,
      batchId,
      rows.map((t) => t.trackId),
      rows.map((t) => t.artistId),
      rows.map((t) => t.trackName),
      rows.map((t) => t.artistName),
      rows.map((t) => t.albumImageUrl ?? null),
      rows.map((t) => t.previewUrl ?? null),
      rows.map((t) => t.externalUrl ?? null),
    ]
  )
  return rowCount ?? 0
}

export async function deleteUserDiscoverHistory(userId: string): Promise<void> {
  await getPool().query('DELETE FROM discover_tracks WHERE user_id = $1', [userId])
}
