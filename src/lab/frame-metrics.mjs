export function summarizeFrames(samples) {
  if (!samples.length || samples.some((value) => !Number.isFinite(value) || value <= 0)) {
    throw new Error('Frame intervals must be positive, finite and nonempty');
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (fraction) => sorted[Math.ceil(fraction * sorted.length) - 1];
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    frames: sorted.length,
    durationMs: Math.round(total),
    fps: +(sorted.length * 1000 / total).toFixed(2),
    p50Ms: +percentile(0.5).toFixed(2),
    p95Ms: +percentile(0.95).toFixed(2),
    p99Ms: +percentile(0.99).toFixed(2),
    framesOver33Ms: sorted.length - sorted.filter((value) => value <= 1000 / 30).length,
    framesOver50Ms: sorted.length - sorted.filter((value) => value <= 50).length,
  };
}
