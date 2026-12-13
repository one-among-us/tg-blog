export interface TouchTap {
  at: number
  x: number
  y: number
}

// A second tap within this window and this radius of the first one is a double tap.
// 320 ms keeps deliberate double taps comfortable while rejecting two unrelated taps.
export const DOUBLE_TAP_WINDOW_MS = 320
export const DOUBLE_TAP_SLOP_PX = 36

// Movement beyond this during a single press means a drag/scroll, never a tap.
export const TAP_SLOP_PX = 8

export function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

export function isDoubleTap(previous: TouchTap | null, current: TouchTap): boolean {
  if (!previous) return false
  const elapsed = current.at - previous.at
  if (elapsed < 0 || elapsed > DOUBLE_TAP_WINDOW_MS) return false
  return Math.hypot(current.x - previous.x, current.y - previous.y) <= DOUBLE_TAP_SLOP_PX
}

/**
 * A touch double tap selects a word on iOS and opens its edit menu, which would then sit on
 * top of the reaction picker the same gesture opened. The gesture we honor is the double tap,
 * so drop that incidental selection immediately and again after WebKit commits it at lift
 * (which happens after the picker opened on the second press).
 */
const SELECTION_CLEAR_DELAYS_MS = [60, 300]

export function clearIncidentalSelection(): void {
  if (typeof window === 'undefined') return
  const clear = () => window.getSelection()?.removeAllRanges()
  clear()
  for (const delay of SELECTION_CLEAR_DELAYS_MS) setTimeout(clear, delay)
}
