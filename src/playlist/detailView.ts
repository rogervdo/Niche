import { IMAGE_SIZES, renderImg } from '../spotify/images'
import type {
  AudioFeatures,
  PlaylistTrackEntry,
  SpotifyPlaylist,
  SpotifyTrack,
} from '../spotify/types'
import {
  getAudioFeatures,
  getLikedTrackIds,
  LIKED_SONGS_PLAYLIST_ID,
  spotifyErrorMessage,
  spotifyTrackOpenUrl,
  type PlaylistKind,
} from '../spotify/api'
import { invalidateRemotePlaylistTracks } from '../api/playlistCache'
import { isBookmarked, toggleBookmark } from '../bookmarks/store'
import { removeTracksFromLiked, saveTracksToLiked } from '../cart/playlistActions'
import {
  onTagIndexPatched,
  setLiveTagIndex,
  type PlaylistRef,
} from './trackPlaylistIndex'
import { setCachedEntries } from '../spotify/playlistCache'
import { isPlaylistDebugEnabled, playlistDebug, playlistDebugWarn } from '../spotify/playlistDebug'
import {
  playPreview,
  stopPreview,
  unlockPreviewAudio,
  getPreviewError,
  isPreviewPlaying,
} from './previewPlayer'
import { startPreviewVisualizer, stopPreviewVisualizer } from './previewVisualizer'
import { isVisualizerEnabled } from './previewVisualizerTuning'
import {
  bindPreviewSettings,
  previewSettingsControlsHtml,
} from './gridPreviewSettings'
import { resolvePreviewUrl } from '../spotify/preview'
import { runTrackReplaceFlow } from './trackReplace'
import { runDuplicateDetectFlow } from './detectDuplicates'
import { runPlaylistAnalyzeFlow } from './analyzePlaylist'
import { duplicateTrackIds } from '../spotify/trackDuplicates'
import { addToCart, isInCart } from '../cart/cart'
import {
  bindTrackDragSource,
  openAddTracksToPlaylistModal,
  setCartTrackActionHandler,
  setCartTrackResolver,
  setSelectedTracksResolver,
  updateCartButtons,
} from '../cart/ui'
import { mountBarGlass, unmountBarGlass } from '../cart/glass'
import {
  iconCheck,
  iconChevronUp,
  iconChart,
  iconDuplicates,
  iconHeart,
  iconHeartOutline,
  iconGrid,
  iconList,
  iconPlaylistAdd,
  iconPlus,
  iconRefresh,
  iconSearch,
  iconSwap,
  iconTag,
} from '../ui/icons'
import { runFindInLibraryFlow } from './findInLibrary'
import {
  isShowLikedHeartsEnabled,
  LIKED_HEARTS_PREF_EVENT,
} from './detailDisplayPrefs'

export type PlaylistDetailRefreshResult = {
  entries: PlaylistTrackEntry[]
  playlist?: SpotifyPlaylist
}

export type PlaylistDetailOpts = {
  getPlaylists: () => SpotifyPlaylist[]
  onOpenPlaylist?: (playlistId: string) => void
  onRefresh?: (playlistId: string) => Promise<PlaylistDetailRefreshResult>
  userId?: string
  /** Liked Songs: scan your own playlists and tag each track with where it appears. */
  loadOwnPlaylistTrackIndex?: () => Promise<Map<string, PlaylistRef[]>>
  /** Hide playlist tags for archived library playlists. */
  isPlaylistArchived?: (playlistId: string) => boolean
  /** Liked Songs: open the full-page playlist-membership analysis. */
  onAnalyzeLikedSongs?: () => void
  /** Open the in-app artist page. */
  onOpenArtist?: (artistId: string) => void
}

type DetailViewMode = 'list' | 'grid'

type GroupByMode =
  | 'none'
  | 'artist'
  | 'artist_count'
  | 'artist_count_desc'
  | 'album'
  | 'release_year'
  | 'playlist'

type SortMode =
  | 'playlist'
  | 'name'
  | 'artist'
  | 'artist_count'
  | 'artist_count_desc'
  | 'album'
  | 'popularity'
  | 'popularity_desc'
  | 'release_date'
  | 'release_date_desc'
  | 'tempo'
  | 'valence'
  | 'danceability'
  | 'duration'
  | 'acousticness'
  | 'added_at'
  | 'added_at_desc'

const GROUP_BY_OPTIONS: { mode: GroupByMode; label: string }[] = [
  { mode: 'none', label: 'No grouping' },
  { mode: 'artist', label: 'Group by artist (A–Z)' },
  { mode: 'artist_count_desc', label: 'Group by artist (most songs)' },
  { mode: 'artist_count', label: 'Group by artist (fewest songs)' },
  { mode: 'album', label: 'Group by album' },
  { mode: 'release_year', label: 'Group by release year' },
]

const LIKED_GROUP_BY_OPTION: { mode: GroupByMode; label: string } = {
  mode: 'playlist',
  label: 'Group by playlist',
}

const NOT_IN_ANY_PLAYLIST_LABEL = 'Not in any of your playlists'

const SORT_OPTIONS: { mode: SortMode; label: string }[] = [
  { mode: 'playlist', label: 'Playlist order' },
  { mode: 'name', label: 'Track name (A–Z)' },
  { mode: 'added_at_desc', label: 'Date added (newest first)' },
  { mode: 'added_at', label: 'Date added (oldest first)' },
  { mode: 'artist', label: 'Artist (A–Z)' },
  { mode: 'artist_count', label: 'Artist (fewest songs)' },
  { mode: 'artist_count_desc', label: 'Artist (most songs)' },
  { mode: 'album', label: 'Album (A–Z)' },
  { mode: 'popularity', label: 'Popularity (least to most)' },
  { mode: 'popularity_desc', label: 'Popularity (most to least)' },
  { mode: 'release_date', label: 'Release date (oldest first)' },
  { mode: 'release_date_desc', label: 'Release date (newest first)' },
  { mode: 'tempo', label: 'Tempo (slow to fast)' },
  { mode: 'valence', label: 'Valence (happy to sad)' },
  { mode: 'danceability', label: 'Danceability (high to low)' },
  { mode: 'duration', label: 'Length (short to long)' },
  { mode: 'acousticness', label: 'Acoustic to electric' },
]

const AUDIO_SORT_MODES = new Set<SortMode>([
  'tempo',
  'valence',
  'danceability',
  'acousticness',
])

const POPULARITY_SORT_MODES = new Set<SortMode>(['popularity', 'popularity_desc'])
const RELEASE_DATE_SORT_MODES = new Set<SortMode>(['release_date', 'release_date_desc'])
const ADDED_AT_SORT_MODES = new Set<SortMode>(['added_at', 'added_at_desc'])

const FLAT_ONLY_SORT_MODES = new Set<SortMode>(['artist', 'album'])

const ARTIST_COUNT_SORT_MODES = new Set<SortMode>(['artist_count', 'artist_count_desc'])

const GROUP_BY_STORAGE_KEY = 'niche_detail_group_by'
const SORT_STORAGE_KEY = 'niche_detail_sort'
const TOOLBAR_COLLAPSED_STORAGE_KEY = 'niche_detail_toolbar_collapsed'
const TAG_OVERLAY_STORAGE_KEY = 'niche_detail_tag_overlays'

type TagOverlayKey = 'popularity' | 'releaseDate' | 'addedAt'

type TagOverlayPrefs = Record<TagOverlayKey, boolean>

