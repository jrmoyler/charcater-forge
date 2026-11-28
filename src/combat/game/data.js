/**
 * Arena combat rules, as data. Engine-neutral and deterministic: the arena
 * host and the controller read these tables; nothing here touches three.js.
 *
 * The combat language borrows from five traditions and keeps them on one
 * authority chain (every point of damage still goes through UCSM):
 *  - fluid traversal and an ability kit fed by energy      (looter-shooter frame)
 *  - fast, aggressive gunplay that rewards pushing forward  (arena shooter)
 *  - a paused tactical layer with surfaces, height and flanks (tactical RPG)
 *  - stance, stamina and recover-the-spent-stamina pulses     (samurai action RPG)
 *  - combo strings, launchers, plunges and obliteration      (ninja action)
 *  - free-angle cutting in slowed time and core extraction   (cyborg action)
 * Names, numbers and designs below are original to this project.
 */
import { TICK_RATE } from '../core/rig.js';
import { AERIAL } from '../../lab/traversal.mjs';

export const T = (s) => Math.round(s * TICK_RATE);

/* ---------------- player ---------------- */

export const PLAYER = Object.freeze({
  id: 'player', teamId: 'blue',
  health: 100, shields: 60, shieldDelay: T(2.6), shieldRegen: 30 / TICK_RATE,
  energy: 100, energyRegen: 3 / TICK_RATE,
  ki: 100, kiRegen: 34 / TICK_RATE, kiRegenDelay: T(0.55), exhaustTicks: T(1.4),
  walk: 4.6, sprint: 7.6, aimWalk: 2.8, accel: 46, airAccel: 14, friction: 12,
  // [combat-dynamics] aerial numbers come from the shared kit in src/lab/traversal.mjs
  gravity: 22, jump: AERIAL.jump, doubleJump: 7.2,
  slideSpeed: 10.5, slideFriction: 3.2, slideTicks: T(0.7),
  bulletJump: AERIAL.bulletJump,
  glideGravity: AERIAL.glide.gravity, glideTicks: AERIAL.glide.frames, glideMaxFall: AERIAL.glide.maxFall,
  dodge: { ticks: 13, iframes: [1, 9], speed: 11.5, ki: 16 },
  perfectDodgeTicks: 5,
  radius: 0.42
});

/** Nioh-style stances: speed, damage, stamina (ki) costs and enemy-ki damage. */
export const STANCES = Object.freeze({
  high: { label: 'High', dmg: 1.32, kiCost: 1.25, kiDmg: 1.4, color: '#ff7a4c' },
  mid: { label: 'Mid', dmg: 1, kiCost: 1, kiDmg: 1, color: '#e9d27a', guard: 1.25 },
  low: { label: 'Low', dmg: 0.78, kiCost: 0.7, kiDmg: 0.8, color: '#6fc7ff', dodge: 0.7 }
});
export const STANCE_ORDER = Object.freeze(['mid', 'high', 'low']);

/**
 * Melee strings. Each node: the move base id, the ki it costs, the ki it
 * strips from the target, and what the next press of light (L) or heavy (H)
 * leads to. Cancel opens at `windup + active + cancel` ticks into the move.
 */
export const COMBOS = Object.freeze({
  L: { move: 'k-cut', ki: 9, kiDmg: 10, next: { L: 'LL', H: 'LH' } },
  LL: { move: 'k-return', ki: 9, kiDmg: 10, next: { L: 'LLL', H: 'LLH' } },
  LLL: { move: 'k-pierce', ki: 10, kiDmg: 12, next: { L: 'LLLL', H: 'LLH' } },
  LLLL: { move: 'k-sunder', ki: 14, kiDmg: 22, knockdown: true, next: {} },
  H: { move: 'k-heavy', ki: 20, kiDmg: 30, next: { L: 'L', H: 'HH' } },
  HH: { move: 'k-wheel', ki: 18, kiDmg: 24, knockback: true, next: {} },
  LH: { move: 'k-rise', ki: 16, kiDmg: 18, launch: true, next: { L: 'L' } },
  LLH: { move: 'k-wheel', ki: 18, kiDmg: 24, knockback: true, next: {} },
  DASH: { move: 'k-lunge', ki: 14, kiDmg: 16, next: { L: 'LL' } },
  AIR: { move: 'k-air', ki: 6, kiDmg: 9, air: true, next: { L: 'AIR2', H: 'PLUNGE' } },
  AIR2: { move: 'k-air2', ki: 6, kiDmg: 9, air: true, next: { L: 'AIR', H: 'PLUNGE' } },
  PLUNGE: { move: 'k-plunge', ki: 16, kiDmg: 26, plunge: true, next: {} }
});
export const CANCEL_TICKS = 2;
export const BUFFER_TICKS = 9;

