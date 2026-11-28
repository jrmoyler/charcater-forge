import { CombatStateManager } from '../ability-matrix/combat/ucsm/CombatStateManager.js';
import { createBiomeSurfaceLayer, ingestCombatImpact, surfaceToUCSM } from '../vendor/surface/index.mjs';
import { FIGHTER_RADIUS, MAX_HEALTH, MAX_STAMINA, STEP, angleTo, bladeContact, duration } from './rules.mjs';
import {
  CHAIN_LIMIT, MAX_AMMO, MAX_POISE, PRESSURE_COST, REFERENCE_FRAMES, addPressure, chestHeight, combatMoves as moves,
  elevation, frameData, melee, poiseDamage, shotContact, shotLine, sightHeight, stances,
} from './combat-kit.mjs';
import {
  TRAVERSAL_MOVES, constrainTraversal, createTraversal, groundHeightAt, interruptTraversal,
  isAirborne, isTraversing, startTraversal, stepTraversal, traceCover,
} from './traversal.mjs';

export { MAX_AMMO, MAX_POISE, MAX_PRESSURE, PRESSURE_COST, combatMoves, frameData, handlingFromWeapon, sightHeight, stances } from './combat-kit.mjs';

const idleInput = { x: 0, z: 0, guard: false };
const guardInput = { ...idleInput, guard: true };
const canAct = ({ mode }) => ['idle', 'move', 'guard'].includes(mode);
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const inWindow = (age, move) => age >= move.startup && age < move.startup + move.active;
const stanceOrder = Object.keys(stances);
export const climates = {
  dry: { rain: 0, humidity: 0.22, temperature: 24 },
  rain: { rain: 0.9, humidity: 0.92, temperature: 12 },
};
export const materialAt = (x, z) => Math.hypot(x, z) > 6.1 ? 'basalt' : 'stone';

function actor(id, x, yaw) {
  return {
    id, x, z: 0, yaw, mode: 'idle', age: 0, stamina: MAX_STAMINA, action: 0, element: 'fire', buffer: null,
    stance: 'edge', poise: MAX_POISE, poiseRegen: 0, ammo: MAX_AMMO, aiming: false, aimCharge: 0, pressure: 0,
    chain: 0, chainUntil: -1, lastCut: null, guardHeld: false, guardPressed: -Infinity, riposteUntil: -1,
    openUntil: -1, traversal: createTraversal(), frames: REFERENCE_FRAMES,
  };
}

export function poseState(a, clock, blend = 0) {
  return {
    ...a,
    clock: clock + blend,
    y: elevation(a),
    groundHeight: groundHeightAt(a.x, a.z),
    progress: a.frames[a.mode] ? Math.max(0, Math.min(1, (a.age + blend) / (a.span ?? duration(a.frames[a.mode])))) : 0,
    // The animation reads the same per-weapon windows the contact test uses.
    moveFrames: a.frames[a.mode] ?? null,
  };
}

export class Duel {
  constructor({ sampleBlade, opponent = 'duel', climate = 'dry', heights = [], handling = [] }) {
    this.sampleBlade = sampleBlade;
    this.opponent = opponent;
    this.climate = climate;
    this.combat = new CombatStateManager();
    this.surface = createBiomeSurfaceLayer('alpine', { materialAt, cellSize: 0.8, maxCells: 900 });
    this.actors = [actor('kiln', -2.4, Math.PI / 2), actor('rime', 2.4, -Math.PI / 2)];
    this.actors.forEach((fighter, index) => {
      fighter.height = heights[index] ?? 1.8;
      // Weapon weight and reach set each fighter's swing windows (combat-kit.mjs frameData).
      if (handling[index]) fighter.frames = frameData(handling[index]);
    });
    this.actors[1].element = 'frost';
    for (const a of this.actors) this.combat.upsertEntity({ id: a.id, teamId: a.id, health: MAX_HEALTH, position: [a.x, 0, a.z] });
    this.tick = 0;
    this.cues = [];
    this.winner = null;
    this.damagePositions = new Map();
  }

