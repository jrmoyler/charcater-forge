/**
 * Ability Matrix, hosted in the Cinder Ring.
 *
 * The adapter layer between the vendored Ability Matrix engines (pinned at
 * 6c0f22f under `vendor/sandbox/src`, never edited) and the forge:
 *
 *  - **Shared services.** The sandbox's own ParticleEngine, LightPool,
 *    DecalSystem, BurstSystem, CameraShake and ScreenFlash, built on the
 *    forge's scene, exactly as `App` builds them. The five source packs run on
 *    their own engines through the sandbox's `createRuntime` hosts.
 *  - **Caster.** `ForgeCaster` gives every engine the character contract it
 *    reads (`position`, `root`, `facing`, `handsPoint`, `writeBoneSegments`,
 *    `playCast` …) backed by the selected Aetherion fighter's real rig.
 *  - **Targets.** The rival is an external body of the sandbox's own
 *    `DummyField` (`ForgeBody`), so every cast reaches it through the field's
 *    own hit passes, searches and `kill` contract — the same route the
 *    Arch-Wizard duel uses upstream.
 *  - **Authority.** A body struck inside a cast's scope becomes exactly one
 *    UCSM `hit` (deterministic eventId, one per cast per target; summons per
 *    volley window), and Matrix Expansion casts emit through the sandbox's own
 *    `ExpansionCombatAdapter` bound to the duel's `CombatStateManager`.
 *    Presentation is driven only by what UCSM committed (`onCommit`).
 *
 * Node-safe: no DOM access here. The browser layer (`index.js`) adds the depth
 * prepass, camera shake, flash and UI on top.
 */
import { Group, MathUtils, Vector3 } from 'three';
import { BY_UID, resolveCastable } from './catalog.mjs';
import { castPose, castTiming } from './cast-animations.mjs';
import { traceCover } from '../lab/traversal.mjs';

/** Forge health is 60; the sandbox's dummies have 1. Expansion damage is scaled into the forge's range. */
export const EXPANSION_DAMAGE_SCALE = 6;
/** Damage of one legacy hit, by archetype (UCSM clamps every hit to 10). */
export const ARCHETYPE_DAMAGE = Object.freeze({
  'palm-thrust': 6, throw: 5, 'whip-lash': 6, 'beam-hold': 7, 'dash-strike': 6, 'ground-sweep': 7,
  'overhead-slam': 8, 'skyward-call': 8, 'two-hand-channel': 7, 'sigil-draw': 7, 'summon-kneel': 7, 'self-charge': 5,
});
export const SUMMON_DAMAGE = 2;
/** A summon's sustained fire commits at most one hit per target per window. */
export const SUMMON_WINDOW = 0.6;
/** Forge floor on any castable's cooldown, seconds. */
export const MIN_COOLDOWN = 1.5;

const _v = new Vector3();
const _w = new Vector3();
let castCounter = 0;

/** Mixamo-style joint names the casts ask bodies for → forge bones. */
const JOINTS = {
  Hips: 'hips', Spine: 'spine1', Spine1: 'spine2', Spine2: 'spine2', Neck: 'head', Head: 'head',
  LeftArm: 'upperarmL', LeftForeArm: 'forearmL', LeftHand: 'handL', RightArm: 'upperarmR', RightForeArm: 'forearmR', RightHand: 'handR',
  LeftUpLeg: 'thighL', LeftLeg: 'shinL', LeftFoot: 'footL', RightUpLeg: 'thighR', RightLeg: 'shinR', RightFoot: 'footR',
};
/** Limb segments a buff wraps (bone, radius as a fraction of height). */
const SEGMENTS = [['spine2', 0.09], ['head', 0.07], ['forearmL', 0.035], ['handL', 0.03], ['forearmR', 0.035], ['handR', 0.03],
  ['upperarmL', 0.04], ['upperarmR', 0.04], ['shinL', 0.045], ['footL', 0.035], ['shinR', 0.045], ['footR', 0.035]];

const noop = () => {};
const bone = (root, name) => root?.getObjectByName(name) ?? null;

/* ------------------------------------------------------------------------ */
/* the caster                                                                */
/* ------------------------------------------------------------------------ */

