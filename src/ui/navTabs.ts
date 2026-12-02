export type NavTabId =
  | 'home'
  | 'playlists'
  | 'albums'
  | 'top'
  | 'recent'
  | 'discover'
  | 'bookmarks'

const TABS: { id: NavTabId; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'albums', label: 'Albums' },
  { id: 'top', label: 'Top' },
  { id: 'recent', label: 'Recently played' },
  { id: 'discover', label: 'Discover Daily' },
  { id: 'bookmarks', label: 'Bookmarks' },
]

export function navTabsHtml(active: NavTabId): string {
  return `
    <div class="nav-tabs">
      ${TABS.map((tab) =>
        tab.id === active
          ? `<button type="button" class="nav-tab active" disabled>${tab.label}</button>`
          : `<button type="button" class="nav-tab" data-nav-tab="${tab.id}">${tab.label}</button>`
      ).join('')}
    </div>
  `
}

const boundRoots = new WeakSet<HTMLElement>()

/** Delegated once per container element; safe to call on every render. */
export function bindNavTabs(
  root: HTMLElement,
  onSelect: (tab: NavTabId) => void
): void {
  if (boundRoots.has(root)) return
  boundRoots.add(root)

  root.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>(
      '[data-nav-tab]'
    )
    if (!btn) return
    const tab = btn.dataset.navTab as NavTabId | undefined
    if (tab) onSelect(tab)
  })
}
