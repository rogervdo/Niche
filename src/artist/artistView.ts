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
import { playPreview, stopPreview, unlockPreviewAudio } from '../playlist/previewPlayer'
import { bindHoverPreview } from '../util/hoverPreview'
import { iconCheck } from '../ui/icons'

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
  const meta = [
    track.album?.name ?? '',
    track.popularity != null ? `Popularity ${track.popularity}` : '',
  ]
    .filter(Boolean)
    .join(' · ')

  return `
    <div class="feed-row artist-track-row" data-track-id="${escapeHtml(track.id)}" data-preview-url="${escapeHtml(track.preview_url ?? '')}">
      ${art}
      <div class="feed-meta">
        <a class="feed-title" href="${escapeHtml(track.external_urls?.spotify ?? '#')}" target="_blank" rel="noreferrer">${escapeHtml(track.name)}</a>
        <span class="feed-artist">${escapeHtml(meta)}</span>
      </div>
      <div class="feed-actions">
        <button type="button" class="feed-btn feed-play" data-track-id="${escapeHtml(track.id)}" data-preview-url="${escapeHtml(track.preview_url ?? '')}">Play</button>
        <button type="button" class="feed-btn feed-cart" data-track-id="${escapeHtml(track.id)}">${inCart ? 'In cart' : 'Add'}</button>
      </div>
    </div>
  `
}

function albumCardHtml(
  album: SpotifyAlbumFull,
  albumBookmarked: boolean,
  listened: boolean
): string {
  const cover = album.images?.[0]?.url
  const typeLabel =
    album.album_type === 'compilation'
      ? 'Compilation'
      : album.album_type === 'single'
        ? 'Single'
        : 'Album'
  const year = albumYear(album)
  const albumId = escapeHtml(album.id)

  return `
    <div class="card album-card artist-album-card" data-album-id="${albumId}" role="button" tabindex="0">
      <div class="card-art">
        ${
          cover
            ? `<img src="${escapeHtml(cover)}" alt="" width="300" height="300" loading="lazy" />`
            : `<span class="card-placeholder">♪</span>`
        }
        <div class="album-card-actions">
          <button
            type="button"
            class="album-toggle album-bookmark${albumBookmarked ? ' is-active' : ''}"
            data-album-id="${albumId}"
            data-album-name="${escapeHtml(album.name)}"
            data-album-image="${escapeHtml(cover ?? '')}"
            data-album-year="${escapeHtml(year)}"
            data-album-tracks="${album.total_tracks}"
            aria-pressed="${albumBookmarked}"
            title="${albumBookmarked ? 'Remove album bookmark' : 'Bookmark album'}"
          >${albumBookmarked ? '★' : '☆'}</button>
          <button
            type="button"
            class="album-toggle album-listened${listened ? ' is-active' : ''}"
            data-album-id="${albumId}"
            data-album-name="${escapeHtml(album.name)}"
            data-album-image="${escapeHtml(cover ?? '')}"
            data-album-year="${escapeHtml(year)}"
            data-album-tracks="${album.total_tracks}"
            aria-pressed="${listened}"
            title="${listened ? 'Mark as not listened' : 'Mark as listened'}"
          >${iconCheck(14)}</button>
        </div>
      </div>
      <div class="card-body">
        <span class="badge badge-album">${typeLabel}</span>
        <h3>${escapeHtml(album.name)}</h3>
        <p class="card-meta">${year ? `${escapeHtml(year)} · ` : ''}${album.total_tracks} track${album.total_tracks === 1 ? '' : 's'}</p>
      </div>
    </div>
  `
}

export async function renderArtistView(
  root: HTMLElement,
  opts: ArtistViewOpts
): Promise<void> {
  const { artistId, userId, market, onBack, onOpenAlbum } = opts
  const goBack = (): void => {
    stopPreview()
    onBack()
  }

  root.innerHTML = `
    <div class="shell discover-shell" id="artist-view">
      <button type="button" class="btn-back" id="artist-back">← Back</button>
      <p class="empty">Loading artist…</p>
    </div>
  `
  document.getElementById('artist-back')!.addEventListener('click', goBack)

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
    document.getElementById('artist-back')!.addEventListener('click', goBack)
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
                .map((album) =>
                  albumCardHtml(
                    album,
                    isBookmarked(userId, 'album', album.id),
                    isBookmarked(userId, 'listened_album', album.id)
                  )
                )
                .join('')}</div>`
            : `<p class="panel-desc">No albums found.</p>`
        }
      </section>
    </div>
  `

  document.getElementById('artist-back')!.addEventListener('click', goBack)

  const view = document.getElementById('artist-view')!

  const setManualPreview = bindHoverPreview(view, '.artist-track-row')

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

    const albumToggle = target.closest<HTMLButtonElement>('.album-toggle')
    if (albumToggle) {
      const albumId = albumToggle.dataset.albumId
      if (!albumId) return
      const kind = albumToggle.classList.contains('album-listened')
        ? 'listened_album'
        : 'album'
      void (async () => {
        const result = await toggleBookmark(userId, kind, albumId, {
          name: albumToggle.dataset.albumName ?? albumId,
          artistName: profile.name,
          imageUrl: albumToggle.dataset.albumImage || null,
          year: albumToggle.dataset.albumYear || null,
          totalTracks: Number(albumToggle.dataset.albumTracks) || null,
        })
        albumToggle.classList.toggle('is-active', result.bookmarked)
        albumToggle.setAttribute('aria-pressed', String(result.bookmarked))
        if (kind === 'album') {
          albumToggle.textContent = result.bookmarked ? '★' : '☆'
          albumToggle.title = result.bookmarked
            ? 'Remove album bookmark'
            : 'Bookmark album'
        }
      })()
      return
    }

    const albumCard = target.closest<HTMLElement>('.artist-album-card')
    if (albumCard?.dataset.albumId) {
      stopPreview()
      onOpenAlbum(albumCard.dataset.albumId)
      return
    }

    const play = target.closest<HTMLButtonElement>('.feed-play')
    if (play) {
      void (async () => {
        const trackId = play.dataset.trackId ?? ''
        setManualPreview(trackId)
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

  view.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const card = (event.target as HTMLElement).closest<HTMLElement>(
      '.artist-album-card'
    )
    if (!card?.dataset.albumId) return
    event.preventDefault()
    stopPreview()
    onOpenAlbum(card.dataset.albumId)
  })
}