/** The character contract, over a forge fighter view (`{ root, anchor() }`). */
export class ForgeCaster {
  constructor(host) {
    this.host = host;
    this.forwardAxis = new Vector3(0, 0, 1);
    this.idle = { isIdle: true, enabled: true, setEffectiveTimeScale: noop, crossFadeFrom: noop };
    this.boneSegments = [];
    this._fallbackRoot = new Group();
    this._yaw = 0;
  }
  get view() { return this.host.view(this.host.casterId); }
  get root() { return this.view?.root ?? this._fallbackRoot; }
  get position() { return this.root.position; }
  get height() { return this.host.actor(this.host.casterId)?.height ?? 1.8; }
  /** The body scene a cast may copy (Ashen Doppelganger, Mirage …). */
  get model() { return this.root.children[0]?.children[0] ?? this.root; }
  get facing() { return this.root.rotation.y; }
  setFacing(yaw) { this._yaw = yaw; this.root.rotation.y = yaw; this.forwardAxis.set(Math.sin(yaw), 0, Math.cos(yaw)); }
  turnToward(yaw, rate, dt) {
    const delta = Math.atan2(Math.sin(yaw - this.facing), Math.cos(yaw - this.facing));
    this.setFacing(this.facing + delta * (1 - Math.pow(MathUtils.clamp(rate ?? 0.001, 1e-6, 1), dt ?? 0.016)));
  }
  get isCasting() { return this.host.performances.length > 0; }
  /** Engines that throw the body themselves (summons, buffs) get a performance too. */
  playCast(name) { this.host._gesture(name); }
  castLunge() {}
  handsPoint(out) {
    const view = this.view;
    if (!view?.anchor) return out.copy(this.position).setY(this.height * 0.6);
    view.anchor('handL', out);
    view.anchor('handR', _w);
    return out.add(_w).multiplyScalar(0.5);
  }
  writeBoneSegments(a, b) {
    const root = this.view?.root;
    if (!root) return 0;
    if (!this.boneSegments.length) {
      for (const [name, r] of SEGMENTS) {
        const node = bone(root, name);
        if (node?.parent) this.boneSegments.push({ bone: node, parent: node.parent, radius: r * this.height });
      }
    }
    const count = Math.min(this.boneSegments.length, a.length, b.length);
    for (let i = 0; i < count; i++) {
      const s = this.boneSegments[i];
      _v.setFromMatrixPosition(s.parent.matrixWorld);
      a[i].set(_v.x, _v.y, _v.z, s.radius);
      _v.setFromMatrixPosition(s.bone.matrixWorld);
      b[i].set(_v.x, _v.y, _v.z, 0);
    }
    return count;
  }
  update() {}
  dispose() {}
}

/* ------------------------------------------------------------------------ */
/* the rival, as a body of the sandbox's DummyField                          */
/* ------------------------------------------------------------------------ */

/**
 * Dummy's contract for a forge fighter. A blow never fells it here — the duel
 * owns knockdown — so `kill` reports the hit to the host and returns false,
 * which is also what tells a cast not to carry, sink or tear a standing body
 * (the same rule `WizardBody` follows upstream).
 */
export class ForgeBody {
  constructor(host, id) {
    this.host = host;
    this.id = id;
    this.ucsmTeam = id;
    this._position = new Vector3();
    this.state = 'alive';
    this.archetype = 'standard';
    this.bones = new Map();
    this.root = new Group();
  }
  get view() { return this.host.view(this.id); }
  get alive() { return this.state === 'alive'; }
  get finished() { return false; }
  get position() { return this._position; }
  get hitRadius() { return 0.42; }
  get shielded() { return false; }
  get model() { return this.view?.root ?? this.root; }
  sync() {
    const actor = this.host.actor(this.id);
    if (!actor) { this.state = 'gone'; return; }
    const view = this.view;
    if (view?.root) this._position.set(view.root.position.x, 0, view.root.position.z);
    else this._position.set(actor.x, 0, actor.z);
    const entity = this.host.combat?.entities.get(this.id);
    this.state = actor.mode === 'down' || entity?.alive === false ? 'dead' : 'alive';
    if (view?.root && !this.bones.size) {
      for (const [mixamo, forge] of Object.entries(JOINTS)) {
        const node = bone(view.root, forge);
        if (node) { this.bones.set(mixamo, node); this.bones.set(forge, node); }
      }
    }
  }
  immuneTo() { return false; }
  kill(x, z) { if (this.alive) this.host._struck(this, 'kill', x, z); return false; }
  freeze() { if (this.alive) this.host._struck(this, 'freeze', 0, 1); return false; }
  bodyPoint(out) { return out.copy(this._position).setY((this.host.actor(this.id)?.height ?? 1.8) * 0.55); }
  bodyVelocity(out) { return out.set(0, 0, 0); }
  joint(name, out) {
    const node = this.bones.get(name);
    if (!node) return this.bodyPoint(out);
    node.updateWorldMatrix(true, false);
    return node.getWorldPosition(out);
  }
  jointQuaternion(name, out) {
    const node = this.bones.get(name);
    return node ? node.getWorldQuaternion(out) : null;
  }
  skinnedMeshes(out = []) {
    this.view?.root?.traverse((n) => { if (n.isSkinnedMesh) out.push(n); });
    return out;
  }
  carry() {} pin() { return false; } shove() {} unpin() {} strain() {} loosen() {} tear() { return false; }
  clip() { return false; } hold() { return false; } sink() {} release() {} consume() { return 0; } corrode() {}
  vanish() {} place() { return this; } update() {} dispose() {}
}

