import { CombatStateManager } from '../../ability-matrix/combat/ucsm/CombatStateManager.js';
import { createBiomeSurfaceLayer } from '../../vendor/surface/biome-adapter.mjs';
import { ingestCombatImpact } from '../../vendor/surface/ucsm-bridge.mjs';
import { MOVES } from './moves.js';
import { WEAPONS } from './arsenal.js';
import { actionMove, poseAt, REACTIONS, TICK_RATE } from './rig.js';
import { materialAt, BAYS, bayCenter } from './layout.js';
import { routeOutcome } from './router.js';
import { PresentationQueue } from './PresentationQueue.js';
import { add, sub, scale, dot, norm, len, lerp, segSeg, snap3, clamp } from './math.js';

/**
 * Ported from jrmoyler/combat-dynamics@3e82488 (src/core/LabHost.js). Imports are
 * rewired to Character Forge's vendored UCSM (Ability Matrix 6c0f22f, byte-identical)
 * and Biome Triad surface layer (6ef756e, byte-identical).
 *
 * Combat Dynamics Lab host.
 *
 * Stands in for the Aetherion host in the lab: owns entity ids, schedules
 * moves, sweeps weapons from socket poses, and forwards each verified contact
 * to the real Ability Matrix UCSM exactly once. UCSM commits damage and
 * statuses; only then does the router turn the committed outcome into
 * presentation cues. Terrain contacts read the real Biome Triad surface layer.
 *
 * Fixed 30 Hz. Same commands in, same cues out.
 */
export const PERFECT_PARRY_TICKS = 4;
export const COUNTER_WINDOW_TICKS = 14;
const ZONE_MULT = { head: 1.4, torso: 1, legs: 0.8 };
const HIT_STOP = { heavy: 5, kill: 8, parry: 6, clash: 4, kinetic: 4 };

export class LabHost {
  // [combat-dynamics] Character Forge adaptation: the floor material, biome id and
  // seeding are options, so the Cinder Ring gauntlet runs on the ring's own stone/basalt
  // layout while the lab layout (eight bays, soaked mud) stays the default.
  constructor({ budget = {}, listener = [0, 1.6, -7], hitStop = true, materialAt: floorAt = materialAt, biome = 'lab', seed = true, weather = { temperature: 14 } } = {}) {
    this.ucsm = new CombatStateManager({ tickRate: TICK_RATE, ...budget });
    this.surfaceLayer = createBiomeSurfaceLayer(biome, { materialAt: (x, z) => floorAt(x, z), cellSize: 0.75, maxCells: 6000, weather });
    this.surface = this.surfaceLayer.surface;
    this.presentation = new PresentationQueue({ maxQueued: 256 });
    this.fighters = new Map();
    this.props = new Map();
    this.anchors = new Map();
    this.projectiles = [];
    this.ledger = new Map();
    this.tick = 0;
    this._acc = 0;
    this._seq = 0;
    this.listener = listener;
    this.hitStop = hitStop;
    this.log = [];
    this.diagnostics = [];
    this.stats = { contacts: 0, committed: 0, cues: 0, rejectedByUcsm: 0 };
    this.cueListeners = new Set();
    if (seed) this._seedSurface();
  }

  /* ---------------- setup ---------------- */

  _seedSurface() {
    // The mud bay starts soaked: real water impacts on real soil cells, through the surface layer.
    const mud = BAYS.find((b) => b.seedWet);
    for (let r = 4; r <= 9.5; r += 1.5) {
      for (let k = -1; k <= 1; k++) {
        const c = bayCenter(mud.id, r);
        const a = Math.atan2(c[0], c[2]) + k * 0.16;
        this.surface.enqueue({ eventId: `seed:mud:${r}:${k}`, element: 'water', position: [Math.sin(a) * r, 0, Math.cos(a) * r], radius: 1.6, intensity: 3 });
      }
    }
    for (let i = 0; i < 6; i++) this.surface.step(1 / TICK_RATE);
  }

  addFighter({ id, teamId, root = [0, 0, 0], yaw = 0, weapon = 'sword', offhand = null, armor = 'armor', health = 100, element = 'force' }) {
    const f = { id, teamId, root: [...root], yaw, weapon, offhand, armor, armorIntegrity: 1, element, action: null, guard: null, reaction: null, walk: null, stance: null, counter: null, alive: true, foot: 0 };
    this.fighters.set(id, f);
    this.ucsm.upsertEntity({ id, kind: 'actor', teamId, position: root, health });
    return f;
  }

  addProp({ id, kind, material, position, radius = 0.35, height = 2, health = 10 }) {
    const p = { id, kind, material, position: [...position], radius, height, char: 0, broken: false };
    this.props.set(id, p);
    this.ucsm.upsertEntity({ id, kind: 'prop', teamId: 'neutral', position, health });
    return p;
  }

  reset() {
    for (const f of this.fighters.values()) { f.action = f.guard = f.reaction = f.walk = f.stance = f.counter = null; }
    this.projectiles.length = 0;
  }

  /* ---------------- commands (the player's seams) ---------------- */

  _id(prefix) { return `${prefix}:${this.tick}:${this._seq++}`; }

  attack(id, moveId, opts = {}) {
    const f = this.fighters.get(id);
    const m = this.moveFor(f, moveId);
    if (!f || !m) return this._diag(`attack: unknown ${!f ? 'fighter ' + id : 'move ' + moveId}`);
    if (f.reaction && REACTIONS[f.reaction.kind]?.down) return this._diag(`attack refused: ${id} is down`);
    if (!m.path) f.weapon = m.weapon;
    f.action = { move: moveId, spec: m, startTick: this.tick + 1, swingId: this._id(`swing:${id}`), hit: new Set(), opts, imbue: opts.element ?? f.element };
    f.guard = null;
    return f.action.swingId;
  }

  moveFor(_fighter, moveId) { return MOVES[moveId]; }

