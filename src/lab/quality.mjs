/**
 * Adaptive render resolution. Frame pacing on handhelds and integrated GPUs (Steam Deck class)
 * is fill-rate bound in this arena: bloom, MSAA and the HDR chain all scale with pixels. The
 * governor watches rendered frame intervals and trims the pixel ratio in small steps when the
 * slow end of a window (90th percentile) misses the frame budget, then gives it back slowly once
 * frames run well inside budget for several windows. Pure and deterministic so it is testable;
 * the caller applies the ratio. Intervals over 250 ms (tab stalls, loading) are ignored.
 */
export class ResolutionGovernor {
  constructor({ base, min = Math.max(0.5, base * 0.6), budgetMs = 1000 / 60, window = 90, step = 0.9, recover = 1.05, calmWindows = 3 } = {}) {
    if (!(base > 0)) throw new Error('ResolutionGovernor needs a positive base pixel ratio');
    Object.assign(this, { base, min: Math.min(min, base), budgetMs, window, step, recover, calmWindows });
    this.ratio = base;
    this.samples = [];
    this.calm = 0;
    this.changes = 0;
  }

  /** Feed one frame interval (ms). Returns the new pixel ratio when it changes, otherwise null. */
  sample(intervalMs) {
    if (!Number.isFinite(intervalMs) || intervalMs <= 0 || intervalMs > 250) return null;
    this.samples.push(intervalMs);
    if (this.samples.length < this.window) return null;
    const sorted = this.samples.sort((a, b) => a - b);
    const p90 = sorted[Math.ceil(0.9 * sorted.length) - 1];
    this.samples = [];
    let next = this.ratio;
    if (p90 > this.budgetMs * 1.15) {
      next = Math.max(this.min, this.ratio * this.step);
      this.calm = 0;
    } else if (p90 < this.budgetMs * 0.75) {
      if (++this.calm >= this.calmWindows) { next = Math.min(this.base, this.ratio * this.recover); this.calm = 0; }
    } else {
      this.calm = 0;
    }
    next = Math.round(next * 100) / 100;
    if (Math.abs(next - this.ratio) < 0.01) return null;
    this.ratio = next;
    this.changes++;
    return next;
  }
}
