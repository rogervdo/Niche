import { searchArtists, spotifyErrorMessage } from '../spotify/api'
import { escapeHtml } from '../listening/shared'
import { iconCheck } from '../ui/icons'
import type { BookmarkKind } from '../api/bookmarks'
import {
  isBookmarked,
  loadBookmarks,
  syncBookmarks,
  toggleBookmark,
  type Bookmark,
} from './store'

export interface BookmarksViewOpts {
  userId: string
  market: string
  onBack: () => void
  onOpenArtist: (artistId: string) => void
  onOpenAlbum: (albumId: string) => void
}

interface ArtistItem {
  id: string
  name: string
  imageUrl: string | null
  genres: string[]
  followers: number | null
}

function formatFollowers(total: number | null): string {
  if (!total) return ''
  if (total >= 1_000_000) return `${(total / 1_000_000).toFixed(1)}M followers`
  if (total >= 1_000) return `${Math.round(total / 1_000)}K followers`
  return `${total} followers`
}

function bookmarkToArtist(bookmark: Bookmark): ArtistItem {
  const payload = bookmark.payload as Partial<{
    name: string
    imageUrl: string | null
    genres: string[]
    followers: number | null
  }>
  return {
    id: bookmark.itemId,
    name: payload.name ?? bookmark.itemId,
    imageUrl: payload.imageUrl ?? null,
    genres: Array.isArray(payload.genres) ? payload.genres : [],
    followers: typeof payload.followers === 'number' ? payload.followers : null,
  }
}

function artistRowHtml(artist: ArtistItem, bookmarked: boolean): string {
  const art = artist.imageUrl
    ? `<img class="feed-art" src="${escapeHtml(artist.imageUrl)}" alt="" width="44" height="44" loading="lazy" />`
    : `<span class="feed-art feed-art-empty" aria-hidden="true">♪</span>`

  const meta = [
    artist.genres.slice(0, 2).join(', '),
    formatFollowers(artist.followers),
  ]
    .filter(Boolean)
    .join(' · ')

  return `
    <div class="feed-row">
      ${art}
      <div class="feed-meta">
        <button type="button" class="feed-title feed-title-btn artist-open" data-artist-id="${escapeHtml(artist.id)}">${escapeHtml(artist.name)}</button>
        ${meta ? `<span class="feed-artist">${escapeHtml(meta)}</span>` : ''}
      </div>
      <div class="feed-actions">
        <button
          type="button"
          class="feed-btn feed-bookmark bookmark-toggle${bookmarked ? ' is-active' : ''}"
          data-bookmark-kind="artist"
          data-item-id="${escapeHtml(artist.id)}"
          data-item-name="${escapeHtml(artist.name)}"
          data-item-image="${escapeHtml(artist.imageUrl ?? '')}"
          data-item-genres="${escapeHtml(artist.genres.join('|'))}"
          data-item-followers="${artist.followers ?? ''}"
          aria-pressed="${bookmarked}"
          title="${bookmarked ? 'Remove bookmark' : 'Bookmark artist'}"
        >${bookmarked ? '★' : '☆'}</button>
      </div>
    </div>
  `
}

