import {
  fetchBookmarks,
  removeBookmark,
  saveBookmark,
  type BookmarkKind,
} from '../api/bookmarks'

export interface Bookmark {
  kind: BookmarkKind
  itemId: string
  payload: Record<string, unknown>
  createdAt: string
}

/**
 * Local mirror + retry queue. The local copy is the source of truth for the
 * current session; anything the backend rejects stays queued and is retried on
 * the next successful sync instead of being lost.
 */
const STORAGE_PREFIX = 'niche_bookmarks_v1:'
const PENDING_PREFIX = 'niche_bookmarks_pending_v1:'

interface PendingOps {
  adds: Bookmark[]
  removes: { kind: BookmarkKind; itemId: string }[]
}

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`
}

function pendingKey(userId: string): string {
  return `${PENDING_PREFIX}${userId}`
}

function bookmarkKey(b: { kind: string; itemId: string }): string {
  return `${b.kind}:${b.itemId}`
}

function isBookmark(value: unknown): value is Bookmark {
  const b = value as Bookmark
  return (
    !!b &&
    (b.kind === 'artist' ||
      b.kind === 'album' ||
      b.kind === 'track' ||
      b.kind === 'listened_album') &&
    typeof b.itemId === 'string' &&
    typeof b.createdAt === 'string'
  )
}

export function loadBookmarks(userId: string): Bookmark[] {
  if (!userId) return []
  try {
    const raw = localStorage.getItem(storageKey(userId))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed)
      ? parsed.filter(isBookmark).map((b) => ({ ...b, payload: b.payload ?? {} }))
      : []
  } catch {
    return []
  }
}

function writeBookmarks(userId: string, bookmarks: Bookmark[]): void {
  if (!userId) return
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(bookmarks))
  } catch {
    /* bookmarks are small; a quota failure here is not worth evicting caches */
  }
}

function loadPending(userId: string): PendingOps {
  try {
    const raw = localStorage.getItem(pendingKey(userId))
    if (!raw) return { adds: [], removes: [] }
    const parsed = JSON.parse(raw) as Partial<PendingOps>
    return {
      adds: Array.isArray(parsed.adds) ? parsed.adds.filter(isBookmark) : [],
      removes: Array.isArray(parsed.removes) ? parsed.removes : [],
    }
  } catch {
    return { adds: [], removes: [] }
  }
}

function writePending(userId: string, ops: PendingOps): void {
  try {
    if (!ops.adds.length && !ops.removes.length) {
      localStorage.removeItem(pendingKey(userId))
      return
    }
    localStorage.setItem(pendingKey(userId), JSON.stringify(ops))
  } catch {
    /* ignore */
  }
}

export function isBookmarked(
  userId: string,
  kind: BookmarkKind,
  itemId: string
): boolean {
  return loadBookmarks(userId).some(
    (b) => b.kind === kind && b.itemId === itemId
  )
}

function mergeRemote(local: Bookmark[], remote: Bookmark[]): Bookmark[] {
  const map = new Map<string, Bookmark>()
  for (const b of local) map.set(bookmarkKey(b), b)
  for (const b of remote) map.set(bookmarkKey(b), b)
  return [...map.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** Replay queued writes. Each op is dropped only once the backend accepts it. */
export async function flushPendingBookmarks(userId: string): Promise<void> {
  const ops = loadPending(userId)
  if (!ops.adds.length && !ops.removes.length) return

  const remaining: PendingOps = { adds: [], removes: [] }

  for (const add of ops.adds) {
    const saved = await saveBookmark(userId, add.kind, add.itemId, add.payload)
    if (!saved) remaining.adds.push(add)
  }
  for (const remove of ops.removes) {
    const ok = await removeBookmark(userId, remove.kind, remove.itemId)
    if (!ok) remaining.removes.push(remove)
  }

  writePending(userId, remaining)
}

/** Merge the server's list over the local mirror, after replaying queued ops. */
export async function syncBookmarks(userId: string): Promise<Bookmark[]> {
  await flushPendingBookmarks(userId)
  const local = loadBookmarks(userId)
  const remote = await fetchBookmarks(userId)
  if (!remote) return local

  const merged = mergeRemote(local, remote)
  writeBookmarks(userId, merged)
  return merged
}

export async function toggleBookmark(
  userId: string,
  kind: BookmarkKind,
  itemId: string,
  payload: Record<string, unknown> = {}
): Promise<{ bookmarked: boolean; bookmarks: Bookmark[] }> {
  const current = loadBookmarks(userId)
  const pending = loadPending(userId)
  const exists = current.some((b) => b.kind === kind && b.itemId === itemId)

  if (exists) {
    const next = current.filter((b) => !(b.kind === kind && b.itemId === itemId))
    writeBookmarks(userId, next)
    writePending(userId, {
      adds: pending.adds.filter((b) => !(b.kind === kind && b.itemId === itemId)),
      removes: [...pending.removes, { kind, itemId }],
    })
    void flushPendingBookmarks(userId)
    return { bookmarked: false, bookmarks: next }
  }

  const bookmark: Bookmark = {
    kind,
    itemId,
    payload,
    createdAt: new Date().toISOString(),
  }
  const next = [bookmark, ...current]
  writeBookmarks(userId, next)
  writePending(userId, {
    adds: [...pending.adds, bookmark],
    removes: pending.removes.filter(
      (r) => !(r.kind === kind && r.itemId === itemId)
    ),
  })
  void flushPendingBookmarks(userId)
  return { bookmarked: true, bookmarks: next }
}
