// Dev-only harness (not in the production build): renders one armed fighter in a fixed pose for
// headless screenshots. /src/arsenal/evidence/?fighter=oath-01-ninja&weapon=spear&armor=armor/helmet/01&pose=guard&frame=hand
import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadArmedFighter } from '../mount.mjs';
import { fighterRoster } from '../../roster-data.js';

const q = new URLSearchParams(location.search);
const label = document.getElementById('label');
const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
document.getElementById('stage').append(renderer.domElement);
const scene = new T.Scene();
scene.background = new T.Color(0x1b1d24);
const pmrem = new T.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const key = new T.DirectionalLight(0xfff0dc, 2.6);
key.position.set(-2, 4, 3);
key.castShadow = true;
scene.add(key, new T.HemisphereLight(0xcfdcff, 0x5a4038, 1.2));
const floor = new T.Mesh(new T.CircleGeometry(3, 48), new T.MeshStandardMaterial({ color: 0x2a2a30, roughness: 0.9 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const camera = new T.PerspectiveCamera(30, innerWidth / innerHeight, 0.02, 50);

async function run() {
  const id = q.get('fighter') ?? 'oath-01-ninja';
  const entry = fighterRoster.find((f) => f.id === id);
  const definition = { id: 'kiln', title: entry.name, model: id, weapon: 'katana', color: 0xff8153, height: entry.height };
  const loadout = {
    weapon: q.get('weapon') ?? 'katana',
    armor: (q.get('armor') ?? '').split(',').filter(Boolean),
    attachments: (q.get('attachments') ?? '').split(',').filter(Boolean),
    material: q.get('material') ?? undefined,
    keepHeldProp: q.get('keep') === '1',
    forceArmor: q.get('force') === '1',
  };
  const view = await loadArmedFighter(definition, loadout);
  scene.add(view.root);
  const pose = q.get('pose') ?? 'idle';
  const progress = Number(q.get('progress') ?? 0.5);
  const state = { x: 0, z: 0, y: 0, yaw: Number(q.get('yaw') ?? 0), mode: pose, progress, clock: Number(q.get('clock') ?? 12), age: 4, stance: q.get('stance') ?? 'edge', action: 1 };
  view.pose(state);
  if (q.get('noweapon') === '1') view.root.traverse((n) => { if (n.userData.arsenal?.kind === 'weapon') n.visible = false; });
  if (q.get('markers') === '1') {
    const dot = (obj, color, r = 0.012) => {
      const m = new T.Mesh(new T.SphereGeometry(r, 12, 8), new T.MeshBasicMaterial({ color, depthTest: false }));
      m.renderOrder = 9; m.position.copy(obj.getWorldPosition(new T.Vector3())); scene.add(m);
    };
    const mk = view.arsenal.markers;
    dot(mk.gripPrimary, 0x00ff88); if (mk.edgeBase) dot(mk.edgeBase, 0xffcc00); if (mk.edgeTip) dot(mk.edgeTip, 0xff3355);
    const e = view.edges();
    const line = new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(...e.base), new T.Vector3(...e.tip)]), new T.LineBasicMaterial({ color: 0xff3355, depthTest: false }));
    line.renderOrder = 9; scene.add(line);
  }
  const frame = q.get('frame') ?? 'body';
  const yaw = Number(q.get('cam') ?? 0.6);
  const target = new T.Vector3();
  let distance;
  if (frame === 'hand') {
    view.anchor('handR', target);
    distance = Number(q.get('dist') ?? 1.25);
  } else if (frame === 'head') {
    view.anchor('head', target); target.y += 0.05; distance = 1.0;
  } else {
    target.set(0, entry.height * 0.55, 0); distance = entry.height * 2.4;
  }
  if (q.get('ty')) target.y += Number(q.get('ty'));
  camera.position.set(target.x + Math.sin(yaw) * distance, target.y + Number(q.get('up') ?? 0.15) * distance, target.z + Math.cos(yaw) * distance);
  camera.lookAt(target);
  key.target.position.copy(target);
  scene.add(key.target);
  renderer.render(scene, camera);
  const a = view.arsenal;
  const armorText = a.armor.map((r) => `${r.id} mounted ${r.mounted}/${r.sides.length} ${r.sides.map((s) => `${s.side ?? ''}${s.ok ? ' ok' : ' FLAG ' + s.issues.join('+')} clip ${s.metrics.clipFraction}`).join(' | ')}`).join('\n');
  label.textContent = `${entry.name} · ${a.weapon.name} [${a.weaponClass}${a.weapon.handling.twoHanded ? ', two-handed' : ''}] · pose ${pose} · masked ${a.maskedPropTriangles} tris\nreach ${a.reach} m · sweep r ${a.sweep.radius} · grip ${a.weapon.grip.source}${a.offHand ? ` · ${a.offHand.bone}` : ''}\n${a.attachments.map((x) => `${x.id} ${x.mounted ? 'on ' + x.at : x.reason}`).join('\n')}${a.material ? `material ${a.material.id}: ${a.material.replaced.join(', ') || 'no matching surfaces'}` : ''}\n${armorText}`;
  window.__arsenal = { ok: true, weapon: a.weapon.id, armor: a.armor, attachments: a.attachments, material: a.material, edges: view.edges() };
  window.__ready = true;
}
run().catch((error) => { label.textContent = `ERROR ${error.stack}`; window.__error = String(error.stack); window.__ready = true; });
