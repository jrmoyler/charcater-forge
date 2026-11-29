// [arsenal] Loadout / Armory picker. Loaded on first open, so neither the registry nor any pack GLB
// is fetched before the arena's first paint. Selections are written to the matchup form as query
// parameters (pw / pa / pat / pm for the fighter, rw / ra / rat / rm for the rival) and applied when
// the matchup reloads, the same way fighter selection already works.
import './armory.css';
import {
  AmbientLight, Box3, Color, DirectionalLight, PerspectiveCamera, PMREMGenerator, Scene, Vector3, WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ARMOR_SLOT_NAMES, ARSENAL_BASE, WEAPON_FAMILIES, armor, attachments, loadoutFromQuery, materials, resolve, shortId, weapons,
} from './registry.mjs';
import { applyMaterial, attachTo, loadPackGLB, prepareWeapon } from './mount.mjs';

const BASE = import.meta.env.BASE_URL;
const label = (text) => text.replaceAll('_', ' ');
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children) if (child != null) node.append(child);
  return node;
};

let fitReport = null;
async function fits() {
  fitReport ??= import('./fit-report.json').then((m) => m.default).catch(() => null);
  return fitReport;
}

function preview(canvas) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.7;
  const key = new DirectionalLight(0xfff1dd, 2.2);
  key.position.set(-2, 3, 2.5);
  scene.add(key, new AmbientLight(new Color(0x8090b0), 0.4));
  const camera = new PerspectiveCamera(28, 1, 0.01, 50);
  let object = null, spin = 0, token = 0, frame = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function size() {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  function loop() {
    frame = requestAnimationFrame(loop);
    if (object && !reduced) object.rotation.y = (spin += 0.006);
    renderer.render(scene, camera);
  }
  async function show(build) {
    const mine = ++token;
    const next = await build();
    if (mine !== token) return;
    if (object) scene.remove(object);
    object = next;
    if (!object) return;
    spin = -0.6;
    object.rotation.y = spin;
    scene.add(object);
    const box = new Box3().setFromObject(object);
    const centre = box.getCenter(new Vector3());
    const radius = box.getSize(new Vector3()).length() / 2;
    object.position.sub(centre);
    const distance = radius / Math.sin((camera.fov * Math.PI) / 360) * 1.05;
    camera.position.set(0, radius * 0.25, distance);
    camera.lookAt(0, 0, 0);
  }
  size();
  new ResizeObserver(size).observe(canvas);
  return {
    show, start() { cancelAnimationFrame(frame); loop(); }, stop() { cancelAnimationFrame(frame); },
  };
}

/**
 * Install the armory. `form` is the matchup form; `selects` maps 'p' / 'r' to the fighter selects.
 */
