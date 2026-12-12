/** Round a value range outward to a 1/2/5 x 10^n step; returns the padded range and its tick values. */
export function niceScale(lo: number, hi: number, minSpan = 100) {
  const span = Math.max(hi - lo, minSpan);
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? 10 * mag;
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = min; t <= max + 1e-6; t += step) ticks.push(t);
  return { min, max, ticks };
}

/** "$1.2k" / "−$40" style label for axis ticks (cents in). */
export const shortMoney = (c: number): string => {
  const d = Math.abs(c) / 100;
  const s = d >= 1000 ? `${+(d / 1000).toFixed(1)}k` : `${Math.round(d)}`;
  return `${c < 0 ? '−' : ''}$${s}`;
};
