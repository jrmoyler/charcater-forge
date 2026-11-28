import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource/instrument-serif/latin-400.css';
import './style.css';
import './roster.css';
import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { applyCharacterArt, characterArtTitle, refineCharacterSurface } from './character-art.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { byRosterId, candidates, commit, fighterRoster, githubSource, modelSource, modelURL, rawSource, referenceSource, roster } from './roster-data.js';

const get = (id) => document.getElementById(id);
const stage = get('turntable');
const search = get('filter-name');
const collection = get('filter-kind');
const picker = get('asset-picker');
const status = get('review-status');
const clipSelect = get('clip');
const angleSelect = get('angle');
const rotate = get('rotate');
const finishControl = get('finish-control');
const sourceFinish = get('source-finish');
const capture = get('capture');
const reviewDownload = get('review-download');
const refPicker = get('reference-picker');
const refPreview = get('reference-preview');
const refImage = get('reference-image');
const refLink = get('reference-link');
const requested = new URLSearchParams(location.search).get('id');
const poses = { front: 0, quarter: Math.PI / 5, side: Math.PI / 2, rear: Math.PI };
get('counts').textContent = `${fighterRoster.length} combat rigs · ${candidates.length} candidates`;

function save(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function dispose(model) {
  const resources = new Set();
  model.traverse((node) => {
    if (node.isSkinnedMesh) resources.add(node.skeleton);
    if (!node.isMesh) return;
    resources.add(node.geometry);
    for (const material of [node.material].flat()) {
      resources.add(material);
      for (const item of Object.values(material)) if (item?.isTexture) resources.add(item);
    }
  });
  for (const resource of resources) {
    resource.dispose();
    if (resource.isTexture) resource.source.data?.close?.();
  }
}

function describe(entry) {
  const finish = characterArtTitle(entry.id);
  const upgraded = Boolean(finish && !sourceFinish.checked);
  get('asset-tier').textContent = upgraded ? 'FORGE COMBAT FINISH' : entry.revision === 'game' ? 'COMBAT RIG / FINAL ART PENDING'
    : entry.revision === 'r07' ? 'REVISION REQUIRED / R07' : `REVIEW ONLY / ${entry.revision.toUpperCase()}`;
  get('asset-title').textContent = entry.name;
  get('asset-note').textContent = upgraded
    ? 'Preview the Forge finish on the original combat rig. Toggle Source GLB to compare the incoming model.'
    : entry.revision === 'r07'
    ? 'Aetherion’s R07 review found model-to-reference fidelity gaps. Review the proposed concept and the documented corrections before sign-off.'
    : entry.revision === 'game'
      ? 'Playable in the Combat Dynamics Lab with its source rig and animation. Final art requires an identity-specific review.'
      : 'This is a technical candidate. Reference links provide art direction context where an identity-specific sheet is unavailable.';
  const rows = {
    'Asset ID': entry.id,
    Role: entry.role,
    Finish: upgraded ? finish : 'Source GLB',
    Oath: entry.oath ?? '—',
    Download: `${(entry.bytes / 1e6).toFixed(2)} MB`,
    'SHA-256': entry.sha256,
  };
  get('asset-details').replaceChildren(...Object.entries(rows).flatMap(([key, value]) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = key;
    dd.textContent = value;
    return [dt, dd];
  }));

  const controls = get('combat-link');
  controls.replaceChildren();
  if (entry.revision === 'game') {
    const link = document.createElement('a');
    link.href = `./?player=${entry.id}`;
    link.textContent = 'Test in combat';
    controls.append(link);
  } else if (entry.revision === 'r07') {
    const link = document.createElement('a');
    link.href = githubSource('assets/production/reviews/roster-r07/README.md');
    link.textContent = 'Read upstream visual findings';
    controls.append(link);
  }

  refPicker.replaceChildren(...entry.refs.map((ref) => new Option(ref.includes('/') ? ref.split('/').at(-1).replace(/\.png$/, '').replaceAll('_', ' ') : ref, ref)));
  updateReference();
}

function updateReference() {
  const path = refPicker.value ? referenceSource(refPicker.value) : null;
  refPicker.disabled = !path;
  refLink.hidden = !path;
  refImage.hidden = true;
  refImage.removeAttribute('src');
  refPreview.hidden = !path;
  refPicker.closest('label').hidden = !path;
  get('missing-reference').hidden = Boolean(path);
  if (path) refLink.href = githubSource(path);
}

refPicker.addEventListener('change', updateReference);
refPreview.addEventListener('click', () => {
  refImage.src = rawSource(referenceSource(refPicker.value));
  refImage.hidden = false;
  refPreview.hidden = true;
});

