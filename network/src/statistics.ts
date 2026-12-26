export interface Summary { count: number; min: number; mean: number; median: number; p95: number; max: number; /** Standard deviation. */ deviation: number }
const round = (value: number) => Math.round(value * 1000) / 1000;
export function summarize(values: readonly number[]): Summary | null {
  if (!values.length) return null; const sorted = [...values].sort((a, b) => a - b); const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const at = (share: number) => { const place = (sorted.length - 1) * share; const low = Math.floor(place); return sorted[low]! + (sorted[Math.ceil(place)]! - sorted[low]!) * (place - low); };
  return { count: values.length, min: round(sorted[0]!), mean: round(mean), median: round(at(0.5)), p95: round(at(0.95)), max: round(sorted.at(-1)!), deviation: round(values.length > 1 ? Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1)) : 0) };
}
/** Mean difference between one answer and the next. Lost ones are left out, together with the pairs they belong to. */
export function jitter(values: readonly (number | null)[]): number | null { const steps: number[] = []; for (let i = 1; i < values.length; i += 1) { const [a, b] = [values[i - 1], values[i]]; if (typeof a === 'number' && typeof b === 'number') steps.push(Math.abs(b - a)); } return steps.length ? round(steps.reduce((sum, step) => sum + step, 0) / steps.length) : null; }
/** Wilson interval, 95 %. A few samples say little about the true loss, and this shows how little. */
export function lossEstimate(lost: number, total: number): { percent: number; low: number; high: number } | null {
  if (!total) return null; const z = 1.96; const p = lost / total; const base = 1 + z ** 2 / total; const middle = p + z ** 2 / (2 * total); const spread = z * Math.sqrt((p * (1 - p)) / total + z ** 2 / (4 * total ** 2)); const percent = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 10;
  return { percent: percent(p), low: lost === 0 ? 0 : percent((middle - spread) / base), high: lost === total ? 100 : percent((middle + spread) / base) };
}
