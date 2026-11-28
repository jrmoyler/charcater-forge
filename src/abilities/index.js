/**
 * Ability Matrix in the Cinder Ring — browser entry.
 *
 * Imported lazily by `main.js` once the arena is up. This file is small: the
 * hotbar and keys are live at once, the catalog loads on first idle, and the
 * engines (the sandbox's native engine, then each vendored pack, then their
 * rigs from `public/`) load only when a slot is first cast or the Codex opens.
 *
 * Interfaces for the host page (see `installAbilityMatrix`):
 *   afterAnimate(id, view, dt)  — after each fighter's own animate(); poses the cast
 *   frame(dt, frameDt)          — once per render frame, before composer.render()
 *   cast(uid | slotIndex)       — what keys 1–4 and the hotbar call
 */
import { Color, MeshDepthMaterial, RGBADepthPacking, Vector2, WebGLRenderTarget } from 'three';
import { createCodex, createHotbar, loadSlots, saveSlots, SLOT_COUNT, DEFAULT_SLOTS } from './codex.js';

const LAYER_VFX = 1;
const LAYER_SHAPED = 4;

export function installAbilityMatrix({ renderer, scene, camera, container, getDuel, getView, isActive = () => true, reduced = false }) {
  // The engines draw their meshes on the sandbox's VFX and SHAPED layers.
  camera.layers.enable(LAYER_VFX);
  camera.layers.enable(LAYER_SHAPED);

  let catalog = null;
  let host = null;
  let hostLoad = null;
  let codex = null;
  const slots = [...DEFAULT_SLOTS];
  const loading = new Set();
  const flash = document.createElement('div');
  flash.className = 'am-flash';
  container.append(flash);
  const hotbar = createHotbar({ container, catalog: null, slots, onCast: (i) => cast(i), onOpen: () => openCodex() });
  hotbar.status.textContent = '';

  const catalogLoad = import('./catalog.mjs').then((module) => {
    catalog = module;
    const saved = loadSlots((uid) => module.BY_UID.has(uid));
    slots.splice(0, SLOT_COUNT, ...saved);
    Object.assign(hotbar, createHotbarRebind(module));
    return module;
  });
  function createHotbarRebind(module) {
    hotbar.bar.remove();
    hotbar.status.remove();
    const next = createHotbar({ container, catalog: module, slots, onCast: (i) => cast(i), onOpen: () => openCodex() });
    next.show(isActive());
    return next;
  }

  function loadHost() {
    hostLoad ??= import('./forge-host.mjs').then(async ({ ForgeAbilityHost }) => {
      const h = new ForgeAbilityHost({ scene, camera, getDuel, getView, onCommit: (record) => note(record) });
      await h.load();
      // Equirect reflections for the engines' custom shaders.
      import('three/addons/loaders/HDRLoader.js').then(({ HDRLoader }) => new HDRLoader().loadAsync('./hdri/spruit_sunrise.hdr'))
        .then((texture) => { h.frame.uEnvMap.value = texture; h.environment.equirect = texture; }).catch(() => {});
      host = h;
      depth.target = new WebGLRenderTarget(2, 2);
      depth.target.texture.generateMipmaps = false;
      h.frame.uSceneDepth.value = depth.target.texture;
      return h;
    });
    return hostLoad;
  }

  function note(record) {
    if (record.type !== 'hit') return;
    const entry = catalog?.BY_UID.get(record.uid);
    hotbar.status.textContent = entry ? `${entry.label.toUpperCase()} · UCSM HIT ${record.damage ?? ''}` : '';
    clearTimeout(note.timer);
    note.timer = setTimeout(() => { hotbar.status.textContent = ''; }, 1400);
  }

  async function cast(which) {
    const uid = typeof which === 'number' ? slots[which] : which;
    if (!uid) { if (typeof which === 'number') openCodex(); return { ok: false, reason: 'empty slot' }; }
    const index = slots.indexOf(uid);
    if (index >= 0) { loading.add(index); hotbar.setState(index, 'loading'); }
    try {
      const h = await loadHost();
      const result = await h.cast(uid);
      if (!result.ok && result.reason !== 'cooldown' && result.reason !== 'busy') hotbar.status.textContent = `${uid}: ${result.reason}`;
      return result;
    } catch (error) {
      hotbar.status.textContent = `Ability engine unavailable: ${error.message}`;
      console.error(error);
      return { ok: false, reason: error.message };
    } finally {
      if (index >= 0) loading.delete(index);
    }
  }

  async function openCodex() {
    const module = await catalogLoad;
    codex ??= createCodex({
      container, catalog: module, slots,
      onAssign: (next) => { saveSlots(next); hotbar.render(); },
    });
    codex.toggle();
    // Warm the native engine while the player browses.
    loadHost().catch(() => {});
  }

  window.addEventListener('keydown', (event) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.repeat) return;
    if (event.target.closest?.('input,select,textarea')) return;
    if (event.code === 'KeyB') { event.preventDefault(); openCodex(); return; }
    if (!isActive()) return;
    const slot = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(event.code);
    if (slot >= 0) { event.preventDefault(); cast(slot); }
  });

  /* ---- per-frame ---- */
  const depth = { target: null, material: new MeshDepthMaterial({ depthPacking: RGBADepthPacking }), size: new Vector2(), clear: new Color() };
  let shown = null;

  function renderDepth() {
    renderer.getDrawingBufferSize(depth.size);
    const w = Math.max(2, Math.floor(depth.size.x / 2)), h = Math.max(2, Math.floor(depth.size.y / 2));
    if (depth.target.width !== w || depth.target.height !== h) depth.target.setSize(w, h);
    host.frame.uResolution.value.set(depth.size.x, depth.size.y);
    const background = scene.background, override = scene.overrideMaterial, mask = camera.layers.mask;
    const target = renderer.getRenderTarget();
    renderer.getClearColor(depth.clear);
    const alpha = renderer.getClearAlpha();
    scene.background = null;
    scene.overrideMaterial = depth.material;
    camera.layers.set(0);
    renderer.setRenderTarget(depth.target);
    renderer.setClearColor(0xffffff, 1);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setClearColor(depth.clear, alpha);
    scene.background = background;
    scene.overrideMaterial = override;
    camera.layers.mask = mask;
    renderer.setRenderTarget(target);
  }

  const api = {
    get host() { return host; },
    get catalog() { return catalog; },
    slots,
    cast,
    openCodex,
    afterAnimate(id, view, dt) { host?.afterAnimate(id, view, dt); },
    frame(dt) {
      const active = isActive();
      if (shown !== active) { shown = active; hotbar.show(active); }
      if (!host) return;
      host.update(dt);
      const busy = host.tracked.size > 0 || host.performances.length > 0 || [...host.runtimes.values()].some((r) => r.active.length);
      if (busy) renderDepth();
      // Camera shake and screen flash, as the sandbox applies them, scaled for the wider forge camera.
      if (!reduced && host.rig.shakeOffset.lengthSq() > 0) {
        camera.position.addScaledVector(host.rig.shakeOffset, 0.6);
        camera.updateMatrixWorld();
      }
      const f = reduced ? 0 : host.flash.strength;
      flash.style.opacity = (f * 0.32).toFixed(3);
      if (f > 0) flash.style.background = `#${host.flash.color.getHexString()}`;
      for (let i = 0; i < SLOT_COUNT; i++) {
        const uid = slots[i];
        const entry = uid ? catalog?.BY_UID.get(uid) : null;
        if (!entry || loading.has(i)) continue;
        const cooling = host.cooldownOf(uid);
        const casting = host.performances.some((p) => p.uid === uid);
        hotbar.setState(i, casting ? 'casting' : null, cooling > 0 ? Math.min(1, cooling / Math.max(1.5, entry.cooldown || 1.5)) : 0);
      }
    },
  };
  // QA / console handle (headless evidence capture drives casts through it).
  window.__abilityMatrix = api;
  return api;
}
