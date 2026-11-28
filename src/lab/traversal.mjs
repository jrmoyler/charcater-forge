import { ARENA_RADIUS, FIGHTER_RADIUS, STEP } from './rules.mjs';

export const TRAVERSAL_MOVES = Object.freeze({
  vault: { cost: 14, span: 24 },
  skid: { cost: 12, span: 15 },
  surge: { cost: 21, span: 7 },
});

// [combat-dynamics] Aerial kit shared by the duel and the gauntlet (ported from
// combat-dynamics@3e82488 PLAYER tuning). A vault started from a fast slide is the
// bullet jump; Space in the air is one double jump per airtime (separate from the
// air surge); holding aim while falling glides for a limited budget of frames.
export const AERIAL = Object.freeze({
  doubleJump: { cost: 10, vy: 6.6, steer: 4.2 },
  glide: { gravity: 0.16, maxFall: -1.6, frames: 48 },
  bulletJump: { up: 9.5, forward: 13 },
  jump: 7.6,
});

export const COVER = Object.freeze([
  { x: -2.85, z: 3.1, width: 2.32, depth: 1.24, height: 1.12 },
  { x: 2.85, z: -3.1, width: 2.32, depth: 1.24, height: 1.12 },
]);

const GRAVITY = 17.5;
const EPSILON = 1e-6;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const grip = (friction) => clamp(friction ?? 1, 0.45, 1.15);

export function createTraversal() {
  return {
    y: 0, vy: 0, vx: 0, vz: 0, dx: 0, dz: 0,
    grounded: true, airDash: false, doubleJump: false, glide: AERIAL.glide.frames, gliding: false,
    phase: 'ground', frames: 0, span: 0, progress: 0,
  };
}

export const isAirborne = (actor) => actor.traversal?.grounded === false;
export const isTraversing = (actor) => !!actor.traversal && actor.traversal.phase !== 'ground';

function setPhase(state, phase, span) {
  state.phase = phase;
  state.frames = 0;
  state.span = span;
  state.progress = 0;
}

function updateHeading(state) {
  const speed = Math.hypot(state.vx, state.vz);
  if (speed > EPSILON) {
    state.dx = state.vx / speed;
    state.dz = state.vz / speed;
  }
  return speed;
}

function makeCue(actor, kind) {
  const { x, z, id: owner, traversal } = actor;
  const speed = updateHeading(traversal);
  const { y, dx, dz } = traversal;
  return { kind, owner, x, y, z, dx, dz, speed };
}

export function startTraversal(actor, { action, x = 0, z = 0 }, friction) {
  if (!Object.hasOwn(TRAVERSAL_MOVES, action)) return null;
  const move = TRAVERSAL_MOVES[action];
  const state = actor.traversal;
  const airborne = !state.grounded;
  if (action === 'vault' && airborne) return doubleJump(actor, x, z);
  if (actor.stamina < move.cost) return null;

  const skidding = state.phase === 'skid';
  const movingSpeed = Math.hypot(state.vx, state.vz);
  if (action !== 'surge' && airborne) return null;
  if (action === 'skid' && skidding) return null;
  if (action === 'surge' && airborne && state.airDash) return null;
  if (state.phase === 'surge' || (state.phase === 'land' && state.frames < 2)) return null;

  const length = Math.hypot(x, z);
  const steer = length > 0.01;
  const carriesMomentum = movingSpeed > 1.5;
  const dx = steer ? x / length : carriesMomentum ? state.dx : Math.sin(actor.yaw ?? 0);
  const dz = steer ? z / length : carriesMomentum ? state.dz : Math.cos(actor.yaw ?? 0);
  const chained = action === 'vault' && skidding && movingSpeed > 4.25
    && dx * state.dx + dz * state.dz > 0.35;
  const traction = grip(friction);

  actor.stamina -= move.cost;
  if (action === 'vault') {
    const speed = chained ? Math.max(6.8, movingSpeed * 0.9) : steer ? 5.05 : 2.85;
    state.vx = dx * speed;
    state.vz = dz * speed;
    state.vy = chained ? 8.25 : 7.35;
    state.grounded = false;
    setPhase(state, action, chained ? 28 : move.span);
  } else if (action === 'skid') {
    state.vx = dx * 8.75;
    state.vz = dz * 8.75;
    setPhase(state, action, move.span + Math.round((1 - traction) * 7));
  } else {
    const speed = airborne ? 12.4 : 10.6 * (0.75 + 0.25 * traction);
    state.vx = dx * speed;
    state.vz = dz * speed;
    if (airborne) {
      state.airDash = true;
      state.vy = Math.max(-0.45, state.vy * 0.4);
    }
    setPhase(state, action, move.span);
  }
  return { ...makeCue(actor, action), chained, bullet: chained };
}