function loadTagOverlayPrefs(): TagOverlayPrefs {
  const defaults: TagOverlayPrefs = {
    popularity: false,
    releaseDate: false,
    addedAt: false,
  }
  try {
    const raw = localStorage.getItem(TAG_OVERLAY_STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<TagOverlayPrefs>
    return {
      popularity: parsed.popularity === true,
      releaseDate: parsed.releaseDate === true,
      addedAt: parsed.addedAt === true,
    }
  } catch {
    return defaults
  }
}

function saveTagOverlayPrefs(): void {
  localStorage.setItem(TAG_OVERLAY_STORAGE_KEY, JSON.stringify(tagOverlayPrefs))
}

function enableTagOverlayForSort(mode: SortMode): void {
  let changed = false
  if (POPULARITY_SORT_MODES.has(mode) && !tagOverlayPrefs.popularity) {
    tagOverlayPrefs.popularity = true
    changed = true
  }
  if (RELEASE_DATE_SORT_MODES.has(mode) && !tagOverlayPrefs.releaseDate) {
    tagOverlayPrefs.releaseDate = true
    changed = true
  }
  if (ADDED_AT_SORT_MODES.has(mode) && !tagOverlayPrefs.addedAt) {
    tagOverlayPrefs.addedAt = true
    changed = true
  }
  if (changed) saveTagOverlayPrefs()
}
const GROUP_BY_MODES = new Set<GroupByMode>([
  ...GROUP_BY_OPTIONS.map((o) => o.mode),
  LIKED_GROUP_BY_OPTION.mode,
])
const SORT_MODES = new Set<SortMode>(SORT_OPTIONS.map((o) => o.mode))

const GRID_SIZE_MIN = 80
const GRID_SIZE_MAX = 220
const GRID_SIZE_STEP = 16
const GRID_SIZE_STORAGE_KEY = 'niche_grid_cell_size'

function loadGridCellSize(): number {
  const raw = localStorage.getItem(GRID_SIZE_STORAGE_KEY)
  const n = raw ? Number(raw) : NaN
  if (!Number.isFinite(n)) return 120
  return Math.min(GRID_SIZE_MAX, Math.max(GRID_SIZE_MIN, Math.round(n)))
}

function isArtistGroupBy(groupBy: GroupByMode): boolean {
  return (
    groupBy === 'artist' ||
    groupBy === 'artist_count' ||
    groupBy === 'artist_count_desc'
  )
}

function groupByOptionsForView(kind: PlaylistKind): { mode: GroupByMode; label: string }[] {
  if (kind === 'liked') return [...GROUP_BY_OPTIONS, LIKED_GROUP_BY_OPTION]
  return GROUP_BY_OPTIONS
}

function loadGroupByMode(): GroupByMode {
  const raw = localStorage.getItem(GROUP_BY_STORAGE_KEY)
  const sortRaw = localStorage.getItem(SORT_STORAGE_KEY)
  if (
    raw === 'artist' &&
    (sortRaw === 'artist_count' || sortRaw === 'artist_count_desc')
  ) {
    localStorage.setItem(GROUP_BY_STORAGE_KEY, sortRaw)
    return sortRaw as GroupByMode
  }
  if (raw && GROUP_BY_MODES.has(raw as GroupByMode)) return raw as GroupByMode
  return 'none'
}

function loadSortMode(): SortMode {
  const groupRaw = localStorage.getItem(GROUP_BY_STORAGE_KEY)
  const raw = localStorage.getItem(SORT_STORAGE_KEY)
  if (
    groupRaw === 'artist' &&
    (raw === 'artist_count' || raw === 'artist_count_desc')
  ) {
    localStorage.setItem(SORT_STORAGE_KEY, 'playlist')
    return 'playlist'
  }
  if (raw === 'artist' || raw === 'album') {
    localStorage.setItem(GROUP_BY_STORAGE_KEY, raw)
    localStorage.setItem(SORT_STORAGE_KEY, 'name')
    return 'name'
  }
  if (raw && SORT_MODES.has(raw as SortMode)) return raw as SortMode
  return 'playlist'
}

function sortOptionsForGroupBy(groupBy: GroupByMode): { mode: SortMode; label: string }[] {
  return SORT_OPTIONS.filter((opt) => {
    if (groupBy !== 'none' && FLAT_ONLY_SORT_MODES.has(opt.mode)) return false
    if (groupBy !== 'none' && ARTIST_COUNT_SORT_MODES.has(opt.mode)) return false
    return true
  })
}

function normalizeSortForGroupBy(groupBy: GroupByMode, mode: SortMode): SortMode {
  const allowed = new Set(sortOptionsForGroupBy(groupBy).map((o) => o.mode))
  if (allowed.has(mode)) return mode
  return 'playlist'
}

let viewMode: DetailViewMode = 'list'
let gridCellSize = loadGridCellSize()
let groupByMode: GroupByMode = loadGroupByMode()
let sortMode: SortMode = normalizeSortForGroupBy(groupByMode, loadSortMode())
let tagOverlayPrefs: TagOverlayPrefs = loadTagOverlayPrefs()
let audioFeaturesById: Map<string, AudioFeatures> | null = null
let audioFeaturesLoading = false
let audioFeaturesUnavailable = false
let currentPlaylistId: string | null = null
let highlightedDuplicateIds: Set<string> | null = null
let trackSearchQuery = ''
const PLAYLIST_FILTER_NONE = '__niche_not_in_any_playlist__'
let playlistMembershipFilter = ''
let selectedTrackIds = new Set<string>()
let selectionAnchorId: string | null = null

function loadToolbarCollapsed(): boolean {
  try {
    return localStorage.getItem(TOOLBAR_COLLAPSED_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

let detailToolbarCollapsed = loadToolbarCollapsed()

type DisplayRow = {
  track: SpotifyTrack
  playlistPosition: number
  addedAt?: string | null
  /** Set when grouping liked songs by playlist (one row per playlist membership). */
  playlistGroup?: PlaylistRef | null
}

let detailViewOpts: PlaylistDetailOpts = { getPlaylists: () => [] }
let playlistDetailRefreshing = false

/** Current detail view context for delegated replace clicks (survives re-renders). */
let detailReplaceCtx: {
  playlist: SpotifyPlaylist
  entries: PlaylistTrackEntry[]
  kind: PlaylistKind
  market: string
  canEdit: boolean
  onBack: () => void
  onTracksUpdated?: (entries: PlaylistTrackEntry[]) => void
} | null = null

let replaceClickBound = false
let addToPlaylistClickBound = false
let duplicateClickBound = false
let analyzeClickBound = false
let analyzeLikedClickBound = false
let selectionActionsBound = false
let selectionEscapeBound = false
let ownPlaylistTrackIndex: Map<string, PlaylistRef[]> | null = null
let ownPlaylistTrackIndexPromise: Promise<Map<string, PlaylistRef[]>> | null = null
let ownPlaylistTagsClickBound = false
let likedTrackIds: Set<string> | null = null
let likedTrackIdsPromise: Promise<Set<string>> | null = null
let likedHeartClickBound = false
const likedTogglePending = new Set<string>()
let detailRoot: HTMLElement | null = null
let likedHeartsPrefListenerBound = false

setCartTrackActionHandler(({ action, track, el, count }) => {
  if (!detailRoot?.contains(el)) return
  if (count != null && count > 1) {
    showDetailNotice(
      detailRoot,
      action === 'add'
        ? `Added ${count} tracks to cart.`
        : `Removed ${count} tracks from cart.`
    )
    return
  }
  if (action === 'add') {
    showDetailNotice(detailRoot, `Added “${track.name}” to cart.`)
  } else {
    showDetailNotice(detailRoot, `Removed “${track.name}” from cart.`)
  }
})

function resetSortState(playlistId: string): void {
  if (currentPlaylistId === playlistId) return
  currentPlaylistId = playlistId
  forceResetDetailData()
  trackSearchQuery = ''
}

function forceResetDetailData(): void {
  audioFeaturesById = null
  audioFeaturesLoading = false
  audioFeaturesUnavailable = false
  highlightedDuplicateIds = null
  ownPlaylistTrackIndex = null
  ownPlaylistTrackIndexPromise = null
  setLiveTagIndex(null)
  likedTrackIds = null
  likedTrackIdsPromise = null
  playlistMembershipFilter = ''
  selectedTrackIds = new Set()
  selectionAnchorId = null
}

function showOwnPlaylistTags(): boolean {
  return detailReplaceCtx?.kind === 'liked'
}

function isTrackSelected(trackId: string): boolean {
  return selectedTrackIds.has(trackId)
}

function clearTrackSelection(): void {
  selectedTrackIds = new Set()
  selectionAnchorId = null
}

function applySelectionForClick(
  trackId: string,
  rows: DisplayRow[],
  e: MouseEvent
): void {
  const toggle = e.metaKey || e.ctrlKey
  const shift = e.shiftKey
  if (toggle) {
    if (selectedTrackIds.has(trackId)) selectedTrackIds.delete(trackId)
    else selectedTrackIds.add(trackId)
    selectionAnchorId = trackId
    return
  }
  if (shift) {
    const idx = rows.findIndex((r) => r.track.id === trackId)
    if (idx < 0) return
    const anchorIdx = selectionAnchorId
      ? rows.findIndex((r) => r.track.id === selectionAnchorId)
      : -1
    const base = anchorIdx >= 0 ? anchorIdx : idx
    const from = Math.min(base, idx)
    const to = Math.max(base, idx)
    const next = new Set<string>()
    for (let i = from; i <= to; i++) next.add(rows[i].track.id)
    selectedTrackIds = next
    return
  }
  selectedTrackIds = new Set([trackId])
  selectionAnchorId = trackId
}

function selectedTracks(): SpotifyTrack[] {
  const ctx = detailReplaceCtx
  if (!ctx) return []
  const byId = new Map(ctx.entries.map((en) => [en.track.id, en.track]))
  const tracks: SpotifyTrack[] = []
  for (const id of selectedTrackIds) {
    const track = byId.get(id)
    if (track) tracks.push(track)
  }
  return tracks
}

function syncSelectionClasses(root: HTMLElement): void {
  root
    .querySelectorAll<HTMLElement>('.track-row[data-track-id]')
    .forEach((el) => {
      el.classList.toggle(
        'track-row-selected',
        isTrackSelected(el.dataset.trackId ?? '')
      )
    })
  root
    .querySelectorAll<HTMLElement>('.album-cell[data-track-id]')
    .forEach((el) => {
      el.classList.toggle(
        'album-cell-selected',
        isTrackSelected(el.dataset.trackId ?? '')
      )
    })
}

function selectionBarHtml(): string {
  const count = selectedTrackIds.size
  return `
    <div class="detail-selection-bar" role="status" aria-live="polite">
      <span class="detail-selection-count">${count} selected</span>
      <button type="button" class="btn-selection-action" data-selection-action="cart">Add to cart</button>
      <button type="button" class="btn-selection-action" data-selection-action="playlist">Add to playlist</button>
      <button type="button" class="btn-selection-clear" data-selection-action="clear">Clear</button>
    </div>
  `
}

function syncSelectionBar(root: HTMLElement): void {
  const host = root.querySelector<HTMLElement>('.detail-selection-bar-host')
  if (!host) return
  host.innerHTML = selectedTrackIds.size ? selectionBarHtml() : ''
}

function refreshSelectionUi(root: HTMLElement): void {
  syncSelectionClasses(root)
  syncSelectionBar(root)
}

function bindSelectionActions(root: HTMLElement): void {
  if (selectionActionsBound) return
  selectionActionsBound = true

  root.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(
      '[data-selection-action]'
    )
    if (!btn) return
    e.preventDefault()
    e.stopPropagation()

    const action = btn.dataset.selectionAction
    if (action === 'clear') {
      clearTrackSelection()
      refreshSelectionUi(root)
      return
    }

    const tracks = selectedTracks()
    if (!tracks.length) return

    if (action === 'cart') {
      let added = 0
      for (const track of tracks) {
        if (addToCart(track)) added += 1
      }
      showDetailNotice(
        root,
        added
          ? `Added ${added} track${added === 1 ? '' : 's'} to cart.`
          : 'Selected tracks are already in the cart.'
      )
    } else if (action === 'playlist') {
      openAddTracksToPlaylistModal(tracks, {
        onSuccess: (playlistName) => {
          showDetailNotice(
            root,
            `Added ${tracks.length} track${tracks.length === 1 ? '' : 's'} to “${playlistName}”.`
          )
        },
      })
    }
  })
}

function bindSelectionEscape(root: HTMLElement): void {
  if (selectionEscapeBound) return
  selectionEscapeBound = true
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    if (!selectedTrackIds.size) return
    clearTrackSelection()
    if (document.body.contains(root)) refreshSelectionUi(root)
  })
}

function bindListSelection(root: HTMLElement, rows: DisplayRow[]): void {
  root.querySelectorAll<HTMLElement>('.track-row[data-track-id]').forEach((row) => {
    const trackId = row.dataset.trackId
    if (!trackId) return
    row.addEventListener('click', (e) => {
      if (e.defaultPrevented) return
      const target = e.target as HTMLElement
      const modifier = e.shiftKey || e.ctrlKey || e.metaKey
      if (target.closest('button, input, select')) return
      const link = target.closest('a')
      if (link && !modifier) return
      if (link && modifier) e.preventDefault()
      applySelectionForClick(trackId, rows, e)
      refreshSelectionUi(root)
    })
  })
}

function visiblePlaylistTagRefs(trackId: string): PlaylistRef[] {
  if (!ownPlaylistTrackIndex) return []
  const refs = ownPlaylistTrackIndex.get(trackId)
  if (!refs?.length) return []
  const isArchived = detailViewOpts.isPlaylistArchived
  if (!isArchived) return refs
  return refs.filter((p) => !isArchived(p.id))
}

function playlistFilterOptions(): PlaylistRef[] {
  if (!ownPlaylistTrackIndex) return []
  const byId = new Map<string, PlaylistRef>()
  const isArchived = detailViewOpts.isPlaylistArchived
  for (const refs of ownPlaylistTrackIndex.values()) {
    for (const ref of refs) {
      if (isArchived?.(ref.id)) continue
      byId.set(ref.id, ref)
    }
  }
  return [...byId.values()].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  )
}

function matchesPlaylistFilter(trackId: string, row?: DisplayRow): boolean {
  if (!playlistMembershipFilter) return true
  if (groupByMode === 'playlist' && row) {
    if (playlistMembershipFilter === PLAYLIST_FILTER_NONE) {
      return row.playlistGroup == null
    }
    return row.playlistGroup?.id === playlistMembershipFilter
  }
  const refs = visiblePlaylistTagRefs(trackId)
  if (playlistMembershipFilter === PLAYLIST_FILTER_NONE) return refs.length === 0
  return refs.some((p) => p.id === playlistMembershipFilter)
}

function isPlaylistFilterActive(): boolean {
  return Boolean(playlistMembershipFilter)
}

function isTrackLiked(trackId: string): boolean | null {
  if (detailReplaceCtx?.kind === 'liked') return true
  if (!likedTrackIds) return null
  return likedTrackIds.has(trackId)
}

function likedHeartHtml(trackId: string): string {
  if (!isShowLikedHeartsEnabled()) return ''
  const liked = isTrackLiked(trackId)
  if (liked === null) {
    return `<button type="button" class="btn-track-liked track-liked-heart is-loading" data-track-id="${trackId}" draggable="false" disabled aria-label="Loading liked status">${iconHeartOutline(14)}</button>`
  }
  const label = liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'
  return `<button type="button" class="btn-track-liked track-liked-heart${liked ? ' is-liked' : ''}" data-track-id="${trackId}" draggable="false" title="${label}" aria-label="${label}" aria-pressed="${liked}">${liked ? iconHeart(14) : iconHeartOutline(14)}</button>`
}

function updateLikedHearts(root: ParentNode): void {
  root.querySelectorAll<HTMLButtonElement>('.btn-track-liked[data-track-id]').forEach((btn) => {
    const trackId = btn.dataset.trackId
    if (!trackId) return
    const liked = isTrackLiked(trackId)
    if (liked === null) {
      btn.disabled = true
      btn.classList.remove('is-liked')
      btn.classList.add('is-loading')
      btn.innerHTML = iconHeartOutline(14)
      btn.setAttribute('aria-label', 'Loading liked status')
      btn.removeAttribute('aria-pressed')
      return
    }
    btn.disabled = likedTogglePending.has(trackId)
    btn.classList.toggle('is-liked', liked)
    btn.classList.remove('is-loading')
    btn.innerHTML = liked ? iconHeart(14) : iconHeartOutline(14)
    btn.setAttribute('aria-pressed', String(liked))
    const label = liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'
    btn.title = label
    btn.setAttribute('aria-label', label)
  })
}

async function toggleTrackLiked(root: HTMLElement, trackId: string): Promise<void> {
  const ctx = detailReplaceCtx
  if (!ctx || !likedTrackIds || likedTogglePending.has(trackId)) return

  const entry = ctx.entries.find((en) => en.track.id === trackId)
  if (!entry) return

  const wasLiked = likedTrackIds.has(trackId)
  const userId = detailViewOpts.userId

  likedTogglePending.add(trackId)
  if (wasLiked) likedTrackIds.delete(trackId)
  else likedTrackIds.add(trackId)
  updateLikedHearts(root)

  try {
    if (wasLiked) await removeTracksFromLiked([trackId], userId)
    else await saveTracksToLiked([trackId], userId)

    if (ctx.kind === 'liked' && wasLiked) {
      const updated = ctx.entries
        .filter((en) => en.track.id !== trackId)
        .map((en, position) => ({ ...en, position }))
      setCachedEntries(LIKED_SONGS_PLAYLIST_ID, ctx.market, updated)
      if (userId) {
        void invalidateRemotePlaylistTracks(
          userId,
          LIKED_SONGS_PLAYLIST_ID,
          ctx.market
        )
      }
      detailReplaceCtx = { ...ctx, entries: updated }
      ctx.onTracksUpdated?.(updated)
      showDetailNotice(root, `Removed “${entry.track.name}” from Liked Songs.`)
      renderPlaylistDetail(
        root,
        ctx.playlist,
        updated,
        ctx.kind,
        ctx.market,
        ctx.onBack,
        ctx.onTracksUpdated
      )
      return
    }

    showDetailNotice(
      root,
      wasLiked
        ? `Removed “${entry.track.name}” from Liked Songs.`
        : `Added “${entry.track.name}” to Liked Songs.`
    )
    updateLikedHearts(root)
  } catch (err) {
    if (wasLiked) likedTrackIds.add(trackId)
    else likedTrackIds.delete(trackId)
    showDetailNotice(root, spotifyErrorMessage(err), true)
    updateLikedHearts(root)
  } finally {
    likedTogglePending.delete(trackId)
    updateLikedHearts(root)
  }
}