/* ------------------------------------------------------------------------ */
/* the host                                                                  */
/* ------------------------------------------------------------------------ */

export class ForgeAbilityHost {
  /**
   * @param {object} o
   * @param {import('three').Scene} o.scene
   * @param {import('three').Camera} o.camera
   * @param {() => object} o.getDuel      the live Duel (rebuilt each round)
   * @param {(id: string) => object} o.getView  fighter view by actor id
   * @param {string} [o.casterId]        defaults to the first actor
   * @param {(event: object) => void} [o.onCommit] called for every committed event of these casts
   */
  constructor({ scene, camera, getDuel, getView, casterId = null, onCommit = noop }) {
    this.scene = scene;
    this.camera = camera;
    this.getDuel = getDuel;
    this.getView = getView;
    this._casterId = casterId;
    this.onCommit = onCommit;
    this.performances = [];
    this.cooldowns = new Map();
    this.tracked = new Set();
    this.meta = new WeakMap();
    this.scope = null;
    this.ledger = new Set();
    this.commits = [];
    this.rejected = [];
    this.casts = new Map();
    this.elapsed = 0;
    this.runtimes = new Map();
    this._runtimeLoads = new Map();
    this.bodies = new Map();
    this.caster = new ForgeCaster(this);
    this.diagnostics = [];
    this.ready = null;
  }

  get duel() { return this.getDuel(); }
  get combat() { return this.duel?.combat ?? null; }
  get casterId() { return this._casterId ?? this.duel?.actors?.[0]?.id; }
  actor(id) { return this.duel?.actors?.find((a) => a.id === id) ?? null; }
  view(id) { return this.getView(id) ?? null; }
  get targetIds() { return (this.duel?.actors ?? []).map((a) => a.id).filter((id) => id !== this.casterId); }

  /** Load the shared services and the native engine (once). The vendored packs load per pack. */
  load() {
    this.ready ??= this._load();
    return this.ready;
  }

  async _load() {
    // Literal specifiers, so the bundler can split each into its own lazy chunk.
    const [settingsM, elementsM, frameM, particlesM, lightsM, decalsM, burstsM, shakeM, flashM, fieldM, managerM, rosterM, adapterM, vendorsM] = await Promise.all([
      import('./vendor/sandbox/src/config/settings.js'), import('./vendor/sandbox/src/config/elements.js'),
      import('./vendor/sandbox/src/core/FrameUniforms.js'), import('./vendor/sandbox/src/particles/ParticleEngine.js'),
      import('./vendor/sandbox/src/effects/LightPool.js'), import('./vendor/sandbox/src/effects/GroundDecals.js'),
      import('./vendor/sandbox/src/effects/BurstSphere.js'), import('./vendor/sandbox/src/effects/CameraShake.js'),
      import('./vendor/sandbox/src/effects/ScreenFlash.js'), import('./vendor/sandbox/src/combat/DummyField.js'),
      import('./vendor/sandbox/src/abilities/AbilityManager.js'), import('./vendor/sandbox/src/abilities/expansion-2026/ProductionRoster.js'),
      import('./vendor/sandbox/src/combat/ucsm/ExpansionCombatAdapter.js'), import('./vendor/sandbox/src/sandbox/vendors.js'),
    ]);
    this.m = { settingsM, elementsM, adapterM, vendorsM, BurstMode: burstsM.BurstMode };
    const { settings } = settingsM;
    this.settings = settings;
    this.frame = frameM.frame;
    // The field's own practice bodies are off; external bodies (the rival) are always in play.
    settings.dummies.enabled = false;

    this.rig = { shakeOffset: new Vector3(), shakeRoll: 0 };
    this.environment = {
      scene: this.scene, equirect: null,
      registerShadowCaster: noop, registerShadowCasterWithPatch: noop, setFocus: noop, update: noop,
    };
    this.particles = new particlesM.ParticleEngine(this.scene);
    this.lights = new lightsM.LightPool(this.scene);
    this.decals = new decalsM.DecalSystem(this.scene);
    this.bursts = new burstsM.BurstSystem(this.scene);
    this.shake = new shakeM.CameraShake(this.rig);
    this.flash = new flashM.ScreenFlash();
    this.dummies = new fieldM.DummyField(this.environment);
    this.scene.add(this.dummies.group);
    this.dummies.fx = { bursts: this.bursts };
    this.models = {};
    this.input = { keys: new Set(), analog: { x: 0, y: 0 }, runLock: false, on: noop, off: noop };

    this.abilities = new managerM.AbilityManager({
      scene: this.scene, camera: this.camera, environment: this.environment, particles: this.particles,
      lights: this.lights, decals: this.decals, bursts: this.bursts, shake: this.shake, flash: this.flash,
      dummies: this.dummies, models: this.models, character: this.caster,
    });
    this._installExpansion(rosterM.expansionRoster(), settingsM, elementsM);
    this._wrapField();
    this._bindCombat();
    return this;
  }

