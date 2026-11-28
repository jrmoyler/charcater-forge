import { CombatStateManager } from '../ability-matrix/combat/ucsm/CombatStateManager.js';
import { createBiomeSurfaceLayer, ingestCombatImpact, surfaceToUCSM } from '../vendor/surface/index.mjs';
import { ARENA_RADIUS, FIGHTER_RADIUS, MAX_HEALTH, MAX_STAMINA, STEP, angleTo, bladeContact, duration, moves } from './rules.mjs';

const idleInput = { x: 0, z: 0, guard: false };
const guardInput = { ...idleInput, guard: true };
const canAct = ({ mode }) => ['idle', 'move', 'guard'].includes(mode);
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const climates = {
  dry: { rain: 0, humidity: 0.22, temperature: 24 },
  rain: { rain: 0.9, humidity: 0.92, temperature: 12 },
};
export const materialAt = (x, z) => Math.hypot(x, z) > 6.1 ? 'basalt' : 'stone';

function actor(id, x, yaw) {
  return { id, x, z: 0, yaw, mode: 'idle', age: 0, stamina: MAX_STAMINA, action: 0, element: 'fire', buffer: null };
}

export function poseState(a, clock, blend = 0) {
  return {
    ...a,
    clock: clock + blend,
    progress: moves[a.mode] ? Math.max(0, Math.min(1, (a.age + blend) / (a.span ?? duration(moves[a.mode])))) : 0,
  };
}

function confine(a) {
  const radius = Math.hypot(a.x, a.z);
  if (radius <= ARENA_RADIUS) return;
  a.x *= ARENA_RADIUS / radius;
  a.z *= ARENA_RADIUS / radius;
}

export class Duel {
  constructor({ sampleBlade, opponent = 'duel', climate = 'dry', heights = [] }) {
    this.sampleBlade = sampleBlade;
    this.opponent = opponent;
    this.climate = climate;
    this.combat = new CombatStateManager();
    this.surface = createBiomeSurfaceLayer('alpine', { materialAt, cellSize: 0.8, maxCells: 900 });
    this.actors = [actor('kiln', -2.4, Math.PI / 2), actor('rime', 2.4, -Math.PI / 2)];
    this.actors.forEach((fighter, index) => { fighter.height = heights[index] ?? 1.8; });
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
      for (const a of this.actors) if (a.mode === 'down') a.age++;
      return;
    }
    const [player, rival] = this.actors;
    const enemyInput = this.opponent === 'duel' ? this.decide(rival, player) : this.opponent === 'guard' ? guardInput : idleInput;
    this.act(player, rival, input);
    this.act(rival, player, enemyInput);
    const separation = distance(player, rival);
    if (separation < 2 * FIGHTER_RADIUS) {
      const bearing = separation ? angleTo(player, rival) : Math.PI / 2;
      const push = (2 * FIGHTER_RADIUS - separation) / 2;
      player.x -= Math.sin(bearing) * push;
      player.z -= Math.cos(bearing) * push;
      rival.x += Math.sin(bearing) * push;
      rival.z += Math.cos(bearing) * push;
    }
    for (const a of this.actors) {
      confine(a);
      this.combat.setPosition(a.id, a.x, 0, a.z);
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
    if (range > 1.32) {
      if (range < 4.4 && this.tick % 149 === 47) return { ...idleInput, action: 'cast' };
      return { x: Math.sin(bearing) * 0.74, z: Math.cos(bearing) * 0.74 };
    }
    if (target.mode === 'heavy' && target.age < 10 && this.tick % 3 === 0) return { ...idleInput, guard: true };
    const beat = this.tick % 78;
    if (beat >= 58 || beat < 12) return { ...idleInput, guard: true };
    return { ...idleInput, action: beat < 42 ? 'light' : 'heavy' };
  }

