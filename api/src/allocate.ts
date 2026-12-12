/**
 * Split `total` cents across `weights` proportionally. Largest-remainder rounding,
 * so the result always sums to exactly `total`. All-zero weights get all zeros.
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (total <= 0 || sum <= 0) return weights.map(() => 0);
  const shares = weights.map((w) => Math.floor((total * w) / sum));
  const rems = weights.map((w, i) => ({ i, r: (total * w) % sum }));
  let left = total - shares.reduce((a, b) => a + b, 0);
  rems.sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of rems) {
    if (left <= 0) break;
    if (weights[i] > 0) { shares[i]++; left--; }
  }
  return shares;
}
