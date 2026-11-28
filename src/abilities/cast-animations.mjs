/**
 * Cast performances for Ability Matrix castables on the forge's skinned rigs.
 *
 * Every castable maps to one *cast archetype* — palm thrust, two-hand channel,
 * overhead slam, ground sweep, summon kneel, sigil draw, beam hold, self
 * charge, throw, dash strike, whip lash, skyward call — and each archetype is
 * an anticipation → release → follow-through timeline. The runtime fires the
 * ability's engine cast on the release frame, so the effect leaves the hand at
 * the moment the arm arrives, not before the body has moved.
 *
 * `castPose(fighter, archetype, phase01, params)` is layered **after** the
 * fighter's own `animate()` (clips + rig motion), as additive upper-body
 * rotations plus two-bone IK on the arms. Legs are only touched for the
 * archetypes that need them (kneel, slam, sweep, dash) and only while standing:
 * `params.moving` fades the lower-body share out so casting on the move keeps
 * the locomotion legs. Feet that are lowered with the hips are held where they
 * were by leg IK.
 *
 * The rig contract is the forge skeleton (`hips`, `spine1`, `spine2`, `head`,
 * `upperarm.L/R`, `forearm.L/R`, `hand.L/R`, `thigh/shin/foot.L/R`); bone
 * names are looked up the way `fighter.js` does (dots stripped by GLTFLoader).
 * A refined implementation (Agent D's `src/lab/animation/`) can replace the
 * pose function with `setCastPoseImplementation(fn)` without touching callers.
 */
import { MathUtils, Vector3 } from 'three';
import { limbTarget } from '../lab/rig-motion.js';

