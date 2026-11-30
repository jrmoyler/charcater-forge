import { ArenaHost, fwd } from './ArenaHost.js';
import { WEAPONS } from '../core/arsenal.js';
import { actionMove, poseAt, TICK_RATE } from '../core/rig.js';
import { add, sub, scale, dot, norm, len, clamp, hash01, cross } from '../core/math.js';
import { ELEMENT_OF_STATUS } from '../../ability-matrix/combat/ucsm/ontology.js';
import { TIER } from '../../ability-matrix/combat/ucsm/reactions.js';
import { shapeContains } from '../../ability-matrix/combat/ucsm/CombatStateManager.js';
import { PLAYER, STANCES, STANCE_ORDER, COMBOS, CANCEL_TICKS, BUFFER_TICKS, KI_PULSE, GUNS, GUN_ORDER, ABILITIES, BLADE_MODE, FINISHER, TACTICAL, MODS, ARCHETYPES, ATTACK_TOKENS, WAVES, MAX_ALIVE, STYLE_RANKS, STYLE_DECAY, PICKUPS, T } from './data.js';
import { groundAt, collide, PLATFORMS, materialAt } from './terrain.js';
import { SPAWN_RADIUS } from './data.js';
import { foeModel } from './foe-roster.mjs';
import { GAUNTLET_FIREARMS, GAUNTLET_WEAPONS } from './weapon-handling.mjs';

/**
 * Ported from jrmoyler/combat-dynamics@3e82488 (src/core/game/ArenaGame.js) as the
 * Cinder Ring's Gauntlet mode. Character Forge adaptations are marked
 * `[combat-dynamics]`: the ring's floor/plinths, a smaller spawn ring, Aetherion
 * roster bodies for every foe, and the shared aerial kit from traversal.mjs.
 *
 * The arena controller: one player against waves, on the arena host.
 *
 * Deterministic and engine-neutral: `step(input)` advances exactly one 30 Hz
 * tick from one input frame, so a recorded input stream replays the same
 * fight (the tests do exactly that). The controller owns intent — movement,
 * combo strings, guns, abilities, the AI's decisions, waves, resources — and
 * hands every contact to the host, which resolves it and lets UCSM commit it.
 *
 * Input frame (all optional): { move:[x,z], sprint, jump, slide, crouch,
 * dodge, light, heavy, fire, fireHeld, aim, guard, finisher, pulse, stance,
 * swap, cycle, ability:[4], blade, cut, cutAngle, aimYaw, aimPitch, camPos,
 * aimDir }. Booleans named for a press are edges; `*Held` and `aim`/`guard`/
 * `blade`/`sprint`/`crouch` are held state.
 */
const DT = 1 / TICK_RATE;
const ID = PLAYER.id;
const angleTo = (from, to) => Math.atan2(to[0] - from[0], to[2] - from[2]);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const turn = (yaw, goal, rate) => yaw + clamp(wrap(goal - yaw), -rate, rate);
const hlen = (v) => Math.hypot(v[0], v[2]);
const hdist = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const contactFrame = (move) => move.windup + Math.ceil(move.active / 2);
const bladeContactPoint = (fighter, tick) => {
  const pose = poseAt(fighter, tick);
  return scale(add(pose.edgeA, pose.edgeB), 0.5);
};
const CHANNEL_ELEMENTS = Object.freeze(['water', 'storm', 'fire', 'frost']);

export class ArenaGame {
  constructor({ hitStop = true, waves = true, startWave = 0, seed = 'arena', playerModel = 'oath-01-ninja' } = {}) {
    this.seed = seed;
    this.playerModel = playerModel;
    // [combat-dynamics] the Cinder Ring floor (stone/basalt) through the same Biome adapter the duel uses
    this.host = new ArenaHost({ hitStop, listener: [0, 1.6, -6], materialAt, biome: 'alpine', seed: false, weather: { temperature: 18 } });
    this.events = [];
    this.state = 'play';
    this.wavesOn = waves;
    this.foes = new Map();
    this.tokens = new Set();
    this.pickups = [];
    this.severed = new Map();
    this._seq = 0;
    this.score = 0; this.kills = 0;
    this.style = { points: 0, rank: 'D', recent: [], lastGain: -99 };
    this.combo = { count: 0, until: 0, best: 0 };
    this.tactical = { charges: TACTICAL.startCharges, nextCharge: T(7), planning: null, executing: null, element: 'water' };
    this.wave = { index: startWave - 1, pending: [], spawnAt: 0, cleared: true, nextAt: T(1.2), hpScale: 1 };
    this._spawnPlayer();
  }

  get tick() { return this.host.tick; }
  get player() { return this.host.fighters.get(ID); }
  get playerEntity() { return this.host.ucsm.entities.get(ID); }
  emit(kind, data = {}) { this.events.push({ kind, tick: this.host.tick, ...data }); }
  drainEvents() { const out = this.events; this.events = []; return out; }

  _spawnPlayer() {
    const f = this.host.addFighter({ id: ID, teamId: PLAYER.teamId, root: [0, 0, -2.5], yaw: 0, weapon: 'katana', armor: 'armor', health: PLAYER.health });
    f.armor = 'armor';
    f.arsenalWeapon = GAUNTLET_WEAPONS.player;
    f.arsenalGuns = GAUNTLET_FIREARMS;
    f.model = this.playerModel;
    const e = this.playerEntity;
    e.shields = PLAYER.shields;
    const c = this.host.combat(f);
    c.ki = c.kiMax = PLAYER.ki;
    this.p = {
      vel: [0, 0, 0], grounded: true, jumps: 0, slide: null, dodge: null, glide: PLAYER.glideTicks, airStall: -1, plunge: false,
      mode: 'melee', gun: 'breaker', ammo: Object.fromEntries(GUN_ORDER.map((g) => [g, { mag: GUNS[g].mag, reserve: GUNS[g].reserve }])), nextFire: 0, reloadUntil: -1, recoil: 0,
      stance: 'mid', combo: null, comboTick: -99, buffer: null, attack: null, pulse: null,
      energy: PLAYER.energy, shieldMax: PLAYER.shields, cd: [0, 0, 0, 0], severUntil: -1,
      blade: false, cutAngle: 0, nextCut: 0, core: null, finisher: null, flowUntil: -1, lastFire: -99, followLaunch: false,
      lastInput: {}
    };
  }

  /* ================================================================ */
  /* the tick                                                          */
  /* ================================================================ */

  step(input = {}) {
    if (this.tactical.planning) return; // the world is paused while you plan
    const t = this.host.tick;
    for (const f of this.host.fighters.values()) f.sweepFrom = { root: [...f.root], yaw: f.yaw };
    if (this.state === 'play') this._player(input, t);
    for (const id of [...this.foes.keys()].sort()) this._foe(this.host.fighters.get(id), t);
    this._physics(t);
    this.host.advance();
    this._afterTick(t);
  }

  _afterTick(t) {
    const P = this.p, f = this.player, c = this.host.combat(f), e = this.playerEntity;
    for (const ev of this.host.events.splice(0)) this._onHostEvent(ev, t);
    const action = f.action;
    // Open the pulse after the final sweep, including any contact-induced hit-stop.
    if (P.attack && !P.attack.pulseOpened && action && t - action.startTick >= actionMove(action).windup + actionMove(action).active) {
      P.attack.pulseOpened = true;
      P.pulse = { perfect: [t + KI_PULSE.perfect[0], t + KI_PULSE.perfect[1]], open: t + KI_PULSE.open, close: t + KI_PULSE.close, spent: P.attack.cost };
    }
    // ki regenerates after a short pause; exhausted bodies recover faster once on their feet
    for (const g of this.host.fighters.values()) {
      const gc = this.host.combat(g);
      if (gc.broken > t || t < gc.kiDelay) continue;
      const regen = g.id === ID ? PLAYER.kiRegen * (f.guard ? 0.45 : 1) : (ARCHETYPES[g.arch]?.kiRegen ?? 0.5);
      gc.ki = Math.min(gc.kiMax, gc.ki + regen);
    }
    if (e.alive) {
      if (t - c.lastHitTick > PLAYER.shieldDelay) e.shields = Math.min(P.shieldMax, e.shields + PLAYER.shieldRegen);
      if (!P.blade && P.severUntil < t) P.energy = Math.min(PLAYER.energy, P.energy + PLAYER.energyRegen);
    } else if (this.state === 'play') { this.state = 'dead'; this.emit('player-dead', { wave: this.wave.index, score: this.score }); }
    if (P.severUntil >= t) { P.energy -= ABILITIES[3].drain; if (P.energy <= 0 || P.severUntil === t) this._endSever(t); }
    // tactical charges
    if (this.tactical.charges < TACTICAL.maxCharges && t >= this.tactical.nextCharge) { this.tactical.charges++; this.tactical.nextCharge = t + TACTICAL.chargeTicks; this.emit('tactical-charge', { charges: this.tactical.charges }); }
    // style decays when you stop performing
    const S = this.style;
    if (t - S.lastGain > 50) S.points = Math.max(0, S.points - STYLE_DECAY * (1 + this._rankIndex() * 0.35));
    const rank = STYLE_RANKS.reduce((a, r) => (S.points >= r.at ? r : a), STYLE_RANKS[0]).id;
    if (rank !== S.rank) { const up = STYLE_RANKS.findIndex((r) => r.id === rank) > this._rankIndex(); S.rank = rank; this.emit('rank', { rank, up }); }
    if (this.combo.count && t > this.combo.until) { this.combo.count = 0; }
    if (P.core && t > P.core.until) { this.emit('core-lost', { targetId: P.core.targetId }); P.core = null; }
    this._pickups(t);
    this._cleanup(t);
    if (this.wavesOn && this.state === 'play') this._waves(t);
  }

