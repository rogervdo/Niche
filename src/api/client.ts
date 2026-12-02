import type { PlaylistOptions } from '../discover/options'
import { API_BASE } from './base'
import { apiJson } from './http'

export interface PublicUser {
  userId: string
  playlistId: string | null
  lastUpdated: string | null
  playlistOptions: PlaylistOptions
}

export async function isBackendAvailable(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/health`)
    return res.ok
  } catch {
    return false
  }
}

let backendReady: boolean | null = null

/** Memoized probe so a page session costs at most one `/api/health` request. */
export async function isBackendReady(): Promise<boolean> {
  if (backendReady === null) {
    backendReady = await isBackendAvailable()
  }
  return backendReady
}

export function resetBackendProbe(): void {
  backendReady = null
}

export async function getUser(
  userId: string
): Promise<{ user: PublicUser; now: string } | null> {
  try {
    return await apiJson(`/api/users/${encodeURIComponent(userId)}`)
  } catch {
    return null
  }
}

export async function subscribe(
  userId: string,
  refreshToken: string,
  options?: PlaylistOptions
): Promise<PublicUser> {
  const data = await apiJson<{ user: PublicUser }>('/api/users/subscribe', {
    method: 'POST',
    body: JSON.stringify({ userId, refreshToken, options }),
  })
  return data.user
}

export async function unsubscribe(
  userId: string,
  accessToken: string
): Promise<void> {
  await apiJson('/api/users/unsubscribe', {
    method: 'POST',
    body: JSON.stringify({ userId, accessToken }),
  })
}

export async function saveUserOptions(
  userId: string,
  accessToken: string,
  options: PlaylistOptions
): Promise<PublicUser> {
  const data = await apiJson<{ user: PublicUser }>('/api/users/options', {
    method: 'POST',
    body: JSON.stringify({ userId, accessToken, options }),
  })
  return data.user
}

export async function restoreUserOptions(
  userId: string,
  accessToken: string
): Promise<PublicUser> {
  const data = await apiJson<{ user: PublicUser }>(
    '/api/users/restore-options',
    {
      method: 'POST',
      body: JSON.stringify({ userId, accessToken }),
    }
  )
  return data.user
}

export async function generatePlaylist(
  userId: string,
  market?: string
): Promise<{
  playlistId: string
  trackCount: number
  playlistUrl: string
  mode: 'niche-artists'
  artistCount?: number
  targetGenres?: string[]
}> {
  const data = await apiJson<{
    result: {
      playlistId: string
      trackCount: number
      playlistUrl: string
      mode: 'niche-artists'
      artistCount?: number
      targetGenres?: string[]
    }
  }>('/api/discover/generate', {
    method: 'POST',
    body: JSON.stringify({ userId, market }),
  })
  return data.result
}
