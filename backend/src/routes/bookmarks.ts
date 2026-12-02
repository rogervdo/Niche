import { Router } from 'express'
import {
  deleteBookmark,
  isBookmarkKind,
  listBookmarks,
  upsertBookmark,
} from '../db/models/bookmarks.js'
import { SpotifyApiError, validateUser } from '../services/spotify.js'

export const bookmarksRouter = Router()

function routeError(res: import('express').Response, err: unknown): void {
  const status = err instanceof SpotifyApiError ? err.status : 500
  const message = err instanceof Error ? err.message : 'Bookmark request failed'
  res.status(status).json({ error: message })
}

function isPayload(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

bookmarksRouter.get('/:userId', async (req, res) => {
  try {
    const bookmarks = await listBookmarks(req.params.userId)
    res.json({ bookmarks })
  } catch (err) {
    routeError(res, err)
  }
})

bookmarksRouter.put('/', async (req, res) => {
  try {
    const { userId, accessToken, kind, itemId, payload } = req.body as {
      userId?: string
      accessToken?: string
      kind?: unknown
      itemId?: string
      payload?: unknown
    }

    if (!userId || !accessToken || !isBookmarkKind(kind) || !itemId) {
      res.status(400).json({
        error: 'userId, accessToken, kind (artist|album|track), and itemId are required',
      })
      return
    }
    if (payload !== undefined && !isPayload(payload)) {
      res.status(400).json({ error: 'payload must be an object' })
      return
    }

    await validateUser(userId, accessToken)
    const bookmark = await upsertBookmark(userId, kind, itemId, payload ?? {})
    res.json({ bookmark })
  } catch (err) {
    routeError(res, err)
  }
})

bookmarksRouter.delete('/:kind/:itemId', async (req, res) => {
  try {
    const { kind, itemId } = req.params
    const { userId, accessToken } = req.body as {
      userId?: string
      accessToken?: string
    }

    if (!userId || !accessToken || !isBookmarkKind(kind) || !itemId) {
      res.status(400).json({ error: 'userId, accessToken, and a valid kind are required' })
      return
    }

    await validateUser(userId, accessToken)
    const removed = await deleteBookmark(userId, kind, itemId)
    res.json({ ok: true, removed })
  } catch (err) {
    routeError(res, err)
  }
})