  guard(id, kind = 'sword') {
    const f = this.fighters.get(id);
    if (f) f.guard = { kind, sinceTick: this.tick };
  }

  dropGuard(id) { const f = this.fighters.get(id); if (f) f.guard = null; }

  walk(id, to, ticks) {
    const f = this.fighters.get(id);
    if (f) f.walk = { from: [...f.root], to: [...to], startTick: this.tick, ticks };
  }

  place(id, root, yaw) { const f = this.fighters.get(id); if (f) { f.root = [...root]; if (yaw !== undefined) f.yaw = yaw; this.ucsm.setPosition(id, ...root); } }

  setHealth(id, health) { const e = this.ucsm.entities.get(id); if (e) { e.health = health; e.alive = health > 0; } }

  /** An ability footprint (UCSM terrain-impact + Biome surface ingest). */
  cast(ownerId, element, position, { radius = 2, durationTicks = 90, intensity = 1, tags = [] } = {}) {
    const owner = this.fighters.get(ownerId);
    const eventId = this._id(`cast:${ownerId}:${element}`);
    const ev = { eventId, tick: this.tick, type: 'terrain-impact', actorId: ownerId, ownerId, teamId: owner?.teamId ?? 'neutral', abilityUid: `lab/cast-${element}`, castId: eventId, element, mechanic: 'worldshape', targetIds: [], position: snap3(position), shape: { kind: 'disc', x: position[0], z: position[2], r: radius }, tags, intensity, durationTicks, depth: 0 };
    this.ucsm.submit(ev);
    ingestCombatImpact(this.surface, ev);
    this.ledger.set(eventId, { kind: 'cast', durationTicks, element });
    return eventId;
  }

  fire(id, recipe, { target = null, speed = 26, element = 'force' } = {}) {
    const f = this.fighters.get(id);
    const pose = poseAt(f, this.tick);
    const tgt = target ? this.fighters.get(target) : null;
    const origin = pose.muzzle ?? pose.hand;
    const aim = tgt ? add(tgt.root, [0, 1.25, 0]) : add(origin, scale(pose.dir, 10));
    let dir = norm(sub(aim, origin));
    if (recipe === 'ground-penetration' || recipe === 'fragment') dir = norm(add(dir, [0, -0.32, 0]));
    const p = { id: this._id(`proj:${recipe}`), recipe, ownerId: id, teamId: f.teamId, element, pos: [...origin], vel: scale(dir, recipe === 'missile' ? 9 : speed), target, ticks: 0, bounces: 0, depth: 0, mode: 'flight', parentId: null };
    if (recipe === 'beam') { p.mode = 'beam'; p.dir = dir; p.vel = [0, 0, 0]; p.life = 30; }
    this.projectiles.push(p);
    this._outcome({ kind: 'projectile-launch', projectile: p, position: p.pos, dir, sourceId: id }, p.id, 0);
    return p.id;
  }

  enterStance(id, element, { maxTicks = 150 } = {}) {
    const f = this.fighters.get(id);
    if (!f) return;
    f.stance = { element, startTick: this.tick, maxTicks, looped: false, unstable: false };
    this._status(f, element, 'lab/stance');
    this._outcome({ kind: 'stance', phase: 'start', fighterId: id, element, position: f.root }, this._id('stance'), 0);
  }

  exitStance(id) {
    const f = this.fighters.get(id);
    if (!f?.stance) return;
    this._outcome({ kind: 'stance', phase: 'end', fighterId: id, element: f.stance.element, position: f.root }, this._id('stance-end'), 0);
    f.stance = null;
  }

  materializeArmor(id, element = 'holy') {
    const f = this.fighters.get(id);
    f.armor = 'armor'; f.armorIntegrity = 1;
    this._status(f, 'force', 'lab/armor-materialize');
    this._outcome({ kind: 'armor-materialize', fighterId: id, element, position: f.root }, this._id('armor'), 0);
  }

  summonWeapon(id, weapon, element = 'arcane') {
    const f = this.fighters.get(id);
    f.summon = { weapon, readyTick: this.tick + 14 };
    this._outcome({ kind: 'weapon-summon', fighterId: id, weapon, element, position: f.root }, this._id('summon'), 0);
  }

  placeAnchor(ownerId, position, element = 'arcane') {
    const owner = this.fighters.get(ownerId);
    const id = `anchor:${ownerId}:${this.anchors.size}:${this.tick}`;
    const mine = [...this.anchors.values()].filter((a) => a.ownerId === ownerId && !a.broken);
    const a = { id, ownerId, teamId: owner.teamId, element, position: snap3(position), broken: false };
    this.anchors.set(id, a);
    this.ucsm.upsertEntity({ id, kind: 'prop', teamId: owner.teamId, position, health: 6 });
    const ev = { eventId: `spawn:${id}`, type: 'spawn', ownerId, actorId: ownerId, teamId: owner.teamId, abilityUid: 'lab/formation-anchor', castId: id, element, position: a.position, shape: { kind: 'disc', x: position[0], z: position[2], r: 0.6 }, targetIds: [], durationTicks: 600 };
    this.ucsm.submit(ev);
    this._outcome({ kind: 'formation', phase: 'anchor-spawn', params: { anchorId: id, element }, position: a.position }, ev.eventId, 0);
    if (mine.length >= 3) {
      // A fourth anchor overdraws the formation: overload, then every anchor of it breaks.
      this._outcome({ kind: 'formation', phase: 'overload', params: { anchors: [...mine.map((m) => m.id), id], element }, position: this._centroid([...mine, a]) }, `overload:${id}`, 0);
      for (const m of [...mine, a]) this.breakAnchor(m.id, 1, 10);
      return id;
    }
    if (mine.length >= 1) {
      const prev = mine[mine.length - 1];
      this._outcome({ kind: 'formation', phase: 'conduit', params: { from: prev.id, to: id, a: prev.position, b: a.position, element }, position: lerp(prev.position, a.position, 0.5) }, `conduit:${prev.id}>${id}`, 0);
    }
    if (mine.length === 2) {
      const pts = [...mine, a].map((m) => m.position);
      this._outcome({ kind: 'formation', phase: 'conduit', params: { from: id, to: mine[0].id, a: a.position, b: mine[0].position, element }, position: lerp(a.position, mine[0].position, 0.5) }, `conduit:${id}>${mine[0].id}`, 0);
      const c = this._centroid([...mine, a]);
      const r = Math.max(...pts.map((p) => len(sub(p, c))));
      this.ucsm.submit({ eventId: `field:${id}`, type: 'terrain-impact', ownerId, actorId: ownerId, teamId: owner.teamId, abilityUid: 'lab/formation-field', castId: `field:${id}`, element, position: c, shape: { kind: 'disc', x: c[0], z: c[2], r }, targetIds: [], durationTicks: 300 });
      this._outcome({ kind: 'formation', phase: 'triangle-field', params: { points: pts, element }, position: c }, `field:${id}`, 0);
    }
    return id;
  }

