import {
  getArtistAlbums,
  getArtistProfile,
  getArtistTopTracks,
  spotifyErrorMessage,
  type ArtistProfile,
} from '../spotify/api'
import type { SpotifyAlbumFull, SpotifyTrack } from '../spotify/types'
import { escapeHtml } from '../listening/shared'
import { isBookmarked, toggleBookmark } from '../bookmarks/store'
import { addToCart, isInCart } from '../cart/cart'
import { resolvePreviewUrl } from '../spotify/preview'
import { playPreview, unlockPreviewAudio } from '../playlist/previewPlayer'

export interface ArtistViewOpts {
  artistId: string
  userId: string
  market: string
  onBack: () => void
  onOpenAlbum: (albumId: string) => void
}

function formatFollowers(total: number | null | undefined): string {
  if (!total) return ''
  if (total >= 1_000_000) return `${(total / 1_000_000).toFixed(1)}M followers`
  if (total >= 1_000) return `${Math.round(total / 1_000)}K followers`
  return `${total} followers`
}

function albumYear(album: SpotifyAlbumFull): string {
  return album.release_date?.slice(0, 4) ?? ''
}

function trackRowHtml(track: SpotifyTrack): string {
  const artUrl = track.album?.images?.[0]?.url
  const art = artUrl
    ? `<img class="feed-art" src="${escapeHtml(artUrl)}" alt="" width="44" height="44" loading="lazy" />`
    : `<span class="feed-art feed-art-empty" aria-hidden="true">♪</span>`
  const inCart = isInCart(track.id)

  return `
    <div class="feed-row">
      ${art}
      <div class="feed-meta">
        <a class="feed-title" href="${escapeHtml(track.external_urls?.spotify ?? '#')}" target="_blank" rel="noreferrer">${escapeHtml(track.name)}</a>
        <span class="feed-artist">${escapeHtml(track.album?.name ?? '')}</span>
      </div>
      <div class="feed-actions">
        <button type="button" class="feed-btn feed-play" data-track-id="${escapeHtml(track.id)}" data-preview-url="${escapeHtml(track.preview_url ?? '')}">Play</button>
        <button type="button" class="feed-btn feed-cart" data-track-id="${escapeHtml(track.id)}">${inCart ? 'In cart' : 'Add'}</button>
      </div>
    </div>
  `
}

function albumCardHtml(album: SpotifyAlbumFull): string {
  const cover = album.images?.[0]?.url
  const typeLabel =
    album.album_type === 'compilation'
      ? 'Compilation'
      : album.album_type === 'single'
        ? 'Single'
        : 'Album'
  const year = albumYear(album)

  return `
    <button type="button" class="card album-card" data-album-id="${escapeHtml(album.id)}">
      <div class="card-art">
        ${
          cover
            ? `<img src="${escapeHtml(cover)}" alt="" width="300" height="300" loading="lazy" />`
            : `<span class="card-placeholder">♪</span>`
        }
      </div>
      <div class="card-body">
        <span class="badge badge-album">${typeLabel}</span>
        <h3>${escapeHtml(album.name)}</h3>
        <p class="card-meta">${escapeHtml(year)}${year ? ' · ' : ''}${album.total_tracks} track${album.total_tracks === 1 ? '' : 's'}</p>
      </div>
    </button>
  `
}