/** One extra hop per airtime. Steering input redirects the carried momentum. */
function doubleJump(actor, x, z) {
  const state = actor.traversal;
  const { cost, vy, steer } = AERIAL.doubleJump;
  if (state.doubleJump || actor.stamina < cost || state.phase === 'surge') return null;
  actor.stamina -= cost;
  state.doubleJump = true;
  state.vy = Math.max(state.vy, vy);
  const length = Math.hypot(x, z);
  if (length > 0.01) {
    const speed = Math.max(steer, Math.hypot(state.vx, state.vz) * 0.8);
    state.vx = (x / length) * speed;
    state.vz = (z / length) * speed;
  }
  setPhase(state, 'vault', TRAVERSAL_MOVES.vault.span);
  return { ...makeCue(actor, 'double-jump'), chained: false };
}

export function interruptTraversal(actor) {
  const state = actor.traversal;
  if (!state) return;
  state.vx = state.vz = 0;
  if (state.grounded) setPhase(state, 'ground', 0);
  else setPhase(state, 'vault', TRAVERSAL_MOVES.vault.span);
}

export function groundHeightAt(x, z) {
  for (const box of COVER) {
    if (Math.abs(x - box.x) <= box.width / 2 && Math.abs(z - box.z) <= box.depth / 2) return box.height;
  }
  return 0;
}

function boxEntry(from, to, min, max) {
  let enter = 0;
  let leave = 1;
  for (let axis = 0; axis < 3; axis++) {
    const delta = to[axis] - from[axis];
    if (Math.abs(delta) < EPSILON) {
      if (from[axis] < min[axis] || from[axis] > max[axis]) return null;
      continue;
    }
    const near = (min[axis] - from[axis]) / delta;
    const far = (max[axis] - from[axis]) / delta;
    enter = Math.max(enter, Math.min(near, far));
    leave = Math.min(leave, Math.max(near, far));
    if (enter > leave) return null;
  }
  return enter;
}

export function traceCover(from, to) {
  let closest = Infinity;
  for (const box of COVER) {
    const min = [box.x - box.width / 2, 0, box.z - box.depth / 2];
    const max = [box.x + box.width / 2, box.height, box.z + box.depth / 2];
    const entry = boxEntry(from, to, min, max);
    if (entry !== null) closest = Math.min(closest, entry);
  }
  if (!Number.isFinite(closest)) return null;
  const [x, y, z] = from.map((value, axis) => value + (to[axis] - value) * closest);
  return { x, y, z, t: closest };
}

function resolveCover(actor, from, box) {
  const state = actor.traversal;
  if ((state?.y ?? 0) + EPSILON >= box.height) return;

  const minX = box.x - box.width / 2 - FIGHTER_RADIUS;
  const maxX = box.x + box.width / 2 + FIGHTER_RADIUS;
  const minZ = box.z - box.depth / 2 - FIGHTER_RADIUS;
  const maxZ = box.z + box.depth / 2 + FIGHTER_RADIUS;
  const within = (value, min, max) => value > min + EPSILON && value < max - EPSILON;
  if (within(from.z, minZ, maxZ)) {
    if (from.x <= minX && actor.x > minX) actor.x = minX;
    if (from.x >= maxX && actor.x < maxX) actor.x = maxX;
  }
  if (within(actor.x, minX, maxX)) {
    if (from.z <= minZ && actor.z > minZ) actor.z = minZ;
    if (from.z >= maxZ && actor.z < maxZ) actor.z = maxZ;
  }
  if (!within(actor.x, minX, maxX) || !within(actor.z, minZ, maxZ)) return;
  // A descending fighter or a body push can put the actor inside the padded edge.
  const edges = [['x', minX], ['x', maxX], ['z', minZ], ['z', maxZ]];
  const [axis, boundary] = edges.reduce((best, edge) => (
    Math.abs(actor[edge[0]] - edge[1]) < Math.abs(actor[best[0]] - best[1]) ? edge : best
  ));
  actor[axis] = boundary;
}