  breakAnchor(id, depth = 0, delay = 0) {
    const a = this.anchors.get(id);
    if (!a || a.broken) return;
    a.broken = true;
    a.breakDelay = delay;
    this._outcome({ kind: 'formation', phase: 'anchor-break', params: { anchorId: id, element: a.element, delay }, position: a.position }, `break:${id}`, depth);
  }

  _centroid(list) { const s = list.reduce((acc, a) => add(acc, a.position), [0, 0, 0]); return scale(s, 1 / list.length); }

  _status(f, element, uid) {
    this.ucsm.submit({ eventId: this._id(`status:${f.id}`), type: 'status', ownerId: f.id, actorId: f.id, teamId: f.teamId, abilityUid: uid, element, targetIds: [f.id], position: f.root });
  }

  _diag(msg) { this.diagnostics.push({ tick: this.tick, msg }); if (this.diagnostics.length > 64) this.diagnostics.shift(); return null; }

  /* ---------------- the tick ---------------- */

  step(dt) {
    this._acc += Math.max(0, dt);
    const step = 1 / TICK_RATE;
    let guard = 0;
    while (this._acc >= step && guard++ < 6) { this._acc -= step; this.advance(); }
    if (guard >= 6) this._acc = 0;
  }

  /** Interpolation alpha for rendering between fixed ticks. */
  get alpha() { return this._acc * TICK_RATE; }

  advance() {
    const t = this.tick;
    for (const id of [...this.fighters.keys()].sort()) this._fighterTick(this.fighters.get(id), t);
    this._projectileTick(t);
    this._formationTick(t);
    this.ucsm.advance();
    this._consume(this.ucsm.drain(), t);
    this.surfaceLayer.update(1 / TICK_RATE, {});
    for (const f of this.fighters.values()) this.ucsm.setPosition(f.id, ...f.root);
    this.tick++;
  }

  _fighterTick(f, t) {
    // Walking: root follows the path, a foot plants every 9 ticks.
    if (f.walk) {
      const u = clamp((t - f.walk.startTick) / f.walk.ticks);
      f.root = lerp(f.walk.from, f.walk.to, u);
      const d = sub(f.walk.to, f.walk.from);
      if (len(d) > 0.01) f.yaw = Math.atan2(d[0], d[2]);
      if ((t - f.walk.startTick) % 9 === 4) this._footstep(f, t);
      if (u >= 1) f.walk = null;
    }
    if (f.summon && t >= f.summon.readyTick) { f.weapon = f.summon.weapon; f.summon = null; }
    // Stance lifecycle: loop after the onset, instability past the safe hold.
    if (f.stance) {
      const held = t - f.stance.startTick;
      if (!f.stance.looped && held >= 18) { f.stance.looped = true; this._outcome({ kind: 'stance', phase: 'loop', fighterId: f.id, element: f.stance.element, position: f.root }, `stance-loop:${f.id}:${f.stance.startTick}`, 0); }
      if (!f.stance.unstable && held >= f.stance.maxTicks) { f.stance.unstable = true; this._outcome({ kind: 'instability', fighterId: f.id, element: f.stance.element, position: f.root }, `instability:${f.id}:${f.stance.startTick}`, 0); }
      if (f.stance.unstable && held >= f.stance.maxTicks + 40) this.exitStance(f.id);
    }
    // Reactions: landing contacts and the get-up.
    if (f.reaction) {
      const spec = REACTIONS[f.reaction.kind];
      const rt = t - f.reaction.startTick;
      if (spec.down && rt === spec.down[0]) this._landing(f, t);
      if (spec.up && rt > 3 && !f.reaction.landed) {
        const pose = poseAt(f, t);
        if (pose.reaction.dy <= 0.001) { f.reaction.landed = true; this._landing(f, t); }
      }
      if (rt >= spec.ticks) {
        const was = f.reaction.kind;
        f.reaction = null;
        f.root = add(f.root, this._reactionTravel(f, was));
        if ((was === 'knockdown' || was === 'air-juggle') && this.ucsm.entities.get(f.id)?.alive !== false) {
          f.reaction = { kind: 'recovery', startTick: t, dir: [0, 0, 0] };
          this._outcome({ kind: 'reaction-phase', reaction: 'recovery', fighterId: f.id, position: f.root }, `recovery:${f.id}:${t}`, 0);
        }
      }
    }
    if (f.counter && t > f.counter.untilTick) f.counter = null;
    // Attacks
    const a = f.action;
    if (!a) return;
    const m = actionMove(a);
    const rel = t - a.startTick;
    if (rel === 0 && m.kind === 'heavy') this._outcome({ kind: 'telegraph', attackerId: f.id, windupTicks: m.windup, position: f.root }, `telegraph:${a.swingId}`, 0);
    if (rel === m.windup) this._outcome({ kind: 'swing', attackerId: f.id, move: m, position: f.root }, `trail:${a.swingId}`, 0);
    // Sweep each interval that ends in contact. Legacy lab/creature paths keep their extra tick.
    if (rel > m.windup && rel <= m.windup + m.active + (m.path ? 0 : 1) && t > (a.holdUntil ?? -Infinity)) this._sweep(f, t);
    if (rel >= m.total) {
      f.action = null;
    }
  }

