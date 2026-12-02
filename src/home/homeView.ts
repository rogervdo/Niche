import { escapeHtml } from '../listening/shared'
import { navTabsHtml, bindNavTabs, type NavTabId } from '../ui/navTabs'
import { loadHistory } from '../discover/history'
import { loadBookmarks } from '../bookmarks/store'
import {
  fetchRecentlyPlayed,
  fetchTopItems,
  type RankedArtist,
  type RankedTrack,
} from '../listening/statsApi'
import { getSavedAlbumsPreview } from '../spotify/api'
import type { SpotifyTrack } from '../spotify/types'
import { bindHoverPreview } from '../util/hoverPreview'
import { playPreview, stopPreview, unlockPreviewAudio } from '../playlist/previewPlayer'
import { resolvePreviewUrl } from '../spotify/preview'

export type HomeWidgetId =
  | 'discover'
  | 'top-tracks'
  | 'top-artists'
  | 'recent'
  | 'bookmarks'
  | 'albums'

const WIDGET_LABELS: Record<HomeWidgetId, string> = {
  discover: 'Discover picks',
  'top-tracks': 'Your top tracks',
  'top-artists': 'Your top artists',
  recent: 'Recently played',
  bookmarks: 'Bookmarks',
  albums: 'Saved albums',
}

/** Where each widget's "Open" link goes. */
const WIDGET_TABS: Record<HomeWidgetId, NavTabId> = {
  discover: 'discover',
  'top-tracks': 'top',
  'top-artists': 'top',
  recent: 'recent',
  bookmarks: 'bookmarks',
  albums: 'albums',
}

const ALL_WIDGETS: HomeWidgetId[] = [
  'discover',
  'top-tracks',
  'top-artists',
  'recent',
  'bookmarks',
  'albums',
]

const DEFAULT_WIDGETS: HomeWidgetId[] = [
  'discover',
  'top-tracks',
  'top-artists',
  'recent',
]

const STORAGE_PREFIX = 'niche_home_widgets_v1:'