  _rankIndex() { return STYLE_RANKS.findIndex((r) => r.id === this.style.rank); }

  /* ================================================================ */
  /* player                                                            */
  /* ================================================================ */

  _player(inp, t) {
    const f = this.player, P = this.p, c = this.host.combat(f), H = this.host;
    if (!this.playerEntity.alive) return;
    P.input = inp;
    const move = inp.move ?? [0, 0];
    const mlen = Math.min(1, Math.hypot(move[0], move[1]));
    const mdir = mlen > 0.05 ? [move[0] / mlen, 0, move[1] / mlen] : null;
    c.moveDir = mdir ?? [0, 0, 0];
    const aimYaw = inp.aimYaw ?? f.yaw;
    const busyReaction = f.reaction && f.reaction.kind !== 'recovery';
    const exhausted = c.guardBroken > t;
    P.recoil *= 0.75;

    if (this.tactical.executing) return this._runPlan(t);
    if (P.finisher) return this._runFinisher(t);

    // Zandatsu: grab the exposed core of a severed foe
    if (inp.finisher && P.core) return this._zandatsu(t);

    // ---------- slowed-time cutting ----------
    const canBlade = !!inp.blade && !busyReaction && (P.blade ? P.energy > 0 : P.energy >= BLADE_MODE.minEnergy);
    if (canBlade !== P.blade) { P.blade = canBlade; this.emit(canBlade ? 'blade-on' : 'blade-off'); if (canBlade) { f.guard = null; f.aim = null; P.mode = 'melee'; f.weapon = 'katana'; } }
    if (P.blade) {
      P.energy = Math.max(0, P.energy - BLADE_MODE.drain);
      f.yaw = aimYaw;
      P.cutAngle = inp.cutAngle ?? P.cutAngle;
      if (inp.cut && t >= P.nextCut && !f.action) this._cut(t);
      P.wish = mdir ? scale(mdir, 1.2 * mlen) : [0, 0, 0];
      return;
    }

    // ---------- reactions lock the body (a light flinch can be dodged out of) ----------
    if (busyReaction) {
      const rt = t - f.reaction.startTick;
      if (inp.dodge && f.reaction.kind === 'light-stagger' && rt >= 5 && !exhausted) { f.reaction = null; }
      else { P.wish = [0, 0, 0]; P.attack = null; P.combo = null; return; }
    }

    // ---------- stance, weapon mode, abilities ----------
    if (inp.stance && P.mode === 'melee') { const i = STANCE_ORDER.indexOf(P.stance); P.stance = STANCE_ORDER[(i + 1) % STANCE_ORDER.length]; this.emit('stance', { stance: P.stance, flux: !!(P.pulse && t >= P.pulse.perfect[0] && t <= P.pulse.perfect[1]) }); }
    if (inp.swap && this._cancellable(f, t)) this._setMode(P.mode === 'melee' ? 'gun' : 'melee');
    if (inp.cycle && this._cancellable(f, t)) { const i = GUN_ORDER.indexOf(P.gun); P.gun = GUN_ORDER[(i + (inp.cycle > 0 ? 1 : GUN_ORDER.length - 1)) % GUN_ORDER.length]; P.reloadUntil = -1; this._setMode('gun'); this.player.weapon = P.gun; this.emit('gun', { gun: P.gun }); }
    for (let i = 0; i < 4; i++) if (inp.ability?.[i]) this._ability(i, t, inp);
    if (inp.finisher && !this._tryFinisher(t) && P.mode === 'gun') { this._setMode('melee'); P.buffer = { kind: 'L', tick: t }; }

    // ---------- defence ----------
    if (inp.light && mdir) c.deflectTick = t;
    const canGuard = inp.guard && !exhausted && !P.dodge && (!f.action || t - f.action.startTick > actionMove(f.action).windup + actionMove(f.action).active);
    if (canGuard && !f.guard) { if (f.action) f.action = null; P.attack = null; H.guard(ID, 'sword'); this._setMode('melee', { keepGuard: true }); }
    else if (!inp.guard && f.guard) H.dropGuard(ID);

    if (inp.dodge && !P.dodge && !exhausted && c.ki > 0 && this._cancellable(f, t)) this._dodge(t, mdir, aimYaw);

    // ---------- traversal ----------
    if (inp.jump && this._cancellable(f, t) && !f.guard) this._jump(t, inp, aimYaw);
    if (inp.slide && P.grounded && !P.slide && !f.action && hlen(P.vel) > 3) {
      const d = norm([P.vel[0], 0, P.vel[2]]);
      P.slide = { start: t };
      const sp = Math.max(hlen(P.vel), PLAYER.slideSpeed);
      P.vel = [d[0] * sp, P.vel[1], d[2] * sp];
      this.emit('slide', { position: f.root });
    }
    if (P.slide && (t - P.slide.start > PLAYER.slideTicks || hlen(P.vel) < 2.2 || !P.grounded)) P.slide = null;

    // ---------- offence ----------
    if (inp.light && P.mode === 'melee') P.buffer = { kind: 'L', tick: t };
    if (inp.heavy && P.mode === 'melee') P.buffer = { kind: 'H', tick: t };
    if (P.buffer && t - P.buffer.tick <= BUFFER_TICKS && !f.guard && !P.dodge && !exhausted) {
      if (this._melee(P.buffer.kind, t, mdir, aimYaw)) P.buffer = null;
    } else if (P.buffer && t - P.buffer.tick > BUFFER_TICKS) P.buffer = null;
    if (inp.pulse) { if (P.mode === 'melee') this._kiPulse(t); else this._reload(t); }
    this._attackMotion(t);

    // ---------- wish velocity & facing ----------
    const aiming = inp.aim && P.mode === 'gun';
    const sprint = inp.sprint && !aiming ? PLAYER.sprint * (P.mode === 'gun' ? 0.92 : 1) : PLAYER.walk;
    const speed = f.guard ? 1.9 : aiming ? PLAYER.aimWalk : sprint;
    P.sprinting = !!(inp.sprint && mdir && !aiming);
    P.aiming = !!aiming;
    P.wish = mdir && !f.action && !P.dodge ? scale(mdir, speed * mlen) : [0, 0, 0];
    if (P.mode === 'gun' || f.guard) f.yaw = turn(f.yaw, aimYaw, 0.6);
    else if (!f.action && mdir && !P.dodge) f.yaw = turn(f.yaw, Math.atan2(mdir[0], mdir[2]), 0.42);
    // the raised firearm follows the aim
    if (P.mode === 'gun' && !f.action && !P.blade) {
      const pitch = clamp(inp.aimPitch ?? 0, -1.1, 1.1) + P.recoil * 0.6;
      f.aim = { hand: [-0.14 + (aiming ? 0.1 : 0), 1.36 + (aiming ? 0.08 : 0), 0.42 - P.recoil * 0.5], dir: [0, Math.sin(pitch), Math.cos(pitch)], twist: aiming ? -0.2 : -0.08 };
      f.weapon = P.gun;
    } else f.aim = null;
    if (P.mode === 'gun') this._gun(inp, t);
  }

  _setMode(mode, { keepGuard = false } = {}) {
    const P = this.p, f = this.player;
    if (P.mode === mode) return;
    if (mode === 'gun' && f.action) { f.action = null; P.attack = null; }
    P.mode = mode;
    if (!keepGuard) f.guard = null;
    f.weapon = mode === 'gun' ? P.gun : 'katana';
    if (mode === 'melee') f.aim = null;
    P.reloadUntil = -1;
    this.emit('mode', { mode, gun: P.gun });
  }

  /** You may break out of an attack once its blow has landed (recovery frames are cancellable). */
  _cancellable(f, t) {
    if (!f.action) return true;
    const m = actionMove(f.action);
    return t - f.action.startTick >= m.windup + m.active + CANCEL_TICKS;
  }

  _dodge(t, mdir, aimYaw) {
    const f = this.player, P = this.p, c = this.host.combat(f);
    if (f.action) { f.action = null; P.attack = null; }
    f.guard = null;
    const dir = mdir ?? fwd(aimYaw + Math.PI);
    const st = STANCES[P.stance];
    P.dodge = { start: t, dir, ticks: Math.round(PLAYER.dodge.ticks * (st.dodge ?? 1) + (P.stance === 'high' ? 2 : 0)) };
    c.iframes = t + PLAYER.dodge.iframes[1];
    c.dodgeStart = t;
    c.perfectWindow = PLAYER.perfectDodgeTicks;
    c.ki -= PLAYER.dodge.ki * (st.dodge ?? 1) * (P.severUntil >= t ? 0.5 : 1);
    c.kiDelay = t + PLAYER.kiRegenDelay;
    P.slide = null;
    if (P.mode === 'melee') f.yaw = Math.atan2(dir[0], dir[2]);
    this.emit('dodge', { position: f.root, dir });
  }