  /** `installProductionExpansion` without its editor folders: same registration, same conflict checks. */
  _installExpansion(roster, { settings, DEFAULT_SETTINGS, ELEMENT_META }, { ELEMENT_OF }) {
    this.expansion = new Map();
    for (const c of roster.filter((r) => r.status === 'live')) {
      if (settings[c.ID] || ELEMENT_META[c.ID] || this.abilities.pools.has(c.ID)) throw new Error(`Expansion registration conflict: ${c.uid}`);
      settings[c.ID] = structuredClone(c.config.settings);
      DEFAULT_SETTINGS[c.ID] = structuredClone(c.config.settings);
      ELEMENT_META[c.ID] = { ...c.config.meta };
      ELEMENT_OF[c.uid] = c.config.meta.element;
      this.abilities.register(c.ID, c.Ability);
      this.expansion.set(c.uid, c.ID);
    }
  }

  /** The field's hit passes, one cast at a time under its scope (as PackAdapter does upstream). */
  _wrapField() {
    const field = this.dummies;
    const host = this;
    const applyHits = field.applyHits.bind(field);
    const applyHitsWith = field.applyHitsWith.bind(field);
    field.applyHits = (abilities) => { for (const a of abilities) host._within(a, () => applyHits([a])); };
    field.applyHitsWith = (abilities, shapeOf, radiusOf) => { for (const a of abilities) host._within(a, () => applyHitsWith([a], shapeOf, radiusOf)); };
  }

  /** Bind (or rebind, after a new round) to the duel's combat manager. */
  _bindCombat() {
    const manager = this.combat;
    if (!manager || manager === this._manager) return;
    this._expansionAdapter?.dispose();
    this._manager = manager;
    this.ledger.clear();
    this.clear();
    if (manager.expansionObserver) {
      this.diagnostics.push('combat manager already has an expansion observer; expansion casts are standalone');
      this._expansionAdapter = null;
      this.abilities.ctx.expansionCombat = undefined;
    } else {
      const adapter = new this.m.adapterM.ExpansionCombatAdapter(manager, { enabled: () => true, modeVersion: () => 0 });
      const onEvent = adapter.onEvent.bind(adapter);
      // Every event UCSM accepted passes through its observer exactly once: the commit log.
      adapter.onEvent = (event) => { this._committed(event); onEvent(event); };
      this._expansionAdapter = adapter;
      this.abilities.ctx.expansionCombat = this._expansionBridge(adapter);
    }
    for (const id of this.targetIds) {
      if (!this.bodies.has(id)) this.bodies.set(id, this.dummies.addBody(new ForgeBody(this, id)));
    }
    for (const [id, body] of this.bodies) if (!this.actor(id)) { this.dummies.removeBody(body); this.bodies.delete(id); }
  }