function ensureLikedHeartsPrefListener(): void {
  if (likedHeartsPrefListenerBound) return
  likedHeartsPrefListenerBound = true
  window.addEventListener(LIKED_HEARTS_PREF_EVENT, () => {
    const root = detailRoot
    const ctx = detailReplaceCtx
    if (!root || !ctx) return
    renderPlaylistDetail(
      root,
      ctx.playlist,
      ctx.entries,
      ctx.kind,
      ctx.market,
      ctx.onBack,
      ctx.onTracksUpdated
    )
  })
}

function ensureLikedTrackIds(
  root: HTMLElement,
  playlist: SpotifyPlaylist,
  entries: PlaylistTrackEntry[],
  kind: PlaylistKind,
  market: string,
  onBack: () => void,
  onTracksUpdated?: (entries: PlaylistTrackEntry[]) => void
): void {
  if (!isShowLikedHeartsEnabled()) return
  if (kind === 'liked') {
    likedTrackIds = new Set(entries.map((e) => e.track.id))
    return
  }
  if (likedTrackIds || likedTrackIdsPromise) return

  likedTrackIdsPromise = getLikedTrackIds(detailViewOpts.userId)
    .then((ids) => {
      likedTrackIds = ids
      likedTrackIdsPromise = null
      renderPlaylistDetail(root, playlist, entries, kind, market, onBack, onTracksUpdated)
      return ids
    })
    .catch((err) => {
      likedTrackIdsPromise = null
      showDetailNotice(root, spotifyErrorMessage(err), true)
      return new Set<string>()
    })
}

function ownPlaylistTagsHtml(trackId: string): string {
  if (
    !showOwnPlaylistTags() ||
    !ownPlaylistTrackIndex ||
    groupByMode === 'playlist'
  ) {
    return ''
  }
  const refs = visiblePlaylistTagRefs(trackId)
  if (!refs.length) {
    return `<span class="track-playlist-tags-empty">${escapeHtml(NOT_IN_ANY_PLAYLIST_LABEL)}</span>`
  }
  const label = refs.map((p) => p.name).join(', ')
  return `
    <div class="track-playlist-tags" aria-label="In playlists: ${escapeHtml(label)}">
      ${refs
        .map(
          (p) => `
        <button
          type="button"
          class="track-playlist-tag"
          data-open-playlist="${p.id}"
          title="Open ${escapeHtml(p.name)}"
        >${escapeHtml(p.name)}</button>
      `
        )
        .join('')}
    </div>
  `
}

function likedPlaylistTagsStatusHtml(): string {
  if (!showOwnPlaylistTags()) return ''
  if (ownPlaylistTrackIndex) {
    const playlistCount = playlistFilterOptions().length
    return `<p class="detail-playlist-tags-status detail-playlist-tags-ready">Showing which of your ${playlistCount} own playlist${playlistCount === 1 ? '' : 's'} each track is in. Click a tag to open that playlist.</p>`
  }
  if (ownPlaylistTrackIndexPromise) {
    return '<span class="detail-playlist-tags-status">Loading your playlists…</span>'
  }
  return ''
}

function ensureOwnPlaylistTrackIndex(
  root: HTMLElement,
  playlist: SpotifyPlaylist,
  entries: PlaylistTrackEntry[],
  kind: PlaylistKind,
  market: string,
  onBack: () => void,
  onTracksUpdated?: (entries: PlaylistTrackEntry[]) => void
): void {
  const load = detailViewOpts.loadOwnPlaylistTrackIndex
  if (!showOwnPlaylistTags() || !load || ownPlaylistTrackIndex || ownPlaylistTrackIndexPromise) {
    return
  }

  ownPlaylistTrackIndexPromise = load()
    .then((index) => {
      ownPlaylistTrackIndex = index
      setLiveTagIndex(index)
      ownPlaylistTrackIndexPromise = null
      renderPlaylistDetail(root, playlist, entries, kind, market, onBack, onTracksUpdated)
      return index
    })
    .catch((err) => {
      ownPlaylistTrackIndexPromise = null
      showDetailNotice(root, spotifyErrorMessage(err), true)
      return new Map<string, PlaylistRef[]>()
    })
}

function matchesTrackSearch(track: SpotifyTrack): boolean {
  const q = trackSearchQuery.trim().toLowerCase()
  if (!q) return true
  const artists = track.artists.map((a) => a.name).join(' ')
  const haystack = `${track.name} ${artists} ${track.album.name}`.toLowerCase()
  return haystack.includes(q)
}

function filterDisplayRows(rows: DisplayRow[]): DisplayRow[] {
  return rows.filter(
    (row) =>
      matchesTrackSearch(row.track) && matchesPlaylistFilter(row.track.id, row)
  )
}

async function loadAudioFeaturesIfNeeded(trackIds: string[]): Promise<string | null> {
  if (audioFeaturesById) return null
  try {
    audioFeaturesById = await getAudioFeatures(trackIds, detailViewOpts.userId)
    audioFeaturesUnavailable = false
    return null
  } catch (err) {
    audioFeaturesById = null
    audioFeaturesUnavailable = true
    return spotifyErrorMessage(err)
  }
}

function isDuplicateHighlight(trackId: string): boolean {
  return highlightedDuplicateIds?.has(trackId) ?? false
}

function primaryArtist(track: SpotifyTrack): string {
  return track.artists[0]?.name ?? ''
}

function groupKey(groupBy: GroupByMode, row: DisplayRow): string {
  if (groupBy === 'playlist') {
    return row.playlistGroup?.name ?? NOT_IN_ANY_PLAYLIST_LABEL
  }
  const track = row.track
  if (isArtistGroupBy(groupBy)) {
    return primaryArtist(track) || 'Unknown artist'
  }
  switch (groupBy) {
    case 'album':
      return track.album.name || 'Unknown album'
    case 'release_year':
      return releaseYear(track.album.release_date) ?? 'Unknown year'
    default:
      return ''
  }
}

function sortGroupLabel(groupBy: GroupByMode, row: DisplayRow): string | null {
  if (groupBy === 'none') return null
  return groupKey(groupBy, row) || null
}

function expandRowsForPlaylistGrouping(rows: DisplayRow[]): DisplayRow[] {
  const expanded: DisplayRow[] = []
  for (const row of rows) {
    const refs = visiblePlaylistTagRefs(row.track.id)
    if (!refs.length) {
      expanded.push({ ...row, playlistGroup: null })
      continue
    }
    for (const ref of refs) {
      expanded.push({ ...row, playlistGroup: ref })
    }
  }
  return expanded
}

function groupSeparatorHtml(label: string): string {
  return `<div class="track-group-separator" role="separator">${escapeHtml(label)}</div>`
}

function releaseYear(releaseDate: string | undefined): string | null {
  if (!releaseDate) return null
  const year = releaseDate.split('-')[0]
  return year || null
}

function releaseDateMs(track: SpotifyTrack): number {
  const raw = track.album.release_date
  if (!raw) return 0
  const parts = raw.split('-').map((p) => Number(p))
  const year = parts[0] ?? 0
  const month = (parts[1] ?? 1) - 1
  const day = parts[2] ?? 1
  return Date.UTC(year, month, day)
}

function addedAtMs(addedAt: string | null | undefined): number {
  if (!addedAt) return 0
  const ms = Date.parse(addedAt)
  return Number.isNaN(ms) ? 0 : ms
}

function formatAddedAt(addedAt: string | null | undefined): string {
  if (!addedAt) return ''
  const d = new Date(addedAt)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base' })
}

function artistTrackCounts(rows: DisplayRow[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const { track } of rows) {
    const artist = primaryArtist(track) || 'Unknown artist'
    counts.set(artist, (counts.get(artist) ?? 0) + 1)
  }
  return counts
}

function compareByArtistCount(
  a: DisplayRow,
  b: DisplayRow,
  counts: Map<string, number>,
  descending: boolean
): number {
  const artistA = primaryArtist(a.track) || 'Unknown artist'
  const artistB = primaryArtist(b.track) || 'Unknown artist'
  const countA = counts.get(artistA) ?? 0
  const countB = counts.get(artistB) ?? 0
  if (countA !== countB) {
    return descending ? countB - countA : countA - countB
  }
  const byArtist = compareText(artistA, artistB)
  if (byArtist !== 0) return byArtist
  return compareText(a.track.name, b.track.name)
}

function featureValue(
  track: SpotifyTrack,
  features: Map<string, AudioFeatures> | null,
  key: keyof Pick<AudioFeatures, 'tempo' | 'valence' | 'danceability' | 'acousticness'>
): number {
  return features?.get(track.id)?.[key] ?? -1
}

function compareRows(
  a: DisplayRow,
  b: DisplayRow,
  mode: SortMode,
  features: Map<string, AudioFeatures> | null,
  artistCounts: Map<string, number> | null
): number {
  const ta = a.track
  const tb = b.track
  switch (mode) {
    case 'playlist':
      return a.playlistPosition - b.playlistPosition
    case 'name':
      return compareText(ta.name, tb.name)
    case 'artist': {
      const cmp = compareText(primaryArtist(ta), primaryArtist(tb))
      return cmp !== 0 ? cmp : compareText(ta.name, tb.name)
    }
    case 'artist_count':
      return compareByArtistCount(a, b, artistCounts!, false)
    case 'artist_count_desc':
      return compareByArtistCount(a, b, artistCounts!, true)
    case 'album': {
      const cmp = compareText(ta.album.name, tb.album.name)
      return cmp !== 0 ? cmp : compareText(ta.name, tb.name)
    }
    case 'popularity':
      return (ta.popularity ?? 0) - (tb.popularity ?? 0)
    case 'popularity_desc':
      return (tb.popularity ?? 0) - (ta.popularity ?? 0)
    case 'release_date':
      return releaseDateMs(ta) - releaseDateMs(tb)
    case 'release_date_desc':
      return releaseDateMs(tb) - releaseDateMs(ta)
    case 'tempo':
      return featureValue(ta, features, 'tempo') - featureValue(tb, features, 'tempo')
    case 'valence':
      return featureValue(tb, features, 'valence') - featureValue(ta, features, 'valence')
    case 'danceability':
      return (
        featureValue(tb, features, 'danceability') -
        featureValue(ta, features, 'danceability')
      )
    case 'duration':
      return ta.duration_ms - tb.duration_ms
    case 'added_at':
      return addedAtMs(a.addedAt) - addedAtMs(b.addedAt)
    case 'added_at_desc':
      return addedAtMs(b.addedAt) - addedAtMs(a.addedAt)
    case 'acousticness':
      return (
        featureValue(tb, features, 'acousticness') -
        featureValue(ta, features, 'acousticness')
      )
    default:
      return 0
  }
}

function compareGroups(
  a: DisplayRow,
  b: DisplayRow,
  groupBy: GroupByMode,
  artistCounts: Map<string, number> | null
): number {
  const keyA = groupKey(groupBy, a)
  const keyB = groupKey(groupBy, b)

  if (groupBy === 'playlist') {
    if (keyA === NOT_IN_ANY_PLAYLIST_LABEL && keyB !== NOT_IN_ANY_PLAYLIST_LABEL) {
      return 1
    }
    if (keyB === NOT_IN_ANY_PLAYLIST_LABEL && keyA !== NOT_IN_ANY_PLAYLIST_LABEL) {
      return -1
    }
    return compareText(keyA, keyB)
  }

  if (isArtistGroupBy(groupBy) && artistCounts) {
    const countA = artistCounts.get(keyA) ?? 0
    const countB = artistCounts.get(keyB) ?? 0
    if (groupBy === 'artist_count' && countA !== countB) {
      return countA - countB
    }
    if (groupBy === 'artist_count_desc' && countA !== countB) {
      return countB - countA
    }
    const byArtist = compareText(keyA, keyB)
    if (byArtist !== 0) return byArtist
    return 0
  }

  if (groupBy === 'release_year') {
    const yearA = keyA === 'Unknown year' ? -1 : Number(keyA)
    const yearB = keyB === 'Unknown year' ? -1 : Number(keyB)
    if (yearA !== yearB) return yearB - yearA
    return 0
  }

  return compareText(keyA, keyB)
}

