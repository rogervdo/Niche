import { searchArtists, spotifyErrorMessage } from '../spotify/api'
import { escapeHtml } from '../listening/shared'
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
          data-artist-id="${escapeHtml(artist.id)}"
          data-artist-name="${escapeHtml(artist.name)}"
          data-artist-image="${escapeHtml(artist.imageUrl ?? '')}"
          data-artist-genres="${escapeHtml(artist.genres.join('|'))}"
          data-artist-followers="${artist.followers ?? ''}"
          aria-pressed="${bookmarked}"
          title="${bookmarked ? 'Remove bookmark' : 'Bookmark artist'}"
        >${bookmarked ? '★' : '☆'}</button>
      </div>
    </div>
  `
}

export async function renderBookmarksView(
  root: HTMLElement,
  opts: BookmarksViewOpts
): Promise<void> {
  const { userId, market, onBack } = opts

  let searchResults: ArtistItem[] = []
  await syncBookmarks(userId)

  root.innerHTML = `
    <div class="shell discover-shell" id="bookmarks-view">
      <button type="button" class="btn-back" id="bookmarks-back">← Back to playlists</button>

      <header class="discover-header">
        <p class="eyebrow">Bookmarks</p>
        <h1>Artist bookmarks</h1>
        <p class="lede">
          Bookmarked artists are <strong>excluded from Discover</strong>, so the feed stays
          new to you. Search Spotify to add or remove artists.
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
        <h2>Saved artists <span class="hint" id="saved-count"></span></h2>
        <div id="saved-artists"></div>
      </section>
    </div>
  `

  const view = document.getElementById('bookmarks-view')!
  const searchInput = document.getElementById(
    'artist-search-input'
  ) as HTMLInputElement
  const searchStatus = document.getElementById('artist-search-status')!
  const resultsEl = document.getElementById('artist-search-results')!
  const savedEl = document.getElementById('saved-artists')!
  const savedCount = document.getElementById('saved-count')!

  const renderSaved = (): void => {
    const artists = loadBookmarks(userId)
      .filter((b) => b.kind === 'artist')
      .map(bookmarkToArtist)

    savedCount.textContent = artists.length ? `(${artists.length})` : ''
    savedEl.innerHTML = artists.length
      ? artists.map((artist) => artistRowHtml(artist, true)).join('')
      : `<p class="panel-desc">No bookmarks yet. Search above to add some.</p>`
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
          if (!searchResults.length) {
            searchStatus.textContent = 'No artists found.'
          } else {
            searchStatus.textContent = ''
          }
        } catch (e) {
          searchStatus.textContent = spotifyErrorMessage(e)
          searchStatus.className = 'discover-note discover-note-error'
        }
      })()
    })

  // Attached to the rendered container, not `root`, so repeated visits don't stack listeners.
  view.addEventListener('click', (event) => {
    const target = event.target as HTMLElement

    const openBtn = target.closest<HTMLButtonElement>('.artist-open')
    if (openBtn) {
      const artistId = openBtn.dataset.artistId
      if (artistId) opts.onOpenArtist(artistId)
      return
    }

    const btn = target.closest<HTMLButtonElement>('.bookmark-toggle')
    if (!btn) return

    const artistId = btn.dataset.artistId
    if (!artistId) return

    void (async () => {
      await toggleBookmark(userId, 'artist', artistId, {
        name: btn.dataset.artistName ?? artistId,
        imageUrl: btn.dataset.artistImage || null,
        genres: (btn.dataset.artistGenres ?? '').split('|').filter(Boolean),
        followers: btn.dataset.artistFollowers
          ? Number(btn.dataset.artistFollowers)
          : null,
      })
      renderSaved()
      renderResults()
    })()
  })
}