  _jump(t, inp, aimYaw) {
    const f = this.player, P = this.p;
    if (f.action) { f.action = null; P.attack = null; }
    if (P.grounded && (P.slide || inp.crouch)) {
      const pitch = clamp(inp.aimPitch ?? 0.15, -0.2, 1.0);
      const d = fwd(aimYaw);
      P.vel = [d[0] * PLAYER.bulletJump.forward * Math.cos(pitch * 0.6), PLAYER.bulletJump.up + Math.max(0, pitch) * 4, d[2] * PLAYER.bulletJump.forward * Math.cos(pitch * 0.6)];
      P.slide = null; P.jumps = 1; P.grounded = false; P.glide = PLAYER.glideTicks;
      f.yaw = aimYaw;
      this.emit('bullet-jump', { position: f.root, dir: d });
    } else if (P.grounded) {
      P.vel[1] = PLAYER.jump; P.jumps = 1; P.grounded = false; P.glide = PLAYER.glideTicks;
      this.emit('jump', { position: f.root });
    } else if (P.jumps < 2) {
      P.vel[1] = PLAYER.doubleJump; P.jumps = 2;
      const m = inp.move ?? [0, 0];
      if (Math.hypot(m[0], m[1]) > 0.1) { P.vel[0] = m[0] * PLAYER.walk * 1.2; P.vel[2] = m[1] * PLAYER.walk * 1.2; }
      this.emit('double-jump', { position: f.root });
    }
  }

  /* ---------------- melee strings ---------------- */

  _meleeTarget(dir) {
    const f = this.player;
    let best = null, bs = -Infinity;
    for (const g of this._liveFoes()) {
      const to = sub(g.root, f.root), d = hlen(to);
      if (d > 5.2 || Math.abs(to[1]) > 2.4) continue;
      const facing = dot(dir, norm([to[0], 0, to[2]]));
      if (facing < 0.25 && d > 2.2) continue;
      const s = facing * 2 - d * 0.6 + (this.host.combat(g).broken > this.tick ? 0.5 : 0);
      if (s > bs) { bs = s; best = g; }
    }
    return best;
  }

  _melee(kind, t, mdir, aimYaw) {
    const f = this.player, P = this.p, c = this.host.combat(f), H = this.host;
    if (f.action && !this._cancellable(f, t)) return false;
    let node;
    const chain = P.combo && f.action && t - f.action.startTick < actionMove(f.action).total + 6;
    const recent = P.combo && t - P.comboTick < 26;
    if (!P.grounded) node = chain || recent ? (COMBOS[P.combo]?.air ? COMBOS[P.combo].next[kind] : null) ?? (kind === 'L' ? 'AIR' : 'PLUNGE') : kind === 'L' ? 'AIR' : 'PLUNGE';
    else if (kind === 'L' && P.sprinting && !chain) node = 'DASH';
    else if (chain || recent) node = COMBOS[P.combo]?.next[kind] ?? kind;
    else node = kind;
    if (!P.grounded && kind === 'H') node = 'PLUNGE';
    const spec = COMBOS[node];
    const st = STANCES[P.stance];
    const sever = P.severUntil >= t;
    if (c.ki <= 0) { this.emit('no-ki'); return true; }
    const moveId = `${spec.move}@${P.stance}`;
    const m = H.moveFor(f, moveId);
    const cost = spec.ki * st.kiCost * (m.kiScale ?? 1) * (sever ? 0.5 : 1);
    const spent = Math.min(cost, c.ki);
    c.ki -= spent; c.kiDelay = t + PLAYER.kiRegenDelay;
    const facing = mdir ?? fwd(P.mode === 'gun' ? aimYaw : f.yaw);
    const target = this._meleeTarget(facing);
    if (target) f.yaw = angleTo(f.root, target.root); else if (mdir) f.yaw = Math.atan2(mdir[0], mdir[2]);
    this._setMode('melee');
    f.aim = null;
    H.attack(ID, moveId, { element: sever ? 'void' : 'force', damage: m.damage * st.dmg * (sever ? 1.6 : 1), kiDmg: spec.kiDmg * st.kiDmg * (sever ? 1.3 : 1), launch: spec.launch, knockdown: spec.knockdown || spec.plunge, knockback: spec.knockback });
    P.combo = node; P.comboTick = t;
    P.attack = { node, cost: spent, targetId: target?.id ?? null, dash: node === 'DASH' };
    P.slide = null;
    if (spec.air) { P.airStall = t + m.windup + m.active + 4; P.vel[1] = Math.max(P.vel[1], 1.5); }
    if (spec.plunge) { P.plunge = true; P.vel = [P.vel[0] * 0.3, 3.2, P.vel[2] * 0.3]; }
    if (spec.launch) P.followLaunch = !!P.input?.jumpHeld;
    if (sever && kind === 'H') this._crescent(t, target);
    this.emit('attack', { node, move: moveId, stance: P.stance, label: m.label });
    return true;
  }

  /** Root motion that makes strings connect: close the gap to the chosen target, or lunge. */
  _attackMotion(t) {
    const f = this.player, P = this.p;
    const a = P.attack;
    if (!a || !f.action) { if (a && !f.action) P.attack = null; return; }
    const m = actionMove(f.action);
    const rel = t - f.action.startTick;
    if (t <= (f.action.holdUntil ?? -Infinity)) { P.vel[0] = P.vel[2] = 0; return; }
    if (a.followLaunch === undefined && rel === m.windup + m.active && P.followLaunch && COMBOS[a.node].launch) { a.followLaunch = true; P.vel[1] = 9.2; P.grounded = false; P.jumps = 1; this.emit('jump', { position: f.root }); }
    if (rel > m.windup + m.active) { P.vel[0] = P.vel[2] = 0; return; }
    const tg = a.targetId ? this.host.fighters.get(a.targetId) : null;
    let v = [0, 0, 0];
    if (a.dash) v = scale(fwd(f.yaw), rel < m.windup + m.active ? 9.5 : 0);
    if (tg && this.host.ucsm.entities.get(tg.id)?.alive !== false) {
      const d = hdist(tg.root, f.root);
      if (rel <= m.windup) f.yaw = turn(f.yaw, angleTo(f.root, tg.root), 0.5);
      const reach = m.approach;
      if (d > reach) v = scale(fwd(f.yaw), Math.min(a.dash ? 11 : 6.5, (d - reach) * TICK_RATE / Math.max(2, m.windup + m.active - rel)));
      else if (a.dash) v = [0, 0, 0];
    }
    P.vel[0] = v[0]; P.vel[2] = v[2];
  }

  _kiPulse(t) {
    const P = this.p, c = this.host.combat(this.player);
    const pu = P.pulse;
    if (!pu || t < pu.open || t > pu.close) return;
    const perfect = t >= pu.perfect[0] && t <= pu.perfect[1];
    const back = pu.spent * (perfect ? KI_PULSE.perfectRecover : KI_PULSE.recover);
    c.ki = Math.min(c.kiMax, c.ki + back);
    c.kiDelay = t;
    if (perfect) { P.energy = Math.min(PLAYER.energy, P.energy + 4); this._gainStyle(120, 'pulse'); }
    this.emit('ki-pulse', { perfect, amount: back, position: this.player.root });
    P.pulse = null;
  }

  _crescent(t, target) {
    const f = this.player;
    const pose = poseAt(f, t);
    const dir = fwd(f.yaw);
    const p = this._launch('missile', add(f.root, [0, 1.2, 0]), dir, 12, { element: 'void', damage: 6, kiDmg: 14, target: target?.id ?? null });
    if (pose) p.pos = add(f.root, add(scale(dir, 0.6), [0, 1.2, 0]));
  }

  /** A host projectile with game numbers (the host's flight, contact and commit path). */
  _launch(recipe, pos, dir, speed, extra = {}) {
    const H = this.host, f = this.player;
    const p = { id: H._id(`proj:${recipe}`), recipe, ownerId: extra.ownerId ?? ID, teamId: extra.teamId ?? f.teamId, element: extra.element ?? 'force', pos: [...pos], vel: scale(dir, speed), target: extra.target ?? null, ticks: 0, bounces: 0, depth: 0, mode: 'flight', parentId: null, ...extra };
    H.projectiles.push(p);
    H._outcome({ kind: 'projectile-launch', projectile: p, position: p.pos, dir, sourceId: p.ownerId }, p.id, 0);
    return p;
  }

  /* ---------------- guns ---------------- */

  _aimPoint(inp, maxT = 80) {
    const f = this.player;
    const o = inp.camPos ?? add(f.root, [0, 1.6, 0]);
    const d = norm(inp.aimDir ?? fwd(f.yaw));
    const r = this.host.raycast(o, d, maxT, { teamId: f.teamId });
    return r.point;
  }

  _reload(t) {
    const P = this.p, g = GUNS[P.gun], a = P.ammo[P.gun];
    if (P.reloadUntil > t || a.mag >= g.mag || a.reserve <= 0) return;
    P.reloadUntil = t + g.reload;
    this.emit('reload', { gun: P.gun, ticks: g.reload });
  }