function sortPlaylistRows(
  rows: DisplayRow[],
  groupBy: GroupByMode,
  mode: SortMode,
  features: Map<string, AudioFeatures> | null
): DisplayRow[] {
  if (groupBy === 'none' && mode === 'playlist') return rows

  const artistCounts =
    isArtistGroupBy(groupBy) || ARTIST_COUNT_SORT_MODES.has(mode)
      ? artistTrackCounts(rows)
      : null

  const sorted = [...rows]
  sorted.sort((a, b) => {
    if (groupBy !== 'none') {
      const groupCmp = compareGroups(a, b, groupBy, artistCounts)
      if (groupCmp !== 0) return groupCmp
    } else if (ARTIST_COUNT_SORT_MODES.has(mode)) {
      return compareRows(a, b, mode, features, artistCounts)
    }
    return compareRows(a, b, mode, features, artistCounts)
  })
  return sorted
}

function escapeHtml(text: string): string {
  const el = document.createElement('div')
  el.textContent = text
  return el.innerHTML
}

function formatDuration(ms: number): string {
  const min = Math.floor(ms / 60_000)
  const sec = Math.floor((ms % 60_000) / 1000)
  return `${min}:${sec.toString().padStart(2, '0')}`
}

function formatKind(kind: PlaylistKind): string {
  switch (kind) {
    case 'yours':
      return 'Yours'
    case 'collaborative':
      return 'Collaborative'
    case 'followed':
      return 'Followed'
    case 'liked':
      return 'Liked Songs'
    case 'album':
      return 'Album'
  }
}

function popularityBadgeInner(track: SpotifyTrack): string {
  const pop = track.popularity
  if (pop == null) return ''
  return `<span class="track-popularity-badge" aria-label="Popularity ${pop}">${pop}</span>`
}

function releaseDateBadgeInner(track: SpotifyTrack): string {
  const year = releaseYear(track.album.release_date)
  if (!year) return ''
  return `<span class="track-release-year-badge" aria-label="Release year ${year}">${year}</span>`
}

function addedAtBadgeInner(row: DisplayRow): string {
  const label = formatAddedAt(row.addedAt)
  if (!label) return ''
  return `<span class="track-added-at-badge" aria-label="Added ${escapeHtml(label)}">${escapeHtml(label)}</span>`
}

function artBadgesHtml(track: SpotifyTrack, row: DisplayRow): string {
  const parts: string[] = []
  if (tagOverlayPrefs.popularity) {
    const html = popularityBadgeInner(track)
    if (html) parts.push(html)
  }
  if (tagOverlayPrefs.releaseDate) {
    const html = releaseDateBadgeInner(track)
    if (html) parts.push(html)
  }
  if (tagOverlayPrefs.addedAt) {
    const html = addedAtBadgeInner(row)
    if (html) parts.push(html)
  }
  if (!parts.length) return ''
  return `<div class="track-art-badges">${parts.join('')}</div>`
}

function trackRowBadgesHtml(track: SpotifyTrack, row: DisplayRow): string {
  const parts: string[] = []
  if (tagOverlayPrefs.popularity && track.popularity != null) {
    parts.push(
      `<span class="track-row-badge track-row-badge--pop" aria-label="Popularity ${track.popularity}"><span class="track-row-badge-label">Pop</span>${track.popularity}</span>`
    )
  }
  if (tagOverlayPrefs.releaseDate) {
    const year = releaseYear(track.album.release_date)
    if (year) {
      parts.push(
        `<span class="track-row-badge track-row-badge--released" aria-label="Release year ${year}"><span class="track-row-badge-label">Released</span>${year}</span>`
      )
    }
  }
  if (tagOverlayPrefs.addedAt) {
    const label = formatAddedAt(row.addedAt)
    if (label) {
      parts.push(
        `<span class="track-row-badge track-row-badge--added" aria-label="Added ${escapeHtml(label)}"><span class="track-row-badge-label">Added</span>${escapeHtml(label)}</span>`
      )
    }
  }
  if (!parts.length) return ''
  return `<div class="track-row-badges">${parts.join('')}</div>`
}

function previewArtistsHtml(track: SpotifyTrack): string {
  const artists = track.artists.filter((a) => a.id)
  if (!artists.length) {
    return `<p class="preview-artists">${escapeHtml(
      track.artists.map((a) => a.name).join(', ')
    )}</p>`
  }

  const userId = detailViewOpts.userId
  return `
    <div class="preview-artists preview-artist-chips">
      ${artists
        .map((artist) => {
          const id = artist.id!
          const bookmarked = userId
            ? isBookmarked(userId, 'artist', id)
            : false
          return `<span class="artist-chip">
            <button type="button" class="artist-chip-name" data-artist-id="${escapeHtml(id)}" title="Open artist page">${escapeHtml(artist.name)}</button>
            ${
              userId
                ? `<button type="button" class="artist-chip-bookmark${bookmarked ? ' is-active' : ''}" data-artist-id="${escapeHtml(id)}" data-artist-name="${escapeHtml(artist.name)}" aria-pressed="${bookmarked}" title="${bookmarked ? 'Remove bookmark' : 'Bookmark artist'}">${bookmarked ? '★' : '☆'}</button>`
                : ''
            }
          </span>`
        })
        .join('')}
    </div>
  `
}

function addToCartButtonHtml(track: SpotifyTrack): string {
  const inCart = isInCart(track.id)
  return `
    <button
      type="button"
      class="btn-track-action btn-add-cart${inCart ? ' in-cart' : ''}"
      draggable="false"
      data-track-id="${track.id}"
      title="${inCart ? 'Remove from cart' : 'Add to cart'}"
      aria-label="${inCart ? 'Remove' : 'Add'} ${escapeHtml(track.name)} ${inCart ? 'from' : 'to'} cart"
      aria-pressed="${inCart}"
    >${inCart ? iconCheck(16) : iconPlus(16)}</button>
  `
}

function addToPlaylistButtonHtml(track: SpotifyTrack): string {
  return `
    <button
      type="button"
      class="btn-track-action btn-add-playlist"
      draggable="false"
      data-track-id="${track.id}"
      title="Add to playlist"
      aria-label="Add ${escapeHtml(track.name)} to playlist"
    >${iconPlaylistAdd(16)}</button>
  `
}

function replaceButtonHtml(
  track: SpotifyTrack,
  playlistPosition: number,
  canEdit: boolean
): string {
  const title = canEdit
    ? 'Search & replace with the most popular version'
    : 'Search for a more popular version and open in Spotify'
  return `
    <button
      type="button"
      class="btn-track-action btn-track-replace"
      draggable="false"
      data-track-id="${track.id}"
      data-playlist-position="${playlistPosition}"
      title="${title}"
      aria-label="${canEdit ? 'Search and replace' : 'Find popular version of'} ${escapeHtml(track.name)}"
    >${canEdit ? iconSwap(16) : iconSearch(16)}</button>
  `
}

function trackRow(row: DisplayRow, index: number, canEdit: boolean): string {
  const track = row.track
  const artists = track.artists.map((a) => a.name).join(', ')
  const art = renderImg({
    images: track.album.images,
    targetWidth: IMAGE_SIZES.track,
    width: 40,
    height: 40,
    alt: track.name,
    loading: index < 8 ? 'eager' : 'lazy',
    sizes: '40px',
  })

  const dupClass = isDuplicateHighlight(track.id) ? ' track-row-duplicate' : ''
  const inCart = isInCart(track.id)
  const inCartClass = inCart ? ' track-row-in-cart' : ''
  const selectedClass = isTrackSelected(track.id) ? ' track-row-selected' : ''

  return `
    <div
      class="track-row${dupClass}${inCartClass}${selectedClass}"
      data-track-id="${track.id}"
      draggable="true"
    >
      <span class="track-index">${index + 1}</span>
      <a class="track-open" href="${spotifyTrackOpenUrl(track)}" target="_blank" rel="noreferrer" draggable="false">
        <div class="track-art">
          ${art || `<span class="track-art-placeholder">♪</span>`}
        </div>
        <div class="track-info">
          <span class="track-name">${escapeHtml(track.name)}</span>
          <span class="track-artists">${escapeHtml(artists)} · ${escapeHtml(track.album.name)}</span>
          ${trackRowBadgesHtml(track, row)}
          ${ownPlaylistTagsHtml(track.id)}
        </div>
      </a>
      ${likedHeartHtml(track.id)}
      ${
        row.addedAt
          ? `<span class="track-added-at" title="Added ${escapeHtml(formatAddedAt(row.addedAt))}">${escapeHtml(formatAddedAt(row.addedAt))}</span>`
          : '<span class="track-added-at track-added-at--empty" aria-hidden="true"></span>'
      }
      <div class="track-row-end">
        <div class="track-row-actions">
          ${addToPlaylistButtonHtml(track)}
          ${addToCartButtonHtml(track)}
          ${replaceButtonHtml(track, row.playlistPosition, canEdit)}
        </div>
        <span class="track-duration">${formatDuration(track.duration_ms)}</span>
      </div>
    </div>
  `
}

function albumCell(row: DisplayRow, index: number): string {
  const track = row.track
  const cellPx = gridCellSize
  const art = renderImg({
    images: track.album.images,
    targetWidth: IMAGE_SIZES.albumGrid,
    width: cellPx,
    height: cellPx,
    alt: track.name,
    loading: index < 24 ? 'eager' : 'lazy',
    sizes: `${cellPx}px`,
  })

  const dupClass = isDuplicateHighlight(track.id) ? ' album-cell-duplicate' : ''

  const inCart = isInCart(track.id)
  const inCartClass = inCart ? ' album-cell-in-cart' : ''

  const selectedClass = isTrackSelected(track.id) ? ' album-cell-selected' : ''

  return `
    <div
      class="album-cell${dupClass}${inCartClass}${selectedClass}"
      role="button"
      tabindex="0"
      data-track-index="${index}"
      data-track-id="${track.id}"
      draggable="true"
      aria-label="${escapeHtml(track.name)} by ${escapeHtml(track.artists.map((a) => a.name).join(', '))}"
    >
      ${art || `<span class="album-cell-placeholder">♪</span>`}
      ${artBadgesHtml(track, row)}
      ${likedHeartHtml(track.id)}
    </div>
  `
}

function previewPanel(
  track: SpotifyTrack | null,
  status: 'idle' | 'loading' | 'playing' | 'unavailable' | 'error' = 'idle',
  statusMessage?: string,
  canEdit = false,
  pinned = false,
  playlistPosition?: number
): string {
  if (!track) {
    return `
      <aside class="album-preview-panel album-preview-panel-empty">
        <p>Hover an album to preview</p>
      </aside>
    `
  }

  const year = releaseYear(track.album.release_date)
  const art = renderImg({
    images: track.album.images,
    targetWidth: IMAGE_SIZES.detailCover,
    width: 280,
    height: 280,
    alt: track.name,
    loading: 'eager',
    fetchPriority: 'high',
    sizes: '280px',
  })

  let statusText = pinned ? 'Selected' : 'Hover to preview'
  let statusClass = 'preview-status-muted'
  if (status === 'loading') {
    statusText = 'Loading preview…'
    statusClass = 'preview-status-loading'
  } else if (status === 'playing') {
    statusText = 'Playing preview…'
    statusClass = 'preview-status-playing'
  } else if (status === 'unavailable') {
    statusText = 'No preview available for this track'
    statusClass = 'preview-status-muted'
  } else if (status === 'error') {
    statusText = statusMessage ?? 'Could not play preview'
    statusClass = 'preview-status-error'
  }

  const visualizerHtml =
    status === 'playing' && isVisualizerEnabled()
      ? `<canvas class="preview-visualizer" aria-hidden="true"></canvas>`
      : ''

  const statusRowHtml = visualizerHtml
    ? `<div class="preview-status-row">
        <p class="preview-status ${statusClass}">${escapeHtml(statusText)}</p>
        ${visualizerHtml}
      </div>`
    : `<p class="preview-status ${statusClass}">${escapeHtml(statusText)}</p>`

  return `
    <aside class="album-preview-panel">
      <div class="preview-art-wrap">
        <div class="preview-art">
          ${art || `<span class="card-placeholder">♪</span>`}
        </div>
      </div>
      <div class="preview-meta">
        <h2 class="preview-track-name">${escapeHtml(track.name)}</h2>
        ${previewArtistsHtml(track)}
        <p class="preview-album">${escapeHtml(track.album.name)}${year ? ` · ${escapeHtml(year)}` : ''} · ${formatDuration(track.duration_ms)}</p>
        ${ownPlaylistTagsHtml(track.id)}
        ${statusRowHtml}
        ${
          track.popularity != null
            ? `<p class="preview-popularity">Popularity ${track.popularity}</p>`
            : ''
        }
        <div class="preview-actions">
          ${addToPlaylistButtonHtml(track)}
          ${addToCartButtonHtml(track)}
          ${
            playlistPosition != null
              ? replaceButtonHtml(track, playlistPosition, canEdit)
              : ''
          }
          <button
            type="button"
            class="btn-preview-find-library"
            title="Pick a playlist to check if the same song title appears there"
          >Check playlist</button>
          <a
            class="btn-open-spotify"
            href="${spotifyTrackOpenUrl(track)}"
            target="_blank"
            rel="noreferrer"
          >Open in Spotify</a>
        </div>
      </div>
    </aside>
  `
}

