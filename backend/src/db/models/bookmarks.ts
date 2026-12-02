import { getPool } from '../client.js'

export const BOOKMARK_KINDS = [
  'artist',
  'album',
  'track',
  'listened_album',
] as const
export type BookmarkKind = (typeof BOOKMARK_KINDS)[number]

export interface Bookmark {
  kind: BookmarkKind
  itemId: string
  payload: Record<string, unknown>
  createdAt: Date
}

interface BookmarkRow {
  kind: string
  item_id: string
  payload: Record<string, unknown>
  created_at: Date
}

const BOOKMARK_COLUMNS = 'kind, item_id, payload, created_at'

function rowToBookmark(row: BookmarkRow): Bookmark {
  return {
    kind: row.kind as BookmarkKind,
    itemId: row.item_id,
    payload: row.payload ?? {},
    createdAt: row.created_at,
  }
}

export function isBookmarkKind(value: unknown): value is BookmarkKind {
  return (
    typeof value === 'string' &&
    (BOOKMARK_KINDS as readonly string[]).includes(value)
  )
}

export async function listBookmarks(userId: string): Promise<Bookmark[]> {
  const { rows } = await getPool().query<BookmarkRow>(
    `SELECT ${BOOKMARK_COLUMNS} FROM bookmarks WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  )
  return rows.map(rowToBookmark)
}

export async function upsertBookmark(
  userId: string,
  kind: BookmarkKind,
  itemId: string,
  payload: Record<string, unknown>
): Promise<Bookmark> {
  const { rows } = await getPool().query<BookmarkRow>(
    `INSERT INTO bookmarks (user_id, kind, item_id, payload)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, kind, item_id)
     DO UPDATE SET payload = EXCLUDED.payload
     RETURNING ${BOOKMARK_COLUMNS}`,
    [userId, kind, itemId, JSON.stringify(payload)]
  )
  return rowToBookmark(rows[0]!)
}

export async function deleteBookmark(
  userId: string,
  kind: BookmarkKind,
  itemId: string
): Promise<boolean> {
  const { rowCount } = await getPool().query(
    'DELETE FROM bookmarks WHERE user_id = $1 AND kind = $2 AND item_id = $3',
    [userId, kind, itemId]
  )
  return (rowCount ?? 0) > 0
}

export async function deleteUserBookmarks(userId: string): Promise<void> {
  await getPool().query('DELETE FROM bookmarks WHERE user_id = $1', [userId])
}