export async function renderArtistView(
  root: HTMLElement,
  opts: ArtistViewOpts
): Promise<void> {
  const { artistId, userId, market, onBack, onOpenAlbum } = opts

  root.innerHTML = `
    <div class="shell discover-shell" id="artist-view">
      <button type="button" class="btn-back" id="artist-back">← Back</button>
      <p class="empty">Loading artist…</p>
    </div>
  `
  document.getElementById('artist-back')!.addEventListener('click', onBack)

  let profile: ArtistProfile
  let topTracks: SpotifyTrack[] = []
  let albums: SpotifyAlbumFull[] = []

  try {
    const [profileResult, trackList, albumList] = await Promise.all([
      getArtistProfile(artistId),
      getArtistTopTracks(artistId, market).catch(() => []),
      getArtistAlbums(artistId, market).catch(() => []),
    ])
    profile = profileResult
    topTracks = trackList.slice(0, 10)
    albums = albumList
  } catch (e) {
    root.innerHTML = `
      <div class="shell discover-shell" id="artist-view">
        <button type="button" class="btn-back" id="artist-back">← Back</button>
        <p class="empty">${escapeHtml(spotifyErrorMessage(e))}</p>
      </div>
    `
    document.getElementById('artist-back')!.addEventListener('click', onBack)
    return
  }

  const bookmarked = isBookmarked(userId, 'artist', artistId)
  const image = profile.images?.[0]?.url
  const followers = formatFollowers(profile.followers?.total)
  const genres = profile.genres ?? []
  const trackById = new Map(topTracks.map((track) => [track.id, track]))

  root.innerHTML = `
    <div class="shell discover-shell" id="artist-view">
      <button type="button" class="btn-back" id="artist-back">← Back</button>

      <header class="artist-hero">
        ${
          image
            ? `<img class="artist-hero-art" src="${escapeHtml(image)}" alt="" width="160" height="160" />`
            : `<span class="artist-hero-art artist-hero-art-empty" aria-hidden="true">♪</span>`
        }
        <div class="artist-hero-body">
          <p class="eyebrow">Artist</p>
          <h1>${escapeHtml(profile.name)}</h1>
          <p class="artist-stats">
            ${followers ? escapeHtml(followers) : ''}
            ${
              profile.popularity != null
                ? `${followers ? ' · ' : ''}Popularity ${profile.popularity}`
                : ''
            }
          </p>
          ${
            genres.length
              ? `<p class="artist-genres">${genres
                  .slice(0, 4)
                  .map((g) => `<span class="artist-genre">${escapeHtml(g)}</span>`)
                  .join('')}</p>`
              : ''
          }
          <div class="artist-actions">
            <button
              type="button"
              class="btn-ghost artist-bookmark${bookmarked ? ' is-active' : ''}"
              id="artist-bookmark-btn"
              aria-pressed="${bookmarked}"
            >${bookmarked ? '★ Bookmarked' : '☆ Bookmark'}</button>
            <a class="btn-ghost" href="${escapeHtml(profile.external_urls?.spotify ?? '#')}" target="_blank" rel="noreferrer">Open in Spotify</a>
          </div>
        </div>
      </header>

      <section class="discover-panel">
        <h2>Popular tracks</h2>
        ${
          topTracks.length
            ? topTracks.map(trackRowHtml).join('')
            : `<p class="panel-desc">No top tracks available for this market.</p>`
        }
      </section>

      <section class="discover-panel">
        <h2>Albums</h2>
        ${
          albums.length
            ? `<div class="grid" style="--playlist-grid-min: 160px">${albums
                .map(albumCardHtml)
                .join('')}</div>`
            : `<p class="panel-desc">No albums found.</p>`
        }
      </section>
    </div>
  `

  document.getElementById('artist-back')!.addEventListener('click', onBack)

  const view = document.getElementById('artist-view')!

  view.addEventListener('click', (event) => {
    const target = event.target as HTMLElement

    const bookmarkBtn = target.closest<HTMLButtonElement>('#artist-bookmark-btn')
    if (bookmarkBtn) {
      void (async () => {
        const result = await toggleBookmark(userId, 'artist', artistId, {
          name: profile.name,
          imageUrl: image ?? null,
          genres,
          followers: profile.followers?.total ?? null,
        })
        bookmarkBtn.classList.toggle('is-active', result.bookmarked)
        bookmarkBtn.textContent = result.bookmarked ? '★ Bookmarked' : '☆ Bookmark'
        bookmarkBtn.setAttribute('aria-pressed', String(result.bookmarked))
      })()
      return
    }

    const albumBtn = target.closest<HTMLButtonElement>('[data-album-id]')
    if (albumBtn?.dataset.albumId) {
      onOpenAlbum(albumBtn.dataset.albumId)
      return
    }

    const play = target.closest<HTMLButtonElement>('.feed-play')
    if (play) {
      void (async () => {
        const trackId = play.dataset.trackId ?? ''
        unlockPreviewAudio()
        play.textContent = '…'
        play.disabled = true
        try {
          const url = await resolvePreviewUrl(
            trackId,
            play.dataset.previewUrl || null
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
      return
    }

    const cart = target.closest<HTMLButtonElement>('.feed-cart')
    if (cart) {
      const track = trackById.get(cart.dataset.trackId ?? '')
      if (!track) return
      addToCart(track)
      cart.textContent = 'In cart'
    }
  })
}