function duplicatesBannerHtml(): string {
  if (!highlightedDuplicateIds?.size) return ''
  const count = highlightedDuplicateIds.size
  return `
    <div class="dup-highlight-banner" role="status">
      Highlighting ${count} duplicate track${count === 1 ? '' : 's'}.
      <button type="button" class="dup-clear-btn" id="clear-duplicates-btn">Clear</button>
    </div>
  `
}

function tagTogglesHtml(): string {
  const toggles: { key: TagOverlayKey; label: string; title: string }[] = [
    {
      key: 'popularity',
      label: 'Pop',
      title: 'Show popularity score on artwork',
    },
    {
      key: 'releaseDate',
      label: 'Released',
      title: 'Show release date on artwork',
    },
    {
      key: 'addedAt',
      label: 'Added',
      title: 'Show date added to playlist on artwork',
    },
  ]

  return `
    <div class="detail-tag-toggles" role="group" aria-label="Artwork tags">
      ${toggles
        .map(
          (t) => `
        <button
          type="button"
          class="tag-toggle${tagOverlayPrefs[t.key] ? ' active' : ''}"
          data-tag-overlay="${t.key}"
          title="${escapeHtml(t.title)}"
          aria-pressed="${tagOverlayPrefs[t.key]}"
        >${escapeHtml(t.label)}</button>
      `
        )
        .join('')}
    </div>
  `
}

function gridSizeControlsHtml(): string {
  if (viewMode !== 'grid') return ''

  const atMin = gridCellSize <= GRID_SIZE_MIN
  const atMax = gridCellSize >= GRID_SIZE_MAX

  return `
    <div class="grid-size-control" aria-label="Grid size">
      <button
        type="button"
        class="grid-size-btn"
        id="grid-size-dec"
        aria-label="Decrease grid size"
        ${atMin ? 'disabled' : ''}
      >−</button>
      <span class="grid-size-label" aria-hidden="true">${gridCellSize}px</span>
      <button
        type="button"
        class="grid-size-btn"
        id="grid-size-inc"
        aria-label="Increase grid size"
        ${atMax ? 'disabled' : ''}
      >+</button>
    </div>
  `
}

function groupMenuHtml(kind: PlaylistKind): string {
  const options = groupByOptionsForView(kind)
  const activeLabel =
    options.find((o) => o.mode === groupByMode)?.label ?? 'No grouping'

  return `
    <div class="detail-sort detail-group-by" data-sort-open="false">
      <button
        type="button"
        class="detail-sort-trigger"
        id="group-trigger"
        aria-haspopup="listbox"
        aria-expanded="false"
      >
        <span class="detail-sort-label">${escapeHtml(activeLabel)}</span>
        <span class="detail-sort-chevron" aria-hidden="true">▾</span>
      </button>
      <div class="detail-sort-menu" role="listbox" aria-label="Group tracks" hidden>
        ${options
          .map(
            (opt) => `
          <button
            type="button"
            class="detail-sort-option ${opt.mode === groupByMode ? 'is-active' : ''}"
            role="option"
            aria-selected="${opt.mode === groupByMode}"
            data-group-by="${opt.mode}"
          >
            <span class="detail-sort-check" aria-hidden="true">${opt.mode === groupByMode ? '✓' : ''}</span>
            <span>${escapeHtml(opt.label)}</span>
          </button>
        `
          )
          .join('')}
      </div>
    </div>
  `
}

function sortMenuHtml(): string {
  const options = sortOptionsForGroupBy(groupByMode)
  const activeLabel = audioFeaturesLoading
    ? 'Loading audio data…'
    : (options.find((o) => o.mode === sortMode)?.label ?? 'Playlist order')
  const sortPrefix = groupByMode !== 'none' ? 'Then ' : ''

  return `
    <div class="detail-sort" data-sort-open="false">
      <button
        type="button"
        class="detail-sort-trigger"
        id="sort-trigger"
        aria-haspopup="listbox"
        aria-expanded="false"
        ${audioFeaturesLoading ? 'disabled' : ''}
      >
        <span class="detail-sort-label">${escapeHtml(sortPrefix + activeLabel)}</span>
        <span class="detail-sort-chevron" aria-hidden="true">▾</span>
      </button>
      <div class="detail-sort-menu" role="listbox" aria-label="Sort tracks" hidden>
        ${options.map(
          (opt) => `
          <button
            type="button"
            class="detail-sort-option ${opt.mode === sortMode ? 'is-active' : ''}"
            role="option"
            aria-selected="${opt.mode === sortMode}"
            data-sort="${opt.mode}"
          >
            <span class="detail-sort-check" aria-hidden="true">${opt.mode === sortMode ? '✓' : ''}</span>
            <span>${escapeHtml(opt.label)}</span>
          </button>
        `
        ).join('')}
      </div>
    </div>
  `
}

function listTracksHtml(rows: DisplayRow[], canEdit: boolean): string {
  let lastGroup: string | null = null
  const parts: string[] = []
  rows.forEach((row, i) => {
    const group = sortGroupLabel(groupByMode, row)
    if (group !== null && group !== lastGroup) {
      parts.push(groupSeparatorHtml(group))
      lastGroup = group
    }
    parts.push(trackRow(row, i, canEdit))
  })
  return `<div class="track-list">${parts.join('')}</div>`
}

let groupedGridSepObserver: ResizeObserver | null = null
let detailStickyObserver: IntersectionObserver | null = null
let detailStickyResizeObserver: ResizeObserver | null = null
let detailStickyGlassHost: HTMLElement | null = null

function syncGroupedGridSeparators(grid: HTMLElement): void {
  const entries = [...grid.querySelectorAll<HTMLElement>('.album-grid-entry')]
  entries.forEach((entry, i) => {
    const prev = entries[i - 1]
    const sameRow =
      prev != null && Math.abs(prev.offsetTop - entry.offsetTop) < 4
    entry.classList.toggle('has-sep-before', sameRow)
  })
}

function bindGroupedGridSeparators(root: HTMLElement): void {
  const grid = root.querySelector<HTMLElement>('.album-grid-grouped')
  if (!grid) return

  const sync = () => syncGroupedGridSeparators(grid)
  sync()
  requestAnimationFrame(sync)

  groupedGridSepObserver?.disconnect()
  groupedGridSepObserver = new ResizeObserver(() => sync())
  groupedGridSepObserver.observe(grid)
}

function groupedGridHtml(rows: DisplayRow[]): string {
  const entries: string[] = []
  let currentLabel: string | null = null
  let cells: string[] = []

  const flush = () => {
    if (currentLabel === null) return
    entries.push(`
      <div class="album-grid-entry">
        <span class="album-grid-label">${escapeHtml(currentLabel)}</span>
        <div class="album-grid-entry-cells">${cells.join('')}</div>
      </div>
    `)
    cells = []
  }

  rows.forEach((row, i) => {
    const label = sortGroupLabel(groupByMode, row)
    if (label !== currentLabel) {
      flush()
      currentLabel = label
    }
    cells.push(albumCell(row, i))
  })
  flush()

  return entries.join('')
}

function trackSearchHtml(): string {
  return `
    <div class="detail-track-search">
      <input
        type="search"
        id="detail-track-search"
        class="detail-track-search-input"
        placeholder="Search tracks…"
        value="${escapeHtml(trackSearchQuery)}"
        aria-label="Search tracks in this playlist"
      />
      ${playlistMembershipFilterHtml()}
    </div>
  `
}

function playlistMembershipFilterHtml(): string {
  if (!showOwnPlaylistTags() || !ownPlaylistTrackIndex) return ''
  const options = playlistFilterOptions()
  return `
    <select
      id="detail-playlist-filter"
      class="detail-playlist-filter-select"
      aria-label="Filter by playlist membership"
    >
      <option value=""${playlistMembershipFilter === '' ? ' selected' : ''}>All tracks</option>
      <option value="${PLAYLIST_FILTER_NONE}"${playlistMembershipFilter === PLAYLIST_FILTER_NONE ? ' selected' : ''}>${escapeHtml(NOT_IN_ANY_PLAYLIST_LABEL)}</option>
      ${options
        .map(
          (p) =>
            `<option value="${p.id}"${playlistMembershipFilter === p.id ? ' selected' : ''}>${escapeHtml(p.name)}</option>`
        )
        .join('')}
    </select>
  `
}

function trackSearchMetaHtml(visible: number, total: number): string {
  const q = trackSearchQuery.trim()
  const filtered = isPlaylistFilterActive() || Boolean(q)
  if (!filtered || visible === total) return ''
  const parts: string[] = []
  if (q) parts.push(`matching “${escapeHtml(q)}”`)
  if (isPlaylistFilterActive()) parts.push('matching playlist filter')
  return `<p class="detail-track-search-meta">${visible} of ${total} track${total === 1 ? '' : 's'} ${parts.join(' and ')}</p>`
}

function tracksSection(
  rows: DisplayRow[],
  activeIndex: number | null,
  canEdit: boolean,
  totalCount?: number
): string {
  const total = totalCount ?? rows.length
  if (!total) {
    return '<p class="empty">No tracks in this playlist.</p>'
  }
  if (!rows.length && trackSearchQuery.trim()) {
    return `<p class="empty">No tracks match “${escapeHtml(trackSearchQuery.trim())}”.</p>`
  }
  if (!rows.length && isPlaylistFilterActive()) {
    return '<p class="empty">No tracks match this playlist filter.</p>'
  }

  if (viewMode === 'list') {
    return listTracksHtml(rows, canEdit)
  }

  const activeRow = activeIndex != null ? rows[activeIndex] ?? null : null
  const grouped = groupByMode !== 'none'
  const gridBody = grouped
    ? groupedGridHtml(rows)
    : rows.map((row, i) => albumCell(row, i)).join('')

  return `
    <div class="album-grid-layout">
      <div
        class="album-grid${grouped ? ' album-grid-grouped' : ''}"
        role="list"
        style="--album-grid-min: ${gridCellSize}px"
      >
        ${gridBody}
      </div>
      <div class="album-preview-column">
        ${previewPanel(activeRow?.track ?? null, 'idle', undefined, canEdit, false, activeRow?.playlistPosition)}
      </div>
    </div>
  `
}

function bindListTrackDrag(root: HTMLElement, rows: DisplayRow[]): void {
  root.querySelectorAll<HTMLElement>('.track-row[data-track-id]').forEach((row) => {
    const trackId = row.dataset.trackId
    if (!trackId) return
    const track = rows.find((r) => r.track.id === trackId)?.track
    if (!track) return
    bindTrackDragSource(row, track, 'track-row-dragging')
  })
}

