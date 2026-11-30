import { LabHost, COUNTER_WINDOW_TICKS } from '../core/LabHost.js';
import { MOVES } from '../core/moves.js';
import { WEAPONS } from '../core/arsenal.js';
import { actionMove, poseAt, REACTIONS, TICK_RATE } from '../core/rig.js';
import { add, sub, scale, dot, norm, len, lerp, segSeg, snap3, hash01 } from '../core/math.js';
import { weaponMove } from './weapon-handling.mjs';
import { GUARD, MODS, TACTICAL } from './data.js';
import { rayPlatforms, groundAt } from './terrain.js';

/**
 * The arena host: the lab host with game rules on top.
 *
 * Contacts are still found by the same 30 Hz weapon sweep; what changes is
 * how a contact *resolves* before it goes to UCSM (facing guard, perfect
 * parry, cyborg-style deflect, invulnerable dodge frames, backstab, high
 * ground, stance multipliers, a hidden d20 for crits) and what the committed
 * outcome *does* afterwards (ki/posture damage, guard breaks, super armour,
 * re-launch juggles). Hitscan guns and area abilities are new contact
 * sources on the same path. UCSM still commits every point of damage once,
 * and the router still turns committed outcomes into the 72 recipes.
 *
 * Game-facing notifications (damage numbers, style, drops) leave through
 * `this.events`, which the controller drains; they carry no authority.
 */
const ZONE_MULT = { head: 1.4, torso: 1, legs: 0.8 };
const CHUNK = 10; // UCSM caps one hit at 10: larger blows commit as several events of one cast

export const fwd = (yaw) => [Math.sin(yaw), 0, Math.cos(yaw)];
const flat = (v) => { const n = norm([v[0], 0, v[2]]); return Number.isFinite(n[0]) ? n : [0, 0, 1]; };

export class ArenaHost extends LabHost {
  constructor(opts = {}) {
    super(opts);
    this.events = [];
    this.cfg = { friendlyFire: false };
  }

  emit(kind, data) { this.events.push({ kind, tick: this.tick, ...data }); }

  /** Per-fighter combat state the game layer reads and writes. */
  combat(f) {
    return (f.c ??= { ki: 100, kiMax: 100, kiDelay: 0, broken: 0, guardBroken: 0, iframes: -1, dodgeStart: -99, deflectTick: -99, moveDir: [0, 0, 0], superArmor: false, mult: 1, kiCostMult: 1, lastHitTick: -99, archetype: null });
  }

  /** A target is in front of `f` when the attacker sits inside its guard arc. */
  facing(f, fromPos) { return dot(fwd(f.yaw), flat(sub(fromPos, f.root))) > GUARD.arc; }

  /* ---------------- contact resolution ---------------- */

  moveFor(fighter, moveId) { return fighter && weaponMove(fighter, moveId); }

  _sweep(f, t) {
    if (f.action?.opts?.noContact) return;
    super._sweep(f, t);
  }

