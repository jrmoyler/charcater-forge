/**
 * Presentation cue queue — the kit's `PresentationQueue`, extended with
 * per-family budgets and generation-depth limits. Accepts only authorised
 * cues (from the router, which reads UCSM outcomes). It holds no reference
 * to UCSM and cannot submit gameplay events.
 */
export const FAMILIES = Object.freeze(['contact-impact', 'weapon-trails', 'projectiles', 'blocks-counters', 'destruction', 'character-reactions', 'transformation', 'formations', 'elemental-reactions', 'terrain-contacts', 'camera-cinematic', 'audio-feedback']);

export const FAMILY_BUDGET = Object.freeze({
  'contact-impact': 12, 'weapon-trails': 6, projectiles: 16, 'blocks-counters': 6, destruction: 6, 'character-reactions': 6,
  transformation: 6, formations: 10, 'elemental-reactions': 8, 'terrain-contacts': 16, 'camera-cinematic': 3, 'audio-feedback': 16
});

export class PresentationQueue {
  constructor({ maxQueued = 128, maxAgeTicks = 90, maxDepth = 3 } = {}) {
    this.maxQueued = maxQueued; this.maxAgeTicks = maxAgeTicks; this.maxDepth = maxDepth;
    this.queue = []; this.ids = new Set(); this._idOrder = []; this.rejected = { invalid: 0, stale: 0, duplicate: 0, full: 0, budget: 0, depth: 0 };
    this._perTick = new Map();
  }
  accept(cue, nowTick) {
    if (!cue || typeof cue.eventId !== 'string' || typeof cue.presetId !== 'string') throw Error('invalid cue');
    if (!Number.isInteger(cue.tick) || cue.tick > nowTick || nowTick - cue.tick > this.maxAgeTicks) { this.rejected.stale++; return false; }
    if (this.ids.has(cue.eventId)) { this.rejected.duplicate++; return false; }
    if (this.queue.length >= this.maxQueued) { this.rejected.full++; return false; }
    if ((cue.depth ?? 0) > this.maxDepth) { this.rejected.depth++; return false; }
    const family = cue.presetId.slice(3).split('/')[0];
    const k = `${cue.tick}|${family}`;
    const used = this._perTick.get(k) ?? 0;
    if (used >= (FAMILY_BUDGET[family] ?? 8)) { this.rejected.budget++; return false; }
    this._perTick.set(k, used + 1);
    this.queue.push({ ...cue });
    // Ids stay remembered after drain so a replayed cue never renders twice.
    this.ids.add(cue.eventId); this._idOrder.push(cue.eventId);
    if (this._idOrder.length > 4096) this.ids.delete(this._idOrder.shift());
    return true;
  }
  drain() {
    const next = this.queue; this.queue = [];
    if (this._perTick.size > 256) this._perTick.clear();
    return next;
  }
}