  act(a, target, input) {
    const move = moves[a.mode];
    if (move && a.age + 1 >= (a.span ?? duration(move))) {
      a.mode = 'idle';
      a.age = 0;
      a.span = null;
    }
    if (['fire', 'frost', 'storm'].includes(input.element)) a.element = input.element;
    if (input.action) a.buffer = { action: input.action, until: this.tick + 7 };
    if (a.buffer?.until < this.tick) a.buffer = null;

    if (canAct(a)) {
      a.yaw = angleTo(a, target);
      const action = a.buffer?.action;
      if (action && moves[action]?.cost <= a.stamina) {
        a.buffer = null;
        a.mode = action;
        a.age = -1;
        a.action++;
        a.connected = false;
        a.previousEdge = null;
        a.stamina -= moves[action].cost;
        a.castElement = a.element;
        a.aim = { x: target.x, z: target.z };
        const length = Math.max(1, distance(a, target) / 5.2);
        a.aim.x = a.x + (a.aim.x - a.x) / length;
        a.aim.z = a.z + (a.aim.z - a.z) / length;
        const moving = Math.hypot(input.x, input.z);
        a.dash = moving ? [input.x / moving, input.z / moving] : [-Math.sin(a.yaw), -Math.cos(a.yaw)];
        if (action === 'cast') this.cues.push({ kind: 'telegraph', owner: a.id, ...a.aim, element: a.castElement });
        if (action === 'light' || action === 'heavy') this.cues.push({ kind: 'prepare', owner: a.id, action });
      } else {
        const moving = Math.hypot(input.x, input.z);
        a.mode = input.guard && a.stamina > 0 ? 'guard' : moving > 0.01 ? 'move' : 'idle';
        const velocity = a.mode === 'guard' ? 1.4 : 3.45;
        const friction = this.surface.sample(a.x, a.z).friction;
        a.x += input.x * velocity * STEP * friction;
        a.z += input.z * velocity * STEP * friction;
        a.stamina = Math.min(MAX_STAMINA, a.stamina + (a.mode === 'guard' ? 0.16 : 0.65));
      }
    }
    a.age++;
    if (a.mode === 'dodge' && a.age < 11) {
      a.x += a.dash[0] * 5.9 * STEP;
      a.z += a.dash[1] * 5.9 * STEP;
      if (a.age === 1) this.cues.push({ kind: 'evade', x: a.x, z: a.z });
    }
    if ((a.mode === 'light' || a.mode === 'heavy') && a.age < moves[a.mode].startup + 3 && distance(a, target) > 0.89) {
      const speed = a.mode === 'heavy' ? 1.85 : 1.5;
      a.x += Math.sin(a.yaw) * speed * STEP;
      a.z += Math.cos(a.yaw) * speed * STEP;
    }
  }

  contact(a, target) {
    const move = moves[a.mode];
    if (!move?.damage) return;
    const active = a.age >= move.startup && a.age < move.startup + move.active;
    const element = a.mode === 'cast' ? a.castElement : move.element;
    const castId = `lab:${a.id}:${a.action}`;
    const packet = {
      castId, tick: this.tick, actorId: a.id, ownerId: a.id, teamId: a.id, element,
      abilityUid: `character-forge/${a.mode}`, intensity: a.mode === 'heavy' ? 1.5 : 1,
      sourcePosition: [a.x, 0, a.z],
    };
    if (a.mode === 'cast') {
      if (!active) return;
      const { x, z } = a.aim;
      const radius = 1.38;
      const impact = { ...packet, type: 'terrain-impact', eventId: `${castId}:floor`, position: [x, 0, z], shape: { kind: 'disc', x, z, r: radius } };
      this.combat.submit(impact);
      ingestCombatImpact(this.surface.surface, impact);
      this.cues.push({ kind: 'burst', x, z, element });
      if (distance(a.aim, target) <= radius + FIGHTER_RADIUS) this.strike(packet, a, target, move);
      return;
    }
    if (a.age < move.startup - 1 || a.age >= move.startup + move.active) {
      a.previousEdge = null;
      return;
    }
    const edge = this.sampleBlade(a.id, poseState(a, this.tick));
    if (active) {
      this.cues.push({ kind: 'trail', owner: a.id, edge, element, heavy: a.mode === 'heavy' });
      if (!a.connected && bladeContact(a.previousEdge ?? edge, edge, target)) this.strike(packet, a, target, move);
    }
    a.previousEdge = edge;
  }

  strike(packet, a, target, move) {
    a.connected = true;
    if (target.mode === 'dodge' && target.age >= moves.dodge.startup && target.age < moves.dodge.startup + moves.dodge.active) {
      this.cues.push({ kind: 'miss', x: target.x, z: target.z });
      return;
    }
    const guard = target.mode === 'guard' && target.stamina >= 13;
    const broken = guard && a.mode === 'heavy';
    if (guard) target.stamina -= broken ? Math.min(36, target.stamina) : 13;
    const damage = guard && !broken ? 1 : move.damage;
    const eventId = `${packet.castId}:hit:${target.id}`;
    const x = target.x, z = target.z;
    this.damagePositions.set(`damage:${eventId}:${target.id}`, { x, z, guard: guard && !broken, broken, stagger: move.stagger, heavy: a.mode === 'heavy' });
    this.combat.submit({ ...packet, type: 'hit', eventId, targetIds: [target.id], position: [x, 1.1, z], damage });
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
    } else if (impact && !impact.guard) {
      a.mode = 'stagger';
      a.age = 0;
      a.span = impact.stagger;
    }
    if (impact) this.cues.push({ ...impact, kind: 'hit', targetId: a.id, element: effect.element, damage: effect.amount });
  }
}
