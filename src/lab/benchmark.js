import { summarizeFrames } from './frame-metrics.mjs';

const WARMUP_MS = 8000;
const SAMPLE_MS = 60000;

export function installBenchmark({ renderer, sourceCommit, ids, low, reduced, startRound, finishRound }) {
  const get = (id) => document.getElementById(id);
  const form = get('benchmark-form');
  const run = get('benchmark-run');
  const output = get('benchmark-state');
  const exportButton = get('benchmark-export');
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  let session = null;
  let results = null;

  get('benchmark').hidden = false;
  run.disabled = false;
  output.textContent = 'Ready. Eight-second warm-up followed by 60 seconds of frame capture.';

  function stop(message, { restart = true } = {}) {
    session = null;
    run.disabled = !restart;
    output.textContent = message;
    if (restart) finishRound();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const device = get('device-model').value.trim(), power = get('device-power').value.trim();
    if (!device || !power || document.hidden || session) return;
    const hardwareRenderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null;
    results = null;
    exportButton.hidden = true;
    run.disabled = true;
    session = {
      device, power, gpu: hardwareRenderer,
      vendor: info ? gl.getParameter(info.UNMASKED_VENDOR_WEBGL) : null,
      width: renderer.domElement.width, height: renderer.domElement.height,
      start: null, last: null, shown: -1, frames: [], maxCalls: 0, maxTriangles: 0,
      hits: 0, seals: 0, shots: 0, traversals: 0, reactions: 0, endRounds: 0, lastRound: null,
    };
    startRound();
    renderer.domElement.scrollIntoView({ block: 'nearest' });
  });

  exportButton.addEventListener('click', () => {
    if (!results) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(results, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'character-forge-device-benchmark.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  document.addEventListener('visibilitychange', () => {
    if (session && document.hidden) stop('Run discarded because the page was hidden.');
  });
  renderer.domElement.addEventListener('webglcontextlost', () => {
    if (session) stop('Run discarded because WebGL was lost.', { restart: false });
  });

  let lastBeat = -1;
  function input(duel) {
    if (duel.tick === 0) lastBeat = -1;
    const [fighter, rival] = duel.actors;
    const dx = rival.x - fighter.x, dz = rival.z - fighter.z;
    const distance = Math.hypot(dx, dz);
    const beat = Math.floor(duel.tick / 36);
    const choices = ['vault', 'light', 'heavy', 'cast', 'fire', 'skid', 'cast', 'reload', 'dodge', 'surge'];
    const choice = choices[beat % choices.length];
    const allowAtRange = ['vault', 'surge', 'skid', 'fire', 'reload'].includes(choice);
    let action;
    if (beat !== lastBeat && (allowAtRange || distance < 2.5) && ['idle', 'move', 'guard'].includes(fighter.mode)) {
      action = choice;
      lastBeat = beat;
    }
    const move = distance > 1.15 ? 0.92 / distance : 0;
    return { x: dx * move, z: dz * move, action, aim: choice === 'fire', guard: choice === 'dodge' && !action, element: beat % 2 ? 'frost' : 'fire' };
  }

  function frame(now, duel) {
    if (!session) return;
    const s = session;
    if (renderer.domElement.width !== s.width || renderer.domElement.height !== s.height) {
      stop('Run discarded because the render resolution changed.');
      return;
    }
    s.start ??= now;
    const elapsed = now - s.start;
    if (elapsed >= WARMUP_MS) {
      if (s.last !== null && now > s.last) s.frames.push(now - s.last);
      s.last = now;
      s.maxCalls = Math.max(s.maxCalls, renderer.info.render.calls);
      s.maxTriangles = Math.max(s.maxTriangles, renderer.info.render.triangles);
      if (s.lastRound !== duel) {
        if (s.lastRound?.winner) s.endRounds++;
        s.lastRound = duel;
      }
    }
    const remaining = Math.max(0, Math.ceil((WARMUP_MS + SAMPLE_MS - elapsed) / 1000));
    if (remaining !== s.shown) {
      s.shown = remaining;
      output.textContent = elapsed < WARMUP_MS ? `Warming up · ${remaining - 60}s` : `Recording · ${remaining}s left`;
    }
    if (elapsed < WARMUP_MS + SAMPLE_MS) return;
    if (!s.frames.length) {
      stop('Run discarded because no frame intervals were recorded.');
      return;
    }

    const measured = summarizeFrames(s.frames);
    const activity = { hits: s.hits, seals: s.seals, shots: s.shots, traversals: s.traversals, reactions: s.reactions, completedRounds: s.endRounds };
    const usable = activity.hits > 0 && activity.seals > 0 && activity.shots > 0 && activity.traversals > 0;
    const rendererType = /swiftshader|llvmpipe|softpipe|software/i.test(s.gpu ?? '')
      ? 'software'
      : s.gpu ? 'renderer-reported' : 'undisclosed';
    results = {
      schema: 'character-forge/performance/1',
      timestamp: new Date().toISOString(),
      build: __FORGE_BUILD__,
      aetherionCommit: sourceCommit,
      fighters: ids,
      scenario: 'cinder-ring/rain-scripted-duel/2',
      warmupMs: WARMUP_MS,
      sampleTargetMs: SAMPLE_MS,
      device: { label: s.device, power: s.power, userAgent: navigator.userAgent, gpu: s.gpu, vendor: s.vendor, rendererType },
      graphics: { width: s.width, height: s.height, devicePixelRatio: window.devicePixelRatio, renderPixelRatio: renderer.getPixelRatio(), low, reduced },
      activity, usable, measured,
      peak: { drawCalls: s.maxCalls, triangles: s.maxTriangles },
      frameIntervalsMs: s.frames.map((time) => +time.toFixed(2)),
    };
    exportButton.hidden = false;
    stop(`${measured.fps} FPS · ${measured.p95Ms} ms p95 · ${activity.hits} hits · ${activity.seals} seals · ${activity.shots} shots · ${activity.traversals} traversal moves${usable ? '' : ' · incomplete workload'}`);
  }

  function cue(event) {
    if (!session?.last) return;
    if (event.kind === 'hit') session.hits++;
    if (event.kind === 'burst') session.seals++;
    if (event.kind === 'reaction') session.reactions++;
    if (event.kind === 'shot') session.shots++;
    if (['vault', 'skid', 'surge'].includes(event.kind)) session.traversals++;
  }

  return { get running() { return Boolean(session); }, frame, input, cue };
}