  step(input = idleInput) {
    this.cues.length = 0;
    if (this.winner) {
      for (const a of this.actors) {
        if (a.mode === 'down') a.age++;
        if (isAirborne(a)) stepTraversal(a);
      }
      return;
    }
    const [player, rival] = this.actors;
    const enemyInput = this.opponent === 'duel' ? this.decide(rival, player) : this.opponent === 'guard' ? guardInput : idleInput;
    this.act(player, rival, input);
    this.act(rival, player, enemyInput);
    const playerBefore = { x: player.x, z: player.z };
    const rivalBefore = { x: rival.x, z: rival.z };
    const separation = distance(player, rival);
    if (separation < 2 * FIGHTER_RADIUS && Math.abs(elevation(player) - elevation(rival)) < 0.9) {
      const bearing = separation ? angleTo(player, rival) : Math.PI / 2;
      const push = (2 * FIGHTER_RADIUS - separation) / 2;
      player.x -= Math.sin(bearing) * push;
      player.z -= Math.cos(bearing) * push;
      rival.x += Math.sin(bearing) * push;
      rival.z += Math.cos(bearing) * push;
    }
    constrainTraversal(player, playerBefore);
    constrainTraversal(rival, rivalBefore);
    for (const a of this.actors) {
      if (a.mode === 'fire' && a.age <= a.frames.fire.startup) a.yaw = angleTo(a, a.aim);
      this.combat.setPosition(a.id, a.x, elevation(a), a.z);
    }
    this.contact(player, rival);
    this.contact(rival, player);
    this.surface.update(STEP, climates[this.climate]);
    const layer = this.surface.surface;
    // The cast already submitted its own region. Biome confirmations describe the
    // same contact, while new environment events (such as fire spread) get their own region.
    const derived = layer.drain().filter((event) => !event.eventId.startsWith('impact:'));
    if (derived.length) {
      surfaceToUCSM({ cellSize: layer.cellSize, drain: () => derived }, this.combat, { maxPerDrain: 8 });
    }
    this.combat.advance();
    const { effects, cues } = this.combat.drain();
    for (const effect of effects) this.commitFeedback(effect);
    this.damagePositions.clear();
    for (const cue of cues) if (cue.kind === 'reaction') this.cues.push(cue);
    if (this.actors.some((a) => a.mode === 'down')) {
      this.winner = this.actors.every((a) => a.mode === 'down') ? 'draw' : this.actors.find((a) => a.mode !== 'down').id;
    }
    this.tick++;
  }

  decide(a, target) {
    const bearing = angleTo(a, target);
    const range = distance(a, target);
    if (!canAct(a)) return idleInput;
    if (a.riposteUntil >= this.tick && range < 2) return { ...idleInput, action: 'riposte' };

    const beat = this.tick % 132;
    const move = target.frames[target.mode];
    if (target.mode === 'fire' && range > 2.25 && target.age === 2 && beat % 5 < 3 && a.stamina >= moves.dodge.cost) {
      const sidestep = beat > 66 ? bearing + Math.PI / 2 : bearing - Math.PI / 2;
      return { x: Math.sin(sidestep), z: Math.cos(sidestep), action: 'dodge' };
    }
    if (melee.has(target.mode) && range < target.frames.threat && target.age >= move.startup - 3 && target.age < move.startup + move.active) {
      if (target.mode === 'heavy' && a.stance !== 'ward' && beat % 8 < 5 && a.stamina >= moves.dodge.cost) {
        return { ...idleInput, action: 'dodge' };
      }
      if (beat % 5 < 4) return { ...guardInput, stance: beat > 66 ? 'ward' : a.stance };
    }
    if (range > a.frames.engage) {
      const cover = traceCover([a.x, sightHeight(a), a.z], [target.x, sightHeight(target), target.z]);
      if (range > 2.6 && a.ammo < 2) return { ...idleInput, action: 'reload' };
      if (!cover && range > 2.6 && range < 8.4 && beat >= 5 && beat < 32) {
        return { ...idleInput, aim: true, stance: 'stride', action: a.aimCharge >= 0.78 ? 'fire' : undefined };
      }
      if (range < 4.4 && this.tick % 149 === 47) return { ...idleInput, action: 'cast', stance: 'edge' };
      if (cover) {
        const flank = bearing + (beat > 66 ? Math.PI / 2.7 : -Math.PI / 2.7);
        return { x: Math.sin(flank) * 0.9, z: Math.cos(flank) * 0.9, action: range < 3.2 && a.stamina > 50 ? 'vault' : undefined };
      }
      return { x: Math.sin(bearing) * 0.74, z: Math.cos(bearing) * 0.74, stance: 'edge' };
    }
    if (beat >= 108 || beat < 13 || a.stamina < 16) return { ...guardInput, stance: 'ward' };
    return { ...idleInput, action: beat < 80 || target.stance === 'ward' ? 'light' : 'heavy', stance: 'edge' };
  }