  /** Where a finished reaction left the body (root motion is baked into the root when it ends). */
  _reactionTravel(f, kind) {
    const spec = REACTIONS[kind];
    const s = spec.slide * (f._lastReactionScale ?? 1);
    return f._lastReactionDir ? [f._lastReactionDir[0] * s, 0, f._lastReactionDir[2] * s] : [0, 0, 0];
  }

  _setReaction(f, kind, dir, t, scaleBy = 1) {
    f.reaction = { kind, startTick: t + 1, dir: norm([dir[0], 0, dir[2]]), scale: scaleBy };
    f._lastReactionDir = f.reaction.dir; f._lastReactionScale = scaleBy;
    f.action = null; f.guard = null;
  }

  _footstep(f, t) {
    const pose = poseAt(f, t);
    f.foot ^= 1;
    const side = f.foot ? 1 : -1;
    const right = [Math.cos(f.yaw) * 0.12 * side, 0, -Math.sin(f.yaw) * 0.12 * side];
    const p = add(add(f.root, pose.offset), right);
    const sample = this.surface.sample(p[0], p[2]);
    // A footstep is a light 'force' contact on the surface (trampling), through the real layer.
    this.surface.enqueue({ eventId: `step:${f.id}:${t}`, element: 'force', position: [p[0], 0, p[2]], radius: 0.3, intensity: 0.15 });
    this._outcome({ kind: 'footstep', fighterId: f.id, surface: sample, foot: f.foot ? 'L' : 'R', position: [p[0], 0, p[2]], dir: [Math.sin(f.yaw), 0, Math.cos(f.yaw)], yaw: f.yaw, loud: f.walk && len(sub(f.walk.to, f.walk.from)) / f.walk.ticks > 0.09 }, `step:${f.id}:${t}`, 0);
  }

  _landing(f, t) {
    const pose = poseAt(f, t);
    const p = add(f.root, pose.offset);
    const sample = this.surface.sample(p[0], p[2]);
    this.surface.enqueue({ eventId: `land:${f.id}:${t}`, element: 'force', position: [p[0], 0, p[2]], radius: 0.8, intensity: 0.6 });
    this._outcome({ kind: 'landing', fighterId: f.id, surface: sample, position: [p[0], 0, p[2]], dir: f.reaction?.dir ?? [0, 0, 1] }, `land:${f.id}:${t}`, 0);
  }

  /* ---------------- contact ---------------- */

  _sweep(f, t) {
    const a = f.action;
    const m = actionMove(a);
    const prev = poseAt(m.path && f.sweepFrom ? { ...f, ...f.sweepFrom } : f, t - 1);
    const cur = poseAt(f, t);
    const radius = cur.edgeRadius;
    const N = 6;
    for (let i = 1; i <= N; i++) {
      const u = i / N;
      const ea = lerp(prev.edgeA, cur.edgeA, u), eb = lerp(prev.edgeB, cur.edgeB, u);
      const vel = scale(sub(lerp(prev.tip, cur.tip, u), lerp(prev.tip, cur.tip, (i - 1) / N)), TICK_RATE * N);
      for (const other of this._sortedOthers(f)) {
        if (a.hit.has(other.id)) continue;
        const op = poseAt(other, t);
        // 1. shield
        if (op.shield) {
          const sc = segSeg(ea, eb, op.shield.center, op.shield.center);
          if (sc.d2 <= (op.shield.r + radius) ** 2) {
            a.hit.add(other.id);
            return this._melee(f, other, { kind: 'shield', material: 'steel', point: sc.c2, normal: op.shield.normal, vel, zone: 'shield' }, t);
          }
        }
        // 2. their blade (guarding or mid-swing)
        if (op.hasBlade && (other.guard?.kind === 'sword' || other.action)) {
          const bc = segSeg(ea, eb, op.edgeA, op.tip);
          if (bc.d2 <= (0.06 + radius) ** 2) {
            a.hit.add(other.id);
            if (other.action) other.action.hit.add(f.id);
            return this._melee(f, other, { kind: 'blade', material: 'steel', point: lerp(bc.c1, bc.c2, 0.5), normal: norm(sub(bc.c1, bc.c2)), vel, zone: 'blade' }, t);
          }
        }
        // 3. body zones
        for (const z of op.zones) {
          const zc = segSeg(ea, eb, z.a, z.b);
          if (zc.d2 <= (z.r + radius) ** 2) {
            a.hit.add(other.id);
            const n = norm(sub(zc.c1, zc.c2));
            const material = z.zone === 'torso' ? other.armor : z.material;
            return this._melee(f, other, { kind: 'body', material, point: add(zc.c2, scale(n, z.r)), normal: n, vel, zone: z.zone }, t);
          }
        }
      }
      for (const p of [...this.props.values(), ...this.anchors.values()].sort((x, y) => (x.id < y.id ? -1 : 1))) {
        if (p.broken || a.hit.has(p.id)) continue;
        const r = p.radius ?? 0.22, h = p.height ?? 1.55;
        const pc = segSeg(ea, eb, p.position, add(p.position, [0, h, 0]));
        if (pc.d2 <= (r + radius) ** 2) {
          a.hit.add(p.id);
          const n = norm(sub(pc.c1, pc.c2));
          return this._meleeProp(f, p, { kind: 'prop', material: p.material ?? 'crystal', point: add(pc.c2, scale(n, r)), normal: n, vel, zone: p.kind }, t);
        }
      }
      // 4. the floor (a heavy blow that runs into the ground)
      if (eb[1] <= 0.02 && !a.hit.has('floor')) {
        a.hit.add('floor');
        const sample = this.surface.sample(eb[0], eb[2]);
        this._outcome({ kind: 'landing', fighterId: f.id, surface: sample, position: [eb[0], 0, eb[2]], dir: norm([vel[0], 0, vel[2]]) }, `floor:${a.swingId}`, 0);
        if (m.kind === 'heavy') {
          this.surface.enqueue({ eventId: `cleave:${a.swingId}`, element: 'earth', position: [eb[0], 0, eb[2]], radius: 1, intensity: 0.8 });
          this._outcome({ kind: 'melee', resolution: 'hit', move: m, attackerId: f.id, targetId: null, contact: { kind: 'floor', material: this._contactMat(sample.material), point: [eb[0], 0, eb[2]], normal: [0, 1, 0], zone: 'floor' }, hitStopTicks: 3, listenerDistance: len(sub(eb, this.listener)), position: [eb[0], 0, eb[2]], dir: norm(vel) }, `floorhit:${a.swingId}`, 0);
        }
      }
    }
  }

