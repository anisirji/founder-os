/**
 * Bar mark per the dataviz spec: ≤24px thick, 4px rounded data-end, square at the baseline, and a 2px
 * surface gap between touching stacked segments (made by insetting, never by a stroke).
 */

export const GAP = 2;
export const RADIUS = 4;

/** Path for a rect whose selected corners are rounded. */
export function roundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  corners: { tl?: boolean; tr?: boolean; br?: boolean; bl?: boolean },
): string {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  const tl = corners.tl ? rr : 0;
  const tr = corners.tr ? rr : 0;
  const br = corners.br ? rr : 0;
  const bl = corners.bl ? rr : 0;
  return [
    `M${x + tl},${y}`,
    `H${x + w - tr}`,
    tr ? `A${tr},${tr} 0 0 1 ${x + w},${y + tr}` : '',
    `V${y + h - br}`,
    br ? `A${br},${br} 0 0 1 ${x + w - br},${y + h}` : '',
    `H${x + bl}`,
    bl ? `A${bl},${bl} 0 0 1 ${x},${y + h - bl}` : '',
    `V${y + tl}`,
    tl ? `A${tl},${tl} 0 0 1 ${x + tl},${y}` : '',
    'Z',
  ].join(' ');
}

export interface SegmentProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill: string;
  opacity?: number | string;
  /** This segment is the data-end of its stack (gets the rounded end, no gap). */
  isEnd: boolean;
  orientation: 'vertical' | 'horizontal';
  isActive?: boolean;
}

/** One stacked segment. Vertical = column grows upward; horizontal = bar grows rightward. */
export function Segment({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  fill,
  opacity,
  isEnd,
  orientation,
  isActive,
}: SegmentProps) {
  if (width <= 0 || height <= 0) return null;
  const px = x;
  let py = y;
  let pw = width;
  let ph = height;
  if (!isEnd) {
    // leave a surface gap toward the next segment
    if (orientation === 'vertical') {
      py += GAP;
      ph -= GAP;
    } else {
      pw -= GAP;
    }
  }
  if (pw <= 0.5 || ph <= 0.5) return null;
  const d = roundedRectPath(
    px,
    py,
    pw,
    ph,
    RADIUS,
    isEnd ? (orientation === 'vertical' ? { tl: true, tr: true } : { tr: true, br: true }) : {},
  );
  return (
    <path
      d={d}
      style={{
        fill,
        opacity: opacity ?? 1,
        filter: isActive ? 'brightness(1.15)' : undefined,
        transition: 'filter 120ms',
      }}
    />
  );
}