  act(a, target, input) {
    const frames = a.frames;
    const move = frames[a.mode];
    if (move && a.age + 1 >= (a.span ?? duration(move))) {
      if (a.mode === 'stagger' && a.poise === 0) a.poise = MAX_POISE * 0.44;
      a.mode = 'idle';
      a.age = 0;
      a.span = null;
    }
    if (a.chainUntil < this.tick) {
      a.chain = 0;
      a.lastCut = null;
    }
    if (a.poiseRegen < this.tick && canAct(a)) a.poise = Math.min(MAX_POISE, a.poise + 1.05);
    if (['fire', 'frost', 'storm'].includes(input.element)) a.element = input.element;
    if (input.action && (moves[input.action]?.cost !== undefined || Object.hasOwn(TRAVERSAL_MOVES, input.action) || input.action === 'stance')) {
      const fireRecovery = a.mode === 'fire' && input.action === 'reload'
        ? (a.span ?? duration(frames.fire)) - a.age
        : 0;
      a.buffer = { action: input.action, until: this.tick + Math.max(7, fireRecovery) };
    }
    if (a.buffer?.until < this.tick) a.buffer = null;
    const guardTapped = Boolean(input.guard) && !a.guardHeld;
    a.guardHeld = Boolean(input.guard);

    const x = input.x ?? 0, z = input.z ?? 0;
    const moving = Math.hypot(x, z);
    const from = { x: a.x, z: a.z };
    const friction = this.surface.sample(a.x, a.z).friction;
    const aiming = Boolean(input.aim) && !input.guard;
    const aimed = Number.isFinite(input.aimPoint?.x) && Number.isFinite(input.aimPoint?.z);
    const aim = aimed ? input.aimPoint : target;
    a.aiming = aiming;
    if (aiming && (canAct(a) || a.mode === 'fire')) {
      a.aimCharge = Math.min(1, a.aimCharge + (moving > 0.01 || isTraversing(a) ? 0.065 : 0.115) * stances[a.stance].focus);
    } else {
      a.aimCharge = Math.max(0, a.aimCharge - 0.19);
    }

    const previousMode = a.mode;
    const action = a.buffer?.action;
    const chaining = this.canChain(a, action);
    if (canAct(a) || chaining) {
      const selected = input.stance ?? (action === 'stance' ? stanceOrder[(stanceOrder.indexOf(a.stance) + 1) % stanceOrder.length] : a.stance);
      if (selected !== a.stance && stanceOrder.includes(selected)) {
        a.stance = selected;
        this.cues.push({ kind: 'stance', owner: a.id, stance: selected, x: a.x, y: elevation(a), z: a.z });
      }
      if (action === 'stance') a.buffer = null;
      a.yaw = angleTo(a, aiming || action === 'fire' ? aim : target);
      if (canAct(a) && Object.hasOwn(TRAVERSAL_MOVES, action)) {
        const cue = startTraversal(a, { action, x, z }, friction);
        if (cue) {
          a.buffer = null;
          this.cues.push(cue);
        }
      }
      if (action === 'fire' && a.ammo === 0) {
        a.buffer = null;
        this.cues.push({ kind: 'empty', owner: a.id, x: a.x, y: chestHeight(a), z: a.z });
      }
      if (action === 'reload' && a.ammo === MAX_AMMO) a.buffer = null;
      if (action === 'riposte' && a.riposteUntil < this.tick) a.buffer = null;
      if (a.buffer && frames[action]?.cost <= a.stamina && (action !== 'dodge' || !isTraversing(a))) {
        this.beginMove(a, target, action, { aim, aimed, x, z, moving, chaining });
      } else if (canAct(a)) {
        a.mode = input.guard && !isTraversing(a) && a.stamina > 0 ? 'guard' : moving > 0.01 || isTraversing(a) ? 'move' : 'idle';
        if (a.mode === 'guard' && guardTapped) a.guardPressed = this.tick;
        if (a.mode !== 'guard' && previousMode === 'guard') a.guardPressed = -Infinity;
        if (!isTraversing(a)) {
          const speed = a.mode === 'guard' ? 1.4 : aiming ? 2.2 : 3.45;
          const velocity = speed * stances[a.stance].speed * STEP * friction / Math.max(1, moving);
          a.x += x * velocity;
          a.z += z * velocity;
          const regeneration = a.mode === 'guard' ? 0.16 : aiming ? 0.34 : 0.65;
          a.stamina = Math.min(MAX_STAMINA, a.stamina + regeneration);
        }
      }
    }
    a.age++;
    if (a.mode === 'reload' && a.age === frames.reload.startup) {
      a.ammo = MAX_AMMO;
      this.cues.push({ kind: 'reload', owner: a.id, x: a.x, y: chestHeight(a), z: a.z, ammo: a.ammo });
    }
    if (a.mode === 'dodge' && a.age < 11) {
      a.x += a.dash[0] * 5.9 * STEP;
      a.z += a.dash[1] * 5.9 * STEP;
      if (a.age === 1) this.cues.push({ kind: 'evade', owner: a.id, x: a.x, y: elevation(a), z: a.z });
    }
    if (melee.has(a.mode) && !isTraversing(a) && a.age < frames[a.mode].startup + 3 && distance(a, target) > frames.lungeStop) {
      const speed = a.mode === 'riposte' ? 3.25 : a.mode === 'heavy' ? 1.85 : 1.5;
      a.x += Math.sin(a.yaw) * speed * STEP;
      a.z += Math.cos(a.yaw) * speed * STEP;
    }
    constrainTraversal(a, from);
    if (isTraversing(a)) {
      // [combat-dynamics] holding aim in the air glides (shared aerial kit in traversal.mjs).
      const cue = stepTraversal(a, a.mode === 'stagger' ? idleInput : { x, z, glide: aiming }, friction);
      if (cue) this.cues.push(cue);
    }
  }