  _contactMat(biome) { return { stone: 'stone', basalt: 'stone', marble: 'stone', masonry: 'stone', sand: 'sand', soil: 'soil', snow: 'snow', ice: 'ice', water: 'water', wood: 'wood', ash: 'sand', vegetation: 'organic', crystal: 'crystal', metal: 'steel', organic: 'soil' }[biome] ?? 'stone'; }

  _sortedOthers(f) { return [...this.fighters.values()].filter((o) => o.id !== f.id && o.teamId !== f.teamId).sort((a, b) => (a.id < b.id ? -1 : 1)); }

  _melee(att, def, contact, t) {
    this.stats.contacts++;
    const m = actionMove(att.action);
    const dir = norm(contact.vel);
    let resolution = 'hit', mult = ZONE_MULT[contact.zone] ?? 1;
    const guardAge = def.guard ? t - def.guard.sinceTick : Infinity;
    if (contact.kind === 'blade') {
      if (def.action) { resolution = 'clash'; mult = 0; }
      else if (guardAge <= PERFECT_PARRY_TICKS) { resolution = 'parry-perfect'; mult = 0; }
      else if (m.kind === 'heavy') { resolution = 'guard-crush'; mult = 0.6; }
      else { resolution = 'parry-partial'; mult = 0.35; }
    } else if (contact.kind === 'shield') {
      const facing = Math.abs(dot(dir, contact.normal));
      if (guardAge <= PERFECT_PARRY_TICKS && m.kind !== 'heavy') { resolution = 'parry-perfect'; mult = 0; }
      else if (m.kind === 'piercing' && facing < 0.7) { resolution = 'deflection'; mult = 0; }
      else if (m.kind === 'heavy') { resolution = 'guard-crush'; mult = 0.6; }
      else { resolution = 'shield-rebound'; mult = 0; }
    } else if (contact.material === 'armor' && def.armor === 'armor') mult *= 0.85;
    const damage = Math.min(10, m.damage * mult);
    const eventId = `hit:${att.action.swingId}:${def.id}`;
    this.ucsm.submit({ eventId, tick: this.ucsm.tick, type: 'hit', actorId: att.id, ownerId: att.id, teamId: att.teamId, abilityUid: `lab/melee-${m.id}`, castId: att.action.swingId, element: att.action.imbue, targetIds: [def.id], position: snap3(contact.point), sourcePosition: snap3(att.root), damage, intensity: 1 });
    this.ledger.set(eventId, { kind: 'melee', resolution, move: m, attackerId: att.id, targetId: def.id, contact, dir, tick: t, opts: att.action.opts });
  }

  _meleeProp(att, prop, contact, t) {
    this.stats.contacts++;
    const m = actionMove(att.action);
    const eventId = `hit:${att.action.swingId}:${prop.id}`;
    const dmg = m.kind === 'heavy' ? 10 : m.damage;
    this.ucsm.submit({ eventId, tick: this.ucsm.tick, type: 'hit', actorId: att.id, ownerId: att.id, teamId: att.teamId, abilityUid: `lab/melee-${m.id}`, castId: att.action.swingId, element: att.action.imbue, targetIds: [prop.id], position: snap3(contact.point), sourcePosition: snap3(att.root), damage: dmg });
    this.ledger.set(eventId, { kind: 'melee', resolution: 'hit', move: m, attackerId: att.id, targetId: prop.id, prop: true, contact, dir: norm(contact.vel), tick: t, element: att.action.imbue });
  }

  /* ---------------- projectiles ---------------- */