/** Recovering spent ki after a string (the pulse): opens when the active frames end. */
export const KI_PULSE = Object.freeze({ open: 2, perfect: [3, 8], close: 16, recover: 0.55, perfectRecover: 1 });

export const GUARD = Object.freeze({
  perfectTicks: 5, // guard raised this recently → perfect parry
  arc: 0.15, // dot(facing, toAttacker) above this counts as in front
  chip: 0.18, kiPerDamage: 2.6,
  deflectTicks: 6 // pressing light while stepping into an attack (cyborg-style parry)
});

/* ---------------- guns ---------------- */

/** `pellets` hitscan rays per shot; `proj` fires a host projectile instead. */
export const GUNS = Object.freeze({
  breaker: { label: 'Breaker', kind: 'hitscan', pellets: 8, damage: 3.6, spread: 0.075, aimSpread: 0.05, range: 22, falloff: [5, 16], rate: 20, mag: 8, reserve: 40, reload: T(1.3), recoil: 0.12, kiDmg: 3, knock: true, element: 'force', headshot: 1.5 },
  lancet: { label: 'Lancet', kind: 'hitscan', pellets: 1, damage: 2.8, spread: 0.022, aimSpread: 0.004, range: 60, falloff: [30, 60], rate: 4, auto: true, mag: 36, reserve: 180, reload: T(1.5), recoil: 0.03, kiDmg: 2, element: 'force', headshot: 2.2 },
  arc: { label: 'Arc caster', kind: 'hitscan', pellets: 1, damage: 2.2, spread: 0.01, aimSpread: 0.004, range: 14, falloff: [10, 14], rate: 3, auto: true, mag: 60, reserve: 240, reload: T(1.4), recoil: 0.01, kiDmg: 3, element: 'storm', chain: { radius: 3.2, count: 2, damage: 1.6 }, headshot: 1.2 },
  havoc: { label: 'Havoc', kind: 'proj', recipe: 'fragment', speed: 30, damage: 10, splash: { radius: 3.2, damage: 8 }, rate: 26, mag: 4, reserve: 16, reload: T(1.9), recoil: 0.22, kiDmg: 30, element: 'fire', headshot: 1 }
});
export const GUN_ORDER = Object.freeze(['breaker', 'lancet', 'arc', 'havoc']);

/* ---------------- abilities (energy) ---------------- */

export const ABILITIES = Object.freeze([
  { id: 'rend', key: '1', label: 'Seismic Rend', energy: 25, cooldown: T(4), element: 'earth', radius: 4.2, damage: 6, kiDmg: 30, knockdown: true, desc: 'Slam the ground: knockdown and an earth field around you.' },
  { id: 'tempest', key: '2', label: 'Tempest Lance', energy: 30, cooldown: T(5), element: 'storm', radius: 3, damage: 7, kiDmg: 20, range: 18, desc: 'Strike the aimed point with a storm field. Arcs through anything soaked.' },
  { id: 'deluge', key: '3', label: 'Deluge', energy: 20, cooldown: T(4), element: 'water', radius: 3.4, damage: 2, kiDmg: 10, range: 16, heal: 12, desc: 'Drench an area. Soaked foes conduct storm and freeze.' },
  { id: 'sever', key: '4', label: 'Severance', energy: 50, cooldown: T(18), element: 'void', duration: T(12), drain: 3 / TICK_RATE, desc: 'Void edge: +60% blade damage, every heavy throws a crescent, ki costs halved.' }
]);

/* ---------------- slowed-time cutting ---------------- */

export const BLADE_MODE = Object.freeze({
  minEnergy: 15, drain: 9 / TICK_RATE, cutCost: 4, range: 3.4, arc: 0.35, damage: 7, kiDmg: 18,
  sever: 0.3, // health fraction at or below which a cut severs (or any broken foe)
  timeScale: 0.12, coreWindow: T(1.8), coreHeal: 100, coreEnergy: 100, cooldown: 5
});

/* ---------------- finishers ---------------- */

export const FINISHER = Object.freeze({ range: 2.8, ticks: T(1.1), orbs: { health: 4, healthEach: 7, ammo: 2 }, style: 600 });

/* ---------------- tactical focus ---------------- */