  canChain(a, next) {
    const current = a.frames[a.mode];
    return (next === 'light' || next === 'heavy') && next !== a.mode && melee.has(a.mode) && a.landed &&
      a.chain < CHAIN_LIMIT && a.age >= current.startup + current.active && a.chainUntil >= this.tick;
  }

  beginMove(a, target, action, { aim, aimed, x, z, moving, chaining }) {
    a.buffer = null;
    a.mode = action;
    a.age = -1;
    a.span = null;
    a.action++;
    a.connected = false;
    a.landed = false;
    a.guardPressed = -Infinity;
    a.previousEdge = null;
    a.stamina -= a.frames[action].cost;
    a.castElement = a.element;
    if (action === 'cast') {
      const length = Math.max(1, distance(a, target) / 5.2);
      a.aim = { x: a.x + (target.x - a.x) / length, z: a.z + (target.z - a.z) / length };
      this.cues.push({ kind: 'telegraph', owner: a.id, ...a.aim, element: a.castElement });
    } else if (action === 'fire') {
      const y = aimed && Number.isFinite(aim.y) ? aim.y : sightHeight(target);
      a.aim = { x: aim.x, y, z: aim.z };
      a.shotCharge = a.aiming ? a.aimCharge : 0;
      a.shotDrift = Math.min(1, moving);
      a.chargedShot = a.shotCharge >= 0.55 && a.pressure >= PRESSURE_COST;
      a.shotElement = a.element;
      this.cues.push({ kind: 'prepare', owner: a.id, action, x: a.x, y: chestHeight(a), z: a.z });
    } else if (action === 'dodge') {
      a.dash = moving ? [x / moving, z / moving] : [-Math.sin(a.yaw), -Math.cos(a.yaw)];
    } else if (melee.has(action)) {
      this.cues.push({ kind: 'prepare', owner: a.id, action });
      if (action === 'riposte') {
        a.riposteUntil = -1;
        this.cues.push({ kind: 'counter', owner: a.id, x: a.x, y: chestHeight(a), z: a.z });
      }
      if (chaining) this.cues.push({ kind: 'chain', owner: a.id, chain: a.chain + 1, x: a.x, y: chestHeight(a), z: a.z });
    }
  }