  _gun(inp, t) {
    const P = this.p, f = this.player, H = this.host;
    const g = GUNS[P.gun], a = P.ammo[P.gun];
    if (P.reloadUntil > 0 && t >= P.reloadUntil) { const n = Math.min(g.mag - a.mag, a.reserve); a.mag += n; a.reserve -= n; P.reloadUntil = -1; this.emit('reloaded', { gun: P.gun }); }
    if (inp.fire) P.lastFire = t;
    const want = g.auto ? (inp.fireHeld || inp.fire) : t - P.lastFire <= 4;
    if (!want || t < P.nextFire || P.reloadUntil > t || f.action || P.dodge) return;
    if (a.mag <= 0) { if (a.reserve > 0) this._reload(t); else if (inp.fire) this.emit('empty', { gun: P.gun }); return; }
    a.mag--; P.nextFire = t + g.rate; P.lastFire = -99;
    P.recoil = g.recoil;
    const pose = poseAt(f, t);
    const muzzle = pose.muzzle ?? add(pose.hand, scale(pose.dir, WEAPONS[P.gun]?.muzzle ?? 0.7));
    const aimPt = this._aimPoint(inp);
    const base = norm(sub(aimPt, muzzle));
    const shotId = H._id('shot:player');
    const moving = hlen(P.vel) > 3 || !P.grounded;
    const spread = (P.aiming ? g.aimSpread : g.spread) * (moving ? 1.5 : 1) * (g.pellets > 1 ? 1 : 1);
    const ends = [];
    if (g.kind === 'proj') {
      const p = this._launch(g.recipe, muzzle, base, g.speed, { element: g.element, damage: g.damage, splash: g.splash, kiDmg: g.kiDmg });
      ends.push(add(muzzle, scale(base, 3)));
      void p;
    } else {
      for (let i = 0; i < g.pellets; i++) {
        const d = jitter(base, spread, `${shotId}/${i}`);
        const r = H.hitscan(ID, muzzle, d, { ...g, id: P.gun }, { shotId, pellet: i });
        ends.push(r.point);
      }
    }
    this.emit('shot', { gun: P.gun, muzzle, ends, element: g.element });
    if (a.mag === 0 && a.reserve > 0) this._reload(t);
  }

  /* ---------------- abilities ---------------- */

  _groundPoint(inp, range) {
    const f = this.player;
    let pt = this._aimPoint(inp, range + 6);
    const d = hdist(pt, f.root);
    if (d > range) { const k = range / d; pt = [f.root[0] + (pt[0] - f.root[0]) * k, 0, f.root[2] + (pt[2] - f.root[2]) * k]; }
    return [pt[0], groundAt(pt[0], pt[2]), pt[2]];
  }

  _ability(i, t, inp) {
    const P = this.p, A = ABILITIES[i], f = this.player, H = this.host;
    if (P.cd[i] > t) return this.emit('cooldown', { ability: A.id });
    if (P.energy < A.energy) return this.emit('no-energy', { ability: A.id });
    if (A.id === 'sever' && P.severUntil >= t) return;
    P.energy -= A.energy; P.cd[i] = t + A.cooldown;
    let at = f.root;
    if (A.id === 'rend') {
      H.cast(ID, A.element, f.root, { radius: A.radius, durationTicks: 75, intensity: 1.2 });
      H.areaHit(ID, f.root, { radius: A.radius, damage: A.damage, element: A.element, kiDmg: A.kiDmg, reaction: 'knockdown', abilityUid: 'arena/seismic-rend', tags: ['Seismic Rend'] });
    } else if (A.id === 'tempest' || A.id === 'deluge') {
      at = this._groundPoint(inp, A.range);
      H.cast(ID, A.element, at, { radius: A.radius, durationTicks: A.id === 'deluge' ? 180 : 90 });
      H.areaHit(ID, at, { radius: A.radius, damage: A.damage, element: A.element, kiDmg: A.kiDmg, reaction: A.id === 'tempest' ? 'light-stagger' : null, abilityUid: `arena/${A.id}`, tags: [A.label] });
      if (A.heal) this._heal(A.heal);
    } else if (A.id === 'sever') {
      P.severUntil = t + A.duration;
      this._setMode('melee');
      f.element = 'void';
      H.enterStance(ID, 'void', { maxTicks: A.duration + 60 });
    }
    this.emit('ability', { ability: A.id, label: A.label, position: at, element: A.element });
  }

  _endSever(t) {
    const P = this.p;
    P.severUntil = -1;
    this.player.element = 'force';
    this.host.exitStance(ID);
    this.emit('ability-end', { ability: 'sever' });
    void t;
  }

  _heal(n) { const e = this.playerEntity; if (e.alive) e.health = Math.min(e.maxHealth, e.health + n); }

  /* ---------------- slowed-time cutting ---------------- */

  _cut(t) {
    const P = this.p, f = this.player, H = this.host;
    if (P.energy < BLADE_MODE.cutCost) return;
    P.energy -= BLADE_MODE.cutCost; P.nextCut = t + 2;
    const forward = fwd(f.yaw);
    const right = [Math.cos(f.yaw), 0, -Math.sin(f.yaw)];
    const a = P.cutAngle;
    const line = add(scale(right, Math.cos(a)), [0, Math.sin(a), 0]);
    const normal = norm(cross(forward, line));
    const origin = add(f.root, [0, 1.15, 0]);
    const castId = H._id('cut:player');
    for (const g of this._liveFoes()) {
      const to = sub(g.root, f.root), d = hlen(to);
      if (d > BLADE_MODE.range || dot(forward, norm([to[0], 0, to[2]])) < BLADE_MODE.arc) continue;
      const e = H.ucsm.entities.get(g.id);
      const broken = H.combat(g).broken > t;
      const sever = broken || (e.health - BLADE_MODE.damage) / e.maxHealth <= BLADE_MODE.sever;
      const damage = sever ? e.health : BLADE_MODE.damage;
      const point = add(g.root, [0, 1.1, 0]);
      H.directHit(f, g, { damage, element: P.severUntil >= t ? 'void' : 'force', kiDmg: BLADE_MODE.kiDmg, reaction: null, abilityUid: 'arena/blade-mode', castId: `${castId}/${g.id}`, point, dir: forward, kind: 'cut', tags: sever ? ['Sever'] : ['Cut'], ledgerExtra: { plane: { normal, point: origin, angle: a }, tag: sever ? 'sever' : 'cut' } });
    }
    this.emit('cut', { origin, angle: a, normal, yaw: f.yaw });
  }

  _zandatsu(t) {
    const P = this.p, e = this.playerEntity;
    e.health = e.maxHealth; e.shields = P.shieldMax;
    P.energy = PLAYER.energy;
    this.host.combat(this.player).ki = this.host.combat(this.player).kiMax;
    this._gainStyle(500, 'zandatsu');
    this.emit('zandatsu', { targetId: P.core.targetId, position: P.core.position });
    P.core = null;
    void t;
  }

  /* ---------------- finishers ---------------- */

  _tryFinisher(t) {
    const f = this.player, P = this.p, H = this.host;
    let best = null, bd = FINISHER.range;
    for (const g of this._liveFoes()) {
      if (H.combat(g).broken <= t) continue;
      const d = hdist(g.root, f.root);
      if (d <= bd && Math.abs(g.root[1] - f.root[1]) < 1.5) { bd = d; best = g; }
    }
    if (!best) return false;
    const gc = H.combat(best);
    gc.broken = t + FINISHER.ticks + 30;
    best.reaction = null; best.action = null; best.guard = null;
    best.yaw = angleTo(best.root, f.root);
    const stand = add(best.root, scale(fwd(best.yaw), 1.0));
    const [x, z] = collide(stand[0], stand[2], best.root[1] + 0.5);
    f.root = [x, best.root[1], z];
    f.yaw = angleTo(f.root, best.root);
    f.guard = null; f.aim = null;
    P.vel = [0, 0, 0]; P.attack = null; P.combo = null; P.dodge = null;
    this._setMode('melee');
    const c = H.combat(f); c.iframes = t + FINISHER.ticks + 6;
    H.attack(ID, 'k-exec@mid', { noContact: true });
    const move = actionMove(f.action);
    P.finisher = { targetId: best.id, start: t, move, hitAt: f.action.startTick + contactFrame(move) };
    this.emit('finisher-start', { targetId: best.id, position: best.root, archetype: best.arch });
    return true;
  }

  _runFinisher(t) {
    const P = this.p, F = P.finisher, f = this.player, H = this.host;
    const g = H.fighters.get(F.targetId);
    P.wish = [0, 0, 0];
    if (g && t === F.hitAt) {
      const e = H.ucsm.entities.get(g.id);
      H.directHit(f, g, { damage: Math.max(1, e.health), element: P.severUntil >= t ? 'void' : 'force', kiDmg: 0, reaction: 'knockdown', abilityUid: 'arena/finisher', castId: H._id('finisher'), dir: fwd(f.yaw), move: F.move, point: bladeContactPoint(f, t), tags: ['Obliteration'], crit: true, ledgerExtra: { tag: 'finisher' } });
    }
    if (t - F.start >= FINISHER.ticks && !f.action) { P.finisher = null; this.emit('finisher-end', {}); }
  }

  /* ================================================================ */
  /* tactical focus                                                    */
  /* ================================================================ */