export const smooth = (a, b, x) => {
  const t = MathUtils.clamp((x - a) / ((b - a) || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Timeline (seconds) and pose keys. Hand targets are body-local metres for a
 * 1.8 m rig (x = the body's left, y = up, z = forward), each `[x, y, z]`.
 * `wind` is the anticipation pose, `strike` the release pose.
 */
export const ARCHETYPES = Object.freeze({
  'palm-thrust': {
    label: 'Palm thrust', timing: [0.28, 0.08, 0.40],
    wind: { L: [0.16, 1.26, -0.06], R: [-0.22, 1.12, 0.24], twist: 0.38, bend: -0.04 },
    strike: { L: [0.10, 1.38, 0.64], R: [-0.24, 1.10, 0.18], twist: -0.18, bend: 0.08 },
  },
  'two-hand-channel': {
    label: 'Two-hand channel', timing: [0.38, 0.10, 0.55],
    wind: { L: [0.09, 1.05, 0.20], R: [-0.09, 1.05, 0.20], bend: 0.16, crouch: 0.08 },
    strike: { L: [0.18, 1.36, 0.56], R: [-0.18, 1.36, 0.56], bend: -0.10, crouch: 0.02 },
  },
  'overhead-slam': {
    label: 'Overhead slam', timing: [0.42, 0.08, 0.45],
    wind: { L: [0.16, 1.98, 0.04], R: [-0.16, 1.98, 0.04], bend: -0.26, crouch: 0.0, head: -0.18 },
    strike: { L: [0.16, 0.82, 0.52], R: [-0.16, 0.82, 0.52], bend: 0.46, crouch: 0.2, legs: 1, head: 0.12 },
  },
  'ground-sweep': {
    label: 'Ground sweep', timing: [0.34, 0.10, 0.45],
    wind: { R: [0.22, 1.42, 0.12], L: [0.32, 1.10, -0.08], twist: 0.5, bend: 0.05 },
    strike: { R: [-0.52, 0.56, 0.46], L: [0.30, 1.0, 0.10], twist: -0.46, bend: 0.36, crouch: 0.2, legs: 1 },
  },
  'summon-kneel': {
    label: 'Summon kneel', timing: [0.45, 0.12, 0.60],
    wind: { L: [0.26, 1.52, 0.22], R: [-0.26, 1.52, 0.22], bend: -0.14, head: -0.12 },
    strike: { L: [0.16, 0.76, 0.46], R: [-0.30, 1.05, 0.10], bend: 0.52, crouch: 0.42, legs: 1, head: 0.1 },
  },
  'sigil-draw': {
    label: 'Sigil draw', timing: [0.55, 0.08, 0.40], trace: true,
    wind: { L: [0.10, 1.36, 0.50], R: [-0.22, 1.15, 0.20], twist: 0.12 },
    strike: { L: [0.08, 1.42, 0.64], R: [-0.22, 1.12, 0.22], twist: -0.12, bend: 0.06 },
  },
  'beam-hold': {
    label: 'Beam hold', timing: [0.40, 0.10, 0.90],
    wind: { L: [0.24, 1.0, 0.04], R: [0.12, 1.04, 0.08], twist: 0.42, crouch: 0.06 },
    strike: { L: [0.07, 1.32, 0.62], R: [-0.07, 1.30, 0.62], twist: -0.04, bend: -0.06, crouch: 0.04 },
  },
  'self-charge': {
    label: 'Self charge', timing: [0.35, 0.12, 0.50],
    wind: { L: [0.24, 0.92, 0.12], R: [-0.24, 0.92, 0.12], bend: 0.18, crouch: 0.10, head: 0.12 },
    strike: { L: [0.56, 1.62, 0.06], R: [-0.56, 1.62, 0.06], bend: -0.22, head: -0.16 },
  },
  throw: {
    label: 'Throw', timing: [0.30, 0.07, 0.38],
    wind: { R: [-0.26, 1.62, -0.36], L: [0.20, 1.40, 0.40], twist: 0.56, bend: -0.10 },
    strike: { R: [-0.04, 1.18, 0.62], L: [0.26, 1.05, -0.10], twist: -0.46, bend: 0.26 },
  },
  'dash-strike': {
    label: 'Dash strike', timing: [0.20, 0.08, 0.35],
    wind: { L: [0.22, 0.95, -0.22], R: [-0.22, 0.95, -0.22], bend: 0.40, crouch: 0.22, legs: 1 },
    strike: { R: [-0.05, 1.22, 0.66], L: [0.28, 1.05, -0.18], bend: 0.22, twist: -0.3, lunge: 0.3 },
  },
  'whip-lash': {
    label: 'Whip lash', timing: [0.30, 0.08, 0.42],
    wind: { R: [-0.10, 1.76, -0.16], L: [0.24, 1.15, 0.22], twist: 0.32, bend: -0.08 },
    strike: { R: [0.36, 0.92, 0.50], L: [0.26, 1.05, -0.04], twist: -0.52, bend: 0.22 },
  },
  'skyward-call': {
    label: 'Skyward call', timing: [0.45, 0.10, 0.45],
    wind: { L: [0.10, 2.06, 0.20], R: [-0.24, 1.12, 0.16], bend: -0.18, head: -0.32 },
    strike: { L: [0.16, 1.22, 0.62], R: [-0.24, 1.08, 0.14], bend: 0.18, head: 0.06 },
  },
});

export const ARCHETYPE_IDS = Object.freeze(Object.keys(ARCHETYPES));

const has = (re, entry) => re.test(`${entry.id} ${entry.label ?? ''}`.toLowerCase());

/**
 * Which body performance a castable gets. Ordered from specific to general;
 * every castable lands on exactly one archetype.
 */
export function archetypeOf(entry) {
  if (entry.kind === 'buff' || entry.cast === 'self') return 'self-charge';
  if (entry.kind === 'summon' || entry.cast === 'summon') return 'summon-kneel';
  if (['gate', 'ring', 'scribe'].includes(entry.cast)) return 'sigil-draw';
  if (has(/blink|voidstep|parallax|recall|shear ?step|second ?self|momentum|skyhook|trajectory/, entry)) return 'dash-strike';
  if (has(/beam|railgun|raster|redshift|caustic lance|refractor|heliostat|lance\b.*star|starbreaker/, entry)) return 'beam-hold';
  if (has(/volley|shuriken|chakram|harpoon|barrage|spit|needle|bolt|ball ?lightning|seedstorm|shard storm|relay|chain arc|fang|thread/, entry)) return 'throw';
  if (has(/lash|whip|scythe|pendulum|swing|sweep|guillotine|sever|cleaver|slash|blade|flux/, entry)) return 'whip-lash';
  if (has(/meteor|cinder fall|starfall|orbital|rain|downburst|seraph|descent|calving|keystone|comet|swarm|sunfall|celestial|cartography/, entry)) return 'skyward-call';
  if (entry.cast === 'line' && has(/wake|tide|dune|quake|rift|fault|avalanche|curtain|sheet|wall|loess|mycelium|scourge|spire|gale|cascade|surge|breakwater|bastion|memory|procession|weft|meridian/, entry)) return 'ground-sweep';
  if (has(/dragon|shark|wolf|phoenix|kraken|serpent|wraith|puppet|doppel|mirage|echoes|host|gyroscope|fabricator|pylon|reliquary|growth|canopy|construct/, entry)) return 'summon-kneel';
  if (has(/aegis|bulwark|sanctuary|armor|shield|stillpoint|ward|martyr|vigil|covenant|reversal|clot/, entry)) return 'self-charge';
  if (has(/sigil|rune|glyph|gate|tome|lattice|halo|ring|circle|bind|gambit|countermand|zodiac|aureole|chains|verdict|tribunal|rite|baptism/, entry)) return 'sigil-draw';
  if (has(/spire|column|eruption|geyser|basalt|scarp|sinter|crown|geode|thorn|prison|cage|bars|pillar|bell|calving|bloom|heart|strata|plate|break/, entry)) return 'overhead-slam';
  if (entry.cast === 'line') return 'palm-thrust';
  return 'two-hand-channel';
}

/** Seconds of each phase, the release point as a fraction, and the total. */
export function castTiming(archetype, scale = 1) {
  const spec = ARCHETYPES[archetype] ?? ARCHETYPES['palm-thrust'];
  const [anticipation, release, follow] = spec.timing.map((t) => t * scale);
  const total = anticipation + release + follow;
  return { anticipation, release, follow, total, releaseAt: anticipation / total, releaseEnd: (anticipation + release) / total };
}

/**
 * The weights of the three phases at `phase01`: `wind` peaks at the end of the
 * anticipation, `strike` at the release and decays through the follow-through,
 * `envelope` fades the whole performance in and out so it never pops.
 */
export function castPhase(archetype, phase01) {
  const { releaseAt, releaseEnd } = castTiming(archetype);
  const p = MathUtils.clamp(phase01, 0, 1);
  const envelope = smooth(0, 0.1, p) * (1 - smooth(0.8, 1, p));
  const strike = smooth(releaseAt - (releaseEnd - releaseAt), releaseEnd, p) * (1 - smooth(releaseEnd + (1 - releaseEnd) * 0.35, 1, p));
  const wind = smooth(0, releaseAt, p) * (1 - smooth(releaseAt - (releaseEnd - releaseAt) * 0.5, releaseEnd, p));
  const stage = p < releaseAt ? 'anticipation' : p < releaseEnd ? 'release' : 'follow-through';
  return { wind, strike, envelope, stage, released: p >= releaseAt };
}

/* ---------------------------------------------------------------------- */
/* the pose                                                                */
/* ---------------------------------------------------------------------- */

const rigs = new WeakMap();
const _target = new Vector3(), _pole = new Vector3(), _foot = new Vector3();
const _axis = new Vector3();

function find(root, name) {
  return root.getObjectByName(name.replaceAll('.', '')) ?? root.getObjectByName(name) ?? null;
}

/** Resolve (once) the bones and solvers a fighter's rig needs. */
export function rigOf(fighter) {
  const root = fighter.root ?? fighter;
  let rig = rigs.get(root);
  if (rig) return rig;
  const bone = (name) => find(root, name);
  const names = ['hips', 'spine1', 'spine2', 'head', 'upperarm.L', 'forearm.L', 'hand.L', 'upperarm.R', 'forearm.R', 'hand.R',
    'thigh.L', 'shin.L', 'foot.L', 'thigh.R', 'shin.R', 'foot.R'];
  const b = Object.fromEntries(names.map((n) => [n, bone(n)]));
  const missing = names.filter((n) => !b[n]);
  const armL = b['forearm.L'], handL = b['hand.L'];
  const rigScale = armL && handL ? (armL.position.length() + handL.position.length()) / 0.544 : 1;
  rig = {
    root, bones: b, missing, rigScale,
    armL: b['upperarm.L'] && armL && handL ? limbTarget(b['upperarm.L'], armL, handL) : null,
    armR: b['upperarm.R'] && b['forearm.R'] && b['hand.R'] ? limbTarget(b['upperarm.R'], b['forearm.R'], b['hand.R']) : null,
    legs: ['L', 'R'].map((s) => (b[`thigh.${s}`] && b[`shin.${s}`] && b[`foot.${s}`]
      ? { side: s === 'L' ? 1 : -1, foot: b[`foot.${s}`], solve: limbTarget(b[`thigh.${s}`], b[`shin.${s}`], b[`foot.${s}`]), held: new Vector3() } : null)).filter(Boolean),
  };
  rigs.set(root, rig);
  return rig;
}

const lerp3 = (a, b, t) => (a && b ? [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t] : a ?? b);
const num = (key, k) => (k.wind * (k.w[key] ?? 0) + k.strike * (k.s[key] ?? 0));

function rotate(bone, x, y, z) {
  if (!bone) return;
  if (x) bone.rotateX(x);
  if (y) bone.rotateY(y);
  if (z) bone.rotateZ(z);
}

/**
 * The default performance. `params`:
 *  - `weight` (0–1) overall blend, e.g. to fade a cancelled cast;
 *  - `moving` (0–1) how much the legs belong to locomotion;
 *  - `aimYaw` world heading to face during the cast (optional);
 *  - `intensity` scales the swing (1 = authored).
 * Returns the phase weights it used.
 */
export function defaultCastPose(fighter, archetype, phase01, params = {}) {
  const spec = ARCHETYPES[archetype] ?? ARCHETYPES['palm-thrust'];
  const rig = rigOf(fighter);
  const phase = castPhase(archetype, phase01);
  const weight = MathUtils.clamp((params.weight ?? 1) * phase.envelope, 0, 1);
  if (weight < 1e-4) return phase;
  const amp = params.intensity ?? 1;
  const standing = 1 - MathUtils.clamp(params.moving ?? 0, 0, 1);
  const k = { wind: phase.wind * weight * amp, strike: phase.strike * weight * amp, w: spec.wind, s: spec.strike };
  const { root, bones: b, rigScale } = rig;

  // Face the aim, as the cast arrives.
  if (Number.isFinite(params.aimYaw)) {
    const current = root.rotation.y;
    const delta = Math.atan2(Math.sin(params.aimYaw - current), Math.cos(params.aimYaw - current));
    root.rotation.y = current + delta * Math.min(1, weight * 1.4);
  }
  // Lunge and crouch move the whole body; feet are re-planted below.
  const lunge = num('lunge', k) * standing;
  const crouch = num('crouch', k) * standing * rigScale;
  if (lunge || crouch) {
    for (const leg of rig.legs) leg.foot.getWorldPosition(leg.held);
    _axis.set(Math.sin(root.rotation.y), 0, Math.cos(root.rotation.y));
    root.position.addScaledVector(_axis, lunge * 0.6 * rigScale);
    root.position.y -= crouch;
  }
  root.updateMatrixWorld(true);

  // Spine: twist about the vertical, bend forward, head counters to keep the eyes on the target.
  const twist = num('twist', k), bend = num('bend', k), head = num('head', k);
  rotate(b.spine1, bend * 0.45, twist * 0.45, 0);
  rotate(b.spine2, bend * 0.55, twist * 0.55, 0);
  rotate(b.head, head - bend * 0.5, -twist * 0.6, 0);
  root.updateMatrixWorld(true);

  // Arms: two-bone IK to the blended hand targets.
  const blend = k.strike / Math.max(1e-4, k.wind + k.strike);
  const reach = Math.max(k.wind, k.strike);
  for (const [side, solve, pole] of [['L', rig.armL, [0.7, 1.3, -0.1]], ['R', rig.armR, [-0.7, 1.3, -0.1]]]) {
    if (!solve) continue;
    let goal = lerp3(spec.wind[side], spec.strike[side], blend);
    if (!goal) continue;
    if (spec.trace && side === 'L' && !phase.released) {
      // Trace a sigil: one circle in front of the chest over the anticipation.
      const theta = (phase01 / Math.max(0.01, castTiming(archetype).releaseAt)) * Math.PI * 2;
      goal = [goal[0] + Math.cos(theta) * 0.17, goal[1] + Math.sin(theta) * 0.17, goal[2]];
    }
    _target.set(goal[0] * rigScale, goal[1] * rigScale, goal[2] * rigScale).applyMatrix4(root.matrixWorld);
    _pole.set(pole[0] * rigScale, pole[1] * rigScale, pole[2] * rigScale).applyMatrix4(root.matrixWorld);
    solve(_target, _pole, Math.min(1, reach));
  }

  // Legs: bend under the lowered hips, feet held where they stood.
  if (crouch > 1e-4 || lunge > 1e-4) {
    root.updateMatrixWorld(true);
    for (const leg of rig.legs) {
      _pole.set(0.25 * leg.side * rigScale, 0.55 * rigScale, 0.9 * rigScale).applyMatrix4(root.matrixWorld);
      _foot.copy(leg.held);
      leg.solve(_foot, _pole, Math.min(1, standing));
    }
  }
  root.updateMatrixWorld(true);
  return phase;
}

let implementation = defaultCastPose;

/** Swap in a refined pose function (same signature). Returns the previous one. */
export function setCastPoseImplementation(fn) {
  const previous = implementation;
  implementation = typeof fn === 'function' ? fn : defaultCastPose;
  return previous;
}

/** Pose `fighter` for `archetype` at `phase01` of its performance. See `defaultCastPose`. */
export function castPose(fighter, archetype, phase01, params = {}) {
  return implementation(fighter, archetype, phase01, params);
}

