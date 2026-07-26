export type ThrowResult = {
  power: number;
  pitch: number;
  roll: number;
};

export const MIN_THROW_DRAG_PX = 32;

type Pt = { x: number; y: number; t: number };

/** Map a screen swipe into throw power / pitch / roll. */
export function evaluateScreenThrow(
  start: Pt,
  end: Pt,
  viewW: number,
  viewH: number,
): ThrowResult | null {
  const dx = end.x - start.x;
  const dy = start.y - end.y; // up on screen is positive
  const dist = Math.hypot(dx, dy);
  if (dist < MIN_THROW_DRAG_PX) return null;

  const dt = Math.max(16, end.t - start.t);
  const speedPxPerMs = dist / dt;
  // Lower gain so power 10 (→ ~22 m/s) needs a very fast swipe; soft swipes stay gentle
  const power = Math.min(10, Math.max(0.4, speedPxPerMs * 3.15));
  const lateral = Math.max(-1, Math.min(1, dx / (viewW * 0.35)));
  const roll = -lateral * 0.35;
  const pitch = Math.min(0.15, Math.max(0, (dy / Math.max(viewH, 1)) * 0.12));

  return { power, pitch, roll };
}