function bindGridPreview(
  root: HTMLElement,
  rows: DisplayRow[],
  canEdit: boolean
): void {
  let hoverToken = 0
  /** Clicked track stays in the panel until cleared or another track is selected. */
  let pinnedIndex: number | null = null
  let activeIndex: number | null = null
  let hoveredIndex: number | null = null
  let pendingPreviewIndex: number | null = null

  let lastPanelStatus: 'idle' | 'loading' | 'playing' | 'unavailable' | 'error' = 'idle'

  const syncVisualizer = (status: 'idle' | 'loading' | 'playing' | 'unavailable' | 'error'): void => {
    if (status !== 'playing' || !isVisualizerEnabled()) {
      stopPreviewVisualizer()
      return
    }
    const canvas = root.querySelector<HTMLCanvasElement>('.preview-visualizer')
    if (canvas) startPreviewVisualizer(canvas)
  }

  const updatePanel = (
    index: number | null,
    status: 'idle' | 'loading' | 'playing' | 'unavailable' | 'error' = 'idle',
    statusMessage?: string
  ): void => {
    const layout = root.querySelector('.album-grid-layout')
    if (!layout) return
    if (index != null) activeIndex = index
    lastPanelStatus = status
    const panel = layout.querySelector('.album-preview-panel')
    const pinned = index != null && index === pinnedIndex
    if (panel) {
      panel.outerHTML = previewPanel(
        index != null ? rows[index]?.track ?? null : null,
        status,
        statusMessage,
        canEdit,
        pinned,
        index != null ? rows[index]?.playlistPosition : undefined
      )
    }
    syncVisualizer(status)
    root.querySelectorAll<HTMLElement>('.album-cell').forEach((cell) => {
      const cellIndex = Number(cell.dataset.trackIndex)
      if (Number.isNaN(cellIndex)) return
      cell.classList.toggle(
        'album-cell-active',
        pinnedIndex != null ? cellIndex === pinnedIndex : cellIndex === index
      )
    })
  }

  const clearSelection = (): void => {
    pinnedIndex = null
    hoverToken += 1
    stopPreview()
    updatePanel(null)
  }

  const keepPreviewOnPin = (index: number): boolean => {
    const onThisTrack =
      hoveredIndex === index ||
      activeIndex === index ||
      pendingPreviewIndex === index
    if (!onThisTrack) return false
    return (
      isPreviewPlaying() ||
      pendingPreviewIndex === index ||
      lastPanelStatus === 'playing' ||
      lastPanelStatus === 'loading'
    )
  }

  const selectTrack = (index: number, pin: boolean): void => {
    if (pin) pinnedIndex = index
    if (pin && keepPreviewOnPin(index)) {
      const status = isPreviewPlaying()
        ? 'playing'
        : lastPanelStatus === 'idle'
          ? 'loading'
          : lastPanelStatus
      updatePanel(index, status)
      return
    }
    pendingPreviewIndex = index
    void (async () => {
      unlockPreviewAudio()
      const token = ++hoverToken
      const track = rows[index]?.track
      if (!track) return

      try {
        updatePanel(index, 'loading')
        stopPreview()

        const previewUrl = await resolvePreviewUrl(track.id, track.preview_url)

        if (token !== hoverToken) return

        if (!previewUrl) {
          updatePanel(index, 'unavailable')
          return
        }

        updatePanel(index, 'playing')
        const ok = await playPreview(previewUrl, {
          isCancelled: () => token !== hoverToken,
        })
        if (token !== hoverToken) {
          stopPreview()
          return
        }

        if (!ok) {
          updatePanel(index, 'error', getPreviewError() ?? 'Could not play preview')
        } else {
          syncVisualizer('playing')
        }
      } finally {
        if (pendingPreviewIndex === index) pendingPreviewIndex = null
      }
    })()
  }

  const onVizTuningChanged = (): void => {
    if (activeIndex == null || lastPanelStatus !== 'playing') return
    updatePanel(activeIndex, 'playing')
  }
  window.addEventListener('niche-viz-tuning-changed', onVizTuningChanged)

  root.querySelectorAll<HTMLElement>('.album-cell').forEach((cell) => {
    const index = Number(cell.dataset.trackIndex)
    if (Number.isNaN(index)) return
    const track = rows[index]?.track
    if (!track) return

    let suppressClick = false

    bindTrackDragSource(cell, track, 'album-cell-dragging')
    cell.addEventListener('dragend', () => {
      suppressClick = true
      window.setTimeout(() => {
        suppressClick = false
      }, 100)
    })

    cell.addEventListener('mouseenter', () => {
      if (pinnedIndex != null) return
      hoveredIndex = index
      selectTrack(index, false)
    })

    cell.addEventListener('mouseleave', (e) => {
      if (pinnedIndex != null) return
      if (hoveredIndex === index) hoveredIndex = null
      const related = e.relatedTarget
      if (related instanceof Node && cell.contains(related)) return
      if (related instanceof Element) {
        if (related.closest('.album-cell')) return
        if (related.closest('.album-preview-panel:not(.album-preview-panel-empty)')) return
      }
      hoverToken += 1
      stopPreview()
      updatePanel(null)
    })

    cell.addEventListener('click', (e) => {
      if (suppressClick) return
      e.stopPropagation()
      const toggle = e.metaKey || e.ctrlKey
      const shift = e.shiftKey
      if (!toggle && !shift) {
        if (pinnedIndex === index) {
          clearSelection()
          clearTrackSelection()
          refreshSelectionUi(root)
          return
        }
        selectTrack(index, true)
      }
      applySelectionForClick(track.id, rows, e)
      refreshSelectionUi(root)
    })

    cell.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      selectTrack(index, true)
      selectedTrackIds = new Set([track.id])
      selectionAnchorId = track.id
      refreshSelectionUi(root)
    })
  })

  const shell = root.querySelector('.detail-shell')
  const layout = root.querySelector('.album-grid-layout')
  const grid = root.querySelector('.album-grid')

  const onOutsidePreviewClick = (target: HTMLElement): void => {
    if (target.closest('.album-preview-panel:not(.album-preview-panel-empty)')) return
    if (target.closest('.album-cell')) return
    if (target.closest('button, a')) return
    clearSelection()
  }

  shell?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    if (target.closest('.btn-open-spotify')) {
      hoverToken += 1
      stopPreview()
      const index = pinnedIndex ?? activeIndex
      if (index != null) updatePanel(index, 'idle')
      return
    }
    if (target.closest('.btn-preview-find-library')) {
      e.preventDefault()
      e.stopPropagation()
      const ctx = detailReplaceCtx
      if (!ctx) return
      const index = pinnedIndex ?? activeIndex
      const track = index != null ? rows[index]?.track : null
      if (!track) return
      const userId = detailViewOpts.userId
      if (!userId) return
      void runFindInLibraryFlow({
        track,
        currentPlaylistId: ctx.playlist.id,
        playlists: detailViewOpts.getPlaylists(),
        market: ctx.market,
        userId,
        onOpenPlaylist: detailViewOpts.onOpenPlaylist,
      })
      return
    }
    onOutsidePreviewClick(target)
  })

  grid?.addEventListener('click', (e) => {
    onOutsidePreviewClick(e.target as HTMLElement)
  })

  layout?.addEventListener('mouseleave', (e) => {
    if (pinnedIndex != null) return
    const related = (e as MouseEvent).relatedTarget as Node | null
    if (layout!.contains(related)) return
    hoverToken += 1
    stopPreview()
    updatePanel(null)
  })
}

function setDetailMenuOpen(
  wrap: HTMLElement | null,
  trigger: HTMLButtonElement | null,
  open: boolean
): void {
  if (!wrap || !trigger) return
  const menu = wrap.querySelector<HTMLElement>('.detail-sort-menu')
  if (!menu) return
  wrap.dataset.sortOpen = open ? 'true' : 'false'
  trigger.setAttribute('aria-expanded', String(open))
  menu.hidden = !open
}

function closeDetailMenus(root: HTMLElement): void {
  setDetailMenuOpen(
    root.querySelector<HTMLElement>('.detail-group-by'),
    root.querySelector<HTMLButtonElement>('#group-trigger'),
    false
  )
  setDetailMenuOpen(
    root.querySelector<HTMLElement>('.detail-sort:not(.detail-group-by)'),
    root.querySelector<HTMLButtonElement>('#sort-trigger'),
    false
  )
}

function bindTrackSearch(
  root: HTMLElement,
  playlist: SpotifyPlaylist,
  entries: PlaylistTrackEntry[],
  kind: PlaylistKind,
  market: string,
  onBack: () => void,
  onTracksUpdated?: (entries: PlaylistTrackEntry[]) => void
): void {
  const input = root.querySelector<HTMLInputElement>('#detail-track-search')
  if (!input) return

  input.addEventListener('input', () => {
    const selStart = input.selectionStart
    const selEnd = input.selectionEnd
    trackSearchQuery = input.value
    renderPlaylistDetail(root, playlist, entries, kind, market, onBack, onTracksUpdated)
    const next = root.querySelector<HTMLInputElement>('#detail-track-search')
    if (!next) return
    next.focus()
    if (selStart != null && selEnd != null) {
      next.setSelectionRange(selStart, selEnd)
    }
  })
  input.addEventListener('keydown', (e) => e.stopPropagation())
}

function bindPlaylistMembershipFilter(
  root: HTMLElement,
  playlist: SpotifyPlaylist,
  entries: PlaylistTrackEntry[],
  kind: PlaylistKind,
  market: string,
  onBack: () => void,
  onTracksUpdated?: (entries: PlaylistTrackEntry[]) => void
): void {
  const select = root.querySelector<HTMLSelectElement>('#detail-playlist-filter')
  if (!select) return

  select.addEventListener('change', () => {
    playlistMembershipFilter = select.value
    renderPlaylistDetail(root, playlist, entries, kind, market, onBack, onTracksUpdated)
  })
}

function bindRefreshPlaylist(
  root: HTMLElement,
  playlist: SpotifyPlaylist,
  entries: PlaylistTrackEntry[],
  kind: PlaylistKind,
  market: string,
  onBack: () => void,
  onTracksUpdated?: (entries: PlaylistTrackEntry[]) => void
): void {
  const btn = root.querySelector<HTMLButtonElement>('#refresh-playlist-btn')
  if (!btn || !detailViewOpts.onRefresh) return

  btn.addEventListener('click', () => {
    void (async () => {
      if (playlistDetailRefreshing) return
      playlistDetailRefreshing = true
      renderPlaylistDetail(root, playlist, entries, kind, market, onBack, onTracksUpdated)

      try {
        forceResetDetailData()
        const { entries: fresh, playlist: updated } = await detailViewOpts.onRefresh!(
          playlist.id
        )
        const pl = updated ?? playlist
        onTracksUpdated?.(fresh)
        playlistDetailRefreshing = false
        renderPlaylistDetail(root, pl, fresh, kind, market, onBack, onTracksUpdated)
        showDetailNotice(root, 'Playlist refreshed.')
      } catch (err) {
        playlistDetailRefreshing = false
        renderPlaylistDetail(root, playlist, entries, kind, market, onBack, onTracksUpdated)
        showDetailNotice(root, spotifyErrorMessage(err), true)
      }
    })()
  })
}

function bindGridSizeControls(
  root: HTMLElement,
  playlist: SpotifyPlaylist,
  entries: PlaylistTrackEntry[],
  kind: PlaylistKind,
  market: string,
  onBack: () => void,
  onTracksUpdated?: (entries: PlaylistTrackEntry[]) => void
): void {
  const dec = root.querySelector<HTMLButtonElement>('#grid-size-dec')
  const inc = root.querySelector<HTMLButtonElement>('#grid-size-inc')
  if (!dec || !inc) return

  const apply = (delta: number) => {
    const next = Math.min(
      GRID_SIZE_MAX,
      Math.max(GRID_SIZE_MIN, gridCellSize + delta)
    )
    if (next === gridCellSize) return
    gridCellSize = next
    localStorage.setItem(GRID_SIZE_STORAGE_KEY, String(gridCellSize))
    renderPlaylistDetail(root, playlist, entries, kind, market, onBack, onTracksUpdated)
  }

  dec.addEventListener('click', () => apply(-GRID_SIZE_STEP))
  inc.addEventListener('click', () => apply(GRID_SIZE_STEP))
}

function bindTagToggles(
  root: HTMLElement,
  playlist: SpotifyPlaylist,
  entries: PlaylistTrackEntry[],
  kind: PlaylistKind,
  market: string,
  onBack: () => void,
  onTracksUpdated?: (entries: PlaylistTrackEntry[]) => void
): void {
  root.querySelectorAll<HTMLButtonElement>('[data-tag-overlay]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.tagOverlay as TagOverlayKey | undefined
      if (!key || !(key in tagOverlayPrefs)) return
      tagOverlayPrefs[key] = !tagOverlayPrefs[key]
      saveTagOverlayPrefs()
      renderPlaylistDetail(root, playlist, entries, kind, market, onBack, onTracksUpdated)
    })
  })
}

function setDetailToolbarCollapsed(
  root: HTMLElement,
  collapsed: boolean
): void {
  detailToolbarCollapsed = collapsed
  localStorage.setItem(TOOLBAR_COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0')
  const sticky = root.querySelector<HTMLElement>('.detail-tracks-sticky')
  sticky?.classList.toggle('is-collapsed', collapsed)
  if (collapsed) closeDetailMenus(root)
}

function syncDetailStickyHeight(sticky: HTMLElement, shell: HTMLElement | null): void {
  const h = `${sticky.offsetHeight}px`
  sticky.style.setProperty('--detail-sticky-h', h)
  shell?.style.setProperty('--detail-sticky-h', h)
}

function bindDetailToolbarCollapse(root: HTMLElement): void {
  const sticky = root.querySelector<HTMLElement>('.detail-tracks-sticky')
  const expandBtn = root.querySelector<HTMLButtonElement>('#detail-toolbar-expand-btn')
  const collapseBtn = root.querySelector<HTMLButtonElement>('#detail-toolbar-collapse-btn')
  if (!sticky) return

  expandBtn?.addEventListener('click', () => {
    setDetailToolbarCollapsed(root, false)
  })
  collapseBtn?.addEventListener('click', () => {
    setDetailToolbarCollapsed(root, true)
  })
}

function bindDetailStickyBar(root: HTMLElement): void {
  const sentinel = root.querySelector<HTMLElement>('.detail-sticky-sentinel')
  const sticky = root.querySelector<HTMLElement>('.detail-tracks-sticky')
  const shell = root.querySelector<HTMLElement>('.detail-shell')
  const scrollTopBtn = root.querySelector<HTMLButtonElement>('#detail-scroll-top-btn')
  if (!sentinel || !sticky) return

  scrollTopBtn?.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  })

  const setStuck = (stuck: boolean): void => {
    sticky.classList.toggle('is-stuck', stuck)
    shell?.classList.toggle('detail-toolbar-stuck', stuck)
    scrollTopBtn?.toggleAttribute('hidden', !stuck)

    if (stuck) {
      if (detailStickyGlassHost !== sticky) {
        mountBarGlass(sticky)
        detailStickyGlassHost = sticky
      }
      syncDetailStickyHeight(sticky, shell)
      detailStickyResizeObserver?.disconnect()
      detailStickyResizeObserver = new ResizeObserver(() => {
        syncDetailStickyHeight(sticky, shell)
      })
      detailStickyResizeObserver.observe(sticky)
    } else {
      detailStickyResizeObserver?.disconnect()
      detailStickyResizeObserver = null
      if (detailStickyGlassHost === sticky) {
        unmountBarGlass()
        detailStickyGlassHost = null
      }
      sticky.style.removeProperty('--detail-sticky-h')
      shell?.style.removeProperty('--detail-sticky-h')
    }
  }

  detailStickyObserver?.disconnect()
  detailStickyObserver = new IntersectionObserver(
    ([entry]) => {
      setStuck(!entry.isIntersecting)
    },
    { threshold: 0 }
  )
  detailStickyObserver.observe(sentinel)
}