  contact(a, target) {
    const move = a.frames[a.mode];
    if (!move?.damage) return;
    const active = inWindow(a.age, move);
    const element = a.mode === 'cast' ? a.castElement : a.mode === 'fire' && a.chargedShot ? a.shotElement : move.element;
    const castId = `lab:${a.id}:${a.action}`;
    const packet = {
      castId, tick: this.tick, actorId: a.id, ownerId: a.id, teamId: a.id, element,
      abilityUid: `character-forge/${a.mode}`, intensity: a.mode === 'heavy' ? 1.5 : 1,
      sourcePosition: [a.x, elevation(a), a.z],
    };
    if (a.mode === 'fire') {
      if (active) this.shoot(packet, a, target, move);
      return;
    }
    if (a.mode === 'cast') {
      if (!active) return;
      const { x, z } = a.aim;
      const radius = 1.38;
      const y = groundHeightAt(x, z);
      const impact = { ...packet, type: 'terrain-impact', eventId: `${castId}:floor`, position: [x, y, z], shape: { kind: 'disc', x, z, r: radius } };
      this.combat.submit(impact);
      ingestCombatImpact(this.surface.surface, impact);
      this.cues.push({ kind: 'burst', x, y, z, element });
      if (distance(a.aim, target) <= radius + FIGHTER_RADIUS && Math.abs(elevation(target) - y) < 0.8) this.strike(packet, a, target, move);
      return;
    }
    if (a.age < move.startup - 1 || a.age >= move.startup + move.active) {
      a.previousEdge = null;
      return;
    }
    const edge = this.sampleBlade(a.id, poseState(a, this.tick));
    if (active) {
      this.cues.push({ kind: 'trail', owner: a.id, edge, element, heavy: a.mode === 'heavy' });
      if (!a.connected && bladeContact(a.previousEdge ?? edge, edge, target)) {
        const blocked = traceCover([a.x, chestHeight(a), a.z], [target.x, chestHeight(target), target.z]);
        if (!blocked) this.strike(packet, a, target, move);
      }
    }
    a.previousEdge = edge;
  }

  shoot(packet, a, target, move) {
    a.ammo--;
    if (a.chargedShot) a.pressure -= PRESSURE_COST;
    const ray = shotLine(a);
    const cover = traceCover(ray.from, ray.to);
    const contact = shotContact(ray, target);
    const blocked = cover !== null && (contact === null || cover.t < contact);
    const reachedTarget = contact !== null && !blocked;
    const hit = reachedTarget && !(target.mode === 'dodge' && inWindow(target.age, moves.dodge));
    const end = blocked ? cover.t : hit ? contact : 1;
    const to = ray.from.map((value, axis) => value + (ray.to[axis] - value) * end);
    this.cues.push({
      kind: 'shot', owner: a.id, weapon: 'ray', element: packet.element, from: ray.from, to,
      x: to[0], y: to[1], z: to[2], hit, cover: blocked, heavy: a.chargedShot,
    });
    if (reachedTarget) this.strike(packet, a, target, move);
  }