  /** The adapter, owned by the forge caster; damage scaled into forge health, attributed to the casting scope. */
  _expansionBridge(adapter) {
    const host = this;
    return {
      enabled: () => true,
      modeVersion: () => 0,
      get capabilities() { return adapter.capabilities; },
      bind(uid) {
        const live = adapter.bind(uid, host.casterId);
        // The bound object is frozen; delegate everything, and wrap emit.
        const wrapped = {};
        for (const key of Reflect.ownKeys(live)) if (key !== 'emit' && key !== 'isBlocked') Object.defineProperty(wrapped, key, { get: () => live[key], enumerable: true });
        // The duel's manager has no MechanicHost worldshape; answer line of sight from the Cinder Ring's own cover.
        Object.defineProperty(wrapped, 'isBlocked', { enumerable: true, value: (from, to) => {
          const answer = live.isBlocked(from, to);
          if (answer?.ok || answer?.reason !== 'terrain query unavailable') return answer;
          const lift = (p) => [p[0], Math.max(p[1], 1.0), p[2]];
          return { ok: true, blocked: traceCover(lift(from), lift(to)) !== null };
        } });
        Object.defineProperty(wrapped, 'emit', { enumerable: true, value: (event) => {
          const scope = host.scope;
          const castId = event?.castId ?? (scope?.uid === uid ? scope.castId : undefined);
          const scaled = event && Number.isFinite(event.damage) ? { ...event, damage: Math.min(10, event.damage * EXPANSION_DAMAGE_SCALE) } : event;
          const result = live.emit(castId ? { ...scaled, castId } : scaled);
          if (result?.ok && castId && event?.type === 'hit') for (const id of event.targetIds ?? []) host.ledger.add(`emit:${castId}:${id}`);
          return result;
        } });
        return Object.freeze(wrapped);
      },
    };
  }

  _committed(event) {
    const meta = event.castId ? this.casts.get(event.castId) : null;
    if (!meta && !(event.abilityUid && BY_UID.has(event.abilityUid))) return;
    const record = { eventId: event.eventId, type: event.type, uid: event.abilityUid, castId: event.castId, targetIds: [...event.targetIds], damage: event.damage, tick: this.combat?.tick };
    this.commits.push(record);
    if (this.commits.length > 512) this.commits.shift();
    if (meta) (meta.committed ??= []).push(record);
    if (event.type === 'hit') this._present(record);
    this.onCommit(record);
  }

  /** Presentation of a committed hit: a flinch and a spark on the struck body. Never re-submits. */
  _present(record) {
    for (const id of record.targetIds) {
      const view = this.view(id);
      const caster = this.actor(this.casterId);
      if (view?.impact && caster) view.impact(0.85, caster.x, caster.z);
      const body = this.bodies.get(id);
      if (body && this.bursts) {
        body.bodyPoint(_v);
        this.bursts.spawn(this.m.BurstMode.AIR, _v, { radius: 0.12, endRadius: 0.9, life: 0.32, intensity: 1.1, opacity: 0.6 });
      }
    }
  }

  /* -------------------------------------------------------------------- */
  /* engines                                                               */
  /* -------------------------------------------------------------------- */

  /** The object the five hosted packs share with the sandbox (App#_vendorHost). */
  get vendorHost() {
    return {
      scene: this.scene, camera: this.camera, environment: this.environment, lights: this.lights,
      shake: this.shake, flash: this.flash, dummies: this.dummies, character: this.caster,
      frame: this.frame, settings: this.settings, input: this.input,
    };
  }

  loadRuntime(pack) {
    if (this.runtimes.has(pack)) return Promise.resolve(this.runtimes.get(pack));
    if (this._runtimeLoads.has(pack)) return this._runtimeLoads.get(pack);
    const job = this.load().then(() => this.m.vendorsM.loadVendorRuntime(pack, this.vendorHost)).then((runtime) => {
      this.runtimes.set(pack, runtime);
      this._wrapRuntime(runtime);
      return runtime;
    }).finally(() => this._runtimeLoads.delete(pack));
    this._runtimeLoads.set(pack, job);
    return job;
  }

  /** Make sure the engine for `uid` is loaded; resolves to its engine key. */
  async prepare(uid) {
    const entry = resolveCastable(uid);
    await this.load();
    if (entry.engine === 'vendor') {
      const runtime = await this.loadRuntime(entry.pack);
      if (!runtime.ids.includes(entry.id) && !runtime.buffs?.[entry.id]) throw new Error(`${uid} missing from its engine`);
      return { entry, runtime, key: entry.id };
    }
    const key = entry.pack === 'matrix-expansion' ? this.expansion.get(uid) : entry.id;
    if (!key || !this.abilities.pools.has(key)) throw new Error(`${uid} missing from the native engine`);
    return { entry, runtime: null, key };
  }

  _wrapRuntime(runtime) {
    const host = this;
    const cast = runtime.cast.bind(runtime);
    runtime.cast = (id, origin, direction, distance) => {
      const before = new Set(runtime.active);
      const result = cast(id, origin, direction, distance);
      host._tagNew(runtime.active, before, runtime);
      return result;
    };
    if (runtime.toggleSummon) {
      const toggle = runtime.toggleSummon;
      runtime.toggleSummon = (id, cooldowns) => {
        const before = new Set(runtime.active);
        const line = toggle(id, cooldowns);
        host._tagNew(runtime.active, before, runtime);
        return line;
      };
    }
  }

