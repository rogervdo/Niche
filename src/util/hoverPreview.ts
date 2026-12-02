import { resolvePreviewUrl } from '../spotify/preview'
import {
  playPreview,
  stopPreview,
  unlockPreviewAudio,
} from '../playlist/previewPlayer'

const HOVER_DELAY_MS = 180

/**
 * Hover-to-preview for list rows. Rows need `data-track-id` and may carry
 * `data-preview-url`. Returns a setter so an explicit Play click wins over the
 * hover handler (leaving a manually started preview playing).
 */
export function bindHoverPreview(
  root: HTMLElement,
  rowSelector: string
): (manualTrackId: string | null) => void {
  let timer: number | null = null
  let activeRow: HTMLElement | null = null
  let token = 0
  let manualTrackId: string | null = null

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const onOver = (event: MouseEvent): void => {
    const row = (event.target as HTMLElement).closest<HTMLElement>(rowSelector)
    if (!row || row === activeRow) return
    const trackId = row.dataset.trackId
    if (!trackId) return
    if (manualTrackId && trackId === manualTrackId) return

    clearTimer()
    activeRow = row
    const myToken = ++token
    timer = window.setTimeout(() => {
      timer = null
      void (async () => {
        const url = await resolvePreviewUrl(
          trackId,
          row.dataset.previewUrl || null
        )
        if (myToken !== token || !url) return
        unlockPreviewAudio()
        await playPreview(url, { isCancelled: () => myToken !== token })
      })()
    }, HOVER_DELAY_MS)
  }

  const onOut = (event: MouseEvent): void => {
    const row = (event.target as HTMLElement).closest<HTMLElement>(rowSelector)
    if (!row) return
    const next = event.relatedTarget as Node | null
    if (next && row.contains(next)) return
    if (row !== activeRow) return

    clearTimer()
    activeRow = null
    const trackId = row.dataset.trackId
    if (manualTrackId && trackId === manualTrackId) return
    token++
    stopPreview()
  }

  root.addEventListener('mouseover', onOver)
  root.addEventListener('mouseout', onOut)

  return (trackId: string | null): void => {
    manualTrackId = trackId
  }
}