export const TACTICAL = Object.freeze({
  maxCharges: 3, chargeTicks: T(7), startCharges: 2,
  actions: {
    strike: { label: 'Shadow Strike', key: '1', cost: 1, damage: 10, kiDmg: 45, desc: 'Blink behind the target and cut. Always a backstab.' },
    shot: { label: 'Called Shot', key: '2', cost: 1, damage: 10, kiDmg: 20, desc: 'A placed shot to the head.' },
    shove: { label: 'Shove', key: '3', cost: 1, damage: 2, kiDmg: 15, distance: 3.6, desc: 'Push the target 3.6 m. Into hazards, off ledges, into allies.' },
    cast: { label: 'Channel', key: '4', cost: 1, desc: 'Cast your selected element field at the target, free of energy.' }
  },
  /** Hidden d20: a crit lands on `21 - critRange` or above. */
  baseCrit: 1, backstabCrit: 4, highGroundCrit: 3, statusCrit: 2
});

/** Damage modifiers shared by real-time and planned actions. */
export const MODS = Object.freeze({ backstab: 1.5, highGround: 1.25, highGroundY: 0.7, crit: 1.75, headshot: 1, airborne: 1.1 });

/* ---------------- enemies ---------------- */

export const ARCHETYPES = Object.freeze({
  husk: { label: 'Husk', health: 42, ki: 40, speed: 3.4, reach: 1.45, moves: ['foe-slash', 'foe-stab'], weapon: 'sword', tint: [0.78, 0.5, 0.44], cooldown: [T(1.1), T(2.1)], kiRegen: 14 / TICK_RATE, score: 100 },
  warden: { label: 'Warden', health: 58, ki: 70, speed: 2.8, reach: 1.45, moves: ['foe-bash'], weapon: 'sword', offhand: 'shield', guards: true, tint: [0.62, 0.62, 0.7], cooldown: [T(1.4), T(2.4)], kiRegen: 20 / TICK_RATE, score: 180 },
  ravager: { label: 'Ravager', health: 120, ki: 130, speed: 2.4, reach: 2.1, moves: ['foe-cleave', 'foe-sweep'], weapon: 'greatblade', superArmor: true, unblockable: ['foe-cleave'], scale: 1.22, tint: [0.42, 0.36, 0.34], cooldown: [T(1.8), T(2.8)], kiRegen: 16 / TICK_RATE, score: 400, helm: true },
  lancer: { label: 'Lancer', health: 48, ki: 55, speed: 3.6, reach: 2.6, moves: ['foe-lance'], weapon: 'spear', tint: [0.5, 0.62, 0.5], cooldown: [T(1.2), T(2.2)], kiRegen: 16 / TICK_RATE, score: 160 },
  marksman: { label: 'Marksman', health: 32, ki: 30, speed: 3.0, reach: 0, ranged: { min: 6, max: 13, rate: [T(1.4), T(2.4)], recipe: 'bolt-flight', speed: 24 }, weapon: 'crossbow', tint: [0.7, 0.66, 0.4], cooldown: [T(1.4), T(2.4)], kiRegen: 12 / TICK_RATE, score: 140 }
});

/** Simultaneous melee attackers on the player (the rest circle and wait their turn). */
export const ATTACK_TOKENS = 2;

/** Waves. After the authored set the last two repeat with +15% health per loop. */
export const WAVES = Object.freeze([
  { label: 'Wave 1 · First blood', foes: ['husk', 'husk', 'husk'] },
  { label: 'Wave 2 · Shields up', foes: ['husk', 'warden', 'husk', 'marksman'] },
  { label: 'Wave 3 · The heavy', foes: ['ravager', 'husk', 'lancer', 'husk'] },
  { label: 'Wave 4 · Crossfire', foes: ['warden', 'marksman', 'lancer', 'husk', 'marksman', 'husk'] },
  { label: 'Wave 5 · Twin ravagers', foes: ['ravager', 'warden', 'ravager', 'marksman', 'lancer'] }
]);
/** The Cinder Ring is 7.9 m in radius (the source arena was 11 m), so fewer bodies share it. */
export const MAX_ALIVE = 5;
export const SPAWN_RADIUS = 7.0;

/* ---------------- style ---------------- */

export const STYLE_RANKS = Object.freeze([
  { id: 'D', at: 0, label: 'Dull' }, { id: 'C', at: 300, label: 'Cutting' }, { id: 'B', at: 800, label: 'Brutal' },
  { id: 'A', at: 1500, label: 'Artful' }, { id: 'S', at: 2500, label: 'Savage' }, { id: 'SS', at: 3800, label: 'Sovereign' }, { id: 'SSS', at: 5400, label: 'Supreme' }
]);
export const STYLE_DECAY = 180 / TICK_RATE;

/* ---------------- pickups ---------------- */

export const PICKUPS = Object.freeze({
  health: { amount: 7, radius: 1.8 },
  energy: { amount: 12, radius: 1.8 },
  ammo: { amount: 0.25, radius: 1.8 }, // fraction of each gun's magazine
  shield: { amount: 15, radius: 1.8 }
});