function boot() {
  let renderer;
  try {
    renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  } catch {
    status.textContent = 'WebGL 2 is required for the 3D turntable.';
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.45));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = !matchMedia('(pointer: coarse)').matches;
  renderer.shadowMap.type = T.PCFShadowMap;
  stage.append(renderer.domElement);
  const scene = new T.Scene();
  scene.background = new T.Color(0x20232a);
  const environment = new RoomEnvironment();
  const pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(environment, 0.032).texture;
  scene.environmentIntensity = 0.48;
  environment.dispose();
  pmrem.dispose();
  const camera = new T.PerspectiveCamera(35, 1, 0.01, 100);
  scene.add(new T.HemisphereLight(0xdbe8ff, 0x92837d, 1.65));
  const key = new T.DirectionalLight(0xffe2c2, 3.5);
  key.castShadow = renderer.shadowMap.enabled;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.018;
  scene.add(key, key.target);
  const fill = new T.DirectionalLight(0xc2d8fe, 0.95);
  fill.position.set(-4, 2, 2);
  scene.add(fill);
  const rim = new T.DirectionalLight(0xc4e8ff, 2.4);
  rim.position.set(-1, 3, -4);
  scene.add(rim);
  const disk = new T.Mesh(
    new T.CylinderGeometry(1.45, 1.51, 0.09, 72),
    new T.MeshStandardMaterial({ color: 0x202029, metalness: 0.3, roughness: 0.66 }),
  );
  disk.receiveShadow = true;
  const trim = new T.Mesh(
    new T.RingGeometry(1.385, 1.392, 72),
    new T.MeshStandardMaterial({ color: 0xb19779, metalness: 0.66, roughness: 0.58 }),
  );
  trim.rotation.x = -Math.PI / 2;
  scene.add(disk, trim);
  const loader = new GLTFLoader();
  const focus = new T.Vector3();
  let model, mixer, action, entry, controller;
  let finish = null;
  let size = 1, azimuth = poses.quarter, previous = 0;
  let lost = false;

  function clear() {
    mixer?.stopAllAction();
    if (model) {
      scene.remove(model.scene);
      mixer.uncacheRoot(model.scene);
      dispose(model.scene);
    }
    model = mixer = action = finish = null;
    clipSelect.disabled = capture.disabled = reviewDownload.disabled = true;
  }

  function selectClip() {
    action?.stop();
    action = clipSelect.selectedIndex > 0 ? mixer.clipAction(model.animations[clipSelect.selectedIndex - 1]) : null;
    action?.play();
  }
  clipSelect.addEventListener('change', selectClip);
  angleSelect.addEventListener('change', () => { azimuth = poses[angleSelect.value]; });

  function framing(angle, padding = 1) {
    const distance = (size * 1.85 * padding) / Math.min(camera.aspect, 1);
    camera.position.set(focus.x + Math.sin(angle) * distance, focus.y + size * 0.19, focus.z + Math.cos(angle) * distance);
    camera.lookAt(focus);
  }

  async function load(next) {
    controller?.abort();
    clear();
    const changedIdentity = entry?.id !== next?.id;
    entry = next;
    if (changedIdentity) sourceFinish.checked = false;
    finishControl.hidden = !next || !characterArtTitle(next.id);
    delete stage.dataset.assetId;
    delete stage.dataset.finish;
    if (!next) {
      refPicker.replaceChildren();
      updateReference();
      for (const id of ['asset-title', 'asset-tier', 'asset-details', 'asset-note', 'combat-link']) get(id).replaceChildren();
      status.textContent = 'No matching assets.';
      return;
    }
    describe(next);
    if (lost) {
      status.textContent = 'WebGL context lost. Reload to continue reviewing.';
      return;
    }
    const current = new AbortController();
    controller = current;
    status.textContent = `Loading ${next.name}…`;
    try {
      const response = await fetch(modelURL(next.id), { signal: current.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = await loader.parseAsync(await response.arrayBuffer(), '');
      if (current.signal.aborted) {
        dispose(result.scene);
        return;
      }
      finish = sourceFinish.checked ? null : characterArtTitle(next.id);
      model = result;
      scene.add(result.scene);
      result.scene.updateMatrixWorld(true);
      // Use the source figure for both camera bounds so finish comparisons keep the same scale.
      const bounds = new T.Box3().setFromObject(result.scene);
      // The Forge finish also carries the surface pass (atlas padding, specular AA, skin and
      // cloth response). Source GLB stays exactly as shipped for an honest comparison.
      if (finish) {
        applyCharacterArt(result.scene, next.id);
        refineCharacterSurface(result.scene);
      }
      result.scene.traverse((node) => { if (node.isMesh) { node.castShadow = true; node.receiveShadow = Boolean(finish); } });
      const dimension = bounds.getSize(new T.Vector3());
      size = Math.max(dimension.x, dimension.y, dimension.z, 0.1);
      bounds.getCenter(focus);
      disk.position.set(focus.x, bounds.min.y - size * 0.035, focus.z);
      disk.scale.setScalar(size * 0.58);
      trim.position.set(focus.x, bounds.min.y - size * 0.007, focus.z);
      trim.scale.setScalar(disk.scale.x);
      key.target.position.copy(focus);
      key.position.set(focus.x + size * 2, focus.y + size * 3, focus.z + size * 2);
      const shadow = key.shadow.camera;
      shadow.left = shadow.bottom = -size;
      shadow.right = shadow.top = size;
      shadow.far = size * 10;
      shadow.updateProjectionMatrix();
      mixer = new T.AnimationMixer(result.scene);
      clipSelect.replaceChildren(new Option('Bind pose'), ...result.animations.map(({ name }) => new Option(name)));
      clipSelect.selectedIndex = Math.max(0, result.animations.findIndex(({ name }) => /^idle/.test(name)) + 1);
      selectClip();
      clipSelect.disabled = capture.disabled = reviewDownload.disabled = false;
      stage.dataset.assetId = next.id;
      stage.dataset.finish = finish ? 'forge' : 'source';
      status.textContent = `${result.animations.length} animation clips`;
    } catch (error) {
      if (!current.signal.aborted) status.textContent = `Could not load ${next.name}: ${error.message}`;
    }
  }

  function filter(preferred = picker.value) {
    const needle = search.value.trim().toLowerCase();
    const rows = roster.filter((row) =>
      (collection.value === 'all' || (collection.value === 'game') === (row.revision === 'game'))
      && `${row.name} ${row.id} ${row.oath} ${row.role}`.toLowerCase().includes(needle));
    picker.replaceChildren(...rows.map((row) => new Option(row.oath ? `${row.name} · ${row.oath}` : row.name, row.id)));
    if (rows.some(({ id }) => id === preferred)) picker.value = preferred;
    picker.disabled = !rows.length;
    if (picker.value !== entry?.id || (!entry && rows.length)) load(byRosterId.get(picker.value));
  }

  filter(requested);
  sourceFinish.addEventListener('change', () => { if (entry) load(entry); });
  search.addEventListener('input', () => filter());
  collection.addEventListener('change', () => filter());
  picker.addEventListener('change', () => {
    const next = byRosterId.get(picker.value);
    if (!next) return;
    const url = new URL(location.href);
    url.searchParams.set('id', next.id);
    history.replaceState(null, '', url);
    load(next);
  });

  function resize() {
    const { clientWidth, clientHeight } = stage;
    if (!clientWidth || !clientHeight || lost) return;
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(clientWidth, clientHeight, false);
  }
  new ResizeObserver(resize).observe(stage);
  resize();
  renderer.domElement.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    lost = true;
    controller?.abort();
    capture.disabled = reviewDownload.disabled = true;
    status.textContent = 'WebGL context lost. Reload to continue reviewing.';
  });
  renderer.setAnimationLoop((now) => {
    if (lost || document.hidden) { previous = now; return; }
    const dt = Math.min(0.08, Math.max(0, (now - previous) / 1000));
    previous = now;
    if (rotate.checked) azimuth += dt * 0.62;
    mixer?.update(dt);
    framing(azimuth);
    renderer.render(scene, camera);
  });

  capture.addEventListener('click', () => {
    if (!model || !entry || lost) return;
    const filename = `${entry.id}-${entry.sha256.slice(0, 12)}-${finish ? 'forge' : 'source'}-four-views.png`;
    const image = document.createElement('canvas');
    image.width = 960;
    image.height = 960;
    const context = image.getContext('2d');
    const saved = renderer.getSize(new T.Vector2());
    const pixelRatio = renderer.getPixelRatio();
    camera.aspect = 1;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(1);
    renderer.setSize(480, 480, false);
    for (const [index, angle] of Object.values(poses).entries()) {
      framing(angle, 1.12);
      renderer.render(scene, camera);
      context.drawImage(renderer.domElement, index % 2 * 480, Math.floor(index / 2) * 480);
    }
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(saved.x, saved.y, false);
    resize();
    image.toBlob((blob) => { if (blob) save(blob, filename); });
  });

  get('review-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const reviewer = get('reviewer').value.trim();
    const notes = get('review-notes').value.trim();
    const verdict = get('verdict').value;
    if (!model || !entry || !reviewer || !notes || !verdict) return;
    const record = {
      schema: 'character-forge/visual-verdict/2', timestamp: new Date().toISOString(),
      identity: entry.id, path: modelSource(entry), sourceCommit: commit, sha256: entry.sha256,
      presentation: { finish: finish || 'Source GLB', build: __FORGE_BUILD__ },
      reference: refPicker.value ? referenceSource(refPicker.value) : null, reviewer, verdict, notes,
    };
    save(new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }), `${entry.id}-visual-verdict.json`);
  });
}
boot();