function bindGroupMenu(
  root: HTMLElement,
  playlist: SpotifyPlaylist,
  entries: PlaylistTrackEntry[],
  kind: PlaylistKind,
  market: string,
  onBack: () => void,
  onTracksUpdated?: (entries: PlaylistTrackEntry[]) => void
): void {
  const wrap = root.querySelector<HTMLElement>('.detail-group-by')
  const trigger = root.querySelector<HTMLButtonElement>('#group-trigger')
  const menu = wrap?.querySelector<HTMLElement>('.detail-sort-menu')
  if (!wrap || !trigger || !menu) return

  const close = () => closeDetailMenus(root)

  trigger.addEventListener('click', (e) => {
    e.stopPropagation()
    const open = wrap.dataset.sortOpen !== 'true'
    closeDetailMenus(root)
    setDetailMenuOpen(wrap, trigger, open)
    if (open) {
      setTimeout(() => {
        document.addEventListener('click', close, { once: true })
      }, 0)
    }
  })

  menu.querySelectorAll<HTMLButtonElement>('[data-group-by]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.groupBy as GroupByMode | undefined
      if (!mode || mode === groupByMode) {
        close()
        return
      }
      groupByMode = mode
      sortMode = normalizeSortForGroupBy(groupByMode, sortMode)
      localStorage.setItem(GROUP_BY_STORAGE_KEY, groupByMode)
      localStorage.setItem(SORT_STORAGE_KEY, sortMode)
      close()
      renderPlaylistDetail(root, playlist, entries, kind, market, onBack, onTracksUpdated)
    })
  })
}

function bindSortMenu(
  root: HTMLElement,
  playlist: SpotifyPlaylist,
  entries: PlaylistTrackEntry[],
  kind: PlaylistKind,
  market: string,
  onBack: () => void,
  onTracksUpdated?: (entries: PlaylistTrackEntry[]) => void
): void {
  const wrap = root.querySelector<HTMLElement>('.detail-sort:not(.detail-group-by)')
  const trigger = root.querySelector<HTMLButtonElement>('#sort-trigger')
  const menu = wrap?.querySelector<HTMLElement>('.detail-sort-menu')
  if (!wrap || !trigger || !menu) return

  const close = () => closeDetailMenus(root)

  trigger.addEventListener('click', (e) => {
    e.stopPropagation()
    const open = wrap.dataset.sortOpen !== 'true'
    closeDetailMenus(root)
    setDetailMenuOpen(wrap, trigger, open)
    if (open) {
      setTimeout(() => {
        document.addEventListener('click', close, { once: true })
      }, 0)
    }
  })

  menu.querySelectorAll<HTMLButtonElement>('[data-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.sort as SortMode | undefined
      if (!mode || mode === sortMode) {
        close()
        return
      }

      void (async () => {
        sortMode = mode
        localStorage.setItem(SORT_STORAGE_KEY, sortMode)
        enableTagOverlayForSort(mode)
        if (AUDIO_SORT_MODES.has(mode)) {
          audioFeaturesUnavailable = false
        }
        close()

        const trackIds = entries.map((e) => e.track.id)
        let loadError: string | null = null
        if (AUDIO_SORT_MODES.has(mode) && !audioFeaturesById) {
          audioFeaturesLoading = true
          renderPlaylistDetail(
            root,
            playlist,
            entries,
            kind,
            market,
            onBack,
            onTracksUpdated
          )
          loadError = await loadAudioFeaturesIfNeeded(trackIds)
          audioFeaturesLoading = false
        }

        renderPlaylistDetail(
          root,
          playlist,
          entries,
          kind,
          market,
          onBack,
          onTracksUpdated
        )
        if (loadError) {
          showDetailNotice(
            root,
            `Could not load audio data: ${loadError}`,
            true
          )
        }
      })()
    })
  })

  root.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') close()
    },
    { once: true }
  )
}

function showDetailNotice(root: HTMLElement, message: string, isError = false): void {
  let notice = root.querySelector<HTMLElement>('.detail-notice')
  if (!notice) {
    notice = document.createElement('div')
    notice.className = 'detail-notice'
    const wrap = root.querySelector('.detail-tracks-wrap')
    wrap?.prepend(notice)
  }
  notice.textContent = message
  notice.dataset.error = isError ? 'true' : 'false'
  notice.hidden = false
  window.setTimeout(() => {
    if (notice?.textContent === message) notice.hidden = true
  }, 6000)
}

let artistChipsBound = false

function bindArtistChips(root: HTMLElement): void {
  if (artistChipsBound) return
  artistChipsBound = true

  // Capture phase: the row/cell handlers below would otherwise also select the
  // track and restart its preview.
  root.addEventListener(
    'click',
    (e) => {
      const target = e.target as HTMLElement

      const openBtn = target.closest<HTMLButtonElement>('.artist-chip-name')
      if (openBtn) {
        e.preventDefault()
        e.stopPropagation()
        // Navigating away: don't leave a preview playing underneath.
        stopPreview()
        const artistId = openBtn.dataset.artistId
        if (artistId) detailViewOpts.onOpenArtist?.(artistId)
        return
      }

      const bookmarkBtn =
        target.closest<HTMLButtonElement>('.artist-chip-bookmark')
      if (!bookmarkBtn) return
      e.preventDefault()
      e.stopPropagation()

      const artistId = bookmarkBtn.dataset.artistId
      const userId = detailViewOpts.userId
      if (!artistId || !userId) return

      void toggleBookmark(userId, 'artist', artistId, {
        name: bookmarkBtn.dataset.artistName ?? '',
      }).then((result) => {
        bookmarkBtn.classList.toggle('is-active', result.bookmarked)
        bookmarkBtn.textContent = result.bookmarked ? '★' : '☆'
        bookmarkBtn.setAttribute('aria-pressed', String(result.bookmarked))
      })
    },
    true
  )
}

function bindAnalyzePlaylist(root: HTMLElement): void {
  if (analyzeClickBound) return
  analyzeClickBound = true

  root.addEventListener('click', (e) => {
    const ctx = detailReplaceCtx
    if (!ctx) return

    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(
      '#analyze-playlist-btn'
    )
    if (!btn) return
    e.preventDefault()

    runPlaylistAnalyzeFlow({
      playlistName: ctx.playlist.name,
      entries: ctx.entries,
      onError: (msg) => showDetailNotice(root, msg, true),
    })
  })
}

function bindAnalyzeLikedSongs(root: HTMLElement): void {
  if (analyzeLikedClickBound) return
  analyzeLikedClickBound = true

  root.addEventListener('click', (e) => {
    const ctx = detailReplaceCtx
    if (!ctx || ctx.kind !== 'liked') return

    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(
      '#analyze-liked-songs-btn'
    )
    if (!btn) return
    e.preventDefault()

    const open = detailViewOpts.onAnalyzeLikedSongs
    if (!open) {
      showDetailNotice(root, 'Playlist analysis is unavailable.', true)
      return
    }
    open()
  })
}

function bindDetectDuplicates(root: HTMLElement): void {
  if (duplicateClickBound) return
  duplicateClickBound = true

  root.addEventListener('click', (e) => {
    const ctx = detailReplaceCtx
    if (!ctx) return

    const clearBtn = (e.target as HTMLElement).closest('#clear-duplicates-btn')
    if (clearBtn) {
      e.preventDefault()
      highlightedDuplicateIds = null
      renderPlaylistDetail(
        root,
        ctx.playlist,
        ctx.entries,
        ctx.kind,
        ctx.market,
        ctx.onBack,
        ctx.onTracksUpdated
      )
      return
    }

    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(
      '#detect-duplicates-btn'
    )
    if (!btn) return
    e.preventDefault()

    runDuplicateDetectFlow({
      playlistId: ctx.playlist.id,
      market: ctx.market,
      canEdit: ctx.canEdit,
      entries: ctx.entries,
      onFound: (groups, ids) => {
        highlightedDuplicateIds = ids
        renderPlaylistDetail(
          root,
          ctx.playlist,
          ctx.entries,
          ctx.kind,
          ctx.market,
          ctx.onBack,
          ctx.onTracksUpdated
        )
        showDetailNotice(
          root,
          `Found ${groups.length} duplicate song${groups.length === 1 ? '' : 's'} (${ids.size} tracks).`
        )
      },
      onNone: () => {
        highlightedDuplicateIds = null
        renderPlaylistDetail(
          root,
          ctx.playlist,
          ctx.entries,
          ctx.kind,
          ctx.market,
          ctx.onBack,
          ctx.onTracksUpdated
        )
      },
      onRemoveUpdate: (updatedEntries, groups) => {
        setCachedEntries(ctx.playlist.id, ctx.market, updatedEntries)
        ctx.onTracksUpdated?.(updatedEntries)
        highlightedDuplicateIds = groups.length ? duplicateTrackIds(groups) : null
        renderPlaylistDetail(
          root,
          ctx.playlist,
          updatedEntries,
          ctx.kind,
          ctx.market,
          ctx.onBack,
          ctx.onTracksUpdated
        )
        showDetailNotice(root, `Removed track from “${ctx.playlist.name}”.`)
      },
      onError: (msg) => showDetailNotice(root, msg, true),
    })
  })
}

function bindLikedHeart(root: HTMLElement): void {
  if (likedHeartClickBound) return
  likedHeartClickBound = true

  const onHeartPointer = (e: Event): void => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(
      '.btn-track-liked[data-track-id]'
    )
    if (!btn || btn.disabled) return
    e.preventDefault()
    e.stopPropagation()
    if (e.type === 'mousedown' || e.type === 'pointerdown') return

    const trackId = btn.dataset.trackId
    if (!trackId || isTrackLiked(trackId) === null) return

    void toggleTrackLiked(root, trackId)
  }

  root.addEventListener('mousedown', onHeartPointer, true)
  root.addEventListener('pointerdown', onHeartPointer, true)
  root.addEventListener('click', onHeartPointer, true)
}

function bindAddToPlaylist(root: HTMLElement): void {
  if (addToPlaylistClickBound) return
  addToPlaylistClickBound = true

  root.addEventListener('click', (e) => {
    const ctx = detailReplaceCtx
    if (!ctx) return

    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(
      '.btn-add-playlist[data-track-id]'
    )
    if (!btn) return
    e.preventDefault()
    e.stopPropagation()

    const trackId = btn.dataset.trackId
    if (!trackId) return

    const entry = ctx.entries.find((en) => en.track.id === trackId)
    if (!entry) return

    openAddTracksToPlaylistModal([entry.track], {
      onSuccess: (playlistName) => {
        showDetailNotice(root, `Added “${entry.track.name}” to “${playlistName}”.`)
      },
    })
  })
}

function bindOwnPlaylistTags(root: HTMLElement): void {
  if (ownPlaylistTagsClickBound) return
  ownPlaylistTagsClickBound = true

  root.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(
      '.track-playlist-tag[data-open-playlist]'
    )
    if (!btn) return
    e.preventDefault()
    e.stopPropagation()
    const playlistId = btn.dataset.openPlaylist
    if (playlistId) detailViewOpts.onOpenPlaylist?.(playlistId)
  })
}