  enterTactical() {
    if (this.state !== 'play' || this.tactical.planning || this.tactical.executing || this.tactical.charges < 1 || this.p.finisher || !this._liveFoes().length) return false;
    this.tactical.planning = { plan: [] };
    this.emit('tactical-on', { charges: this.tactical.charges });
    return true;
  }

  cancelTactical() { if (!this.tactical.planning) return; this.tactical.planning = null; this.emit('tactical-off', {}); }

  cycleChannel() { const i = CHANNEL_ELEMENTS.indexOf(this.tactical.element); this.tactical.element = CHANNEL_ELEMENTS[(i + 1) % CHANNEL_ELEMENTS.length]; return this.tactical.element; }

  /** What a planned action would do to `targetId`: damage, crit odds, modifiers and the elemental reaction it would set off. */
  previewAction(kind, targetId) {
    const H = this.host, f = this.player, g = H.fighters.get(targetId);
    const A = TACTICAL.actions[kind];
    if (!A || !g || H.ucsm.entities.get(targetId)?.alive === false) return { ok: false, reason: 'no target' };
    const e = H.ucsm.entities.get(targetId);
    const element = kind === 'cast' ? this.tactical.element : this.p.severUntil >= this.tick ? 'void' : 'force';
    const mods = [];
    let mult = 1, crit = TACTICAL.baseCrit;
    if (kind === 'strike') { mult *= MODS.backstab; mods.push('Backstab'); crit += TACTICAL.backstabCrit; }
    if (kind === 'shot') {
      mods.push('Headshot'); mult *= 1.2;
      if (f.root[1] - g.root[1] >= MODS.highGroundY) { mult *= MODS.highGround; mods.push('High ground'); crit += TACTICAL.highGroundCrit; }
      if (!H.facing(g, f.root)) { mult *= MODS.backstab; mods.push('Flank'); crit += TACTICAL.backstabCrit; }
    }
    const statuses = e.statuses.map((s) => ({ tag: s.tag, element: ELEMENT_OF_STATUS[s.tag] ?? null }));
    const regions = [...H.ucsm.regions.values()].filter((r) => shapeContains(r.shape, e.position[0], e.position[2])).map((r) => ({ element: r.element, tag: r.tag }));
    if (statuses.length) crit += TACTICAL.statusCrit;
    const reactions = [];
    for (const s of [...statuses, ...regions]) {
      if (!s.element) continue;
      const r = H.ucsm.preview(s.element, element);
      if (r.tier !== TIER.GENERIC && r.tier !== TIER.INCOMPATIBLE && r.name && !reactions.includes(r.name)) reactions.push(r.name);
    }
    if (H.combat(g).broken > this.tick) { mods.push('Broken'); crit += 3; }
    const base = A.damage ?? (kind === 'cast' ? 3 : 0);
    const dmg = base * mult;
    return { ok: true, kind, label: A.label, targetId, archetype: g.arch, health: e.health, maxHealth: e.maxHealth, ki: H.combat(g).ki, kiMax: H.combat(g).kiMax, damage: [round1(dmg), round1(dmg * MODS.crit)], critChance: Math.min(1, crit / 20), critRange: crit, mods, statuses, regions, reactions, element, lethal: dmg >= e.health };
  }

  planAction(kind, targetId) {
    const T_ = this.tactical;
    if (!T_.planning || T_.planning.plan.length >= T_.charges) return false;
    const pv = this.previewAction(kind, targetId);
    if (!pv.ok) return false;
    T_.planning.plan.push({ kind, targetId, element: pv.element, critRange: pv.critRange, id: `plan:${this.tick}:${T_.planning.plan.length}` });
    this.emit('tactical-plan', { plan: T_.planning.plan.map((a) => ({ ...a })) });
    return true;
  }

  undoPlan() { const p = this.tactical.planning?.plan; if (p?.length) { p.pop(); this.emit('tactical-plan', { plan: p.map((a) => ({ ...a })) }); } }

  executeTactical() {
    const T_ = this.tactical;
    if (!T_.planning) return false;
    const plan = T_.planning.plan;
    T_.planning = null;
    if (!plan.length) { this.emit('tactical-off', {}); return false; }
    T_.charges -= plan.length;
    T_.nextCharge = Math.max(T_.nextCharge, this.tick + TACTICAL.chargeTicks);
    T_.executing = { queue: plan, i: 0, start: -1 };
    this.host.combat(this.player).iframes = this.tick + 999;
    this.emit('tactical-exec', { count: plan.length });
    return true;
  }

  _runPlan(t) {
    const X = this.tactical.executing, f = this.player, H = this.host, P = this.p;
    P.wish = [0, 0, 0]; P.vel[0] = 0; P.vel[2] = 0;
    const a = X.queue[X.i];
    const done = () => { X.i++; X.start = -1; if (X.i >= X.queue.length) { this.tactical.executing = null; H.combat(f).iframes = t + 8; this.emit('tactical-done', {}); } };
    if (!a) return done();
    const g = H.fighters.get(a.targetId);
    if (!g || H.ucsm.entities.get(g.id)?.alive === false) return done();
    if (X.start < 0) {
      X.start = t;
      const roll = 1 + Math.floor(hash01(`${this.seed}:${a.id}`) * 20);
      a.roll = roll; a.crit = roll >= 21 - a.critRange;
      this.emit('roll', { roll, crit: a.crit, label: TACTICAL.actions[a.kind].label, targetId: g.id, position: add(g.root, [0, 2.1, 0]), critRange: a.critRange });
      if (a.kind === 'strike') {
        const behind = add(g.root, scale(fwd(g.yaw), -1.05));
        const [x, z] = collide(behind[0], behind[2], g.root[1] + 0.5);
        this.emit('blink', { from: [...f.root], to: [x, g.root[1], z] });
        f.root = [x, g.root[1], z]; f.yaw = angleTo(f.root, g.root);
        this._setMode('melee');
        H.attack(ID, 'k-heavy@mid', { noContact: true });
        a.move = actionMove(f.action);
      } else if (a.kind === 'shot') {
        this._setMode('gun');
        f.yaw = angleTo(f.root, g.root);
      } else if (a.kind === 'shove') {
        const front = add(g.root, scale(norm(sub(f.root, g.root)), 1.0));
        const [x, z] = collide(front[0], front[2], Math.max(f.root[1], g.root[1]) + 0.5);
        this.emit('blink', { from: [...f.root], to: [x, g.root[1], z] });
        f.root = [x, g.root[1], z]; f.yaw = angleTo(f.root, g.root);
        this._setMode('melee');
        H.attack(ID, 'k-pierce@low', { noContact: true });
        a.move = actionMove(f.action);
      } else if (a.kind === 'cast') {
        f.yaw = angleTo(f.root, g.root);
      }
      return;
    }
    const rel = t - X.start;
    const mult = a.crit ? MODS.crit : 1;
    const tags = [TACTICAL.actions[a.kind].label, ...(a.crit ? ['Critical'] : [])];
    if (a.kind === 'strike' && rel === 1 + contactFrame(a.move)) {
      H.directHit(f, g, { damage: TACTICAL.actions.strike.damage * MODS.backstab * mult, element: a.element, kiDmg: TACTICAL.actions.strike.kiDmg, reaction: 'heavy-stagger', abilityUid: 'arena/tactical-strike', castId: a.id, dir: fwd(f.yaw), move: a.move, point: bladeContactPoint(f, t), tags: ['Backstab', ...tags], crit: a.crit, ledgerExtra: { tag: 'plan' } });
    } else if (a.kind === 'shot' && rel === 6) {
      const pose = poseAt(f, t);
      const head = add(g.root, [0, 1.65, 0]);
      let m = 1.2 * mult;
      if (f.root[1] - g.root[1] >= MODS.highGroundY) m *= MODS.highGround;
      if (!H.facing(g, f.root)) m *= MODS.backstab;
      H.directHit(f, g, { damage: TACTICAL.actions.shot.damage * m, element: a.element, kiDmg: TACTICAL.actions.shot.kiDmg, reaction: 'heavy-stagger', abilityUid: 'arena/tactical-shot', castId: a.id, point: head, dir: norm(sub(head, pose.hand)), tags: ['Headshot', ...tags], crit: a.crit, ledgerExtra: { tag: 'plan' } });
      this.emit('shot', { gun: 'lancet', muzzle: pose.hand, ends: [head], element: a.element, called: true });
    } else if (a.kind === 'shove' && rel === 1 + contactFrame(a.move)) {
      const dir = norm([g.root[0] - f.root[0], 0, g.root[2] - f.root[2]]);
      H.directHit(f, g, { damage: TACTICAL.actions.shove.damage * mult, element: 'force', kiDmg: TACTICAL.actions.shove.kiDmg, reaction: null, abilityUid: 'arena/tactical-shove', castId: a.id, dir, tags, crit: a.crit, ledgerExtra: { tag: 'plan' } });
      H._setReaction(g, 'knockback', dir, t, TACTICAL.actions.shove.distance / 1.7);
      this.emit('shove', { targetId: g.id, dir });
    } else if (a.kind === 'cast' && rel === 4) {
      H.cast(ID, a.element, g.root, { radius: 2.6, durationTicks: 150 });
      H.areaHit(ID, g.root, { radius: 2.6, damage: 3 * mult, element: a.element, kiDmg: 12, reaction: 'light-stagger', abilityUid: 'arena/tactical-channel', castId: a.id, tags });
      this.emit('ability', { ability: 'channel', label: `Channel ${a.element}`, position: g.root, element: a.element });
    }
    const finished = a.move ? !f.action : rel >= (a.kind === 'shot' ? 16 : 14);
    if (finished) { if (a.kind === 'shot') this._setMode('melee'); done(); }
  }