export function constrainTraversal(actor, from = actor) {
  const desiredX = actor.x;
  const desiredZ = actor.z;
  const state = actor.traversal;
  for (const box of COVER) resolveCover(actor, from, box);
  if (state) {
    if (actor.x !== desiredX) state.vx = 0;
    if (actor.z !== desiredZ) state.vz = 0;
  }

  const radius = Math.hypot(actor.x, actor.z);
  if (radius > ARENA_RADIUS) {
    const nx = actor.x / radius;
    const nz = actor.z / radius;
    actor.x = ARENA_RADIUS * nx;
    actor.z = ARENA_RADIUS * nz;
    if (state) {
      const outward = Math.max(0, state.vx * nx + state.vz * nz);
      state.vx -= outward * nx;
      state.vz -= outward * nz;
    }
  }
  if (state?.grounded && state.y - groundHeightAt(actor.x, actor.z) > EPSILON) {
    state.grounded = false;
    setPhase(state, 'vault', TRAVERSAL_MOVES.vault.span);
  }
}

export function stepTraversal(actor, { x = 0, z = 0, glide = false } = {}, friction) {
  const state = actor.traversal;
  if (state.phase === 'ground') return null;
  state.frames++;
  state.progress = Math.min(1, state.frames / state.span);
  const { phase } = state;
  const traction = grip(friction);
  const steer = Math.hypot(x, z);
  const inputX = x / Math.max(1, steer);
  const inputZ = z / Math.max(1, steer);

  if (phase === 'skid') {
    const drag = 0.985 - traction * 0.075;
    state.vx *= drag;
    state.vz *= drag;
    state.vx += inputX * 0.075 * traction;
    state.vz += inputZ * 0.075 * traction;
  } else if (phase === 'surge') {
    state.vx *= 0.965;
    state.vz *= 0.965;
  } else if (phase === 'vault' && steer > 0.01) {
    state.vx += (inputX * 4.45 - state.vx) * 0.075;
    state.vz += (inputZ * 4.45 - state.vz) * 0.075;
  } else {
    const drag = phase === 'land' ? 0.62 : 0.984;
    state.vx *= drag;
    state.vz *= drag;
  }

  const from = { x: actor.x, z: actor.z };
  actor.x += state.vx * STEP;
  actor.z += state.vz * STEP;
  constrainTraversal(actor, from);

  if (!state.grounded) {
    // Aim-glide: a falling body that holds aim sinks slowly while its budget lasts.
    state.gliding = Boolean(glide) && state.vy < 0 && state.glide > 0 && phase !== 'surge';
    if (state.gliding) state.glide--;
    const lift = state.gliding ? AERIAL.glide.gravity : phase === 'surge' ? 0.35 : 1;
    state.vy -= GRAVITY * STEP * lift;
    if (state.gliding) state.vy = Math.max(state.vy, AERIAL.glide.maxFall);
    state.y += state.vy * STEP;
    const floor = groundHeightAt(actor.x, actor.z);
    if (state.vy <= 0 && state.y <= floor) {
      const strength = clamp(-state.vy / 8.5, 0.25, 1);
      state.y = floor;
      state.vy = 0;
      state.grounded = true;
      state.airDash = false;
      state.doubleJump = false;
      state.gliding = false;
      state.glide = AERIAL.glide.frames;
      setPhase(state, 'land', 4);
      return { ...makeCue(actor, 'land'), strength };
    }
  }

  if (state.phase === phase && state.progress >= 1 && phase !== 'vault') {
    if (!state.grounded) setPhase(state, 'vault', TRAVERSAL_MOVES.vault.span);
    else {
      state.vx = state.vz = 0;
      setPhase(state, 'ground', 0);
    }
  }
  updateHeading(state);
  return null;
}
