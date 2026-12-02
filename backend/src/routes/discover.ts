import { Router } from 'express'
import { config } from '../config.js'
import {
  clampHistoryLimit,
  listDiscoverHistory,
  recordDiscoverBatch,
  type DiscoverTrackInput,
} from '../db/models/discoverHistory.js'
import { findUserById } from '../db/models/user.js'
import { SpotifyApiError, validateUser } from '../services/spotify.js'
import { generateForUserId } from '../services/userService.js'
import { updateAllUsers } from '../services/userService.js'

export const discoverRouter = Router()

discoverRouter.get('/history/:userId', async (req, res) => {
  try {
    const tracks = await listDiscoverHistory(
      req.params.userId,
      clampHistoryLimit(req.query.limit)
    )
    res.json({ tracks })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'History request failed'
    res.status(500).json({ error: message })
  }
})

discoverRouter.post('/history', async (req, res) => {
  try {
    const { userId, accessToken, batchId, tracks } = req.body as {
      userId?: string
      accessToken?: string
      batchId?: string
      tracks?: DiscoverTrackInput[]
    }

    if (!userId || !accessToken || !batchId || !Array.isArray(tracks)) {
      res.status(400).json({
        error: 'userId, accessToken, batchId, and tracks are required',
      })
      return
    }

    await validateUser(userId, accessToken)
    const inserted = await recordDiscoverBatch(userId, batchId, tracks)
    res.json({ ok: true, inserted })
  } catch (err) {
    const status = err instanceof SpotifyApiError ? err.status : 500
    const message = err instanceof Error ? err.message : 'History save failed'
    res.status(status).json({ error: message })
  }
})

discoverRouter.post('/generate', async (req, res) => {
  try {
    const { userId, market } = req.body as {
      userId?: string
      market?: string
    }

    if (!userId) {
      res.status(400).json({ error: 'userId is required' })
      return
    }

    const user = await findUserById(userId)
    if (!user) {
      res.status(404).json({ error: 'User not subscribed' })
      return
    }

    const result = await generateForUserId(userId, market ?? 'US')
    res.json({ result, user: { playlistId: result.playlistId } })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Generate failed'
    res.status(500).json({ error: message })
  }
})

export const adminRouter = Router()

adminRouter.post('/force', async (req, res) => {
  const { clientSecret } = req.body as { clientSecret?: string }
  const provided = clientSecret ?? req.get('x-admin-secret')

  if (
    !config.adminClientSecret ||
    provided !== config.adminClientSecret
  ) {
    res.status(403).json({ error: 'Forbidden' })
    return
  }

  const summary = await updateAllUsers()
  res.json({ success: true, ...summary })
})