function albumRowHtml(
  bookmark: Bookmark,
  kind: 'album' | 'listened_album'
): string {
  const payload = bookmark.payload as Partial<{
    name: string
    artistName: string
    imageUrl: string | null
    year: string | null
    totalTracks: number | null
  }>

  const art = payload.imageUrl
    ? `<img class="feed-art" src="${escapeHtml(payload.imageUrl)}" alt="" width="44" height="44" loading="lazy" />`
    : `<span class="feed-art feed-art-empty" aria-hidden="true">♪</span>`

  const meta = [
    payload.artistName ?? '',
    payload.year ?? '',
    payload.totalTracks ? `${payload.totalTracks} tracks` : '',
  ]
    .filter(Boolean)
    .join(' · ')

  const listened = kind === 'listened_album'

  return `
    <div class="feed-row">
      ${art}
      <div class="feed-meta">
        <button type="button" class="feed-title feed-title-btn album-open" data-album-id="${escapeHtml(bookmark.itemId)}">${escapeHtml(payload.name ?? bookmark.itemId)}</button>
        ${meta ? `<span class="feed-artist">${escapeHtml(meta)}</span>` : ''}
      </div>
      <div class="feed-actions">
        <button
          type="button"
          class="feed-btn feed-bookmark bookmark-toggle is-active"
          data-bookmark-kind="${kind}"
          data-item-id="${escapeHtml(bookmark.itemId)}"
          data-item-name="${escapeHtml(payload.name ?? '')}"
          data-item-artist="${escapeHtml(payload.artistName ?? '')}"
          data-item-image="${escapeHtml(payload.imageUrl ?? '')}"
          data-item-year="${escapeHtml(payload.year ?? '')}"
          data-item-tracks="${payload.totalTracks ?? ''}"
          aria-pressed="true"
          title="${listened ? 'Mark as not listened' : 'Remove album bookmark'}"
        >${listened ? iconCheck(14) : '★'}</button>
      </div>
    </div>
  `
}

