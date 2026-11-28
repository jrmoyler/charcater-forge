/**
 * Ability Codex: search, element / group filter, assign any of the 279
 * castables to hotbar slots 1–4. UI only — casting goes through the host.
 * Built on first open; the catalog module is passed in already loaded.
 */
import './codex.css';

export const SLOT_COUNT = 4;
const STORAGE_KEY = 'forge.abilityMatrix.slots.v1';
export const DEFAULT_SLOTS = Object.freeze(['codex/solarlash', 'linear/ice', 'codex/balllightning', 'handcast/drone']);

/** Upstream glyphs are inline SVG; accept only inert markup. */
export function safeGlyph(svg) {
  if (typeof svg !== 'string' || !/^\s*<svg[\s>]/i.test(svg) || /<script|<foreignObject|\son[a-z]+\s*=|javascript:|href\s*=/i.test(svg)) return '';
  return svg;
}

export function loadSlots(valid) {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (Array.isArray(saved) && saved.length === SLOT_COUNT) return saved.map((uid) => (uid && valid(uid) ? uid : null));
  } catch { /* storage unavailable */ }
  return [...DEFAULT_SLOTS];
}

export function saveSlots(slots) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(slots)); } catch { /* storage unavailable */ }
}

const el = (tag, props = {}, children = []) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style') node.style.cssText = value;
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
};

/**
 * @param {object} o
 * @param {HTMLElement} o.container  the viewport section
 * @param {object} o.catalog         the catalog module (CASTABLES, BY_UID, ELEMENT_IDS, GROUPS, counts)
 * @param {string[]} o.slots         current assignment (mutated in place)
 * @param {(slots: string[]) => void} o.onAssign
 */
export function createCodex({ container, catalog, slots, onAssign }) {
  const { CASTABLES, GROUPS, ELEMENT_IDS, counts } = catalog;
  const tally = counts();
  const search = el('input', { type: 'search', placeholder: `Search ${CASTABLES.length} castables`, 'aria-label': 'Search abilities' });
  const element = el('select', { 'aria-label': 'Element' }, [el('option', { value: '', textContent: 'All elements' }),
    ...ELEMENT_IDS.map((id) => el('option', { value: id, textContent: id === 'storm' ? 'Lightning (storm)' : id[0].toUpperCase() + id.slice(1) }))]);
  const group = el('select', { 'aria-label': 'Group' }, [el('option', { value: '', textContent: 'All groups' }),
    ...GROUPS.map((g) => el('option', { value: g.pack, textContent: `${g.title} · ${g.count}` }))]);
  const list = el('ul', { className: 'am-list', role: 'list' });
  const close = el('button', { type: 'button', className: 'am-close', textContent: 'Close', 'aria-label': 'Close the Ability Codex' });
  const panel = el('section', { className: 'am-codex', hidden: true, 'aria-label': 'Ability Codex' }, [
    el('header', {}, [el('h2', {}, ['Ability Codex', el('small', { textContent: `ABILITY MATRIX 6C0F22F · ${tally.castables} CASTABLE · ${tally.design.proposed} PROPOSED NOT EXECUTABLE` })]), close]),
    el('div', { className: 'am-filters' }, [search, element, group]),
    list,
    el('footer', { textContent: 'Assign to a slot, then press 1–4 in the ring. B toggles the Codex.' }),
  ]);
  container.append(panel);

  const rows = new Map();
  for (const entry of CASTABLES) {
    const glyph = el('span', { className: 'am-glyph', style: `--accent:${entry.accent}`, 'aria-hidden': 'true' });
    glyph.innerHTML = safeGlyph(entry.glyph);
    const buttons = Array.from({ length: SLOT_COUNT }, (_, i) => {
      const b = el('button', { type: 'button', textContent: String(i + 1), 'aria-label': `Assign ${entry.label} to slot ${i + 1}`, 'aria-pressed': String(slots[i] === entry.uid) });
      b.addEventListener('click', () => { slots[i] = entry.uid; onAssign(slots, i); refresh(); });
      return b;
    });
    const row = el('li', { className: 'am-item', style: `--accent:${entry.accent}` }, [glyph,
      el('div', {}, [el('b', { textContent: entry.label }), el('span', { textContent: `${entry.element.toUpperCase()} · ${entry.kind === 'ability' ? entry.cast : entry.kind} · ${entry.archetype} · ${entry.uid}` })]),
      el('div', { className: 'am-assign' }, buttons)]);
    row._buttons = buttons;
    row._text = `${entry.label} ${entry.uid} ${entry.element} ${entry.hint} ${entry.archetype}`.toLowerCase();
    rows.set(entry.uid, { row, entry });
    list.append(row);
  }

  function filter() {
    const q = search.value.trim().toLowerCase();
    for (const { row, entry } of rows.values()) {
      row.hidden = (element.value && entry.element !== element.value) || (group.value && entry.pack !== group.value) || (q && !row._text.includes(q));
    }
  }
  function refresh() {
    for (const { row, entry } of rows.values()) row._buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(slots[i] === entry.uid)));
  }
  for (const control of [search, element, group]) control.addEventListener('input', filter);
  close.addEventListener('click', () => toggle(false));
  panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') toggle(false); event.stopPropagation(); });

  function toggle(open = panel.hidden) {
    panel.hidden = !open;
    if (open) { refresh(); search.focus(); }
    return open;
  }
  return { panel, toggle, refresh, get open() { return !panel.hidden; } };
}

/** The four slots under the viewport's left corner. */
export function createHotbar({ container, catalog, slots, onCast, onOpen }) {
  const bar = el('div', { className: 'am-hotbar', hidden: true, role: 'toolbar', 'aria-label': 'Ability hotbar' });
  const status = el('div', { className: 'am-status', 'aria-live': 'polite' });
  const buttons = slots.map((_, i) => {
    const b = el('button', { type: 'button', className: 'am-slot' });
    b.addEventListener('click', () => onCast(i));
    return b;
  });
  const open = el('button', { type: 'button', className: 'am-open', textContent: 'CODEX', 'aria-label': 'Open the Ability Codex (B)' });
  open.addEventListener('click', () => onOpen());
  bar.append(...buttons, open);
  container.append(bar, status);

  function render() {
    buttons.forEach((b, i) => {
      const entry = slots[i] ? catalog?.BY_UID.get(slots[i]) : null;
      b.replaceChildren();
      b.classList.toggle('am-empty', !entry);
      if (!entry) {
        b.append(el('kbd', { textContent: String(i + 1) }), el('span', { className: 'am-name', textContent: catalog ? 'EMPTY' : '…' }));
        b.setAttribute('aria-label', `Slot ${i + 1}: empty`);
        return;
      }
      const glyph = el('span', { className: 'am-glyph', 'aria-hidden': 'true' });
      glyph.innerHTML = safeGlyph(entry.glyph);
      b.style.setProperty('--accent', entry.accent);
      b.append(el('kbd', { textContent: String(i + 1) }), glyph, el('span', { className: 'am-name', textContent: entry.label }), el('span', { className: 'am-cool' }));
      b.setAttribute('aria-label', `Slot ${i + 1}: ${entry.label}, ${entry.element}`);
      b.title = `${entry.label} — ${entry.hint}`;
    });
  }
  function setState(i, state, cool = 0) {
    const b = buttons[i];
    if (!b) return;
    if (state) b.dataset.state = state; else delete b.dataset.state;
    b.style.setProperty('--cool', cool.toFixed(3));
  }
  render();
  return { bar, status, render, setState, show(on) { bar.hidden = !on; } };
}
