import * as T from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createArena } from '../../lab/arena.js';
import { FxDirector } from '../../fx/FxDirector.js';
import { GradeShader } from '../../fx/grade.js';
import { HighlightShoulderShader } from '../../fx/highlight.js';
import { FOE_MODELS, GAUNTLET_ARSENAL } from '../game/foe-roster.mjs';
import { preloadArsenal, preloadBodies } from './bodies.js';
import { FollowCamera } from './camera.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { GauntletView } from './view.js';
import { installTouch } from './touch.js';
import { ResolutionGovernor } from '../../lab/quality.mjs';
import './gauntlet.css';

/**
 * Gauntlet mode boot (`?mode=gauntlet`, optional `&wave=N`, `&player=<roster id>`).
 * One renderer, the Cinder Ring arena (src/lab/arena.js), the combat-dynamics FX
 * director with its grade pass, the ring's shared sound system, and the
 * GauntletView. Bridge: `window.cinderGauntlet` (alias `window.combatArena`) →
 * `start(wave)`, `game`, `hud()`, `drive(frame, ticks)`, `hold(frame, once)`,
 * `cues()`, `resources()`, `unpause()`, `ready`.
 */
export async function bootGauntlet({ stage, viewport, sound, playerModel, low, reduced, query }) {
  document.body.classList.add('cd-gauntlet');
  const hudRoot = document.createElement('div');
  hudRoot.id = 'arenaHud';
  viewport.append(hudRoot);
  const loading = document.createElement('div');
  loading.className = 'ah-loading';
  loading.textContent = 'LOADING AETHERION BODIES';
  viewport.append(loading);

  const renderer = new T.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: query.get('capture') === '1' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, low ? 1.2 : 1.6));
  renderer.shadowMap.enabled = !low;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  stage.append(renderer.domElement);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(60, 1, 0.08, 120);
  const environment = new RoomEnvironment();
  const pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(environment, 0.032).texture;
  scene.environmentIntensity = 0.42;
  environment.dispose();
  pmrem.dispose();
  const arena = createArena(scene, low);

  const composer = new EffectComposer(renderer, new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples: low ? 0 : 4 }));
  composer.addPass(new RenderPass(scene, camera));
  // Same hue-keeping highlight shoulder as the ring (src/fx/highlight.js): bright VFX stay coloured.
  if (!low) composer.addPass(new ShaderPass(HighlightShoulderShader));
  if (!low) composer.addPass(new UnrealBloomPass(new T.Vector2(1, 1), 0.55, 0.5, 0.85));
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  composer.addPass(new OutputPass());

  const cam = new FollowCamera(camera);
  cam.settings.reducedMotion = reduced;
  const fx = new FxDirector({ scene, camera, cameraRig: cam, grade, audio: sound.foley, view: null, lights: low ? 2 : 6 });
  fx.settings.reducedMotion = reduced;
  const input = new Input(renderer.domElement, cam);
  const hud = new Hud(hudRoot, { onExit: () => { location.href = './'; } });
  const view = new GauntletView({ scene, fx, cam, arena, audio: { unlock: () => {}, set enabled(v) { void v; } }, input, hud, renderer, playerModel });
  const touch = installTouch({ root: hudRoot, stage, input, cam, view });
  document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement !== renderer.domElement) hud.pointerLost(); });
  // The HUD's start button also switches the ring's shared sound on.
  hudRoot.addEventListener('click', async (event) => {
    if (event.target.id === 'ahGo' && !sound.enabled) {
      const enabled = await sound.toggle();
      const button = document.getElementById('audio');
      if (button) { button.setAttribute('aria-pressed', enabled); button.textContent = enabled ? 'Sound on' : 'Sound off'; }
    }
  });

  function resize() {
    const { clientWidth: width, clientHeight: height } = stage;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(width, height);
    grade.uniforms.uAspect.value = camera.aspect;
  }
  new ResizeObserver(resize).observe(stage);
  resize();
  // Adaptive resolution (src/lab/quality.mjs); ?quality=fixed or capture runs keep the starting ratio.
  const governor = query.get('quality') === 'fixed' || query.get('capture') === '1' ? null : new ResolutionGovernor({ base: renderer.getPixelRatio() });

  let done = 0;
  const bodies = [...new Set([playerModel, ...FOE_MODELS])];
  const total = bodies.length + GAUNTLET_ARSENAL.length;
  const tick = () => { loading.textContent = `LOADING AETHERION BODIES AND ARSENAL · ${++done} / ${total}`; };
  await Promise.all([preloadBodies(bodies, tick), preloadArsenal(GAUNTLET_ARSENAL, tick)]);
  loading.remove();

  const wave = Math.max(0, (Number(query.get('wave')) || 1) - 1);
  view.start({ wave });

  const bridge = {
    get ready() { return true; },
    start: (n = 1) => { view.start({ wave: n - 1 }); hud.screen(null); view.paused = false; },
    get game() { return view.game; },
    get view() { return view; },
    get touch() { return touch; },
    hud: () => view.game?.hud(),
    cues: () => [...view.cueLog],
    resources: () => fx.resources(),
    unpause: () => { hud.screen(null); view.paused = false; },
    /** Drive without a mouse: one input frame per tick, presented exactly like live ticks. */
    drive(frame, ticks = 1) { for (let i = 0; i < ticks; i++) view.tickOnce(typeof frame === 'function' ? frame(i, view.game) : frame); },
    /** Hold scripted input on every live tick (`null` clears); `once` adds edges to the next tick only. */
    hold: (frame, once = null) => { input.inject = frame; input.injectOnce = once; },
    /** Advance presentation by `seconds` of fixed frames (headless captures run without rAF timing). */
    render(seconds = 0, fps = 30) { for (let i = 0; i < Math.round(seconds * fps); i++) frame(1 / fps, true); frame(0, true); },
  };
  window.cinderGauntlet = bridge;
  window.combatArena = bridge;

  let last = performance.now();
  let t = 0;
  function frame(dt, manual = false) {
    t += dt;
    if (!manual || dt > 0) view.update(dt);
    touch.update();
    fx.update(dt);
    cam.update(Math.max(dt, 1e-3));
    sound.foley.setListener(camera);
    const p = view.game?.player?.root ?? [0, 0, 0];
    const center = { x: p[0], y: p[1], z: p[2] };
    arena.followShadows(center, cam.follow?.yaw ?? 0);
    if (view.game) arena.updateSurface(view.game.host.surfaceLayer, Math.floor(view.game.tick / 4));
    arena.updateWeather(false, t, center);
    grade.uniforms.uTime.value = t;
    composer.render(dt);
    const ratio = !manual && governor ? governor.sample(dt * 1000) : null;
    if (ratio) { renderer.setPixelRatio(ratio); resize(); }
  }
  renderer.setAnimationLoop(() => {
    if (document.hidden || query.get('capture') === '1') return;
    const now = performance.now();
    frame(Math.min(0.1, (now - last) / 1000));
    last = now;
  });
  return bridge;
}