  /* ================================================================ */
  /* enemies                                                           */
  /* ================================================================ */

  _liveFoes() { const out = []; for (const id of [...this.foes.keys()].sort()) { const g = this.host.fighters.get(id); if (g && this.host.ucsm.entities.get(id)?.alive !== false) out.push(g); } return out; }

  spawnFoe(arch, at = null) {
    const A = ARCHETYPES[arch], H = this.host;
    const id = `foe:${String(this._seq++).padStart(3, '0')}:${arch}`;
    let root;
    if (at) root = [...at];
    else if (A.ranged) {
      const p = PLATFORMS[(this._seq + Math.floor(hash01(id) * 4)) % PLATFORMS.length];
      root = [p.x, p.h, p.z];
    } else {
      let a = hash01(`${this.seed}:${id}`) * Math.PI * 2;
      const pr = this.player.root;
      const R = SPAWN_RADIUS; // [combat-dynamics] inside the 7.9 m ring
      for (let k = 0; k < 6; k++) { const c = [Math.sin(a) * R, 0, Math.cos(a) * R]; if (hdist(c, pr) > 4 && !hasPlatform(c)) break; a += 1.1; }
      root = [Math.sin(a) * R, 0, Math.cos(a) * R];
    }
    const hp = Math.round(A.health * this.wave.hpScale);
    const f = H.addFighter({ id, teamId: 'red', root, yaw: angleTo(root, this.player.root), weapon: A.weapon, offhand: A.offhand ?? null, armor: A.helm ? 'armor' : 'cloth', health: hp, element: 'force' });
    f.arsenalWeapon = GAUNTLET_WEAPONS[arch];
    f.helm = !!A.helm; f.arch = arch; f.scale = A.scale ?? 1;
    this._cast ??= {};
    f.model = foeModel(arch, (this._cast[arch] = (this._cast[arch] ?? -1) + 1)); // [combat-dynamics] an Aetherion body from data/roster.json
    const c = H.combat(f);
    c.ki = c.kiMax = A.ki; c.superArmor = !!A.superArmor; c.archetype = arch;
    this.foes.set(id, { arch, nextAttack: H.tick + T(1.2) + Math.floor(hash01(id + 'a') * 20), nextShot: H.tick + T(1.6), aimStart: null, attacking: false, side: hash01(id + 's') < 0.5 ? -1 : 1, step: 0, deadAt: null, vy: 0, guardUntil: 0 });
    H._outcome({ kind: 'weapon-summon', fighterId: id, weapon: A.weapon, element: 'shadow', position: root }, `spawn:${id}`, 0);
    this.emit('spawn', { id, arch, position: root });
    return id;
  }

  _foe(g, t) {
    if (!g) return;
    const st = this.foes.get(g.id), A = ARCHETYPES[st.arch], H = this.host, c = H.combat(g);
    const alive = H.ucsm.entities.get(g.id)?.alive !== false;
    if (!alive) { if (st.deadAt === null) { st.deadAt = t; this.tokens.delete(g.id); g.guard = null; g.aim = null; } g.wish = [0, 0, 0]; return; }
    g.wish = [0, 0, 0];
    if (st.passive) return; // a training dummy: the host still runs any move it is given
    if (st.attacking && !g.action) { st.attacking = false; this.tokens.delete(g.id); st.nextAttack = t + A.cooldown[0] + Math.floor(hash01(`${g.id}:${t}`) * (A.cooldown[1] - A.cooldown[0])); }
    if ((g.reaction && g.reaction.kind !== 'recovery') || c.broken > t) { if (g.action) g.action = null; this.tokens.delete(g.id); st.attacking = false; st.aimStart = null; g.aim = null; return; }
    if (this.state !== 'play') return;
    const pl = this.player;
    const to = sub(pl.root, g.root), dist = hlen(to);
    const goal = Math.atan2(to[0], to[2]);
    if (g.action) {
      const m = actionMove(g.action);
      const rel = t - g.action.startTick;
      if (t <= (g.action.holdUntil ?? -Infinity)) return;
      if (rel < m.windup - 2) g.yaw = turn(g.yaw, goal, 0.16);
      const approach = m.approach ?? A.reach * 0.75;
      if (rel < m.windup + m.active && dist > approach) g.wish = scale(fwd(g.yaw), Math.min(3.2, (dist - (m.approach ?? A.reach * 0.6)) * 4));
      return;
    }
    g.yaw = turn(g.yaw, goal, 0.2);
    if (A.ranged) return this._marksman(g, st, A, t, dist, to);
    // a warden holds its shield up while you are close and it is not its turn
    if (A.guards) {
      const want = dist < 4.2 && !this.tokens.has(g.id);
      if (want && !g.guard) H.guard(g.id, 'shield');
      else if (!want && g.guard) H.dropGuard(g.id);
    }
    // ready to strike and a token is free: claim it and close in (the rest wait their turn)
    const ready = t >= st.nextAttack && Math.abs(to[1]) < 1.2 && (this.tokens.size < ATTACK_TOKENS || this.tokens.has(g.id));
    if (ready && !this.tokens.has(g.id) && dist < 8) { this.tokens.add(g.id); st.tokenAt = t; }
    if (this.tokens.has(g.id) && t - (st.tokenAt ?? t) > T(3.5)) { this.tokens.delete(g.id); st.nextAttack = t + A.cooldown[0]; }
    const canAttack = ready && this.tokens.has(g.id);
    const moveId = A.moves[Math.floor(hash01(`${g.id}:${t}:m`) * A.moves.length)];
    const m = H.moveFor(g, moveId);
    const cost = m.path ? (m.kind === 'heavy' ? 16 : 9) * m.kiScale : 0;
    if (canAttack && c.ki < cost) {
      this.tokens.delete(g.id);
      st.nextAttack = t + T(0.3);
    }
    if (canAttack && c.ki >= cost && dist <= (m.engage ?? A.reach + 0.35)) {
      if (cost) { c.ki -= cost; c.kiDelay = t + PLAYER.kiRegenDelay; }
      const unblockable = !!A.unblockable?.includes(moveId);
      if (g.guard) H.dropGuard(g.id);
      H.attack(g.id, moveId, { damage: m.damage, kiDmg: m.kind === 'heavy' ? 26 : 14, unblockable });
      st.attacking = true;
      this.emit('tell', { id: g.id, unblockable, heavy: m.kind === 'heavy', windup: m.windup, position: add(g.root, [0, 1.9 * (g.scale ?? 1), 0]) });
      return;
    }
    // approach if it is our turn (or far); otherwise circle at a respectful distance
    const turnHolder = this.tokens.has(g.id);
    const dirTo = norm([to[0], 0, to[2]]);
    const tangent = [dirTo[2] * st.side, 0, -dirTo[0] * st.side];
    if (turnHolder || dist > 5) g.wish = scale(dirTo, A.speed * (dist > 6 ? 1.15 : 1));
    else {
      const radial = dist < 3.0 ? -0.8 : dist > 4.0 ? 0.8 : 0;
      g.wish = add(scale(tangent, A.speed * 0.42), scale(dirTo, radial * A.speed * 0.5));
      if (hash01(`${g.id}:${Math.floor(t / 45)}`) < 0.2) st.side *= -1;
    }
  }

  _marksman(g, st, A, t, dist, to) {
    const H = this.host, R = A.ranged;
    const onPlatform = g.root[1] > 0.3;
    if (!onPlatform) {
      const dirTo = norm([to[0], 0, to[2]]);
      if (dist < R.min) g.wish = scale(dirTo, -A.speed);
      else if (dist > R.max) g.wish = scale(dirTo, A.speed);
      else g.wish = scale([dirTo[2] * st.side, 0, -dirTo[0] * st.side], A.speed * 0.5);
    }
    const pitch = Math.atan2(to[1] + 0.2, Math.max(0.5, dist));
    g.aim = { hand: [-0.12, 1.34, 0.4], dir: [0, Math.sin(pitch), Math.cos(pitch)] };
    const handling = g.arsenalWeapon.handling;
    const windup = Math.round(16 * handling.startupScale);
    if (t >= st.nextShot && st.aimStart === null && dist < R.max + 6) { st.aimStart = t; this.emit('aim', { id: g.id, ticks: windup }); }
    if (st.aimStart !== null && t - st.aimStart >= windup) {
      st.aimStart = null;
      st.nextShot = t + Math.round((R.rate[0] + Math.floor(hash01(`${g.id}:${t}:r`) * (R.rate[1] - R.rate[0]))) * handling.recoveryScale);
      const id = H.fire(g.id, R.recipe, { target: ID, speed: R.speed, element: 'force' });
      const p = H.projectiles.find((q) => q.id === id);
      if (p) { p.damage = 7; p.kiDmg = 8; }
    }
  }

  /* ================================================================ */
  /* physics (every body)                                              */
  /* ================================================================ */