  _projectileTick(t) {
    const dt = 1 / TICK_RATE;
    const live = [];
    for (const p of this.projectiles) {
      p.ticks++;
      if (p.mode === 'beam') { this._beamTick(p, t); if (p.ticks < p.life) live.push(p); continue; }
      if (p.mode === 'burrow') {
        const prev = [...p.pos];
        p.pos = add(p.pos, scale(p.vel, dt));
        if (p.ticks % 3 === 0) this.surface.enqueue({ eventId: `burrow:${p.id}:${p.ticks}`, element: 'earth', position: [p.pos[0], 0, p.pos[2]], radius: 0.5, intensity: 0.4 });
        if (p.ticks >= p.eruptTick) {
          const sample = this.surface.sample(p.pos[0], p.pos[2]);
          const target = this._nearestEnemy(p, 1.6);
          if (target) this._projectileHit(p, target, { kind: 'body', material: 'cloth', point: add(target.root, [0, 0.4, 0]), normal: [0, 1, 0], zone: 'legs' }, t, { surface: sample, launch: true });
          else this._outcome({ kind: 'projectile-impact', projectile: p, surface: sample, position: [p.pos[0], 0, p.pos[2]], dir: [0, 1, 0] }, `erupt:${p.id}`, p.depth);
          continue;
        }
        void prev; live.push(p); continue;
      }
      const prev = [...p.pos];
      if (p.recipe === 'missile' && p.target) {
        const tg = this.fighters.get(p.target);
        const want = norm(sub(add(tg.root, [0, 1.2, 0]), p.pos));
        const sp = len(p.vel);
        p.vel = scale(norm(lerp(norm(p.vel), want, 0.12)), Math.min(16, sp + 0.35));
      } else if (p.recipe !== 'beam') p.vel = add(p.vel, [0, -9.8 * dt * (p.recipe === 'fragment-shard' ? 1 : 0.15), 0]);
      p.pos = add(p.pos, scale(p.vel, dt));
      let done = false;
      for (const other of [...this.fighters.values()].filter((o) => o.teamId !== p.teamId).sort((a, b) => (a.id < b.id ? -1 : 1))) {
        const op = poseAt(other, t);
        if (op.shield) {
          const sc = segSeg(prev, p.pos, op.shield.center, op.shield.center);
          if (sc.d2 <= op.shield.r * op.shield.r) {
            if (p.recipe === 'ricochet' && p.bounces < 2) {
              const n = op.shield.normal;
              p.vel = scale(sub(p.vel, scale(n, 2 * dot(p.vel, n))), 0.82);
              p.vel = add(p.vel, [0, -2.5, 0]);
              p.pos = add(sc.c2, scale(n, 0.05));
              p.bounces++; p.teamId = 'ricochet';
              this._outcome({ kind: 'projectile-impact', projectile: p, bounce: true, contact: { kind: 'shield', material: 'steel' }, position: sc.c2, dir: norm(p.vel), normal: n }, `bounce:${p.id}:${p.bounces}`, p.depth);
              break;
            }
            this._projectileHit(p, other, { kind: 'shield', material: 'steel', point: sc.c2, normal: op.shield.normal, zone: 'shield' }, t);
            done = true; break;
          }
        }
        for (const z of op.zones) {
          const zc = segSeg(prev, p.pos, z.a, z.b);
          if (zc.d2 <= (z.r + 0.02) ** 2) {
            const n = norm(sub(zc.c1, zc.c2));
            this._projectileHit(p, other, { kind: 'body', material: z.zone === 'torso' ? other.armor : z.material, point: add(zc.c2, scale(n, z.r)), normal: n, zone: z.zone }, t);
            done = true; break;
          }
        }
        if (done) break;
      }
      if (!done && p.pos[1] <= 0) {
        const hit = lerp(prev, p.pos, prev[1] / Math.max(1e-6, prev[1] - p.pos[1]));
        hit[1] = 0;
        const sample = this.surface.sample(hit[0], hit[2]);
        this.surface.enqueue({ eventId: `pimpact:${p.id}`, element: p.element, position: hit, radius: 0.4, intensity: 0.3 });
        if (p.recipe === 'ground-penetration' && p.mode === 'flight') {
          p.mode = 'burrow'; p.pos = hit; const d = norm([p.vel[0], 0, p.vel[2]]); p.vel = scale(d, 5.5); p.eruptTick = p.ticks + 14;
          this._outcome({ kind: 'projectile-impact', projectile: p, surface: sample, position: hit, dir: d, dive: true }, `dive:${p.id}`, p.depth);
          live.push(p); continue;
        }
        if (p.recipe === 'fragment' && p.depth === 0) this._burst(p, hit, t);
        this._outcome({ kind: 'projectile-impact', projectile: p, surface: sample, burst: p.recipe === 'fragment' && p.depth === 0, position: hit, dir: norm(p.vel) }, `pfloor:${p.id}`, p.depth);
        done = true;
      }
      if (!done && p.ticks < 120 && Math.abs(p.pos[0]) < 30 && Math.abs(p.pos[2]) < 30) live.push(p);
    }
    this.projectiles = live.concat(this._spawned ?? []);
    this._spawned = null;
  }

