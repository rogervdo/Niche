import {
  getCachedPreviewUrl,
  setCachedPreviewUrl,
} from './trackMetaCache'
import { extractPreviewFromEmbedHtml } from '../../backend/src/services/embedPreview'
import { BoundedMap } from '../util/boundedMap'
import { API_BASE } from '../api/base'

const RESOLVED_CACHE_MAX = 200
/** The backend proxies Spotify; don't let a cold start stall the hover. */
const BACKEND_TIMEOUT_MS = 4000

const resolvedCache = new BoundedMap<string, string | null>(RESOLVED_CACHE_MAX)
const inFlight = new Map<string, Promise<string | null>>()

/**
 * Backend is authoritative; returns null only for a definitive 404.
 * Anything that leaves the answer in doubt throws, so the caller falls back to
 * the embed scrape instead of caching a miss.
 */
async function fetchPreviewFromBackend(trackId: string): Promise<string | null> {
  const res = await fetch(
    `${API_BASE}/api/preview/${encodeURIComponent(trackId)}`,
    { signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS) }
  )
  if (res.status === 404) return null
  if (!res.ok) throw new Error('Preview backend unavailable')

  // A misrouted /api path answers with the SPA document and HTTP 200.
  const contentType = res.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) {
    throw new Error('Preview backend returned a non-JSON response')
  }

  const data = (await res.json()) as { preview_url?: string | null }
  if (!data.preview_url) throw new Error('Preview backend returned no preview')
  return data.preview_url
}

async function fetchPreviewFromEmbed(trackId: string): Promise<string | null> {
  try {
    const res = await fetch(
      `/spotify-embed/track/${encodeURIComponent(trackId)}`,
      { credentials: 'omit' }
    )
    if (!res.ok) return null
    const html = await res.text()
    return extractPreviewFromEmbedHtml(html)
  } catch {
    return null
  }
}

async function resolvePreviewUrlParallel(trackId: string): Promise<string | null> {
  const persisted = getCachedPreviewUrl(trackId)
  if (persisted !== undefined) {
    resolvedCache.set(trackId, persisted)
    return persisted
  }

  const existing = inFlight.get(trackId)
  if (existing) return existing

  const promise = (async () => {
    let url: string | null
    try {
      url = await fetchPreviewFromBackend(trackId)
    } catch {
      url = await fetchPreviewFromEmbed(trackId)
    }
    resolvedCache.set(trackId, url)
    setCachedPreviewUrl(trackId, url)
    return url
  })().finally(() => {
    inFlight.delete(trackId)
  })

  inFlight.set(trackId, promise)
  return promise
}

/** Resolve on hover — backend first, embed fallback; cached per track (incl. misses). */
export async function resolvePreviewUrl(
  trackId: string,
  apiPreviewUrl: string | null | undefined
): Promise<string | null> {
  const cached = resolvedCache.get(trackId)
  if (cached !== undefined) return cached

  if (apiPreviewUrl) {
    resolvedCache.set(trackId, apiPreviewUrl)
    setCachedPreviewUrl(trackId, apiPreviewUrl)
    return apiPreviewUrl
  }
  return resolvePreviewUrlParallel(trackId)
}

/**
 * Drop the in-memory tier. Called from `clearPlaylistCache()`; the persisted
 * localStorage tier is cleared by `clearTrackMetaCache()`.
 */
export function clearPreviewMemoryCache(): void {
  resolvedCache.clear()
  inFlight.clear()
}