  _melee(att, def, contact, t) {
    const m = actionMove(att.action);
    const opts = att.action.opts ?? {};
    const dc = this.combat(def), ac = this.combat(att);
    // Invulnerable dodge frames: the blade passes through. The controller hears about it (perfect dodge).
    if (t <= dc.iframes) { this.emit('evade', { attackerId: att.id, targetId: def.id, perfect: t - dc.dodgeStart <= (dc.perfectWindow ?? 5), position: contact.point }); return; }
    this.stats.contacts++;
    const dir = norm(contact.vel);
    const front = this.facing(def, att.root);
    const unblockable = !!opts.unblockable;
    let resolution = 'hit', mult = ZONE_MULT[contact.zone] ?? 1;
    const guardAge = def.guard ? t - def.guard.sinceTick : Infinity;
    const deflect = def.id === 'player' && t - dc.deflectTick <= GUARD.deflectTicks && dot(dc.moveDir, flat(sub(att.root, def.root))) > 0.45;
    if (contact.kind === 'blade' && def.action && !def.guard) { resolution = 'clash'; mult = 0; }
    else if (def.guard && front) {
      if (guardAge <= GUARD.perfectTicks && !unblockable) { resolution = 'parry-perfect'; mult = 0; }
      else if (unblockable || (m.kind === 'heavy' && dc.ki <= (opts.kiDmg ?? 20))) { resolution = 'guard-crush'; mult = 0.6; }
      else if (def.offhand === 'shield') { resolution = 'shield-rebound'; mult = 0; }
      else { resolution = 'parry-partial'; mult = GUARD.chip; }
      contact = { ...contact, kind: def.offhand === 'shield' ? 'shield' : 'blade', material: 'steel', zone: def.offhand === 'shield' ? 'shield' : 'blade' };
    } else if (deflect && front && !unblockable) {
      resolution = 'parry-perfect'; mult = 0;
      contact = { ...contact, kind: 'blade', material: 'steel', zone: 'blade' };
      if (def.action) def.action = null;
    } else if (contact.kind === 'shield') { resolution = 'shield-rebound'; mult = 0; }
    else if (contact.material === 'armor' && def.armor === 'armor') mult *= 0.85;

    const mods = [];
    let crit = false, roll = null;
    const eventId = `hit:${att.action.swingId}:${def.id}`;
    if (resolution === 'hit') {
      if (!front || opts.backstab) { mult *= att.id === 'player' || opts.backstab ? MODS.backstab : 1.2; mods.push(att.id === 'player' ? 'Backstab' : 'Flanked'); }
      if (att.root[1] - def.root[1] >= MODS.highGroundY) { mult *= MODS.highGround; mods.push('High ground'); }
      if (def.reaction?.kind === 'air-juggle') { mult *= MODS.airborne; mods.push('Airborne'); }
      if (dc.broken > t) mods.push('Broken');
      if (att.id === 'player') {
        const range = TACTICAL.baseCrit + (mods.includes('Backstab') ? TACTICAL.backstabCrit : 0) + (mods.includes('High ground') ? TACTICAL.highGroundCrit : 0);
        roll = 1 + Math.floor(hash01(eventId) * 20);
        if (opts.crit || roll >= 21 - range) { crit = true; mult *= MODS.crit; mods.push('Critical'); }
      }
    }
    const damage = (opts.damage ?? m.damage) * mult * (opts.mult ?? 1) * (ac.mult ?? 1);
    const kiDmg = resolution === 'parry-perfect' ? 0 : (opts.kiDmg ?? m.damage * 2.5) * (m.hitStopScale ?? 1) * (resolution === 'hit' ? 1 : 0.8) * (crit ? 1.3 : 1);
    this._commitDamage(eventId, att, def, damage, {
      abilityUid: `arena/melee-${m.base ?? m.id}`, castId: att.action.swingId, element: att.action.imbue, position: contact.point,
      ledger: { kind: 'melee', resolution, move: m, attackerId: att.id, targetId: def.id, contact, dir, tick: t, opts, game: { crit, roll, mods, kiDmg, front } }
    });
  }

  /** Submit `damage` as one or more UCSM hits of one cast; the ledgered (presented) event goes last so it sees the final health. */
  _commitDamage(eventId, att, def, damage, { abilityUid, castId, element, position, ledger, depth = 0 }) {
    let rest = Math.max(0, damage);
    let k = 0;
    while (rest > CHUNK + 1e-9) {
      const id = `${eventId}+${k++}`;
      this.ucsm.submit({ eventId: id, tick: this.ucsm.tick, type: 'hit', actorId: att.id, ownerId: att.id, teamId: att.teamId, abilityUid, castId, element, targetIds: [def.id], position: snap3(position), sourcePosition: snap3(att.root), damage: CHUNK, intensity: 1, depth });
      this.ledger.set(id, { kind: 'extra', targetId: def.id });
      rest -= CHUNK;
    }
    this.ucsm.submit({ eventId, tick: this.ucsm.tick, type: 'hit', actorId: att.id, ownerId: att.id, teamId: att.teamId, abilityUid, castId, element, targetIds: [def.id], position: snap3(position), sourcePosition: snap3(att.root), damage: rest, intensity: 1, depth });
    this.ledger.set(eventId, { ...ledger, total: damage });
    return eventId;
  }