  _burst(p, at, t) {
    const kids = [];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3;
      kids.push({ id: `${p.id}/f${i}`, recipe: 'fragment-shard', ownerId: p.ownerId, teamId: p.teamId, element: p.element, pos: add(at, [0, 0.06, 0]), vel: [Math.cos(a) * 5.5, 4.2 + (i % 3) * 0.9, Math.sin(a) * 5.5], ticks: 0, bounces: 0, depth: p.depth + 1, mode: 'flight', parentId: p.id });
    }
    this._spawned = (this._spawned ?? []).concat(kids);
  }

  _beamTick(p, t) {
    const f = this.fighters.get(p.ownerId);
    const pose = poseAt(f, t);
    p.pos = [...pose.hand];
    if (p.ticks % 6 !== 3) return;
    const end = add(p.pos, scale(p.dir, 14));
    for (const other of [...this.fighters.values()].filter((o) => o.teamId !== p.teamId)) {
      for (const z of poseAt(other, t).zones) {
        const zc = segSeg(p.pos, end, z.a, z.b);
        if (zc.d2 <= z.r * z.r) {
          const n = norm(sub(zc.c1, zc.c2));
          this._projectileHit({ ...p, id: `${p.id}@${p.ticks}`, beamOf: p.id }, other, { kind: 'body', material: z.zone === 'torso' ? other.armor : z.material, point: add(zc.c2, scale(n, z.r)), normal: n, zone: z.zone }, t, { keep: true });
          return;
        }
      }
    }
  }

  _nearestEnemy(p, r) {
    let best = null, bd = r * r;
    for (const o of this.fighters.values()) {
      if (o.teamId === p.teamId) continue;
      const d = (o.root[0] - p.pos[0]) ** 2 + (o.root[2] - p.pos[2]) ** 2;
      if (d < bd) { bd = d; best = o; }
    }
    return best;
  }

  _projectileHit(p, target, contact, t, extra = {}) {
    this.stats.contacts++;
    const eventId = `hit:${p.id}:${target.id}`;
    const damage = contact.kind === 'shield' ? 0 : p.recipe === 'beam' ? 2 : p.recipe === 'fragment-shard' ? 1.5 : 5;
    this.ucsm.submit({ eventId, tick: this.ucsm.tick, type: 'hit', actorId: p.ownerId, ownerId: p.ownerId, teamId: this.fighters.get(p.ownerId).teamId, abilityUid: `lab/projectile-${p.recipe}`, castId: p.beamOf ?? p.id, element: p.element, targetIds: [target.id], position: snap3(contact.point), sourcePosition: snap3(this.fighters.get(p.ownerId).root), damage, depth: p.depth });
    this.ledger.set(eventId, { kind: 'projectile', projectile: p, targetId: target.id, contact, dir: norm(p.vel[0] || p.vel[2] ? p.vel : p.dir ?? [0, 0, 1]), tick: t, ...extra });
  }

  /* ---------------- formations ---------------- */

  _formationTick(t) {
    // An enemy body crossing a live conduit trips it (one hit per crossing).
    const live = [...this.anchors.values()].filter((a) => !a.broken).sort((a, b) => (a.id < b.id ? -1 : 1));
    if (live.length < 2) return;
    const byOwner = new Map();
    for (const a of live) byOwner.set(a.ownerId, [...(byOwner.get(a.ownerId) ?? []), a]);
    for (const [ownerId, list] of byOwner) {
      const owner = this.fighters.get(ownerId);
      const links = list.map((a, i) => [a, list[(i + 1) % list.length]]).slice(0, list.length === 2 ? 1 : list.length);
      for (const f of this._sortedOthers(owner)) {
        const prev = f._prevRoot ?? f.root;
        for (const [a, b] of links) {
          const c = segSeg(prev, f.root, a.position, b.position);
          const key = `${a.id}>${b.id}:${f.id}`;
          if (c.d2 < 0.0025 && !(this._crossed ??= new Set()).has(key)) {
            this._crossed.add(key);
            const eventId = `cross:${key}:${t}`;
            this.ucsm.submit({ eventId, tick: this.ucsm.tick, type: 'hit', ownerId, actorId: ownerId, teamId: owner.teamId, abilityUid: 'lab/formation-conduit', castId: key, element: a.element, targetIds: [f.id], position: snap3(c.c2), damage: 3 });
            this.ledger.set(eventId, { kind: 'cross', point: c.c2, targetId: f.id, element: a.element, dir: norm(sub(f.root, prev)) });
          }
        }
      }
    }
    for (const f of this.fighters.values()) f._prevRoot = [...f.root];
  }

  /* ---------------- commit → presentation ---------------- */

  _consume({ effects, cues }, t) {
    for (const e of effects) {
      if (e.kind === 'damage') {
        const eventId = e.effectId.slice('damage:'.length, -(e.targetId.length + 1));
        const led = this.ledger.get(eventId);
        if (!led) continue;
        this.ledger.delete(eventId);
        this.stats.committed++;
        this._committedHit(led, e, eventId, t);
      } else if (e.kind === 'kill') {
        const f = this.fighters.get(e.targetId);
        if (f) {
          const dir = norm([f.root[0] - e.from[0], 0, f.root[2] - e.from[1]]);
          this._setReaction(f, 'knockdown', dir, t);
          this._outcome({ kind: 'reaction-phase', reaction: 'knockdown', fighterId: f.id, position: f.root }, `ucsm-kill:${e.effectId}`, 1);
        }
        this.ucsm.settle(e.effectId, e.targetId);
      }
    }
    // Events UCSM refused never render (negative case, reported).
    for (const [eventId, led] of this.ledger) {
      if (led.kind === 'cast') continue;
      if (this.ucsm.rejected.some((r) => r.eventId === eventId)) { this.stats.rejectedByUcsm++; this._diag(`UCSM refused ${eventId}`); this.ledger.delete(eventId); }
    }
    for (const c of cues) {
      if (c.kind === 'reaction') this._outcome({ kind: 'ucsm-reaction', cue: c, position: c.position }, `rx:${c.reactionId}`, c.depth);
      else if (c.kind === 'region') {
        const led = this.ledger.get(c.regionId.slice(3));
        if (led?.kind === 'cast') this.ledger.delete(c.regionId.slice(3));
        const sample = this.surface.sample(c.shape.x, c.shape.z);
        this._outcome({ kind: 'ucsm-region', cue: c, sustained: (led?.durationTicks ?? 0) >= 45 && c.depth === 0, durationTicks: led?.durationTicks ?? 90, scorched: c.element === 'fire' && sample.flammability >= 0, position: [c.shape.x, 0, c.shape.z] }, `region:${c.regionId}`, c.depth);
      }
    }
  }

  _committedHit(led, effect, eventId, t) {
    const killed = effect.health === 0;
    if (led.kind === 'cross') {
      this._outcome({ kind: 'formation', phase: 'trigger-cross', params: { targetId: led.targetId, element: led.element }, position: led.point, dir: led.dir }, `trip:${eventId}`, 1);
      const f = this.fighters.get(led.targetId);
      if (f) this._setReaction(f, 'light-stagger', led.dir, t);
      return;
    }
    if (led.kind === 'projectile') {
      const f = this.fighters.get(led.targetId);
      const reaction = killed ? 'knockdown' : led.launch ? 'air-juggle' : led.contact.kind === 'shield' ? null : 'light-stagger';
      if (reaction && f) this._setReaction(f, reaction, led.dir, t);
      this._outcome({ kind: 'projectile-impact', projectile: led.projectile, contact: led.contact, targetId: led.targetId, reaction, surface: led.surface, damage: effect.amount, position: led.contact.point, dir: led.dir, normal: led.contact.normal }, `pimpact:${eventId}`, led.projectile.depth);
      if (!led.keep) led.projectile.ticks = 1e9;
      this.projectiles = this.projectiles.filter((p) => p.id !== led.projectile.id || led.keep);
      if (led.projectile.recipe === 'fragment' && led.projectile.depth === 0) this._burst(led.projectile, led.contact.point, t);
      return;
    }
    // melee
    const att = this.fighters.get(led.attackerId);
    const m = led.move;
    const o = { kind: 'melee', resolution: led.resolution, move: m, attackerId: led.attackerId, targetId: led.targetId, contact: led.contact, damage: effect.amount, health: effect.health, killed: killed && !led.prop, position: led.contact.point, dir: led.dir, normal: led.contact.normal, listenerDistance: len(sub(led.contact.point, this.listener)), element: led.element ?? att.action?.imbue ?? att.element };
    if (led.prop) {
      const p = this.props.get(led.targetId) ?? this.anchors.get(led.targetId);
      if (this.anchors.has(led.targetId)) {
        this._outcome(o, `melee:${eventId}`, 0);
        if (killed) this.breakAnchor(led.targetId, 1);
        return;
      }
      if (o.element === 'fire' && p.material === 'wood') { p.char = Math.min(1, p.char + 0.55); if (p.char >= 1 && !p.charred) { p.charred = true; o.charred = true; } }
      if (killed && !p.broken) { p.broken = true; o.propBroke = p.kind === 'wall' ? 'wall' : p.material; }
      o.hitStopTicks = m.kind === 'heavy' ? HIT_STOP.heavy : 2;
      this._applyHitStop([att], o.hitStopTicks);
      this._outcome(o, `melee:${eventId}`, 0);
      return;
    }
    const def = this.fighters.get(led.targetId);
    const back = led.dir;
    switch (led.resolution) {
      case 'parry-perfect':
        this._setReaction(att, 'heavy-stagger', scale(back, -1), t);
        o.reaction = 'heavy-stagger'; o.reactorId = att.id;
        def.counter = { untilTick: t + COUNTER_WINDOW_TICKS };
        o.counterWindowTicks = COUNTER_WINDOW_TICKS;
        o.hitStopTicks = HIT_STOP.parry;
        break;
      case 'clash':
        this._setReaction(att, 'light-stagger', scale(back, -1), t);
        o.reaction = 'light-stagger'; o.reactorId = att.id;
        def.action = null;
        o.hitStopTicks = HIT_STOP.clash;
        break;
      case 'parry-partial': this._setReaction(def, 'light-stagger', back, t); o.reaction = 'light-stagger'; break;
      case 'guard-crush': this._setReaction(def, 'heavy-stagger', back, t, 1.4); o.reaction = 'heavy-stagger'; o.hitStopTicks = HIT_STOP.heavy; break;
      case 'shield-rebound': this._setReaction(att, 'light-stagger', scale(back, -1), t); o.reaction = 'light-stagger'; o.reactorId = att.id; break;
      case 'deflection': break;
      default: {
        if (led.contact.zone === 'torso' && def.armor === 'armor') {
          def.armorIntegrity -= effect.amount * 0.09;
          if (def.armorIntegrity <= 0) { def.armor = 'cloth'; o.armorBroke = true; }
        }
        const kind = killed || led.opts?.knockdown ? 'knockdown' : led.opts?.launch ? 'air-juggle' : m.kind === 'kinetic' ? 'knockback' : m.kind === 'heavy' ? 'heavy-stagger' : 'light-stagger';
        this._setReaction(def, kind, back, t);
        o.reaction = kind;
        o.hitStopTicks = killed ? HIT_STOP.kill : m.kind === 'heavy' ? HIT_STOP.heavy : m.kind === 'kinetic' ? HIT_STOP.kinetic : 2;
      }
    }
    if (o.hitStopTicks) this._applyHitStop([att, def], o.hitStopTicks);
    this._outcome(o, `melee:${eventId}`, 0);
  }

  /** Hit stop is a host rule: both bodies' timelines pause the same number of ticks on every client. */
  _applyHitStop(list, ticks) {
    if (!this.hitStop || !ticks) return;
    for (const f of list) {
      if (f?.action) {
        const a = f.action;
        if (a.spec?.path) {
          a.heldAt = Math.max(a.heldAt ?? 0, this.tick - a.startTick);
          a.holdUntil = Math.max(a.holdUntil ?? this.tick, this.tick) + ticks;
        }
        a.startTick += ticks;
      }
      if (f?.reaction) f.reaction.startTick += Math.floor(ticks / 2);
    }
  }

  /** Route an authorised outcome to presentation cues. */
  _outcome(o, baseId, depth) {
    const list = routeOutcome(o);
    this.log.push({ tick: this.tick, kind: o.kind, baseId, presets: list.map((x) => x.presetId), resolution: o.resolution, damage: o.damage });
    if (this.log.length > 200) this.log.shift();
    for (const item of list) {
      const cue = { ...item, eventId: `${baseId}#${item.presetId}`, parentId: baseId, tick: this.tick, depth, position: o.position ?? [0, 0, 0], dir: o.dir ?? [0, 0, 1], normal: o.normal ?? [0, 1, 0], element: item.element ?? o.element ?? o.params?.element ?? o.cue?.element ?? 'force', sourceId: o.attackerId ?? o.sourceId ?? o.fighterId ?? null, targetId: o.targetId ?? null, intensity: o.killed ? 1.5 : o.move?.kind === 'heavy' ? 1.3 : 1, outcome: o.kind, resolution: o.resolution ?? null, damage: o.damage ?? null };
      if (this.presentation.accept(cue, this.tick)) { this.stats.cues++; for (const fn of this.cueListeners) fn(cue); }
    }
  }

  onCue(fn) { this.cueListeners.add(fn); return () => this.cueListeners.delete(fn); }
}