export async function renderBookmarksView(
  root: HTMLElement,
  opts: BookmarksViewOpts
): Promise<void> {
  const { userId, market, onBack, onOpenArtist, onOpenAlbum } = opts

  let searchResults: ArtistItem[] = []
  await syncBookmarks(userId)

  root.innerHTML = `
    <div class="shell discover-shell" id="bookmarks-view">
      <button type="button" class="btn-back" id="bookmarks-back">← Back to playlists</button>

      <header class="discover-header">
        <p class="eyebrow">Bookmarks</p>
        <h1>Bookmarks</h1>
        <p class="lede">
          Bookmarked artists are <strong>excluded from Discover</strong>, so the feed stays
          new to you. Bookmark albums to keep a shortlist, and tick the ones you've listened to.
        </p>
      </header>

      <section class="discover-panel">
        <h2>Find an artist</h2>
        <form class="bookmark-search" id="artist-search-form">
          <input
            type="search"
            class="genre-input"
            id="artist-search-input"
            placeholder="Search artists on Spotify…"
            autocomplete="off"
            spellcheck="false"
          />
          <button type="submit" class="btn-ghost">Search</button>
        </form>
        <p class="discover-note" id="artist-search-status"></p>
        <div id="artist-search-results"></div>
      </section>

      <section class="discover-panel">
        <h2>Saved artists <span class="hint" id="saved-artists-count"></span></h2>
        <div id="saved-artists"></div>
      </section>

      <section class="discover-panel">
        <h2>Saved albums <span class="hint" id="saved-albums-count"></span></h2>
        <div id="saved-albums"></div>
      </section>

      <section class="discover-panel">
        <h2>Listened <span class="hint" id="saved-listened-count"></span></h2>
        <div id="saved-listened"></div>
      </section>
    </div>
  `

  const view = document.getElementById('bookmarks-view')!
  const searchInput = document.getElementById(
    'artist-search-input'
  ) as HTMLInputElement
  const searchStatus = document.getElementById('artist-search-status')!
  const resultsEl = document.getElementById('artist-search-results')!
  const savedArtistsEl = document.getElementById('saved-artists')!
  const savedAlbumsEl = document.getElementById('saved-albums')!
  const savedListenedEl = document.getElementById('saved-listened')!
  const savedArtistsCount = document.getElementById('saved-artists-count')!
  const savedAlbumsCount = document.getElementById('saved-albums-count')!
  const savedListenedCount = document.getElementById('saved-listened-count')!

  const renderSaved = (): void => {
    const bookmarks = loadBookmarks(userId)
    const artists = bookmarks
      .filter((b) => b.kind === 'artist')
      .map(bookmarkToArtist)
    const albums = bookmarks.filter((b) => b.kind === 'album')
    const listened = bookmarks.filter((b) => b.kind === 'listened_album')

    savedArtistsCount.textContent = artists.length ? `(${artists.length})` : ''
    savedArtistsEl.innerHTML = artists.length
      ? artists.map((artist) => artistRowHtml(artist, true)).join('')
      : `<p class="panel-desc">No artist bookmarks yet.</p>`

    savedAlbumsCount.textContent = albums.length ? `(${albums.length})` : ''
    savedAlbumsEl.innerHTML = albums.length
      ? albums.map((bookmark) => albumRowHtml(bookmark, 'album')).join('')
      : `<p class="panel-desc">No album bookmarks yet. Open an artist and tap ☆ on a release.</p>`

    savedListenedCount.textContent = listened.length ? `(${listened.length})` : ''
    savedListenedEl.innerHTML = listened.length
      ? listened
          .map((bookmark) => albumRowHtml(bookmark, 'listened_album'))
          .join('')
      : `<p class="panel-desc">Nothing marked as listened yet. Use the ✓ on an artist's albums.</p>`
  }

  const renderResults = (): void => {
    resultsEl.innerHTML = searchResults
      .map((artist) =>
        artistRowHtml(artist, isBookmarked(userId, 'artist', artist.id))
      )
      .join('')
  }

  renderSaved()

  document.getElementById('bookmarks-back')!.addEventListener('click', onBack)

  document
    .getElementById('artist-search-form')!
    .addEventListener('submit', (event) => {
      event.preventDefault()
      const query = searchInput.value.trim()
      if (!query) return

      void (async () => {
        searchStatus.textContent = 'Searching…'
        searchStatus.className = 'discover-note'
        try {
          const artists = await searchArtists(query, market)
          searchResults = artists.map((artist) => ({
            id: artist.id,
            name: artist.name,
            imageUrl: artist.images?.[0]?.url ?? null,
            genres: artist.genres ?? [],
            followers: artist.followers?.total ?? null,
          }))
          renderResults()
          searchStatus.textContent = searchResults.length
            ? ''
            : 'No artists found.'
        } catch (e) {
          searchStatus.textContent = spotifyErrorMessage(e)
          searchStatus.className = 'discover-note discover-note-error'
        }
      })()
    })

  // Attached to the rendered container, not `root`, so repeated visits don't stack listeners.
  view.addEventListener('click', (event) => {
    const target = event.target as HTMLElement

    const openArtistBtn = target.closest<HTMLButtonElement>('.artist-open')
    if (openArtistBtn) {
      const artistId = openArtistBtn.dataset.artistId
      if (artistId) onOpenArtist(artistId)
      return
    }

    const openAlbumBtn = target.closest<HTMLButtonElement>('.album-open')
    if (openAlbumBtn) {
      const albumId = openAlbumBtn.dataset.albumId
      if (albumId) onOpenAlbum(albumId)
      return
    }

    const btn = target.closest<HTMLButtonElement>('.bookmark-toggle')
    if (!btn) return

    const itemId = btn.dataset.itemId
    if (!itemId) return

    const rawKind = btn.dataset.bookmarkKind ?? 'artist'
    const isAlbumKind = rawKind === 'album' || rawKind === 'listened_album'

    const payload = isAlbumKind
      ? {
          name: btn.dataset.itemName ?? itemId,
          artistName: btn.dataset.itemArtist ?? '',
          imageUrl: btn.dataset.itemImage || null,
          year: btn.dataset.itemYear || null,
          totalTracks: btn.dataset.itemTracks
            ? Number(btn.dataset.itemTracks)
            : null,
        }
      : {
          name: btn.dataset.itemName ?? itemId,
          imageUrl: btn.dataset.itemImage || null,
          genres: (btn.dataset.itemGenres ?? '').split('|').filter(Boolean),
          followers: btn.dataset.itemFollowers
            ? Number(btn.dataset.itemFollowers)
            : null,
        }

    void (async () => {
      await toggleBookmark(userId, rawKind as BookmarkKind, itemId, payload)
      renderSaved()
      renderResults()
    })()
  })
}