  _physics(t) {
    const P = this.p, f = this.player, H = this.host;
    // the player
    if (this.state === 'play' && this.playerEntity.alive && !this.tactical.executing && !P.finisher) {
      const wish = P.wish ?? [0, 0, 0];
      if (P.dodge) {
        const u = (t - P.dodge.start) / P.dodge.ticks;
        const sp = PLAYER.dodge.speed * (1 - u * 0.7);
        P.vel[0] = P.dodge.dir[0] * sp; P.vel[2] = P.dodge.dir[2] * sp;
        if (u >= 1) P.dodge = null;
      } else if (P.slide) {
        const k = Math.exp(-PLAYER.slideFriction * DT);
        P.vel[0] *= k; P.vel[2] *= k;
      } else if (f.reaction && f.reaction.kind !== 'recovery') {
        P.vel[0] = 0; P.vel[2] = 0;
      } else if (!P.attack) {
        const acc = (P.grounded ? PLAYER.accel : PLAYER.airAccel) * DT;
        for (const i of [0, 2]) { const dv = wish[i] - P.vel[i]; P.vel[i] += clamp(dv, -acc, acc); }
        if (P.grounded && !wish[0] && !wish[2]) { const k = Math.exp(-PLAYER.friction * DT); P.vel[0] *= k; P.vel[2] *= k; }
      }
      // gravity: glide on aim in the air, stall during aerial strings, slam during a plunge
      let gmul = 1;
      if (!P.grounded && P.input?.aim && P.glide > 0 && P.vel[1] < 0) { gmul = PLAYER.glideGravity; P.glide--; P.vel[1] = Math.max(P.vel[1], PLAYER.glideMaxFall); P.gliding = true; } else P.gliding = false;
      if (t <= P.airStall) { gmul = 0.12; P.vel[1] = Math.max(P.vel[1], -0.8); }
      if (P.plunge && f.action) { const m = actionMove(f.action); if (t - f.action.startTick >= m.windup - 2) { P.vel[1] = -26; P.vel[0] *= 0.5; P.vel[2] *= 0.5; } }
      if (P.blade) { gmul = P.grounded ? 1 : 0.1; P.vel[0] = (P.wish?.[0] ?? 0); P.vel[2] = (P.wish?.[2] ?? 0); if (!P.grounded) P.vel[1] = Math.max(P.vel[1], -0.5); }
      P.vel[1] -= PLAYER.gravity * gmul * DT;
      let [x, y, z] = add(f.root, scale(P.vel, DT));
      [x, z] = collide(x, z, y, PLAYER.radius);
      const ground = groundAt(x, z);
      const wasAir = !P.grounded;
      if (y <= ground && P.vel[1] <= 0) {
        const fall = P.vel[1];
        y = ground; P.vel[1] = 0;
        if (wasAir) this._land(t, fall, [x, y, z]);
        P.grounded = true; P.jumps = 0; P.glide = PLAYER.glideTicks;
      } else if (y > ground + 0.06) P.grounded = false;
      // step footfalls on the floor
      const moved = Math.hypot(x - f.root[0], z - f.root[2]);
      f.root = [x, y, z];
      P.stepAcc = (P.stepAcc ?? 0) + moved;
      if (P.grounded && !P.slide && P.stepAcc > (P.sprinting ? 1.25 : 0.95)) { P.stepAcc = 0; if (y < 0.05) H._footstep(f, t); }
      f.walk = null;
      f.moveSpeed = hlen(P.vel);
    }
    // foes
    for (const id of [...this.foes.keys()].sort()) {
      const g = H.fighters.get(id); if (!g) continue;
      const st = this.foes.get(id), A = ARCHETYPES[st.arch];
      const wish = g.wish ?? [0, 0, 0];
      let [x, y, z] = [g.root[0] + wish[0] * DT, g.root[1], g.root[2] + wish[2] * DT];
      const ground = groundAt(x, z);
      const rising = g.reaction?.kind === 'air-juggle' && t - g.reaction.startTick < 9;
      if (y > ground + 0.01 && !rising) { st.vy += 18 * DT; y = Math.max(ground, y - st.vy * DT); if (y === ground) { if (st.vy > 7) this._fallDamage(g, st.vy, t); st.vy = 0; } }
      else if (y < ground) { y = ground; st.vy = 0; } else st.vy = 0;
      if (A.ranged && g.root[1] > 0.3 && !g.reaction) { x = g.root[0]; z = g.root[2]; }
      [x, z] = collide(x, z, y, 0.42);
      const moved = Math.hypot(x - g.root[0], z - g.root[2]);
      g.root = [x, y, z];
      g.moveSpeed = moved * TICK_RATE;
      st.step += moved;
      if (st.step > 1.1 && y < 0.05) { st.step = 0; H._footstep(g, t); }
    }
    // bodies do not overlap
    const bodies = [...H.fighters.values()].filter((b) => H.ucsm.entities.get(b.id)?.alive !== false).sort((a, b) => (a.id < b.id ? -1 : 1));
    for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i], b = bodies[j];
      if (Math.abs(a.root[1] - b.root[1]) > 1.4) continue;
      const dx = b.root[0] - a.root[0], dz = b.root[2] - a.root[2], d = Math.hypot(dx, dz), min = 0.78 * Math.max(a.scale ?? 1, b.scale ?? 1);
      if (d >= min || d < 1e-6) continue;
      const push = (min - d) / 2, nx = dx / d, nz = dz / d;
      const ka = a.id === ID && this.p.finisher ? 0 : 1, kb = b.id === ID && this.p.finisher ? 0 : 1;
      a.root = [a.root[0] - nx * push * ka, a.root[1], a.root[2] - nz * push * ka];
      b.root = [b.root[0] + nx * push * kb, b.root[1], b.root[2] + nz * push * kb];
    }
  }

  _land(t, fallSpeed, at) {
    const P = this.p, f = this.player, H = this.host;
    if (P.plunge) {
      P.plunge = false;
      H.cast(ID, 'earth', at, { radius: 2.4, durationTicks: 45 });
      H.areaHit(ID, at, { radius: 2.8, damage: 8 * STANCES[P.stance].dmg, element: P.severUntil >= t ? 'void' : 'earth', kiDmg: 28, reaction: 'knockdown', abilityUid: 'arena/meteor-plunge', tags: ['Meteor plunge'], height: 3 });
      this.emit('plunge', { position: at });
    } else if (fallSpeed < -9) {
      this.emit('land', { position: at, hard: true });
      f.walk = null;
      H._landing(f, t);
    } else this.emit('land', { position: at, hard: false });
  }

  _fallDamage(g, vy, t) {
    const H = this.host;
    if (H.ucsm.entities.get(g.id)?.alive === false) return;
    H.directHit(this.player, g, { damage: Math.min(10, vy * 0.8), element: 'earth', kiDmg: 20, reaction: 'knockdown', abilityUid: 'arena/fall', castId: H._id(`fall:${g.id}`), point: g.root, dir: [0, -1, 0], tags: ['Fall'] });
    void t;
  }

  /* ================================================================ */
  /* host notifications → rules, rewards, presentation hints          */
  /* ================================================================ */

  _onHostEvent(ev, t) {
    const P = this.p, H = this.host;
    this.events.push(ev);
    switch (ev.kind) {
      case 'damage': {
        const byPlayer = ev.attackerId === ID;
        if (ev.targetId === ID) {
          this.style.points *= ev.amount > 0 ? 0.6 : 1;
          if (ev.amount > 0) { this.combo.count = 0; P.core = null; }
          return;
        }
        if (byPlayer && ev.amount > 0) {
          this.combo.count++; this.combo.until = t + T(1.8); this.combo.best = Math.max(this.combo.best, this.combo.count);
          const key = ev.move ?? ev.gun ?? ev.tag ?? ev.source;
          const reps = this.style.recent.filter((k) => k === key).length;
          this.style.recent.push(key); if (this.style.recent.length > 8) this.style.recent.shift();
          const g = H.fighters.get(ev.targetId);
          const air = g?.reaction?.kind === 'air-juggle' ? 1.5 : 1;
          this._gainStyle(ev.amount * 12 * air / (1 + reps * 0.6) + (ev.crit ? 60 : 0) + ev.mods.length * 25, key);
          P.energy = Math.min(PLAYER.energy, P.energy + ev.amount * 0.18);
        }
        if (ev.killed) this._onKill(ev, t);
        if (ev.tag === 'sever' && ev.killed) {
          const g = H.fighters.get(ev.targetId);
          this.severed.set(ev.targetId, { plane: ev.plane, tick: t });
          P.core = { targetId: ev.targetId, until: t + BLADE_MODE.coreWindow, position: g ? add(g.root, [0, 1.25, 0]) : ev.position };
          this.emit('sever', { targetId: ev.targetId, plane: ev.plane, position: P.core.position });
          this._gainStyle(400, 'sever');
        }
        break;
      }
      case 'evade':
        if (ev.targetId === ID && ev.perfect && P.flowUntil < t) {
          P.flowUntil = t + T(1.6);
          P.energy = Math.min(PLAYER.energy, P.energy + 8);
          this._gainStyle(220, 'evade');
          this.emit('flow', { position: ev.position });
        }
        break;
      case 'parry': if (ev.targetId === ID) { this._gainStyle(260, 'parry'); P.energy = Math.min(PLAYER.energy, P.energy + 6); } break;
      case 'reflect': this._gainStyle(240, 'reflect'); break;
      case 'broken': this._gainStyle(150, 'broken'); break;
      case 'reaction': this._gainStyle(180, `rx:${ev.name}`); break;
      case 'ucsm-kill': {
        // a committed elemental reaction fells what it caught: the host converts it into damage, once
        const g = H.fighters.get(ev.targetId);
        if (!g || g.teamId === this.player.teamId) break;
        const e = H.ucsm.entities.get(g.id);
        const A = ARCHETYPES[g.arch];
        const dmg = A && A.health > 80 ? 24 : e.health;
        H.directHit(this.player, g, { damage: dmg, element: 'force', kiDmg: 40, reaction: 'knockdown', abilityUid: 'arena/reaction-fell', castId: `fell:${ev.reactionId}:${g.id}`, point: add(g.root, [0, 1, 0]), tags: ['Reaction'], ledgerExtra: { tag: 'reaction' } });
        break;
      }
      default: break;
    }
  }

  _gainStyle(n, key) { this.style.points = Math.min(7000, this.style.points + n); this.style.lastGain = this.host.tick; void key; }

  _onKill(ev, t) {
    const g = this.host.fighters.get(ev.targetId);
    if (!g || g.teamId === this.player.teamId) return;
    const A = ARCHETYPES[g.arch];
    this.kills++;
    const rankMul = 1 + this._rankIndex() * 0.25;
    this.score += Math.round((A?.score ?? 100) * rankMul);
    const at = add(g.root, [0, 0.9, 0]);
    const drop = (kind, n) => { for (let i = 0; i < n; i++) this._drop(kind, at, `${g.id}:${kind}:${i}`); };
    if (ev.tag === 'finisher') { drop('health', FINISHER.orbs.health); drop('ammo', FINISHER.orbs.ammo); this._gainStyle(FINISHER.style, 'finisher'); this.emit('finisher', { targetId: g.id, position: at }); }
    else if (ev.source === 'melee' || ev.source === 'cut' || ev.source === 'direct') drop('ammo', 2);
    else if (ev.tag === 'reaction' || ev.source === 'area') { drop('shield', 2); drop('energy', 1); }
    else drop('energy', hash01(g.id) < 0.5 ? 1 : 0);
    if (this.playerEntity.health < 35) drop('health', 1);
    this.emit('kill', { targetId: g.id, archetype: g.arch, position: at, score: this.score, tag: ev.tag, source: ev.source });
    void t;
  }

  _drop(kind, at, key) {
    const a = hash01(key) * Math.PI * 2, s = 1.5 + hash01(key + 'v') * 2;
    this.pickups.push({ id: `pk:${key}`, kind, pos: [...at], vel: [Math.cos(a) * s, 4 + hash01(key + 'u') * 2, Math.sin(a) * s], ttl: T(14), age: 0 });
  }

  _pickups(t) {
    const pl = this.player, P = this.p, e = this.playerEntity;
    const keep = [];
    for (const k of this.pickups) {
      k.age++;
      const to = sub(add(pl.root, [0, 1, 0]), k.pos), d = len(to);
      if (k.age > 12 && d < PICKUPS[k.kind].radius * 2.2 && e.alive) { k.vel = scale(norm(to), Math.max(len(k.vel), 6 + (2.2 * PICKUPS[k.kind].radius - d) * 4)); }
      else { k.vel[1] -= 12 * DT; }
      k.pos = add(k.pos, scale(k.vel, DT));
      const gy = groundAt(k.pos[0], k.pos[2]) + 0.25;
      if (k.pos[1] < gy) { k.pos[1] = gy; k.vel = [k.vel[0] * 0.6, Math.abs(k.vel[1]) * 0.3, k.vel[2] * 0.6]; }
      if (d < 0.75 && e.alive && k.age > 6) {
        if (k.kind === 'health') e.health = Math.min(e.maxHealth, e.health + PICKUPS.health.amount);
        else if (k.kind === 'energy') P.energy = Math.min(PLAYER.energy, P.energy + PICKUPS.energy.amount);
        else if (k.kind === 'shield') e.shields = Math.min(P.shieldMax, e.shields + PICKUPS.shield.amount);
        else if (k.kind === 'ammo') for (const g of GUN_ORDER) P.ammo[g].reserve = Math.min(GUNS[g].reserve * 1.5, P.ammo[g].reserve + Math.ceil(GUNS[g].mag * PICKUPS.ammo.amount));
        this.emit('pickup', { item: k.kind, position: k.pos, id: k.id });
        continue;
      }
      if (--k.ttl > 0) keep.push(k);
    }
    this.pickups = keep;
    void t;
  }

  _cleanup(t) {
    const H = this.host;
    for (const [id, st] of [...this.foes]) {
      if (st.deadAt === null) continue;
      if (t - st.deadAt < (this.severed.has(id) ? T(2.2) : T(3.5))) continue;
      H.fighters.delete(id);
      H.ucsm.entities.delete(id);
      for (const p of H.projectiles) if (p.target === id) p.target = null;
      this.foes.delete(id);
      this.tokens.delete(id);
      this.severed.delete(id);
      this.emit('despawn', { id });
    }
  }

  /* ================================================================ */
  /* waves                                                             */
  /* ================================================================ */

  _waves(t) {
    const W = this.wave;
    const alive = this._liveFoes().length;
    if (W.pending.length && t >= W.spawnAt && alive < MAX_ALIVE) { this.spawnFoe(W.pending.shift()); W.spawnAt = t + 14; }
    if (!W.cleared && !W.pending.length && alive === 0 && this.foes.size === 0) {
      W.cleared = true; W.nextAt = t + T(3.2);
      this.tactical.charges = Math.min(TACTICAL.maxCharges, this.tactical.charges + 1);
      this.p.energy = Math.min(PLAYER.energy, this.p.energy + 30);
      this.emit('wave-clear', { index: W.index, score: this.score });
    }
    if (W.cleared && t >= W.nextAt) this.startWave(W.index + 1);
  }

  startWave(i) {
    const W = this.wave, n = WAVES.length;
    const def = i < n ? WAVES[i] : WAVES[n - 2 + ((i - n) % 2)];
    W.index = i; W.cleared = false; W.pending = [...def.foes]; W.spawnAt = this.host.tick;
    W.hpScale = 1 + 0.15 * Math.max(0, i - n + 1);
    this.emit('wave', { index: i, label: i < n ? def.label : `Wave ${i + 1} · Endless`, count: def.foes.length });
  }

  /** Snapshot for the HUD (plain data). */
  hud() {
    const f = this.player, P = this.p, c = this.host.combat(f), e = this.playerEntity, t = this.tick;
    const g = GUNS[P.gun], a = P.ammo[P.gun];
    return {
      health: e.health, maxHealth: e.maxHealth, shields: e.shields, maxShields: P.shieldMax, energy: P.energy, ki: c.ki, kiMax: c.kiMax, exhausted: c.guardBroken > t,
      stance: P.stance, mode: P.mode, gun: P.gun, gunLabel: g.label, mag: a.mag, magMax: g.mag, reserve: a.reserve, reloading: P.reloadUntil > t ? 1 - (P.reloadUntil - t) / g.reload : null,
      abilities: ABILITIES.map((A, i) => ({ id: A.id, key: A.key, label: A.label, energy: A.energy, ready: P.cd[i] <= t && P.energy >= A.energy, cd: Math.max(0, (P.cd[i] - t) / A.cooldown), active: A.id === 'sever' && P.severUntil >= t })),
      pulse: P.pulse && t <= P.pulse.close ? { perfect: t >= P.pulse.perfect[0] && t <= P.pulse.perfect[1], open: t >= P.pulse.open } : null,
      combo: this.combo.count, comboNode: P.combo, style: this.style.rank, stylePoints: this.style.points,
      wave: this.wave.index, waveCleared: this.wave.cleared, foes: this._liveFoes().length + this.wave.pending.length,
      score: this.score, kills: this.kills, state: this.state,
      blade: P.blade, cutAngle: P.cutAngle, core: !!P.core, finisher: !!P.finisher, flow: P.flowUntil >= t, sever: P.severUntil >= t,
      tactical: { charges: this.tactical.charges, max: TACTICAL.maxCharges, planning: !!this.tactical.planning, executing: !!this.tactical.executing, plan: this.tactical.planning?.plan ?? [], element: this.tactical.element },
      grounded: P.grounded, sprinting: P.sprinting, sliding: !!P.slide, dodging: !!P.dodge, guarding: !!f.guard
    };
  }
}

function round1(x) { return Math.round(x * 10) / 10; }
function hasPlatform(c) { return PLATFORMS.some((p) => Math.hypot(p.x - c[0], p.z - c[2]) < 2.0); }

/** Deterministic cone jitter around `d`. */
function jitter(d, spread, key) {
  if (!spread) return d;
  const a = hash01(key) * Math.PI * 2, r = Math.sqrt(hash01(key + '#')) * spread;
  const up = Math.abs(d[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  const u = norm(cross(d, up)), v = cross(u, d);
  return norm(add(d, add(scale(u, Math.cos(a) * r), scale(v, Math.sin(a) * r))));
}

/** [combat-dynamics] The Cinder Ring's name for this mode. */
export { ArenaGame as GauntletGame };
