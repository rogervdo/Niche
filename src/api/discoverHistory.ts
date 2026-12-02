import { getAccessToken } from '../spotify/auth'
import { isBackendReady } from './client'
import { apiJson } from './http'

export interface DiscoverTrackPayload {
  trackId: string
  artistId: string
  trackName: string
  artistName: string
  albumImageUrl?: string | null
  previewUrl?: string | null
  externalUrl?: string | null
}

export interface ApiDiscoverTrack extends Required<DiscoverTrackPayload> {
  batchId: string
  servedAt: string
}

export async function fetchDiscoverHistory(
  userId: string,
  limit = 500
): Promise<ApiDiscoverTrack[] | null> {
  if (!(await isBackendReady())) return null
  try {
    const data = await apiJson<{ tracks: ApiDiscoverTrack[] }>(
      `/api/discover/history/${encodeURIComponent(userId)}?limit=${limit}`
    )
    return data.tracks
  } catch {
    return null
  }
}

export async function saveDiscoverBatch(
  userId: string,
  batchId: string,
  tracks: DiscoverTrackPayload[]
): Promise<number | null> {
  if (!(await isBackendReady()) || !tracks.length) return null
  try {
    const accessToken = await getAccessToken()
    const data = await apiJson<{ inserted: number }>('/api/discover/history', {
      method: 'POST',
      body: JSON.stringify({ userId, accessToken, batchId, tracks }),
    })
    return data.inserted
  } catch {
    return null
  }
}
