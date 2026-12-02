import { generateDiscoverFeed } from './engine'
import {
  recordBatch,
  servedArtistIdsSince,
  servedTrackIds,
  syncHistory,
  type DiscoverTrackRecord,
} from './history'
import {
  DEFAULT_OPTIONS,
  formatListenerCap,
  listenerCapToSliderIndex,
  LISTENER_CAP_STEPS,
  loadOptions,
  parseFollowerCapInput,
  saveOptions,
  sliderIndexToListenerCap,
  type PlaylistOptions,
} from './options'
import { loadBookmarks, toggleBookmark } from '../bookmarks/store'
import { addToCart, getCartTrackIds } from '../cart/cart'
import { getTracksByIds } from '../spotify/api'
import { resolvePreviewUrl } from '../spotify/preview'
import { playPreview, unlockPreviewAudio } from '../playlist/previewPlayer'
import { escapeHtml } from '../listening/shared'

interface FeedBatch {
  batchId: string
  servedAt: string
  tracks: DiscoverTrackRecord[]
}

let options: PlaylistOptions = loadOptions()

function formatBatchTime(iso: string): string {
  return new Date(iso).toLocaleString()
}

/** Group newest-first records into batches, ordered by their newest track. */
function groupBatches(records: DiscoverTrackRecord[]): FeedBatch[] {
  const map = new Map<string, FeedBatch>()
  for (const record of records) {
    const existing = map.get(record.batchId)
    if (existing) {
      existing.tracks.push(record)
    } else {
      map.set(record.batchId, {
        batchId: record.batchId,
        servedAt: record.servedAt,
        tracks: [record],
      })
    }
  }
  return [...map.values()].sort((a, b) => b.servedAt.localeCompare(a.servedAt))
}

function trackRowHtml(
  track: DiscoverTrackRecord,
  bookmarkedArtists: Set<string>,
  cartTrackIds: Set<string>
): string {
  const art = track.albumImageUrl
    ? `<img class="feed-art" src="${escapeHtml(track.albumImageUrl)}" alt="" width="44" height="44" loading="lazy" />`
    : `<span class="feed-art feed-art-empty" aria-hidden="true">♪</span>`
  const bookmarked = bookmarkedArtists.has(track.artistId)
  const inCart = cartTrackIds.has(track.trackId)
  const trackId = escapeHtml(track.trackId)

  return `
    <div class="feed-row">
      ${art}
      <div class="feed-meta">
        <a class="feed-title" href="${escapeHtml(track.externalUrl ?? '#')}" target="_blank" rel="noreferrer">${escapeHtml(track.trackName)}</a>
        <span class="feed-artist">${escapeHtml(track.artistName)}</span>
      </div>
      <div class="feed-actions">
        <button type="button" class="feed-btn feed-play" data-track-id="${trackId}" data-preview-url="${escapeHtml(track.previewUrl ?? '')}">Play</button>
        <button type="button" class="feed-btn feed-cart" data-track-id="${trackId}">${inCart ? 'In cart' : 'Add'}</button>
        <button
          type="button"
          class="feed-btn feed-bookmark${bookmarked ? ' is-active' : ''}"
          data-artist-id="${escapeHtml(track.artistId)}"
          data-artist-name="${escapeHtml(track.artistName)}"
          title="Bookmark artist"
          aria-pressed="${bookmarked}"
        >${bookmarked ? '★' : '☆'}</button>
      </div>
    </div>
  `
}

function batchHtml(
  batch: FeedBatch,
  bookmarkedArtists: Set<string>,
  cartTrackIds: Set<string>
): string {
  return `
    <div class="feed-batch">
      <div class="feed-batch-head">
        <span>${escapeHtml(formatBatchTime(batch.servedAt))}</span>
        <span class="feed-count">${batch.tracks.length} tracks</span>
      </div>
      ${batch.tracks
        .map((track) => trackRowHtml(track, bookmarkedArtists, cartTrackIds))
        .join('')}
    </div>
  `
}