  strike(packet, a, target, move) {
    a.connected = true;
    const x = target.x, y = elevation(target), z = target.z;
    if (target.mode === 'dodge' && inWindow(target.age, moves.dodge)) {
      this.cues.push({ kind: 'miss', x, y, z });
      return;
    }
    const attack = a.mode;
    const defensiveStance = stances[target.stance];
    const facing = Math.cos(angleTo(target, a) - target.yaw) > 0.1;
    const guarding = target.mode === 'guard' && facing && target.stamina > 0;
    const guardFrames = this.tick - target.guardPressed;
    const parryWindow = (attack === 'heavy' ? defensiveStance.parry - 2 : defensiveStance.parry) + target.frames.parryBonus;
    if (guarding && (attack === 'light' || attack === 'heavy') && target.stamina >= 4 && guardFrames < parryWindow) {
      target.guardPressed = -Infinity;
      target.stamina -= 4;
      target.riposteUntil = this.tick + 22;
      addPressure(target, 24);
      a.mode = 'stagger';
      a.age = 0;
      a.span = 14;
      a.chainUntil = -1;
      a.pressure = Math.max(0, a.pressure - 14);
      interruptTraversal(a);
      this.cues.push({ kind: 'parry', owner: target.id, targetId: a.id, x, y: chestHeight(target), z });
      return;
    }

    const isMelee = melee.has(attack);
    const marked = isMelee && target.openUntil >= this.tick;
    const charged = attack === 'fire' && a.chargedShot;
    const basePoise = poiseDamage[attack] * (isMelee ? a.frames.poise : 1) + (marked ? 17 : 0) + (charged ? 13 : 0) + (isMelee ? 3 * a.chain : 0);
    const guardCost = Math.ceil((attack === 'heavy' ? 36 : attack === 'fire' ? 9 : 13) * (isMelee ? a.frames.poise : 1) * defensiveStance.guard * target.frames.guard);
    if (guarding) target.stamina = Math.max(0, target.stamina - guardCost);
    const broken = guarding && (target.stamina === 0 || attack === 'riposte' || (attack === 'heavy' && target.stance !== 'ward'));
    const guard = guarding && !broken;
    const beforePoise = target.poise;
    target.poise = Math.max(0, target.poise - Math.ceil(basePoise * defensiveStance.poise * (guard ? 0.65 : 1)));
    target.poiseRegen = this.tick + 28;
    const poiseBroken = beforePoise > 0 && target.poise === 0;
    if (poiseBroken) this.cues.push({ kind: 'poise', owner: a.id, targetId: target.id, x, y: chestHeight(target), z });
    const stagger = poiseBroken ? Math.max(21, move.stagger + 6) : move.stagger;
    const unflinching = !poiseBroken && !broken && !marked && target.mode === 'heavy' && target.age >= target.frames.heavy.startup - 2 && basePoise <= 19;
    if (marked) {
      target.openUntil = -1;
      this.cues.push({ kind: 'advantage', owner: a.id, targetId: target.id, x, y: chestHeight(target), z, source: 'melee' });
    }
    if (!guard && isMelee) {
      a.landed = true;
      a.chain = a.lastCut !== attack && a.chainUntil >= this.tick ? Math.min(CHAIN_LIMIT, a.chain + 1) : 1;
      a.lastCut = attack;
      a.chainUntil = this.tick + stances[a.stance].chain;
      addPressure(a, attack === 'heavy' ? 21 : attack === 'riposte' ? 24 : 14);
    }
    if (!guard && attack === 'fire' && a.shotCharge >= 0.5) {
      target.openUntil = this.tick + (charged ? 50 : 38);
      this.cues.push({ kind: 'advantage', owner: a.id, targetId: target.id, x, y: chestHeight(target), z, source: 'shot' });
    }
    const damage = guard ? 1 : move.damage + (marked ? 2 : 0) + (charged ? 2 : 0);
    const eventId = `${packet.castId}:hit:${target.id}`;
    this.damagePositions.set(`damage:${eventId}:${target.id}`, {
      x, y, z, guard, broken, poiseBroken, stagger, unflinching, attack, heavy: attack === 'heavy' || charged,
      hitStop: isMelee ? a.frames.hitStop : 1,
      ...(attack === 'fire' ? { weapon: 'ray' } : {}),
    });
    this.combat.submit({ ...packet, type: 'hit', eventId, targetIds: [target.id], position: [x, chestHeight(target), z], damage });
  }

  commitFeedback(effect) {
    const a = this.actors.find(({ id }) => id === effect.targetId);
    if (!a) return;
    const hp = this.combat.entities.get(a.id);
    if (effect.kind === 'kill') {
      hp.health = 0;
      this.combat.setAlive(a.id, false);
    }
    const impact = this.damagePositions.get(effect.effectId);
    this.damagePositions.delete(effect.effectId);
    if (!hp.alive) {
      a.mode = 'down';
      a.span = null;
      a.age = 0;
      interruptTraversal(a);
    } else if (impact && (impact.poiseBroken || (!impact.guard && !impact.unflinching))) {
      a.mode = 'stagger';
      a.age = 0;
      a.span = impact.stagger;
      interruptTraversal(a);
    }
    // [combat-dynamics] effectId ties the presentation cue to the one UCSM commit it shows.
    if (impact) this.cues.push({ ...impact, kind: 'hit', targetId: a.id, element: effect.element, damage: effect.amount, effectId: effect.effectId });
  }
}