  /** Tag the instances a cast just added; attribute their updates and hit passes to the cast. */
  _tagNew(active, before, runtime) {
    const pending = this._pending;
    if (!pending) return;
    for (const ability of active) {
      if (before.has(ability)) continue;
      const meta = { ...pending, runtime, landed: false, origin: [ability.origin.x, 0, ability.origin.z], ability };
      this.meta.set(ability, meta);
      this.casts.set(meta.castId, meta);
      this.tracked.add(ability);
      if (!ability.__forgeWrapped) {
        ability.__forgeWrapped = true;
        const update = ability.update.bind(ability);
        ability.update = (dt) => this._within(ability, () => update(dt));
      }
    }
  }

  _within(ability, run) {
    const meta = this.meta.get(ability);
    if (!meta) return run();
    const outer = this.scope;
    this.scope = meta;
    try { return run(); } finally { this.scope = outer; }
  }

  /** A body struck in a cast's scope: one UCSM hit, at most, per cast per target (per window for summons). */
  _struck(body, outcome, x, z) {
    const scope = this.scope;
    const manager = this.combat;
    if (!scope || !manager) return false;
    const window = scope.kind === 'summon' ? `:${Math.floor((this.elapsed - scope.startedAt) / SUMMON_WINDOW)}` : '';
    const key = `${scope.castId}:${body.id}${window}`;
    if (this.ledger.has(key) || this.ledger.has(`emit:${scope.castId}:${body.id}`)) return false;
    this.ledger.add(key);
    const caster = this.actor(this.casterId);
    const p = body.position;
    manager.submit({
      type: 'hit', eventId: `am:${key}:hit`, element: scope.element, abilityUid: scope.uid, castId: scope.castId,
      ownerId: this.casterId, actorId: this.casterId, teamId: manager.entities.get(this.casterId)?.teamId ?? this.casterId,
      targetIds: [body.id], position: [p.x, 0, p.z], damage: scope.damage,
      sourcePosition: caster ? [caster.x, 0, caster.z] : undefined, tags: [`ability-matrix-${outcome}`],
    });
    scope.hits = (scope.hits ?? 0) + 1;
    return true;
  }

  /* -------------------------------------------------------------------- */
  /* casting                                                               */
  /* -------------------------------------------------------------------- */

  cooldownOf(uid) { return Math.max(0, this.cooldowns.get(uid) ?? 0); }

  /**
   * Begin a cast performance: anticipation now, the engine's cast on the
   * release frame. `target` is a world point ({x, z}); defaults to the rival.
   * Resolves to the performance, or `{ ok: false, reason }`.
   */
  async cast(uid, { target = null } = {}) {
    let prepared;
    try { prepared = await this.prepare(uid); } catch (error) { return { ok: false, reason: error.message }; }
    this._bindCombat();
    const { entry } = prepared;
    if (this.cooldownOf(uid) > 0) return { ok: false, reason: 'cooldown' };
    if (this.performances.some((p) => !p.released)) return { ok: false, reason: 'busy' };
    const caster = this.actor(this.casterId);
    if (!caster || caster.mode === 'down') return { ok: false, reason: 'caster down' };
    const rival = this.actor(this.targetIds[0]);
    const aim = target ?? (rival ? { x: rival.x, z: rival.z } : { x: caster.x + Math.sin(caster.yaw) * 6, z: caster.z + Math.cos(caster.yaw) * 6 });
    const timing = castTiming(entry.archetype);
    const performance = { uid, entry, prepared, archetype: entry.archetype, timing, t: 0, released: false, aim, aimYaw: Math.atan2(aim.x - caster.x, aim.z - caster.z), result: null };
    this.performances.push(performance);
    this.cooldowns.set(uid, Math.max(MIN_COOLDOWN, entry.cooldown ?? 0, timing.total));
    return { ok: true, performance };
  }

  /** A gesture an engine asked for itself (summon deploy, buff) when no performance is running. */
  _gesture(castAnim) {
    if (this.performances.length) return;
    const caster = this.actor(this.casterId);
    const archetype = castAnim === 'cast3' ? 'self-charge' : 'summon-kneel';
    const timing = castTiming(archetype);
    this.performances.push({ uid: null, archetype, timing, t: timing.anticipation, released: true, aimYaw: caster?.yaw ?? 0 });
  }