export function openArmory({ form, selects, sideNames }) {
  const params = new URLSearchParams(location.search);
  const state = {
    p: loadoutFromQuery(params, 'p'),
    r: loadoutFromQuery(params, 'r'),
  };
  let side = 'p', tab = 'weapons', selected = null;

  const dialog = el('dialog', { className: 'armory', ariaLabel: 'Armory' });
  const sideTabs = el('div', { className: 'armory-sides', role: 'tablist' });
  const close = el('button', { type: 'button', className: 'armory-close', textContent: 'Close' });
  const search = el('input', { type: 'search', placeholder: 'Search 75 weapons, 60 armor', ariaLabel: 'Search the armory' });
  const family = el('select', { ariaLabel: 'Filter by family' });
  const kindTabs = el('div', { className: 'armory-kinds', role: 'tablist' });
  const list = el('ul', { className: 'armory-list', role: 'listbox', ariaLabel: 'Arsenal items' });
  const count = el('p', { className: 'armory-count' });
  const canvas = el('canvas', { className: 'armory-preview', ariaLabel: 'Item preview' });
  const detail = el('div', { className: 'armory-detail' });
  const summary = el('div', { className: 'armory-summary' });
  const apply = el('button', { type: 'button', className: 'armory-apply', textContent: 'Apply loadout' });
  const reset = el('button', { type: 'button', textContent: 'Clear side' });
  dialog.append(
    el('header', {}, el('h2', { textContent: 'Armory' }), sideTabs, close),
    el('div', { className: 'armory-body' },
      el('section', { className: 'armory-browse' }, kindTabs, el('div', { className: 'armory-filters' }, search, family), count, list),
      el('section', { className: 'armory-inspect' }, canvas, detail)),
    el('footer', {}, summary, el('div', { className: 'armory-actions' }, reset, apply)),
  );
  document.body.append(dialog);
  const viewer = preview(canvas);

  const sides = { p: sideNames.p, r: sideNames.r };
  for (const key of ['p', 'r']) {
    const button = el('button', { type: 'button', role: 'tab' });
    button.dataset.side = key;
    button.addEventListener('click', () => { side = key; render(); });
    sideTabs.append(button);
  }
  for (const [key, text] of [['weapons', `Weapons · ${weapons.length}`], ['armor', `Armor · ${armor.length}`]]) {
    const button = el('button', { type: 'button', role: 'tab', textContent: text });
    button.dataset.kind = key;
    button.addEventListener('click', () => { tab = key; family.value = ''; selected = null; render(); });
    kindTabs.append(button);
  }

  const fighterId = () => selects[side].value;
  function loadout() { return state[side]; }
  const isEquipped = (entry) => (entry.kind === 'weapon'
    ? (resolve(loadout().weapon)?.id ?? null) === entry.id
    : loadout().armor.some((id) => resolve(id)?.id === entry.id));

  function fillFamilies() {
    const options = tab === 'weapons' ? WEAPON_FAMILIES : ARMOR_SLOT_NAMES;
    family.replaceChildren(el('option', { value: '', textContent: tab === 'weapons' ? 'All families' : 'All slots' }),
      ...options.map((value) => el('option', { value, textContent: label(value) })));
  }

  async function fitFor(entry) {
    const report = await fits();
    return report?.fighters?.[fighterId()]?.fits?.[entry.id] ?? null;
  }

  async function renderList() {
    const term = search.value.trim().toLowerCase();
    const source = tab === 'weapons' ? weapons : armor;
    const shown = source.filter((entry) => (!family.value || (entry.family ?? entry.slot) === family.value)
      && (!term || `${entry.name} ${entry.family ?? ''} ${entry.slot ?? ''} ${entry.weaponClass ?? ''}`.toLowerCase().includes(term)));
    count.textContent = `${shown.length} of ${source.length}`;
    const report = tab === 'armor' ? await fits() : null;
    list.replaceChildren(...shown.map((entry) => {
      const fit = report?.fighters?.[fighterId()]?.fits?.[entry.id];
      const flagged = fit && !fit.every((s) => s.ok);
      const item = el('li', { role: 'option', tabIndex: 0, ariaSelected: String(selected?.id === entry.id) },
        el('img', { src: `${BASE}${ARSENAL_BASE}${entry.preview}`, alt: '', loading: 'lazy', decoding: 'async', width: 56, height: 56 }),
        el('span', { className: 'armory-name', textContent: entry.name }),
        el('span', { className: 'armory-tag', textContent: entry.weaponClass ?? entry.slot }),
        flagged ? el('span', { className: 'armory-flag', textContent: 'bind fit flagged', title: [...new Set(fit.flatMap((s) => s.issues))].join(', ') }) : null,
        isEquipped(entry) ? el('span', { className: 'armory-on', textContent: 'equipped' }) : null);
      const choose = () => { selected = entry; render(); };
      item.addEventListener('click', choose);
      item.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(); } });
      return item;
    }));
  }

  async function renderDetail() {
    if (!selected) {
      detail.replaceChildren(el('p', { className: 'armory-hint', textContent: 'Select an item to inspect it.' }));
      viewer.show(async () => null);
      return;
    }
    const entry = selected;
    const rows = [];
    const row = (k, v) => rows.push(el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v })));
    const controls = [];
    if (entry.kind === 'weapon') {
      row('Class', `${entry.weaponClass}${entry.handling.twoHanded ? ' · two-handed' : ''}${entry.element ? ` · ${entry.element}` : ''}`);
      row('Carried', entry.handling.mount === 'hand' ? 'right hand' : entry.handling.mount === 'forearm' ? 'right forearm' : 'right shoulder');
      row('Reach', `${entry.reach.toFixed(2)} m · sweep r ${entry.sweep.radius.toFixed(3)} m`);
      row('Weight', `${entry.weight.kg} kg (nominal)`);
      row('Swing', `startup ×${entry.timing.startupScale} · recovery ×${entry.timing.recoveryScale} · hit stop ×${entry.timing.hitStopScale}`);
      row('Markers', `grip ${entry.grip.source} · edge ${entry.edge.source}${entry.flags.length ? ` · ${entry.flags.join(', ')}` : ''}`);
      const current = loadout();
      const compatible = attachments.filter((a) => a.rule.classes.includes(entry.weaponClass));
      const attachSelect = el('select', { ariaLabel: 'Attachments', multiple: true, size: Math.min(6, compatible.length || 1) },
        ...compatible.map((a) => el('option', { value: shortId(a), textContent: `${a.name} · ${a.rule.at}`, selected: current.attachments.includes(shortId(a)) })));
      const materialSelect = el('select', { ariaLabel: 'Material' }, el('option', { value: '', textContent: 'Authored materials' }),
        ...materials.map((m) => el('option', { value: shortId(m), textContent: m.name, selected: current.material === shortId(m) })));
      const equip = el('button', { type: 'button', className: 'armory-equip', textContent: isEquipped(entry) ? 'Equipped' : `Equip for ${sides[side]}` });
      equip.addEventListener('click', () => {
        Object.assign(state[side], { weapon: shortId(entry), attachments: [...attachSelect.selectedOptions].map((o) => o.value), material: materialSelect.value || undefined });
        render();
      });
      for (const select of [attachSelect, materialSelect]) {
        select.addEventListener('change', () => {
          if (isEquipped(entry)) Object.assign(state[side], { attachments: [...attachSelect.selectedOptions].map((o) => o.value), material: materialSelect.value || undefined });
          showWeapon(entry, [...attachSelect.selectedOptions].map((o) => resolve(o.value)), resolve(materialSelect.value));
          renderSummary();
        });
      }
      controls.push(
        compatible.length ? el('label', {}, 'Attachments', attachSelect) : el('p', { className: 'armory-hint', textContent: 'No attachment slots for this class.' }),
        el('label', {}, 'PBR material', materialSelect), equip);
      showWeapon(entry, isEquipped(entry) ? current.attachments.map(resolve) : [], isEquipped(entry) ? resolve(current.material) : null);
    } else {
      row('Slot', `${entry.slot}${entry.binding.paired ? ' · both sides' : ''}`);
      row('Binding', entry.binding.mode === 'skin' ? `skin-bound to ${entry.binding.skin.length} bones` : `rigid on ${entry.binding.bone}`);
      const fit = await fitFor(entry);
      if (fit) {
        for (const side of fit) {
          const clip = side.metrics.clipFraction;
          const detail = Number.isFinite(clip) ? ` · clip ${(clip * 100).toFixed(1)}%` : '';
          const status = side.ok ? 'pass' : `flagged: ${side.issues.join(', ')}`;
          row(`Bind fit${side.side ? ` ${side.side}` : ''}`, status + detail);
        }
      } else row('Bind fit', 'computed when the matchup loads');
      const on = isEquipped(entry);
      const equip = el('button', { type: 'button', className: 'armory-equip', textContent: on ? 'Remove' : `Wear on ${sides[side]}` });
      equip.addEventListener('click', () => {
        const kept = loadout().armor.filter((id) => resolve(id)?.slot !== entry.slot);
        state[side].armor = on ? kept : [...kept, shortId(entry)];
        render();
      });
      controls.push(equip);
      if (fit && fit.some((s) => !s.ok)) controls.push(el('p', { className: 'armory-hint', textContent: 'This piece is not mounted on this fighter. The matchup reports the failing side instead of forcing the fit.' }));
      viewer.show(async () => (await loadPackGLB(entry)).scene);
    }
    detail.replaceChildren(el('h3', { textContent: entry.name }), el('dl', {}, ...rows), ...controls);
  }

  function showWeapon(entry, extras = [], material = null) {
    viewer.show(async () => {
      const prepared = prepareWeapon(entry, await loadPackGLB(entry));
      for (const extra of extras.filter(Boolean)) attachTo(prepared, entry, extra, await loadPackGLB(extra));
      if (material) await applyMaterial(prepared.scene, material);
      return prepared.scene;
    });
  }

  function renderSummary() {
    const current = loadout();
    const weapon = resolve(current.weapon);
    const chips = [
      el('span', { className: 'armory-chip', textContent: weapon ? weapon.name : 'Default weapon' }),
      ...current.armor.map((id) => {
        const piece = resolve(id);
        const chip = el('button', { type: 'button', className: 'armory-chip', textContent: `${piece.name} ×`, ariaLabel: `Remove ${piece.name}` });
        chip.addEventListener('click', () => { state[side].armor = current.armor.filter((x) => x !== id); render(); });
        return chip;
      }),
    ];
    summary.replaceChildren(el('strong', { textContent: `${sides[side]} loadout` }), ...chips);
  }

  async function render() {
    sides.p = selects.p.selectedOptions[0]?.textContent.split(' · ')[0] ?? sideNames.p;
    sides.r = selects.r.selectedOptions[0]?.textContent.split(' · ')[0] ?? sideNames.r;
    for (const button of sideTabs.children) {
      button.textContent = `${button.dataset.side === 'p' ? 'Fighter' : 'Rival'} · ${sides[button.dataset.side]}`;
      button.ariaSelected = String(button.dataset.side === side);
    }
    for (const button of kindTabs.children) button.ariaSelected = String(button.dataset.kind === tab);
    if (family.dataset.tab !== tab) { fillFamilies(); family.dataset.tab = tab; }
    renderSummary();
    await renderList();
    await renderDetail();
  }

  search.addEventListener('input', () => renderList());
  family.addEventListener('change', () => renderList());
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => viewer.stop());
  reset.addEventListener('click', () => { state[side] = { weapon: undefined, armor: [], attachments: [], material: undefined }; render(); });
  apply.addEventListener('click', () => {
    for (const key of ['p', 'r']) {
      const current = state[key];
      const fields = { w: current.weapon, a: current.armor.join(','), at: current.attachments.join(','), m: current.material };
      for (const [name, value] of Object.entries(fields)) {
        let input = form.querySelector(`input[name="${key}${name}"]`);
        if (!value) { input?.remove(); continue; }
        if (!input) form.append(input = el('input', { type: 'hidden', name: `${key}${name}` }));
        input.value = value;
      }
    }
    form.requestSubmit();
  });

  return {
    show(which = 'p') {
      side = which;
      render();
      dialog.showModal();
      viewer.start();
    },
  };
}
