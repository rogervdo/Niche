import { getAccessToken } from '../spotify/auth'
import { isBackendReady } from './client'
import { apiJson } from './http'

export type BookmarkKind = 'artist' | 'album' | 'track' | 'listened_album'

export interface ApiBookmark {
  kind: BookmarkKind
  itemId: string
  payload: Record<string, unknown>
  createdAt: string
}

export async function fetchBookmarks(
  userId: string
): Promise<ApiBookmark[] | null> {
  if (!(await isBackendReady())) return null
  try {
    const data = await apiJson<{ bookmarks: ApiBookmark[] }>(
      `/api/bookmarks/${encodeURIComponent(userId)}`
    )
    return data.bookmarks
  } catch {
    return null
  }
}

export async function saveBookmark(
  userId: string,
  kind: BookmarkKind,
  itemId: string,
  payload: Record<string, unknown>
): Promise<ApiBookmark | null> {
  if (!(await isBackendReady())) return null
  try {
    const accessToken = await getAccessToken()
    const data = await apiJson<{ bookmark: ApiBookmark }>('/api/bookmarks', {
      method: 'PUT',
      body: JSON.stringify({ userId, accessToken, kind, itemId, payload }),
    })
    return data.bookmark
  } catch {
    return null
  }
}

export async function removeBookmark(
  userId: string,
  kind: BookmarkKind,
  itemId: string
): Promise<boolean> {
  if (!(await isBackendReady())) return false
  try {
    const accessToken = await getAccessToken()
    await apiJson(`/api/bookmarks/${kind}/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
      body: JSON.stringify({ userId, accessToken }),
    })
    return true
  } catch {
    return false
  }
}