export interface HomeViewOpts {
  userId: string
  market: string
  onNavigate: (tab: NavTabId) => void
  onOpenArtist: (artistId: string) => void
  onOpenAlbum: (albumId: string) => void
}

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`
}

function loadHomeWidgets(userId: string): HomeWidgetId[] {
  try {
    const raw = localStorage.getItem(storageKey(userId))
    if (!raw) return [...DEFAULT_WIDGETS]
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return [...DEFAULT_WIDGETS]
    const valid = parsed.filter((id): id is HomeWidgetId =>
      (ALL_WIDGETS as string[]).includes(id as string)
    )
    return valid.length ? valid : [...DEFAULT_WIDGETS]
  } catch {
    return [...DEFAULT_WIDGETS]
  }
}

function saveHomeWidgets(userId: string, widgets: HomeWidgetId[]): void {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(widgets))
  } catch {
    /* ignore */
  }
}

function empty(text: string): string {
  return `<p class="panel-desc">${escapeHtml(text)}</p>`
}

function trackRowHtml(track: SpotifyTrack, subtitle?: string): string {
  const artUrl = track.album?.images?.[0]?.url
  const art = artUrl
    ? `<img class="feed-art" src="${escapeHtml(artUrl)}" alt="" width="44" height="44" loading="lazy" />`
    : `<span class="feed-art feed-art-empty" aria-hidden="true">♪</span>`
  const artists = track.artists.map((a) => a.name).join(', ')
  const meta = subtitle ? `${artists} · ${subtitle}` : artists

  return `
    <div class="feed-row home-track-row" data-track-id="${escapeHtml(track.id)}" data-preview-url="${escapeHtml(track.preview_url ?? '')}">
      ${art}
      <div class="feed-meta">
        <a class="feed-title" href="${escapeHtml(track.external_urls?.spotify ?? '#')}" target="_blank" rel="noreferrer">${escapeHtml(track.name)}</a>
        <span class="feed-artist">${escapeHtml(meta)}</span>
      </div>
      <div class="feed-actions">
        <button type="button" class="feed-btn feed-play">Play</button>
      </div>
    </div>
  `
}

function artistRowHtml(
  artistId: string,
  name: string,
  imageUrl: string | null,
  subtitle = ''
): string {
  const art = imageUrl
    ? `<img class="feed-art" src="${escapeHtml(imageUrl)}" alt="" width="44" height="44" loading="lazy" />`
    : `<span class="feed-art feed-art-empty" aria-hidden="true">♪</span>`

  return `
    <div class="feed-row">
      ${art}
      <div class="feed-meta">
        <button type="button" class="feed-title feed-title-btn artist-open" data-artist-id="${escapeHtml(artistId)}">${escapeHtml(name)}</button>
        ${subtitle ? `<span class="feed-artist">${escapeHtml(subtitle)}</span>` : ''}
      </div>
    </div>
  `
}

function albumTileHtml(album: {
  id: string
  name: string
  images: { url: string }[] | null
}): string {
  const cover = album.images?.[0]?.url
  return `
    <button type="button" class="home-album album-open" data-album-id="${escapeHtml(album.id)}">
      <div class="home-album-art">
        ${
          cover
            ? `<img src="${escapeHtml(cover)}" alt="" width="120" height="120" loading="lazy" />`
            : `<span class="card-placeholder">♪</span>`
        }
      </div>
      <span class="home-album-name">${escapeHtml(album.name)}</span>
    </button>
  `
}

async function loadDiscoverWidget(userId: string): Promise<string> {
  const history = loadHistory(userId)
  if (!history.length) return empty('No Discover picks yet. Run Discover Daily to fill this.')
  const batchId = history[0]?.batchId
  return history
    .filter((record) => record.batchId === batchId)
    .slice(0, 5)
    .map((record) => {
      const art = record.albumImageUrl
        ? `<img class="feed-art" src="${escapeHtml(record.albumImageUrl)}" alt="" width="44" height="44" loading="lazy" />`
        : `<span class="feed-art feed-art-empty" aria-hidden="true">♪</span>`
      return `
        <div class="feed-row home-track-row" data-track-id="${escapeHtml(record.trackId)}" data-preview-url="${escapeHtml(record.previewUrl ?? '')}">
          ${art}
          <div class="feed-meta">
            <a class="feed-title" href="${escapeHtml(record.externalUrl ?? '#')}" target="_blank" rel="noreferrer">${escapeHtml(record.trackName)}</a>
            <span class="feed-artist">${escapeHtml(record.artistName)}</span>
          </div>
          <div class="feed-actions">
            <button type="button" class="feed-btn feed-play">Play</button>
          </div>
        </div>
      `
    })
    .join('')
}

async function loadTopTracksWidget(): Promise<string> {
  const items = (await fetchTopItems('tracks', 'medium_term')) as RankedTrack[]
  if (!items.length) return empty('No top tracks yet.')
  return items.slice(0, 5).map((item) => trackRowHtml(item.track)).join('')
}

async function loadTopArtistsWidget(): Promise<string> {
  const items = (await fetchTopItems('artists', 'medium_term')) as RankedArtist[]
  if (!items.length) return empty('No top artists yet.')
  return items
    .slice(0, 5)
    .map((artist) =>
      artistRowHtml(
        artist.id,
        artist.name,
        artist.images?.[0]?.url ?? null,
        artist.genres.slice(0, 2).join(', ')
      )
    )
    .join('')
}

async function loadRecentWidget(): Promise<string> {
  const items = await fetchRecentlyPlayed()
  if (!items.length) return empty('Nothing played recently.')
  return items
    .slice(0, 5)
    .map((item) => {
      const date = new Date(item.playedAt)
      const subtitle = Number.isNaN(date.getTime())
        ? ''
        : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      return trackRowHtml(item.track, subtitle)
    })
    .join('')
}

function loadBookmarksWidget(userId: string): string {
  const bookmarks = loadBookmarks(userId)
  const artists = bookmarks.filter((b) => b.kind === 'artist').slice(0, 4)
  const albums = bookmarks.filter((b) => b.kind === 'album').slice(0, 4)
  if (!artists.length && !albums.length) {
    return empty('No bookmarks yet. Save artists and albums to see them here.')
  }

  const artistHtml = artists
    .map((bookmark) => {
      const payload = bookmark.payload as Partial<{
        name: string
        imageUrl: string | null
      }>
      return artistRowHtml(
        bookmark.itemId,
        payload.name ?? bookmark.itemId,
        payload.imageUrl ?? null
      )
    })
    .join('')

  const albumHtml = albums
    .map((bookmark) => {
      const payload = bookmark.payload as Partial<{ name: string; imageUrl: string | null }>
      return albumTileHtml({
        id: bookmark.itemId,
        name: payload.name ?? bookmark.itemId,
        images: payload.imageUrl ? [{ url: payload.imageUrl }] : null,
      })
    })
    .join('')

  return `
    ${artists.length ? `<h3 class="home-subhead">Artists</h3>${artistHtml}` : ''}
    ${albums.length ? `<h3 class="home-subhead">Albums</h3><div class="home-album-grid">${albumHtml}</div>` : ''}
  `
}

async function loadAlbumsWidget(market: string): Promise<string> {
  const albums = await getSavedAlbumsPreview(6, market)
  if (!albums.length) return empty('No saved albums found.')
  return `<div class="home-album-grid">${albums.map(albumTileHtml).join('')}</div>`
}

function widgetBody(
  id: HomeWidgetId,
  userId: string,
  market: string
): Promise<string> | string {
  switch (id) {
    case 'discover':
      return loadDiscoverWidget(userId)
    case 'top-tracks':
      return loadTopTracksWidget()
    case 'top-artists':
      return loadTopArtistsWidget()
    case 'recent':
      return loadRecentWidget()
    case 'bookmarks':
      return loadBookmarksWidget(userId)
    case 'albums':
      return loadAlbumsWidget(market)
  }
}

export async function renderHomeView(
  root: HTMLElement,
  opts: HomeViewOpts
): Promise<void> {
  const { userId, market, onNavigate, onOpenArtist, onOpenAlbum } = opts
  let widgets = loadHomeWidgets(userId)

  const draw = (): void => {
    const missing = ALL_WIDGETS.filter((id) => !widgets.includes(id))

    root.innerHTML = `
      <div class="shell home-shell" id="home-view">
        <header class="home-header">
          <p class="eyebrow">Niche</p>
          <h1>Home</h1>
          <div class="home-controls">
            ${
              missing.length
                ? `<select id="home-add-select" class="genre-input" aria-label="Add a widget">
                     <option value="">Add a widget…</option>
                     ${missing
                       .map(
                         (id) =>
                           `<option value="${id}">${WIDGET_LABELS[id]}</option>`
                       )
                       .join('')}
                   </select>`
                : `<span class="panel-desc">All widgets added.</span>`
            }
            <button type="button" class="btn-ghost" id="home-reset-btn">Reset</button>
          </div>
        </header>

        ${navTabsHtml('home')}

        <div class="home-grid">
          ${widgets
            .map(
              (id, index) => `
            <section class="home-widget" data-widget-id="${id}">
              <header class="home-widget-head">
                <h2>${WIDGET_LABELS[id]}</h2>
                <div class="home-widget-actions">
                  <button type="button" class="home-icon-btn" data-nav-tab="${WIDGET_TABS[id]}" title="Open">↗</button>
                  <button type="button" class="home-icon-btn" data-widget-action="up" ${index === 0 ? 'disabled' : ''} title="Move up">↑</button>
                  <button type="button" class="home-icon-btn" data-widget-action="down" ${index === widgets.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
                  <button type="button" class="home-icon-btn" data-widget-action="remove" title="Remove">×</button>
                </div>
              </header>
              <div class="home-widget-body" data-widget-body="${id}">
                <p class="panel-desc">Loading…</p>
              </div>
            </section>`
            )
            .join('')}
        </div>
      </div>
    `

    const view = document.getElementById('home-view')!

    bindNavTabs(view, (tab) => {
      stopPreview()
      onNavigate(tab)
    })

    const setManualPreview = bindHoverPreview(view, '.home-track-row')

    view.addEventListener('click', (event) => {
      const target = event.target as HTMLElement

      const widgetAction = target.closest<HTMLButtonElement>(
        '[data-widget-action]'
      )
      if (widgetAction) {
        const widgetEl = widgetAction.closest<HTMLElement>('[data-widget-id]')
        const id = widgetEl?.dataset.widgetId as HomeWidgetId | undefined
        if (!id) return
        const index = widgets.indexOf(id)
        if (index === -1) return

        const action = widgetAction.dataset.widgetAction
        if (action === 'remove') {
          widgets = widgets.filter((w) => w !== id)
        } else if (action === 'up' && index > 0) {
          widgets = [...widgets]
          ;[widgets[index - 1], widgets[index]] = [
            widgets[index]!,
            widgets[index - 1]!,
          ]
        } else if (action === 'down' && index < widgets.length - 1) {
          widgets = [...widgets]
          ;[widgets[index], widgets[index + 1]] = [
            widgets[index + 1]!,
            widgets[index]!,
          ]
        } else {
          return
        }
        saveHomeWidgets(userId, widgets)
        draw()
        return
      }

      const artistBtn = target.closest<HTMLButtonElement>('.artist-open')
      if (artistBtn?.dataset.artistId) {
        stopPreview()
        onOpenArtist(artistBtn.dataset.artistId)
        return
      }

      const albumBtn = target.closest<HTMLButtonElement>('.album-open')
      if (albumBtn?.dataset.albumId) {
        stopPreview()
        onOpenAlbum(albumBtn.dataset.albumId)
        return
      }

      const play = target.closest<HTMLButtonElement>('.feed-play')
      if (play) {
        const row = play.closest<HTMLElement>('.home-track-row')
        const trackId = row?.dataset.trackId
        if (!row || !trackId) return
        setManualPreview(trackId)
        void (async () => {
          unlockPreviewAudio()
          play.disabled = true
          play.textContent = '…'
          try {
            const url = await resolvePreviewUrl(
              trackId,
              row.dataset.previewUrl || null
            )
            if (!url) {
              play.textContent = 'None'
              return
            }
            const ok = await playPreview(url)
            play.textContent = ok ? 'Playing' : 'Error'
          } finally {
            play.disabled = false
          }
        })()
      }
    })

    const addSelect = document.getElementById(
      'home-add-select'
    ) as HTMLSelectElement | null
    addSelect?.addEventListener('change', () => {
      const id = addSelect.value as HomeWidgetId
      if (!id) return
      widgets = [...widgets, id]
      saveHomeWidgets(userId, widgets)
      draw()
    })

    document.getElementById('home-reset-btn')!.addEventListener('click', () => {
      widgets = [...DEFAULT_WIDGETS]
      saveHomeWidgets(userId, widgets)
      draw()
    })

    for (const body of view.querySelectorAll<HTMLElement>(
      '[data-widget-body]'
    )) {
      const id = body.dataset.widgetBody as HomeWidgetId
      void Promise.resolve(widgetBody(id, userId, market))
        .then((html) => {
          body.innerHTML = html
        })
        .catch((err: unknown) => {
          body.innerHTML = empty(
            err instanceof Error ? err.message : 'Could not load this widget.'
          )
        })
    }
  }

  draw()
}