  /** Fire the engine cast from the caster's hand, at the release frame. */
  _release(performance) {
    const { entry, prepared } = performance;
    const caster = this.actor(this.casterId);
    const view = this.view(this.casterId);
    const hand = ['throw', 'whip-lash', 'ground-sweep', 'dash-strike'].includes(entry.archetype) ? 'handR' : 'handL';
    const origin = new Vector3();
    if (view?.anchor) view.anchor(hand, origin);
    else origin.set(caster.x, 1.2, caster.z);
    origin.y = 0;
    const toward = _v.set(performance.aim.x - origin.x, 0, performance.aim.z - origin.z);
    const span = toward.length();
    const direction = span > 1e-4 ? toward.clone().multiplyScalar(1 / span) : new Vector3(Math.sin(caster.yaw), 0, Math.cos(caster.yaw));
    const min = entry.minRange ?? 0, max = entry.range ?? 18;
    const distance = MathUtils.clamp(entry.cast === 'zone' ? span : span + 1.2, Math.max(0.5, min), Math.max(min + 0.5, max));
    const castId = `am-cast:${++castCounter}`;
    this._pending = { castId, uid: entry.uid, element: entry.element, kind: entry.kind, archetype: entry.archetype, isLine: entry.cast !== 'zone',
      damage: entry.kind === 'summon' ? SUMMON_DAMAGE : ARCHETYPE_DAMAGE[entry.archetype] ?? 6, startedAt: this.elapsed, hits: 0 };
    const manager = this.combat;
    manager?.submit({ type: 'cast-start', eventId: `am:${castId}:start`, element: entry.element, abilityUid: entry.uid, castId, ownerId: this.casterId, teamId: this.casterId, position: [origin.x, 0, origin.z] });
    let ok = false, line = null;
    try {
      if (entry.kind === 'summon') {
        line = prepared.runtime.toggleSummon(entry.id, (id, seconds) => this.cooldowns.set(`${entry.pack}/${id}`, Math.max(MIN_COOLDOWN, seconds)));
        ok = !!line;
      } else if (entry.kind === 'buff') {
        line = prepared.runtime.action(entry.id);
        ok = !!line && line !== 'Not ready';
        if (ok && prepared.runtime.buffs?.[entry.id]?.buff.active) {
          // A buff switched on is a status of its element on the caster (as PackAdapter reports it).
          manager?.submit({ type: 'status', eventId: `am:${castId}:status`, element: entry.element, abilityUid: entry.uid, castId, ownerId: this.casterId, teamId: this.casterId, targetIds: [this.casterId], position: [caster.x, 0, caster.z] });
          this.casts.set(castId, { ...this._pending });
        }
      } else if (prepared.runtime) {
        prepared.runtime.select(entry.id);
        ok = !!prepared.runtime.cast(entry.id, origin, direction, distance);
      } else {
        const before = new Set(this.abilities.active);
        ok = !!this.abilities.cast(origin, direction, distance, prepared.key);
        this._tagNew(this.abilities.active, before, null);
      }
    } catch (error) {
      this.diagnostics.push(`${entry.uid}: ${error.message}`);
      ok = false;
    } finally {
      this._pending = null;
    }
    performance.result = { ok, castId, line, origin: origin.toArray(), direction: direction.toArray(), distance };
    return performance.result;
  }

  /** The archetype pose on the caster, after the fighter's own animate(). Call from the render loop. */
  afterAnimate(id, view, dt = 0) {
    if (id !== this.casterId || !view) return;
    const actor = this.actor(id);
    const performance = this.performances[0];
    if (!performance || !actor) return;
    const speed = Math.hypot(actor.vx ?? 0, actor.vz ?? 0);
    const moving = ['move'].includes(actor.mode) ? 1 : MathUtils.clamp(speed / 2, 0, 1);
    castPose(view, performance.archetype, performance.t / performance.timing.total, { aimYaw: performance.aimYaw, moving, weight: 1 });
    void dt;
  }

  /* -------------------------------------------------------------------- */
  /* the frame                                                             */
  /* -------------------------------------------------------------------- */

