export function summarize(samples) {
  const values = samples.map((s) => s.ms).filter(Number.isFinite);
  const sorted = values.slice().sort((a, b) => a - b);
  const n = sorted.length;
  return {
    success: n,
    total: samples.length,
    median: n ? (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2 : null,
    min: sorted[0] ?? null,
    max: sorted[n - 1] ?? null,
  };
}
