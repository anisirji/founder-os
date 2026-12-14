import type { Rect } from './types.js';

export const EDGE_MARGIN = 12;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Position for a menu-bar style mini window (Quick Check-in).
 * - With usable tray bounds: horizontally centred under the tray icon, just
 *   below the menu bar, clamped inside the work area.
 * - Without (Electron sometimes reports zeros, or no tray): top-right corner.
 */
export function positionNearTray(
  size: { width: number; height: number },
  workArea: Rect,
  trayBounds?: Rect | null,
): { x: number; y: number } {
  const minX = workArea.x + EDGE_MARGIN;
  const maxX = workArea.x + workArea.width - size.width - EDGE_MARGIN;
  const top = workArea.y + 6;
  const usable =
    trayBounds &&
    trayBounds.width > 0 &&
    trayBounds.height > 0 &&
    trayBounds.x + trayBounds.width / 2 >= workArea.x &&
    trayBounds.x + trayBounds.width / 2 <= workArea.x + workArea.width;
  if (usable) {
    const cx = trayBounds.x + trayBounds.width / 2;
    return { x: Math.round(clamp(cx - size.width / 2, minX, maxX)), y: Math.round(top) };
  }
  return { x: Math.round(maxX), y: Math.round(workArea.y + EDGE_MARGIN) };
}

/** Spotlight-style position: horizontally centred, about a fifth from the top. */
export function positionUpperCenter(
  size: { width: number; height: number },
  workArea: Rect,
): { x: number; y: number } {
  return {
    x: Math.round(workArea.x + (workArea.width - size.width) / 2),
    y: Math.round(workArea.y + Math.max(EDGE_MARGIN, workArea.height * 0.2)),
  };
}
