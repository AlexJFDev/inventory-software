export interface Stats {
  n: number;
  mean_cents: number;
  median_cents: number;
  min_cents: number;
  max_cents: number;
  p25_cents: number;
  p75_cents: number;
  stddev_cents: number; // sample standard deviation; 0 when n < 2
}

/** Linear-interpolated percentile of an ascending-sorted array (p in 0..1). */
export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) throw new Error('percentile of empty list');
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

export function summarize(values: number[]): Stats | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  const mean = s.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? s.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1) : 0;
  return {
    n, mean_cents: Math.round(mean), median_cents: Math.round(percentile(s, 0.5)),
    min_cents: s[0], max_cents: s[n - 1],
    p25_cents: Math.round(percentile(s, 0.25)), p75_cents: Math.round(percentile(s, 0.75)),
    stddev_cents: Math.round(Math.sqrt(variance)),
  };
}

/** Tukey fences (1.5 x IQR). Needs at least 4 values, otherwise nothing is an outlier. */
export function outlierBounds(values: number[]): { low: number; high: number } | null {
  if (values.length < 4) return null;
  const s = [...values].sort((a, b) => a - b);
  const q1 = percentile(s, 0.25);
  const q3 = percentile(s, 0.75);
  const iqr = q3 - q1;
  return { low: q1 - 1.5 * iqr, high: q3 + 1.5 * iqr };
}