function bindTrackReplace(root: HTMLElement): void {
  if (replaceClickBound) return
  replaceClickBound = true

  root.addEventListener('click', (e) => {
    const ctx = detailReplaceCtx
    if (!ctx) return

    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(
      '.btn-track-replace[data-playlist-position][data-track-id]'
    )
    if (!btn) return
    e.preventDefault()
    e.stopPropagation()

    const trackId = btn.dataset.trackId
    const playlistPosition = Number(btn.dataset.playlistPosition)
    if (!trackId || Number.isNaN(playlistPosition)) {
      if (isPlaylistDebugEnabled()) {
        playlistDebugWarn('Replace clicked: missing trackId or playlistPosition', {
          trackId,
          playlistPosition: btn.dataset.playlistPosition,
          dataset: { ...btn.dataset },
        })
      }
      return
    }

    const entryIndex = ctx.entries.findIndex((e) => e.position === playlistPosition)
    const entry = ctx.entries[entryIndex]
    if (!entry || entry.track.id !== trackId) {
      playlistDebugWarn('Replace clicked: entry lookup failed', {
        playlistPosition,
        displayNumber: playlistPosition + 1,
        trackId,
        entryIndex,
        foundId: entry?.track.id ?? null,
        foundName: entry?.track.name ?? null,
        cachedEntryCount: ctx.entries.length,
      })
      return
    }

    playlistDebug('Replace clicked', {
      playlistId: ctx.playlist.id,
      playlistPosition,
      displayNumber: playlistPosition + 1,
      name: entry.track.name,
      trackId,
    })

    void runTrackReplaceFlow({
      playlistId: ctx.playlist.id,
      track: entry.track,
      playlistPosition,
      market: ctx.market,
      allowPlaylistReplace: ctx.canEdit,
      onSuccess: (candidate) => {
        const updated = [...ctx.entries]
        updated[entryIndex] = { ...entry, track: candidate }
        setCachedEntries(ctx.playlist.id, ctx.market, updated)
        ctx.onTracksUpdated?.(updated)
        showDetailNotice(root, `Replaced with “${candidate.name}” (pop ${candidate.popularity ?? '—'})`)
        renderPlaylistDetail(
          root,
          ctx.playlist,
          updated,
          ctx.kind,
          ctx.market,
          ctx.onBack,
          ctx.onTracksUpdated
        )
      },
      onError: (msg) => showDetailNotice(root, msg, true),
    })
  })
}

export function renderPlaylistDetail(
  root: HTMLElement,
  playlist: SpotifyPlaylist,
  entries: PlaylistTrackEntry[],
  kind: PlaylistKind,
  market: string,
  onBack: () => void,
  onTracksUpdated?: (entries: PlaylistTrackEntry[]) => void,
  opts?: PlaylistDetailOpts
): void {
  detailRoot = root
  onTagIndexPatched(() => {
    const ctx = detailReplaceCtx
    if (!detailRoot || ctx?.kind !== 'liked') return
    renderPlaylistDetail(
      detailRoot,
      ctx.playlist,
      ctx.entries,
      ctx.kind,
      ctx.market,
      ctx.onBack,
      ctx.onTracksUpdated
    )
  })
  ensureLikedHeartsPrefListener()
  if (opts) detailViewOpts = opts
  stopPreview()
  detailStickyObserver?.disconnect()
  detailStickyResizeObserver?.disconnect()
  if (detailStickyGlassHost) {
    unmountBarGlass()
    detailStickyGlassHost = null
  }
  resetSortState(playlist.id)

  if (kind !== 'liked' && groupByMode === 'playlist') {
    groupByMode = 'none'
    sortMode = normalizeSortForGroupBy(groupByMode, sortMode)
    localStorage.setItem(GROUP_BY_STORAGE_KEY, groupByMode)
    localStorage.setItem(SORT_STORAGE_KEY, sortMode)
  }

  const canEdit = kind !== 'followed' && kind !== 'liked' && kind !== 'album'
  detailReplaceCtx = {
    playlist,
    entries,
    kind,
    market,
    canEdit,
    onBack,
    onTracksUpdated,
  }
  const baseRows: DisplayRow[] = entries.map((e) => ({
    track: e.track,
    playlistPosition: e.position,
    addedAt: e.addedAt,
  }))
  const rowsForDisplay =
    groupByMode === 'playlist' && kind === 'liked'
      ? expandRowsForPlaylistGrouping(baseRows)
      : baseRows
  const sortedRows = sortPlaylistRows(
    rowsForDisplay,
    groupByMode,
    sortMode,
    audioFeaturesById
  )
  const displayRows = filterDisplayRows(sortedRows)
  const totalTrackCount = entries.length
  const listTrackCount = sortedRows.length

  const cover = renderImg({
    images: playlist.images,
    targetWidth: IMAGE_SIZES.detailCover,
    width: 180,
    height: 180,
    alt: playlist.name,
    loading: 'eager',
    fetchPriority: 'high',
    sizes: '(max-width: 600px) 140px, 180px',
  })
  const owner = playlist.owner?.display_name ?? playlist.owner?.id ?? 'Unknown'

  root.innerHTML = `
    <div class="shell detail-shell ${viewMode === 'grid' ? 'detail-shell-grid' : ''}">
      <button type="button" class="btn-back" id="back-btn">← Back to ${kind === 'album' ? 'albums' : 'playlists'}</button>

      <header class="detail-header">
        <div class="detail-cover">
          ${cover || `<span class="card-placeholder">♪</span>`}
        </div>
        <div class="detail-meta">
          <span class="badge badge-${kind}">${formatKind(kind)}</span>
          <h1>${escapeHtml(playlist.name)}</h1>
          <p class="detail-sub">
            ${escapeHtml(owner)} · ${totalTrackCount} track${totalTrackCount === 1 ? '' : 's'}
          </p>
          ${
            playlist.description
              ? `<p class="detail-desc">${escapeHtml(playlist.description)}</p>`
              : ''
          }
          <a
            class="btn-open-spotify"
            href="${playlist.external_urls.spotify}"
            target="_blank"
            rel="noreferrer"
          >Open in Spotify</a>
        </div>
      </header>

      <div class="detail-tracks-wrap">
        <div class="detail-sticky-sentinel" aria-hidden="true"></div>
        <div class="detail-tracks-sticky${detailToolbarCollapsed ? ' is-collapsed' : ''}">
          <button
            type="button"
            class="detail-toolbar-collapsed-btn"
            id="detail-toolbar-expand-btn"
            title="Show controls"
            aria-label="Show controls"
          >
            Controls
            <span class="detail-toolbar-expand-hint" aria-hidden="true">▾</span>
          </button>
          <div class="detail-tracks-toolbar">
            <button
              type="button"
              class="detail-toolbar-collapse-btn"
              id="detail-toolbar-collapse-btn"
              title="Hide controls"
              aria-label="Hide controls"
            >◂</button>
            <div class="detail-toolbar-body" id="detail-toolbar-body">
          <div class="detail-toolbar-leading">
            <button
              type="button"
              class="btn-scroll-top btn-icon"
              id="detail-scroll-top-btn"
              hidden
              title="Back to top"
              aria-label="Back to top"
            >${iconChevronUp(18)}</button>
            <div class="detail-view-toggle" role="tablist" aria-label="Track view mode">
              <button
                type="button"
                class="view-mode-btn btn-icon ${viewMode === 'list' ? 'active' : ''}"
                data-mode="list"
                role="tab"
                aria-selected="${viewMode === 'list'}"
                aria-label="List view"
                title="List view"
              >${iconList(18)}</button>
              <button
                type="button"
                class="view-mode-btn btn-icon ${viewMode === 'grid' ? 'active' : ''}"
                data-mode="grid"
                role="tab"
                aria-selected="${viewMode === 'grid'}"
                aria-label="Grid view"
                title="Grid view"
              >${iconGrid(18)}</button>
            </div>
            ${trackSearchHtml()}
          </div>
          <div class="detail-toolbar-actions">
            ${
              detailViewOpts.onRefresh
                ? `
            <button
              type="button"
              class="btn-refresh btn-icon"
              id="refresh-playlist-btn"
              ${playlistDetailRefreshing ? 'disabled' : ''}
              aria-busy="${playlistDetailRefreshing}"
              aria-label="${playlistDetailRefreshing ? 'Refreshing playlist' : 'Refresh playlist'}"
              title="Fetch latest tracks from Spotify"
            >${iconRefresh(18)}</button>
            `
                : ''
            }
            <button
              type="button"
              class="btn-detect-duplicates btn-icon pill-btn"
              id="detect-duplicates-btn"
              aria-label="Detect duplicates"
              title="Find remixes, deluxe, live, and remastered versions of the same song"
            >${iconDuplicates(18)}</button>
            <button
              type="button"
              class="btn-analyze-playlist btn-icon pill-btn"
              id="analyze-playlist-btn"
              aria-label="Analyze playlist"
              title="Analyze genres, niche rating, and top artists"
            >${iconChart(18)}</button>
            ${
              kind === 'liked'
                ? `
            <button
              type="button"
              class="btn-analyze-liked btn-icon pill-btn"
              id="analyze-liked-songs-btn"
              aria-label="Analyze liked songs"
              title="See which of your playlists each liked song is in"
            >${iconTag(18)}</button>
            `
                : ''
            }
            ${tagTogglesHtml()}
            ${gridSizeControlsHtml()}
            ${groupMenuHtml(kind)}
            ${sortMenuHtml()}
            ${previewSettingsControlsHtml()}
          </div>
            </div>
          </div>
        </div>
        <div class="detail-tracks-body">
        ${trackSearchMetaHtml(displayRows.length, listTrackCount)}
        ${likedPlaylistTagsStatusHtml()}
        ${duplicatesBannerHtml()}
        <div class="detail-selection-bar-host"></div>
        ${tracksSection(displayRows, null, canEdit, listTrackCount)}
        </div>
      </div>
    </div>
  `

  setCartTrackResolver((id) => entries.find((en) => en.track.id === id)?.track ?? null)
  setSelectedTracksResolver(() => selectedTracks())

  root.querySelector('#back-btn')!.addEventListener('click', () => {
    stopPreview()
    setCartTrackResolver(null)
    setSelectedTracksResolver(null)
    onBack()
  })

  root.querySelector('.detail-header .btn-open-spotify')?.addEventListener('click', () => {
    stopPreview()
  })

  root.querySelectorAll<HTMLButtonElement>('.view-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode as DetailViewMode
      if (mode === viewMode) return
      if (mode === 'grid') unlockPreviewAudio()
      viewMode = mode
      renderPlaylistDetail(root, playlist, entries, kind, market, onBack, onTracksUpdated)
    })
  })

  bindTrackSearch(root, playlist, entries, kind, market, onBack, onTracksUpdated)
  bindPlaylistMembershipFilter(
    root,
    playlist,
    entries,
    kind,
    market,
    onBack,
    onTracksUpdated
  )
  bindRefreshPlaylist(
    root,
    playlist,
    entries,
    kind,
    market,
    onBack,
    onTracksUpdated
  )
  bindDetailStickyBar(root)
  bindDetailToolbarCollapse(root)
  bindGroupMenu(root, playlist, entries, kind, market, onBack, onTracksUpdated)
  bindSortMenu(root, playlist, entries, kind, market, onBack, onTracksUpdated)
  bindTagToggles(root, playlist, entries, kind, market, onBack, onTracksUpdated)
  bindGridSizeControls(root, playlist, entries, kind, market, onBack, onTracksUpdated)
  bindDetectDuplicates(root)
  bindAnalyzePlaylist(root)
  bindAnalyzeLikedSongs(root)
  bindTrackReplace(root)
  bindLikedHeart(root)
  bindAddToPlaylist(root)
  bindOwnPlaylistTags(root)
  bindSelectionActions(root)
  bindSelectionEscape(root)
  updateCartButtons(root)
  updateLikedHearts(root)

  ensureOwnPlaylistTrackIndex(
    root,
    playlist,
    entries,
    kind,
    market,
    onBack,
    onTracksUpdated
  )
  ensureLikedTrackIds(
    root,
    playlist,
    entries,
    kind,
    market,
    onBack,
    onTracksUpdated
  )

  if (viewMode === 'grid' && displayRows.length) {
    if (groupByMode !== 'none') {
      bindGroupedGridSeparators(root)
    } else {
      groupedGridSepObserver?.disconnect()
      groupedGridSepObserver = null
    }
    bindGridPreview(root, displayRows, canEdit)
  } else {
    groupedGridSepObserver?.disconnect()
    groupedGridSepObserver = null
    if (viewMode === 'list' && displayRows.length) {
      bindListTrackDrag(root, displayRows)
      bindListSelection(root, displayRows)
    }
  }
  bindPreviewSettings(root)
  bindArtistChips(root)
  syncSelectionBar(root)

  const trackIds = entries.map((e) => e.track.id)
  if (
    AUDIO_SORT_MODES.has(sortMode) &&
    !audioFeaturesById &&
    !audioFeaturesLoading &&
    !audioFeaturesUnavailable
  ) {
    void (async () => {
      audioFeaturesLoading = true
      renderPlaylistDetail(
        root,
        playlist,
        entries,
        kind,
        market,
        onBack,
        onTracksUpdated
      )
      const loadError = await loadAudioFeaturesIfNeeded(trackIds)
      audioFeaturesLoading = false
      renderPlaylistDetail(
        root,
        playlist,
        entries,
        kind,
        market,
        onBack,
        onTracksUpdated
      )
      if (loadError) {
        showDetailNotice(
          root,
          `Could not load audio data: ${loadError}`,
          true
        )
      }
    })()
  }
}
