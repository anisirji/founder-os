/** Clean hour ticks (in minutes) covering `maxMin`: steps of 1h, 2h or 4h, at most ~6 ticks. */
export function hourTicks(maxMin: number): number[] {
  const hours = Math.max(1, maxMin / 60);
  const step = hours <= 6 ? 1 : hours <= 12 ? 2 : hours <= 24 ? 4 : Math.ceil(hours / 6 / 4) * 4;
  const top = Math.ceil(hours / step) * step;
  const out: number[] = [];
  for (let h = 0; h <= top; h += step) out.push(h * 60);
  return out;
}