  /** Step everything one render frame. `dt` is simulation seconds (slow motion / hit stop already applied). */
  update(dt) {
    if (!this.abilities) return;
    this._bindCombat();
    this.elapsed += dt;
    const frame = this.frame;
    frame.uTime.value = this.elapsed;
    frame.uDelta.value = dt;
    if (this.camera) { frame.uCameraNear.value = this.camera.near; frame.uCameraFar.value = this.camera.far; }

    for (const [uid, left] of this.cooldowns) if (left > 0) this.cooldowns.set(uid, Math.max(0, left - dt));
    for (const body of this.bodies.values()) body.sync();
    this._autoSummon();

    for (let i = this.performances.length - 1; i >= 0; i--) {
      const p = this.performances[i];
      p.t += dt;
      if (!p.released && p.t >= p.timing.anticipation) {
        p.released = true;
        if (p.entry) this._release(p);
      }
      if (p.t >= p.timing.total) this.performances.splice(i, 1);
    }

    const root = this.caster.view?.root;
    const before = root ? root.position.clone() : null;
    this.abilities.update(dt);
    for (const runtime of this.runtimes.values()) runtime.update(dt, dt);
    if (before && root) this._carryCaster(before, root.position);

    const anchor = this.caster.position;
    this.dummies.update(dt, anchor);
    this.dummies.applyHits(this.abilities.active);
    for (const runtime of this.runtimes.values()) runtime.afterBodies(dt, this.elapsed);
    this._landings();
    this.particles.flush();
    this.decals.update(dt);
    this.bursts.update(dt);
    this.lights.update(dt);
    this.shake.update(dt);
    this.flash.update(dt);
  }

  /** A cast that moves its caster (Blink Step, Voidstep …) moves the duel actor, which owns position. */
  _carryCaster(before, after) {
    const dx = after.x - before.x, dz = after.z - before.z;
    if (dx * dx + dz * dz < 1e-8) return;
    const actor = this.actor(this.casterId);
    if (!actor) return;
    const r = Math.hypot(actor.x + dx, actor.z + dz);
    const limit = 7.4;
    const s = r > limit ? limit / r : 1;
    actor.x = (actor.x + dx) * s;
    actor.z = (actor.z + dz) * s;
  }

  /** A summon out fires at the rival in range; the forge's keys stay with the fighter. */
  _autoSummon() {
    const keys = this.input.keys;
    keys.delete('Space');
    const rival = this.bodies.values().next().value;
    if (!rival?.alive) return;
    for (const runtime of this.runtimes.values()) {
      if (!runtime.summonOut?.()) continue;
      const summon = runtime.active.find((a) => this.meta.get(a)?.kind === 'summon');
      if (summon && summon.position.distanceTo(rival.position) < 12) keys.add('Space');
    }
  }

  /** Each cast's footprint becomes an element region when its front lands (once). */
  _landings() {
    const manager = this.combat;
    for (const ability of this.tracked) {
      const meta = this.meta.get(ability);
      if (!ability.isActive || !meta) { this.tracked.delete(ability); continue; }
      if (meta.landed || ability.u < 1 || meta.kind === 'summon') continue;
      meta.landed = true;
      ability.pointAt(1, _v);
      const shape = meta.isLine
        ? { kind: 'capsule', ax: meta.origin[0], az: meta.origin[2], bx: _v.x, bz: _v.z, r: 1.1 }
        : { kind: 'disc', x: _v.x, z: _v.z, r: Math.max(0.8, BY_UID.get(meta.uid)?.zoneRadius ?? 3) };
      manager?.submit({ type: 'terrain-impact', eventId: `am:${meta.castId}:land`, element: meta.element, abilityUid: meta.uid, castId: meta.castId,
        ownerId: this.casterId, teamId: this.casterId, position: [_v.x, 0, _v.z], shape });
    }
  }

  /** Statistics for HUD / tests: per cast, what was committed. */
  report(castId) {
    const all = this.commits.filter((c) => c.castId === castId);
    const meta = this.casts.get(castId);
    if (!all.length && !meta) return null;
    return { uid: meta?.uid ?? all[0]?.uid, castId, hits: all.filter((c) => c.type === 'hit'), statuses: all.filter((c) => c.type === 'status'), all };
  }

  /** The live settings block (the preset) an ability is cast with. */
  preset(uid) {
    const entry = BY_UID.get(uid);
    if (!entry || !this.settings) return null;
    if (entry.engine === 'vendor') return this.runtimes.get(entry.pack)?.preset(entry.id) ?? null;
    return this.settings[entry.pack === 'matrix-expansion' ? this.expansion.get(uid) : entry.id] ?? null;
  }

  clear() {
    if (!this.abilities) return;
    this.performances.length = 0;
    this.abilities.clear();
    for (const runtime of this.runtimes.values()) runtime.clear();
    this.particles.reset();
    this.decals.clear();
    this.bursts.clear();
    this.lights.reset();
    this.shake.reset();
    this.flash.reset();
    this.tracked.clear();
  }
}