  /* ---------------- guns ---------------- */

  /** Nearest thing a ray meets: an enemy hit zone, a raised shield, a platform, or the floor. */
  raycast(origin, dir, maxT, { teamId = null, ignore = null } = {}) {
    const end = add(origin, scale(dir, maxT));
    let best = { t: maxT, kind: 'none', point: end };
    const plat = rayPlatforms(origin, dir, maxT);
    if (plat < best.t) best = { t: plat, kind: 'platform', point: add(origin, scale(dir, plat)) };
    if (dir[1] < -1e-6) {
      const tf = -origin[1] / dir[1];
      if (tf > 0 && tf < best.t) best = { t: tf, kind: 'floor', point: add(origin, scale(dir, tf)) };
    }
    for (const f of [...this.fighters.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (f.id === ignore || (teamId && f.teamId === teamId) || this.ucsm.entities.get(f.id)?.alive === false) continue;
      const pose = poseAt(f, this.tick);
      if (pose.shield && f.guard) {
        const c = segSeg(origin, end, pose.shield.center, pose.shield.center);
        const tt = len(sub(c.c1, origin));
        if (c.d2 <= pose.shield.r ** 2 && tt < best.t && this.facing(f, origin)) best = { t: tt, kind: 'shield', fighter: f, point: c.c2, normal: pose.shield.normal, zone: 'shield' };
      }
      for (const z of pose.zones) {
        const c = segSeg(origin, end, z.a, z.b);
        if (c.d2 > (z.r + 0.015) ** 2) continue;
        const tt = len(sub(c.c1, origin));
        if (tt < best.t) {
          const n = norm(sub(c.c1, c.c2));
          best = { t: tt, kind: 'body', fighter: f, point: add(c.c2, scale(n, z.r)), normal: n, zone: z.zone, material: z.zone === 'torso' ? f.armor : z.material };
        }
      }
    }
    return best;
  }

  /**
   * One hitscan ray from a muzzle. A body hit becomes a UCSM hit; a floor or
   * platform hit becomes a surface contact (dust, splash) through the Biome layer.
   */
  hitscan(shooterId, origin, dir, gun, { shotId, pellet = 0, mods = [], crit = false, mult = 1, headshot = false } = {}) {
    const att = this.fighters.get(shooterId);
    const r = this.raycast(origin, dir, gun.range, { teamId: att.teamId });
    const pid = `${shotId}/${pellet}`;
    const proj = { id: pid, recipe: 'bullet', depth: 0, element: gun.element };
    if (r.kind === 'floor' || r.kind === 'platform') {
      const sample = this.surface.sample(r.point[0], r.point[2]);
      if (r.kind === 'floor') this.surface.enqueue({ eventId: `bullet:${pid}`, element: gun.element, position: [r.point[0], 0, r.point[2]], radius: 0.25, intensity: 0.15 });
      if (pellet % 3 === 0) this._outcome({ kind: 'projectile-impact', projectile: proj, surface: r.kind === 'floor' ? sample : { ...sample, material: 'stone' }, position: r.point, dir }, `ground:${pid}`, 0);
    } else if (r.kind === 'shield') {
      this._outcome({ kind: 'projectile-impact', projectile: proj, contact: { kind: 'shield', material: 'steel' }, position: r.point, dir, normal: r.normal }, `shield:${pid}`, 0);
      this.combat(r.fighter).ki -= gun.kiDmg * 1.5;
    } else if (r.kind === 'body') {
      const def = r.fighter, dist = r.t;
      const fall = gun.falloff ? Math.max(0.35, 1 - Math.max(0, dist - gun.falloff[0]) / Math.max(1, gun.falloff[1] - gun.falloff[0])) : 1;
      const tags = [...mods];
      let m = mult * fall;
      if (r.zone === 'head' || headshot) { m *= gun.headshot ?? 1.5; tags.push('Headshot'); }
      if (!this.facing(def, origin)) { m *= MODS.backstab; tags.push('Flank'); }
      if (att.root[1] - def.root[1] >= MODS.highGroundY) { m *= MODS.highGround; tags.push('High ground'); }
      if (crit) m *= MODS.crit;
      const eventId = `hit:${pid}:${def.id}`;
      this.stats.contacts++;
      this._commitDamage(eventId, att, def, gun.damage * m, {
        abilityUid: `arena/gun-${gun.id ?? 'gun'}`, castId: shotId, element: gun.element, position: r.point,
        ledger: { kind: 'gun', gun, shotId, pellet, attackerId: shooterId, targetId: def.id, contact: { kind: 'body', material: r.material, point: r.point, normal: r.normal, zone: r.zone }, dir, dist, tick: this.tick, game: { mods: tags, crit, kiDmg: gun.kiDmg } }
      });
      if (gun.chain) this._chain(att, def, gun, shotId);
    }
    return r;
  }

  /** Arc caster: the bolt jumps to the nearest foes around the struck one. */
  _chain(att, from, gun, shotId) {
    const near = [...this.fighters.values()]
      .filter((o) => o.teamId !== att.teamId && o.id !== from.id && this.ucsm.entities.get(o.id)?.alive !== false && len(sub(o.root, from.root)) <= gun.chain.radius)
      .sort((a, b) => len(sub(a.root, from.root)) - len(sub(b.root, from.root)) || (a.id < b.id ? -1 : 1))
      .slice(0, gun.chain.count);
    for (const o of near) {
      const eventId = `hit:${shotId}/chain:${o.id}`;
      const p = add(o.root, [0, 1.2, 0]);
      this._commitDamage(eventId, att, o, gun.chain.damage, { abilityUid: 'arena/gun-arc-chain', castId: shotId, element: gun.element, position: p, ledger: { kind: 'gun', gun, shotId, chain: true, from: add(from.root, [0, 1.2, 0]), attackerId: att.id, targetId: o.id, contact: { kind: 'body', material: 'cloth', point: p, normal: [0, 1, 0], zone: 'torso' }, dir: flat(sub(o.root, from.root)), tick: this.tick, game: { mods: ['Chain'], kiDmg: 2 } } });
    }
    if (near.length) this.emit('chain', { from: add(from.root, [0, 1.2, 0]), to: near.map((o) => add(o.root, [0, 1.2, 0])) });
  }

  /* ---------------- areas (abilities, plunges, splash) ---------------- */

  /**
   * Everything hostile within `radius` of `center` takes a hit from `ownerId`.
   * Damage falls off toward the rim; each target is its own UCSM event of one cast.
   */
  areaHit(ownerId, center, { radius, damage, element = 'force', kiDmg = 10, reaction = null, abilityUid = 'arena/area', castId, height = 2.6, falloff = 0.5, tags = [], exclude = [] }) {
    const att = this.fighters.get(ownerId);
    const cast = castId ?? this._id(`area:${ownerId}`);
    const hits = [];
    for (const o of [...this.fighters.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (o.teamId === att.teamId || exclude.includes(o.id) || this.ucsm.entities.get(o.id)?.alive === false) continue;
      const d = Math.hypot(o.root[0] - center[0], o.root[2] - center[2]);
      if (d > radius || Math.abs(o.root[1] - center[1]) > height) continue;
      if (t_iframe(this, o)) { this.emit('evade', { attackerId: ownerId, targetId: o.id, perfect: false, position: o.root }); continue; }
      const k = 1 - falloff * (d / radius);
      const p = add(o.root, [0, 1.0, 0]);
      const eventId = `hit:${cast}:${o.id}`;
      this._commitDamage(eventId, att, o, damage * k, { abilityUid, castId: cast, element, position: p, ledger: { kind: 'area', attackerId: ownerId, targetId: o.id, contact: { kind: 'body', material: o.armor === 'armor' ? 'armor' : 'cloth', point: p, normal: flat(sub(o.root, center)), zone: 'torso' }, dir: flat(sub(o.root, center)), tick: this.tick, reaction, abilityUid, game: { mods: tags, kiDmg: kiDmg * k } } });
      hits.push(o.id);
    }
    return { castId: cast, hits };
  }

  /** A scripted blow that needs no sweep (finishers, planned strikes, cuts): it still commits through UCSM. */
  directHit(att, def, { damage, element = 'force', kiDmg = 0, reaction = 'heavy-stagger', abilityUid, castId, point, dir, kind = 'direct', move = null, tags = [], crit = false, ledgerExtra = {} }) {
    const eventId = `hit:${castId ?? this._id(`direct:${att.id}`)}:${def.id}`;
    const p = point ?? add(def.root, [0, 1.2, 0]);
    this.stats.contacts++;
    return this._commitDamage(eventId, att, def, damage, { abilityUid, castId: castId ?? eventId, element, position: p, ledger: { kind, move, attackerId: att.id, targetId: def.id, contact: { kind: 'body', material: def.armor === 'armor' ? 'armor' : 'organic', point: p, normal: dir ? scale(dir, -1) : [0, 1, 0], zone: 'torso' }, dir: dir ?? flat(sub(def.root, att.root)), tick: this.tick, reaction, game: { mods: tags, kiDmg, crit }, ...ledgerExtra } });
  }

  /* ---------------- projectiles ---------------- */

  _projectileHit(p, target, contact, t, extra = {}) {
    const dc = this.combat(target);
    if (t <= dc.iframes) { this.emit('evade', { attackerId: p.ownerId, targetId: target.id, perfect: t - dc.dodgeStart <= (dc.perfectWindow ?? 5), position: contact.point }); return; }
    const owner = this.fighters.get(p.ownerId);
    // A perfectly timed guard throws a bolt back at whoever loosed it.
    // [combat-dynamics] judge facing from where the bolt entered this tick: a fast bolt's
    // post-step position can already be behind the guard it struck (upstream read p.pos).
    const from = sub(p.pos, scale(p.vel, 1 / TICK_RATE));
    if (target.guard && this.facing(target, from) && p.recipe === 'bolt-flight') {
      const age = t - target.guard.sinceTick;
      if (age <= GUARD.perfectTicks + 3 && owner) {
        const back = norm(sub(add(owner.root, [0, 1.3, 0]), contact.point));
        const np = { id: `${p.id}/reflect`, recipe: 'bolt-flight', ownerId: target.id, teamId: target.teamId, element: 'force', pos: add(contact.point, scale(back, 0.3)), vel: scale(back, 30), target: null, ticks: 0, bounces: 0, depth: 0, mode: 'flight', parentId: p.id, reflected: true };
        this._spawned = (this._spawned ?? []).concat([np]);
        this._outcome({ kind: 'projectile-launch', projectile: np, position: np.pos, dir: back, sourceId: target.id }, np.id, 0);
        this._outcome({ kind: 'melee', resolution: 'parry-perfect', move: MOVES.slash, attackerId: p.ownerId, targetId: target.id, contact: { kind: 'blade', material: 'steel', point: contact.point }, position: contact.point, dir: back, normal: back, listenerDistance: 3, hitStopTicks: 3 }, `reflect:${p.id}`, 0);
        this.emit('reflect', { targetId: target.id, position: contact.point });
        return;
      }
      if (age > 0) {
        // blocked: chip ki, no damage
        dc.ki -= 8;
        this._outcome({ kind: 'projectile-impact', projectile: p, contact: { kind: 'shield', material: 'steel' }, position: contact.point, dir: norm(p.vel), normal: contact.normal }, `block:${p.id}`, p.depth);
        this.emit('blocked', { targetId: target.id, position: contact.point, ki: 8 });
        return;
      }
    }
    this.stats.contacts++;
    const eventId = `hit:${p.id}:${target.id}`;
    const base = contact.kind === 'shield' ? 0 : p.damage ?? (p.recipe === 'beam' ? 2 : p.recipe === 'fragment-shard' ? 1.5 : 5);
    const mult = contact.zone === 'head' ? 1.5 : 1;
    this._commitDamage(eventId, owner ?? { id: p.ownerId, teamId: p.teamId, root: p.pos }, target, base * mult, {
      abilityUid: `arena/projectile-${p.recipe}`, castId: p.beamOf ?? p.id, element: p.element, position: contact.point, depth: p.depth,
      ledger: { kind: 'projectile', projectile: p, targetId: target.id, contact, dir: norm(p.vel[0] || p.vel[2] ? p.vel : p.dir ?? [0, 0, 1]), tick: t, ...extra, game: { mods: contact.zone === 'head' ? ['Headshot'] : [], kiDmg: p.kiDmg ?? 6 } }
    });
  }

  /** Projectiles stop on the raised platforms too (cover is real). */
  _projectileTick(t) {
    super._projectileTick(t);
    const keep = [];
    for (const p of this.projectiles) {
      const gy = p.mode === 'flight' ? groundAt(p.pos[0], p.pos[2]) : 0;
      if (gy > 0 && p.pos[1] > 0 && p.pos[1] < gy) {
        const at = [p.pos[0], gy, p.pos[2]];
        const burst = p.recipe === 'fragment' && p.depth === 0;
        if (burst) this._burst(p, at, t);
        this._outcome({ kind: 'projectile-impact', projectile: p, surface: { ...this.surface.sample(at[0], at[2]), material: 'stone' }, burst, position: at, dir: norm(p.vel) }, `pplat:${p.id}`, p.depth);
        continue;
      }
      keep.push(p);
    }
    this.projectiles = keep;
  }

  _burst(p, at, t) {
    super._burst(p, at, t);
    if (p.splash && !p._splashed) {
      p._splashed = true;
      this.areaHit(p.ownerId, at, { radius: p.splash.radius, damage: p.splash.damage, element: p.element, kiDmg: p.kiDmg ?? 20, reaction: 'knockback', abilityUid: 'arena/havoc-splash', castId: `splash:${p.id}`, tags: ['Splash'] });
      this.cast(p.ownerId, p.element, at, { radius: p.splash.radius * 0.7, durationTicks: 60 });
    }
  }

  /* ---------------- commit → rules → presentation ---------------- */

  _consume(drained, t) {
    for (const e of drained.effects) if (e.kind === 'kill') this.emit('ucsm-kill', { targetId: e.targetId, from: e.from, reactionId: e.reactionId });
    for (const c of drained.cues) if (c.kind === 'reaction') this.emit('reaction', { name: c.name, position: c.position, elements: c.elements, tier: c.tier });
    super._consume(drained, t);
  }

  _committedHit(led, effect, eventId, t) {
    if (led.kind === 'extra') return;
    const killed = effect.health === 0;
    const def = this.fighters.get(led.targetId);
    const total = led.total ?? effect.amount;
    if (def && !led.prop) {
      this.combat(def).lastHitTick = t;
      this.emit('damage', { targetId: def.id, attackerId: led.attackerId ?? led.projectile?.ownerId, amount: total, health: effect.health, killed, position: led.contact?.point ?? def.root, mods: led.game?.mods ?? [], crit: !!led.game?.crit, roll: led.game?.roll ?? null, source: led.kind, resolution: led.resolution ?? 'hit', element: effect.element, move: led.move?.base ?? led.move?.id ?? null, gun: led.gun?.id ?? null, plane: led.plane ?? null, tag: led.tag ?? null });
    }
    if (led.kind === 'melee' && !led.prop) return this._meleeRules(led, effect, eventId, t, killed);
    if (led.kind === 'gun' || led.kind === 'area' || led.kind === 'direct' || led.kind === 'cut') return this._contactRules(led, effect, eventId, t, killed);
    if (led.kind === 'projectile') {
      const p = led.projectile;
      let reaction = killed ? 'knockdown' : led.launch ? 'air-juggle' : led.contact.kind === 'shield' ? null : 'light-stagger';
      if (def) {
        this._ki(def, led.game?.kiDmg ?? 6, t);
        reaction = this._reactionFor(def, reaction, killed, t);
        if (reaction) this._setReactionKeepAir(def, reaction, led.dir, t);
      }
      this._outcome({ kind: 'projectile-impact', projectile: p, contact: led.contact, targetId: led.targetId, reaction, surface: led.surface, damage: effect.amount, position: led.contact.point, dir: led.dir, normal: led.contact.normal }, `pimpact:${eventId}`, p.depth);
      if (!led.keep) p.ticks = 1e9;
      this.projectiles = this.projectiles.filter((q) => q.id !== p.id || led.keep);
      if (p.recipe === 'fragment' && p.depth === 0) this._burst(p, led.contact.point, t);
      return;
    }
    return super._committedHit(led, effect, eventId, t);
  }

  /** Ki/posture: drains on every committed blow; at zero a foe is broken (finisher open), the player exhausted. */
  _ki(f, amount, t) {
    const c = this.combat(f);
    if (!amount || c.broken > t) return;
    c.ki -= amount;
    c.kiDelay = t + 24;
    if (c.ki <= 0) {
      c.ki = 0;
      if (f.id === 'player') { c.guardBroken = t + 42; this._setReaction(f, 'heavy-stagger', fwd(f.yaw + Math.PI), t, 0.6); this.emit('exhausted', { targetId: f.id, position: f.root }); }
      else { c.broken = t + 96; this._setReaction(f, 'heavy-stagger', fwd(f.yaw + Math.PI), t, 0.7); this.emit('broken', { targetId: f.id, position: add(f.root, [0, 1.8, 0]) }); }
    }
  }

  _reactionFor(def, kind, killed, t) {
    if (!kind) return null;
    const c = this.combat(def);
    if (killed) return 'knockdown';
    if (c.broken > t) return kind === 'air-juggle' || kind === 'knockdown' ? kind : null; // a broken foe stays rooted for the finisher
    if (c.superArmor && (kind === 'light-stagger' || kind === 'heavy-stagger' || kind === 'air-juggle' || kind === 'knockback')) return null;
    return kind;
  }

  _setReactionKeepAir(def, kind, dir, t, s = 1) {
    // Re-launching a body already in the air keeps it there: bank its height into the root first.
    if (kind === 'air-juggle' && def.reaction?.kind === 'air-juggle') {
      const pose = poseAt(def, t);
      def.root = [def.root[0], def.root[1] + pose.reaction.dy * 0.85, def.root[2]];
      this._setReaction(def, kind, dir, t, 0.25);
      def.reaction.relaunch = true;
      return;
    }
    this._setReaction(def, kind, dir, t, s);
  }

  _meleeRules(led, effect, eventId, t, killed) {
    const att = this.fighters.get(led.attackerId);
    const def = this.fighters.get(led.targetId);
    const m = led.move, opts = led.opts ?? {};
    const o = { kind: 'melee', resolution: led.resolution, move: m, attackerId: att.id, targetId: def.id, contact: led.contact, damage: effect.amount, health: effect.health, killed, position: led.contact.point, dir: led.dir, normal: led.contact.normal, listenerDistance: len(sub(led.contact.point, this.listener)), element: att.action?.imbue ?? att.element };
    const back = led.dir;
    const dc = this.combat(def), ac = this.combat(att);
    switch (led.resolution) {
      case 'parry-perfect':
        this._setReaction(att, 'heavy-stagger', scale(back, -1), t);
        o.reaction = 'heavy-stagger'; o.reactorId = att.id;
        def.counter = { untilTick: t + COUNTER_WINDOW_TICKS };
        o.counterWindowTicks = COUNTER_WINDOW_TICKS;
        o.hitStopTicks = 6;
        this._ki(att, 38, t);
        this.emit('parry', { attackerId: att.id, targetId: def.id, position: led.contact.point, deflect: !def.guard });
        break;
      case 'clash':
        this._setReaction(att, 'light-stagger', scale(back, -1), t);
        o.reaction = 'light-stagger'; o.reactorId = att.id;
        def.action = null; o.hitStopTicks = 4;
        break;
      case 'parry-partial':
      case 'shield-rebound': {
        const cost = (led.game?.kiDmg ?? 10) * (def.id === 'player' ? 0.8 : 1);
        this._ki(def, cost, t);
        if (led.resolution === 'shield-rebound' && dc.broken <= t) { this._setReaction(att, 'light-stagger', scale(back, -1), t); o.reaction = 'light-stagger'; o.reactorId = att.id; }
        this.emit('blocked', { targetId: def.id, attackerId: att.id, position: led.contact.point, ki: cost });
        break;
      }
      case 'guard-crush':
        def.guard = null;
        this._ki(def, Math.max(30, led.game?.kiDmg ?? 30), t);
        if (dc.broken <= t) this._setReaction(def, 'heavy-stagger', back, t, 1.4);
        o.reaction = 'heavy-stagger'; o.hitStopTicks = 5;
        this.emit('guard-crush', { targetId: def.id, position: led.contact.point });
        break;
      default: {
        if (led.contact.zone === 'torso' && def.armor === 'armor') {
          def.armorIntegrity -= effect.amount * 0.06;
          if (def.armorIntegrity <= 0) { def.armor = 'cloth'; o.armorBroke = true; }
        }
        this._ki(def, led.game?.kiDmg, t);
        let kind = opts.knockdown ? 'knockdown' : opts.launch ? 'air-juggle' : opts.knockback || m.kind === 'kinetic' ? 'knockback' : m.kind === 'heavy' ? 'heavy-stagger' : 'light-stagger';
        if (def.reaction?.kind === 'air-juggle' && !opts.knockdown) kind = 'air-juggle';
        kind = this._reactionFor(def, kind, killed, t);
        if (kind) { this._setReactionKeepAir(def, kind, back, t); o.reaction = kind; }
        else if (!killed) this.emit('armor-flinch', { targetId: def.id, position: led.contact.point });
        o.hitStopTicks = killed ? 8 : m.kind === 'heavy' ? 5 : 2;
        ac.comboHits = (ac.comboHits ?? 0) + 1;
      }
    }
    if (o.hitStopTicks) {
      o.hitStopTicks = Math.max(1, Math.round(o.hitStopTicks * (m.hitStopScale ?? 1)));
      this._applyHitStop([att, def], o.hitStopTicks);
    }
    this._outcome(o, `melee:${eventId}`, 0);
  }

  /** Guns, areas, scripted blows and cuts share one rule: ki, a reaction class, and a projectile-impact outcome for the router. */
  _contactRules(led, effect, eventId, t, killed) {
    const def = this.fighters.get(led.targetId);
    if (!def) return;
    this._ki(def, led.game?.kiDmg ?? 0, t);
    let kind = led.reaction;
    if (led.kind === 'gun') {
      const g = led.gun;
      kind = g.knock && led.dist < 5.5 && led.pellet === 0 ? 'knockback' : (led.pellet === 0 && (led.contact.zone === 'head' || effect.amount >= 5)) ? 'light-stagger' : null;
    }
    if (def.reaction?.kind === 'air-juggle' && kind && kind !== 'knockdown') kind = 'air-juggle';
    kind = this._reactionFor(def, kind, killed, t);
    if (kind) this._setReactionKeepAir(def, kind, led.dir, t);
    else if (!killed && led.kind !== 'gun') this.emit('armor-flinch', { targetId: def.id, position: led.contact.point });
    if (led.kind === 'direct' && led.move) {
      const att = this.fighters.get(led.attackerId);
      const o = { kind: 'melee', resolution: 'hit', move: led.move, attackerId: led.attackerId, targetId: def.id, contact: led.contact, damage: effect.amount, health: effect.health, killed, position: led.contact.point, dir: led.dir, normal: led.contact.normal, listenerDistance: len(sub(led.contact.point, this.listener)), element: att?.element ?? 'force', reaction: kind, hitStopTicks: killed ? 8 : 5 };
      this._applyHitStop([att, def], o.hitStopTicks);
      return this._outcome(o, `direct:${eventId}`, 0);
    }
    this._outcome({ kind: 'projectile-impact', projectile: { id: eventId, recipe: led.kind === 'gun' ? 'bullet' : led.kind, depth: 0 }, contact: led.contact, targetId: def.id, reaction: kind, damage: effect.amount, position: led.contact.point, dir: led.dir, normal: led.contact.normal }, `${led.kind}:${eventId}`, 0);
  }
}

function t_iframe(host, f) { return host.tick <= (f.c?.iframes ?? -1); }

export { TICK_RATE, REACTIONS, WEAPONS, lerp };
