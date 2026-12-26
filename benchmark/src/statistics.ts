/** Nanoseconds for one operation. `low` and `high` are the 95% range of the median. */
export interface TimeSummary { count: number; median: number; low: number; high: number; mean: number; min: number; p95: number; max: number; deviation: number }
const digits = (value: number) => Number(value.toPrecision(6));
export const medianOf = (values: readonly number[]): number => { const sorted = [...values].sort((a, b) => a - b); const middle = sorted.length >> 1; return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2; };
export function summarizeTimes(values: readonly number[]): TimeSummary {
  const sorted = [...values].sort((a, b) => a - b); const { length } = sorted; if (!length) throw new RangeError('There are no samples.'); const mean = sorted.reduce((sum, value) => sum + value, 0) / length;
  // Range of the median by rank. It assumes nothing about the shape, and times are never normally distributed.
  const reach = (1.96 * Math.sqrt(length)) / 2; const low = Math.max(0, Math.floor(length / 2 - reach)); const high = Math.min(length - 1, Math.ceil(length / 2 + reach));
  return { count: length, median: digits(medianOf(sorted)), low: digits(sorted[low]!), high: digits(sorted[high]!), mean: digits(mean), min: digits(sorted[0]!), p95: digits(sorted[Math.min(length - 1, Math.ceil(length * 0.95) - 1)]!), max: digits(sorted.at(-1)!), deviation: digits(length > 1 ? Math.sqrt(sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (length - 1)) : 0) };
}
function normalTail(z: number): number { // Abramowitz and Stegun 7.1.26, error below 1.5e-7.
  const x = Math.abs(z) / Math.SQRT2; const t = 1 / (1 + 0.3275911 * x); return t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
}
/** Mann-Whitney U test, two-sided, with correction for equal values. The chance to see such a difference when there is none. */
export function mannWhitney(a: readonly number[], b: readonly number[]): number {
  if (!a.length || !b.length) return 1; const all = [...a.map((value) => ({ value, first: true })), ...b.map((value) => ({ value, first: false }))].sort((x, y) => x.value - y.value); let ranks = 0; let ties = 0;
  for (let i = 0; i < all.length;) { let end = i; while (end < all.length && all[end]!.value === all[i]!.value) end += 1; const rank = (i + 1 + end) / 2; const size = end - i; ties += size ** 3 - size; for (; i < end; i += 1) if (all[i]!.first) ranks += rank; }
  const [n, m] = [a.length, b.length]; const total = n + m; const u = ranks - (n * (n + 1)) / 2; const variance = ((n * m) / 12) * (total + 1 - ties / (total * (total - 1))); if (!(variance > 0)) return 1;
  return Math.min(1, normalTail(Math.max(0, Math.abs(u - (n * m) / 2) - 0.5) / Math.sqrt(variance)));
}