function feedHtml(history: DiscoverTrackRecord[], userId: string): string {
  if (!history.length) {
    return `<p class="panel-desc feed-empty">Nothing yet. Pick your genres below and hit <strong>Find new music</strong>.</p>`
  }

  const bookmarkedArtists = new Set(
    loadBookmarks(userId)
      .filter((b) => b.kind === 'artist')
      .map((b) => b.itemId)
  )
  const cartTrackIds = new Set(getCartTrackIds())

  const [latest, ...earlier] = groupBatches(history)
  const latestHtml = latest
    ? batchHtml(latest, bookmarkedArtists, cartTrackIds)
    : ''
  const earlierHtml = earlier.length
    ? `
      <details class="feed-history">
        <summary>Earlier discoveries (${earlier.length} ${earlier.length === 1 ? 'batch' : 'batches'})</summary>
        ${earlier
          .map((batch) => batchHtml(batch, bookmarkedArtists, cartTrackIds))
          .join('')}
      </details>
    `
    : ''

  return latestHtml + earlierHtml
}

export async function renderDiscoverView(
  root: HTMLElement,
  userId: string,
  market: string,
  onBack: () => void
): Promise<void> {
  options = loadOptions()
  let history = await syncHistory(userId)

  const [popMin, popMax] = options.artistPopularity
  const maxListenersIdx = listenerCapToSliderIndex(options.maxListeners)
  const maxFollowersInputValue =
    options.maxListeners === 0 ? '' : String(options.maxListeners)
  const genresValue = options.genres.join(', ')
  const anchorsValue = options.anchorArtistIds.join('\n')
  const excludePlaylistsValue = options.excludePlaylistIds.join('\n')

  root.innerHTML = `
    <div class="shell discover-shell">
      <button type="button" class="btn-back" id="discover-back">← Back to playlists</button>

      <header class="discover-header">
        <p class="eyebrow">Discover Daily</p>
        <h1>New niche artists</h1>
        <p class="lede">
          Finds <strong>new artists</strong> by genre search — not your listening history.
          Results live here, and tracks you've already been served never come back.
        </p>
      </header>

      <section class="discover-panel">
        <h2>Your discoveries</h2>
        <div id="feed-container">${feedHtml(history, userId)}</div>
      </section>

      <section class="discover-panel">
        <h2>Genres</h2>
        <p class="panel-desc">Required unless you only use anchors. Comma-separated (e.g. <code>country, edm</code>).</p>
        <input type="text" class="genre-input" id="genre-input" value="${genresValue.replace(/"/g, '&quot;')}" placeholder="country, edm" />
      </section>

      <section class="discover-panel">
        <h2>Anchor artists <span class="hint">(optional, max 5)</span></h2>
        <p class="panel-desc">
          Spotify artist ID or link per line — we find <strong>related</strong> artists (e.g. paste a favorite niche act to explore their orbit).
        </p>
        <textarea class="anchor-input" id="anchor-input" rows="4" placeholder="https://open.spotify.com/artist/...">${anchorsValue.replace(/</g, '&lt;')}</textarea>
      </section>

      <section class="discover-panel">
        <h2>Exclude playlists <span class="hint">(optional, max 10)</span></h2>
        <p class="panel-desc">
          Spotify playlist links or IDs, one per line. Every artist on these playlists is
          <strong>blocked</strong> from discovery (e.g. your main library or an “already know” list).
        </p>
        <textarea class="anchor-input" id="exclude-playlists-input" rows="3" placeholder="https://open.spotify.com/playlist/...">${excludePlaylistsValue.replace(/</g, '&lt;')}</textarea>
      </section>

      <section class="discover-panel">
        <h2>Artist popularity</h2>
        <p class="panel-desc">Spotify score 0–100. Niche sweet spot is usually 20–65.</p>
        <div class="range-group">
          <div class="range-header">
            <span>Popularity band</span>
            <span class="range-values" id="artist-pop-label">${popMin} – ${popMax}</span>
          </div>
          <div class="range-inputs">
            <input type="range" min="0" max="100" value="${popMin}" id="artist-pop-min" />
            <input type="range" min="0" max="100" value="${popMax}" id="artist-pop-max" />
          </div>
        </div>
      </section>

      <section class="discover-panel">
        <h2>Max followers</h2>
        <p class="panel-desc">Caps artist size by Spotify follower count (the API does not expose monthly listeners).</p>
        <div class="range-group">
          <div class="range-header">
            <span>Follower ceiling</span>
            <span class="range-values" id="max-listeners-label">${formatListenerCap(options.maxListeners)}</span>
          </div>
          <input
            type="range"
            min="0"
            max="${LISTENER_CAP_STEPS.length - 1}"
            value="${maxListenersIdx}"
            id="max-listeners"
          />
          <div class="follower-cap-input-row">
            <label for="max-followers-input">Exact cap</label>
            <input
              type="text"
              inputmode="numeric"
              id="max-followers-input"
              class="follower-cap-input"
              value="${maxFollowersInputValue}"
              placeholder="No limit"
              autocomplete="off"
              spellcheck="false"
            />
            <span class="follower-cap-hint">e.g. 35000 or 35k — empty = no limit</span>
          </div>
        </div>
      </section>

      <div class="discover-actions">
        <button type="button" class="btn-spotify" id="generate-btn">Find new music</button>
        <button type="button" class="btn-ghost" id="reset-options">Reset defaults</button>
        <p class="discover-note" id="discover-status"></p>
      </div>
    </div>
  `

  document.getElementById('discover-back')!.addEventListener('click', onBack)

  const feed = document.getElementById('feed-container')!
  const status = document.getElementById('discover-status')!
  const generateBtn = document.getElementById('generate-btn') as HTMLButtonElement

  const applyFollowerCap = (cap: number): void => {
    options.maxListeners = cap
    const slider = document.getElementById('max-listeners') as HTMLInputElement | null
    const input = document.getElementById('max-followers-input') as HTMLInputElement | null
    const label = document.getElementById('max-listeners-label')
    if (slider) slider.value = String(listenerCapToSliderIndex(cap))
    if (input && document.activeElement !== input) {
      input.value = cap === 0 ? '' : String(cap)
    }
    if (label) label.textContent = formatListenerCap(cap)
  }

  const syncOptionsFromDom = (): void => {
    const rawGenres = (document.getElementById('genre-input') as HTMLInputElement).value
    options.genres = rawGenres
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean)

    const rawAnchors = (document.getElementById('anchor-input') as HTMLTextAreaElement).value
    options.anchorArtistIds = rawAnchors
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean)

    const rawExcludePlaylists = (
      document.getElementById('exclude-playlists-input') as HTMLTextAreaElement
    ).value
    options.excludePlaylistIds = rawExcludePlaylists
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean)

    const minEl = document.getElementById('artist-pop-min') as HTMLInputElement
    const maxEl = document.getElementById('artist-pop-max') as HTMLInputElement
    let min = Number(minEl.value)
    let max = Number(maxEl.value)
    if (min > max) [min, max] = [max, min]
    options.artistPopularity = [min, max]
    minEl.value = String(min)
    maxEl.value = String(max)
    const label = document.getElementById('artist-pop-label')
    if (label) label.textContent = `${min} – ${max}`

    const listenersIdx = Number(
      (document.getElementById('max-listeners') as HTMLInputElement).value
    )
    applyFollowerCap(sliderIndexToListenerCap(listenersIdx))

    saveOptions(options)
  }

  const syncFollowerCapFromInput = (): void => {
    const input = document.getElementById('max-followers-input') as HTMLInputElement
    applyFollowerCap(parseFollowerCapInput(input.value))
    saveOptions(options)
  }

  document.getElementById('genre-input')!.addEventListener('change', syncOptionsFromDom)
  document.getElementById('anchor-input')!.addEventListener('change', syncOptionsFromDom)
  document
    .getElementById('exclude-playlists-input')!
    .addEventListener('change', syncOptionsFromDom)
  document.getElementById('artist-pop-min')!.addEventListener('input', syncOptionsFromDom)
  document.getElementById('artist-pop-max')!.addEventListener('input', syncOptionsFromDom)
  document.getElementById('max-listeners')!.addEventListener('input', syncOptionsFromDom)
  document.getElementById('max-followers-input')!.addEventListener('change', syncFollowerCapFromInput)

  document.getElementById('reset-options')!.addEventListener('click', () => {
    options = {
      ...DEFAULT_OPTIONS,
      anchorArtistIds: [...DEFAULT_OPTIONS.anchorArtistIds],
      excludePlaylistIds: [...DEFAULT_OPTIONS.excludePlaylistIds],
      genres: [...DEFAULT_OPTIONS.genres],
    }
    saveOptions(options)
    void renderDiscoverView(root, userId, market, onBack)
  })

  feed.addEventListener('click', (event) => {
    const target = event.target as HTMLElement
    const play = target.closest<HTMLButtonElement>('.feed-play')
    const cart = target.closest<HTMLButtonElement>('.feed-cart')
    const bookmark = target.closest<HTMLButtonElement>('.feed-bookmark')

    if (play) {
      void (async () => {
        const trackId = play.dataset.trackId ?? ''
        const previewUrl = play.dataset.previewUrl || null
        unlockPreviewAudio()
        const label = play.textContent
        play.textContent = '…'
        play.disabled = true
        try {
          const url = await resolvePreviewUrl(trackId, previewUrl)
          if (!url) {
            play.textContent = 'None'
            return
          }
          const ok = await playPreview(url)
          play.textContent = ok ? 'Playing' : 'Error'
        } finally {
          play.disabled = false
          if (play.textContent === '…') play.textContent = label ?? 'Play'
        }
      })()
      return
    }

    if (cart) {
      void (async () => {
        const trackId = cart.dataset.trackId
        if (!trackId) return
        cart.disabled = true
        try {
          const [track] = await getTracksByIds([trackId])
          if (!track) {
            cart.textContent = 'Unavailable'
            return
          }
          addToCart(track)
          cart.textContent = 'In cart'
        } catch {
          cart.textContent = 'Failed'
        } finally {
          cart.disabled = false
        }
      })()
      return
    }

    if (bookmark) {
      const artistId = bookmark.dataset.artistId
      if (!artistId) return
      const artistName = bookmark.dataset.artistName ?? ''
      void toggleBookmark(userId, 'artist', artistId, { name: artistName }).then(
        (result) => {
          bookmark.classList.toggle('is-active', result.bookmarked)
          bookmark.textContent = result.bookmarked ? '★' : '☆'
          bookmark.setAttribute('aria-pressed', String(result.bookmarked))
        }
      )
    }
  })

  generateBtn.addEventListener('click', async () => {
    syncOptionsFromDom()
    generateBtn.disabled = true
    status.textContent = 'Finding niche artists…'
    status.className = 'discover-note'

    try {
      const result = await generateDiscoverFeed(options, market, {
        served: {
          trackIds: servedTrackIds(userId),
          artistIds: servedArtistIdsSince(userId),
        },
        excludeArtistIds: new Set(
          loadBookmarks(userId)
            .filter((b) => b.kind === 'artist')
            .map((b) => b.itemId)
        ),
      })

      const records = await recordBatch(userId, result.tracks)
      history = [...records, ...history]
      feed.innerHTML = feedHtml(history, userId)

      const genreNote = result.targetGenres.length
        ? ` Genres: ${result.targetGenres.join(', ')}.`
        : ''
      status.textContent = `Found ${result.tracks.length} tracks from ${result.artistCount} new artists.${genreNote}`
      status.className = 'discover-note discover-note-success'
    } catch (e) {
      status.textContent = e instanceof Error ? e.message : String(e)
      status.className = 'discover-note discover-note-error'
    } finally {
      generateBtn.disabled = false
    }
  })
}
