import { Router } from 'express'
import { extractPreviewFromEmbedHtml } from '../services/embedPreview.js'

export const previewRouter = Router()

const PREVIEW_TIMEOUT_MS = 4000
const HIT_TTL_MS = 24 * 60 * 60 * 1000
const MISS_TTL_MS = 10 * 60 * 1000
const CACHE_MAX = 500

type CacheEntry = { url: string | null; at: number }

/** Hover bursts otherwise trigger one full Spotify scrape per track. */
const cache = new Map<string, CacheEntry>()

function cacheGet(trackId: string): CacheEntry | null {
  const entry = cache.get(trackId)
  if (!entry) return null
  const ttl = entry.url ? HIT_TTL_MS : MISS_TTL_MS
  if (Date.now() - entry.at > ttl) {
    cache.delete(trackId)
    return null
  }
  cache.delete(trackId)
  cache.set(trackId, entry)
  return entry
}

function cacheSet(trackId: string, url: string | null): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(trackId, { url, at: Date.now() })
}

async function fetchPreviewForTrack(trackId: string): Promise<string | null> {
  const embedRes = await fetch(
    `https://open.spotify.com/embed/track/${trackId}`,
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; Niche/1.0; +https://github.com/rogervdo/Niche)',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS),
    }
  )

  if (!embedRes.ok) return null
  const html = await embedRes.text()
  return extractPreviewFromEmbedHtml(html)
}

previewRouter.get('/:trackId', async (req, res) => {
  const { trackId } = req.params
  if (!/^[a-zA-Z0-9]{22}$/.test(trackId)) {
    res.status(400).json({ error: 'Invalid track ID' })
    return
  }

  const cached = cacheGet(trackId)
  if (cached) {
    if (cached.url) {
      res.set('Cache-Control', 'public, max-age=86400')
      res.json({ preview_url: cached.url })
    } else {
      res.set('Cache-Control', 'public, max-age=600')
      res.status(404).json({ error: 'No preview available' })
    }
    return
  }

  try {
    const previewUrl = await fetchPreviewForTrack(trackId)
    cacheSet(trackId, previewUrl)
    if (previewUrl) {
      res.set('Cache-Control', 'public, max-age=86400')
      res.json({ preview_url: previewUrl })
    } else {
      res.set('Cache-Control', 'public, max-age=600')
      res.status(404).json({ error: 'No preview available' })
    }
  } catch {
    res.status(502).json({ error: 'Failed to resolve preview' })
  }
})
