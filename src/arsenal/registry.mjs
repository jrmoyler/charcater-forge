// Arsenal Forge weapon / armor / supplementary registry for Character Forge.
//
// Measured facts (paths, SHA-256, bounds, marker positions, blade cross-sections) come from
// registry.data.json, which scripts/arsenal-registry.mjs writes from the SHA-verified staged pack.
// Everything below that is not a measurement is labelled: `source: 'glb'` means read from the GLB
// node, `source: 'derived'` means computed here from bounds because the authored marker was missing
// or degenerate, and `basis: 'nominal-table'` marks authored estimates (the pack has no mass data).
import data from './registry.data.json' with { type: 'json' };

export const PACK = data.pack;
export const ARSENAL_BASE = data.pack.base; // relative to the site root, e.g. "arsenal/"

/** Combat classes the animation / combat agents select move sets by. */
export const WEAPON_CLASSES = Object.freeze([
  'blade', 'heavy-blade', 'dagger', 'dual', 'polearm', 'blunt', 'heavy-blunt', 'fist', 'flexible',
  'thrown', 'bow', 'crossbow', 'firearm', 'heavy-firearm', 'focus', 'channel', 'shield', 'deployable',
]);

/** Fallback move set a consumer can use when it has no class-specific animation yet. */
export const MOVESET_FALLBACK = Object.freeze({
  blade: 'blade', 'heavy-blade': 'heavy-blade', dagger: 'blade', dual: 'blade', polearm: 'polearm',
  blunt: 'heavy-blade', 'heavy-blunt': 'heavy-blade', fist: 'fist', flexible: 'blade', thrown: 'blade',
  bow: 'ranged', crossbow: 'ranged', firearm: 'ranged', 'heavy-firearm': 'ranged', focus: 'polearm',
  channel: 'fist', shield: 'fist', deployable: 'fist',
});

// Per-item classification. `mount` is where the item is carried:
//   hand     – grip.primary on socket.hand.R through the fighter's weapon pivot (swing-driven)
//   forearm  – bracer on forearm.R (rides the arm; not re-aimed by the pivot)
//   shoulder – back/shoulder rig on spine2
// `frame` turns the GLB into the katana grip convention (+Y leaves the fist on the thumb side):
//   'blade'  identity (melee, bows, staffs, books: long axis +Y)
//   'barrel' 180° about Y (firearms, crossbows, shields, barrelled deployables: forward axis +Z,
//            body above the grip) so the barrel or shield face points past the fingers.
const T = (weaponClass, kg, extra = {}) => ({ weaponClass, kg, mount: 'hand', frame: 'blade', twoHanded: false, ...extra });
const TWO = { twoHanded: true };
const BARREL = { frame: 'barrel' };
const FOREARM = { mount: 'forearm', frame: 'bracer' };
export const CLASS_TABLE = Object.freeze({
  'swords/longsword': T('blade', 1.4), 'swords/saber': T('blade', 1.0), 'swords/katana': T('blade', 1.1),
  'swords/greatsword': T('heavy-blade', 2.8, TWO), 'swords/rapier': T('blade', 1.0),
  'short_blades/dagger': T('dagger', 0.35), 'short_blades/kukri': T('dagger', 0.5),
  'short_blades/twin-shortblade': T('dual', 0.8), 'short_blades/punch-dagger': T('dagger', 0.4),
  'short_blades/tanto': T('dagger', 0.35),
  'polearms/spear': T('polearm', 1.8, TWO), 'polearms/glaive': T('polearm', 2.6, TWO), 'polearms/halberd': T('polearm', 3.2, TWO),
  'polearms/trident': T('polearm', 2.4, TWO), 'polearms/war-lance': T('polearm', 3.5, TWO),
  'heavy_impact/war-axe': T('blunt', 1.6), 'heavy_impact/great-axe': T('heavy-blunt', 3.2, TWO),
  'heavy_impact/warhammer': T('blunt', 1.8), 'heavy_impact/flanged-mace': T('blunt', 1.6),
  'heavy_impact/military-pick': T('blunt', 1.5),
  'archery/longbow': T('bow', 1.1), 'archery/recurve-bow': T('bow', 0.9), 'archery/composite-bow': T('bow', 1.0),
  'archery/crossbow': T('crossbow', 3.5, { ...BARREL, ...TWO }), 'archery/repeating-crossbow': T('crossbow', 3.0, { ...BARREL, ...TWO }),
  'casting_implements/oak-staff': T('focus', 1.8, TWO), 'casting_implements/crystal-staff': T('focus', 1.6, TWO),
  'casting_implements/wand': T('focus', 0.15), 'casting_implements/scepter': T('focus', 0.9),
  'casting_implements/channeling-rod': T('focus', 1.3, TWO),
  'ritual/grimoire': T('channel', 1.5), 'ritual/rune-tablet': T('channel', 2.0), 'ritual/ceremonial-seal': T('channel', 1.2),
  'ritual/talisman-array': T('channel', 0.4), 'ritual/relic-orb': T('channel', 1.0),
  'martial/cestus': T('fist', 0.6, FOREARM), 'martial/arm-blade': T('fist', 1.2, FOREARM), 'martial/talons': T('fist', 0.9, FOREARM),
  'martial/power-knuckles': T('fist', 0.8, FOREARM), 'martial/hook-claws': T('fist', 0.9, FOREARM),
  'flexible/chain-sickle': T('flexible', 1.5), 'flexible/whip': T('flexible', 0.6), 'flexible/rope-dart': T('flexible', 0.5),
  'flexible/meteor-hammer': T('flexible', 2.0), 'flexible/weighted-chain': T('flexible', 1.8),
  'thrown/chakram': T('thrown', 0.6), 'thrown/kunai': T('thrown', 0.2), 'thrown/shuriken': T('thrown', 0.15),
  'thrown/boomerang': T('thrown', 0.5), 'thrown/javelin': T('thrown', 1.0),
  'tech_ranged/sidearm': T('firearm', 1.0, BARREL), 'tech_ranged/pulse-rifle': T('heavy-firearm', 3.8, { ...BARREL, ...TWO }),
  'tech_ranged/railgun': T('heavy-firearm', 6.0, { ...BARREL, ...TWO }), 'tech_ranged/beam-projector': T('heavy-firearm', 4.5, { ...BARREL, ...TWO }),
  'tech_ranged/grenade-launcher': T('heavy-firearm', 4.0, { ...BARREL, ...TWO }),
  'integrated/wrist-emitter': T('firearm', 1.2, FOREARM), 'integrated/servo-blade': T('fist', 1.6, FOREARM),
  'integrated/shoulder-mount': T('heavy-firearm', 6.0, { mount: 'shoulder', frame: 'shoulder' }),
  'integrated/energy-gauntlet': T('fist', 1.8, FOREARM), 'integrated/exo-arm': T('fist', 4.0, FOREARM),
  'shields/buckler': T('shield', 1.5, BARREL), 'shields/kite-shield': T('shield', 4.5, BARREL), 'shields/tower-shield': T('shield', 9.0, BARREL),
  'shields/round-shield': T('shield', 4.0, BARREL), 'shields/kinetic-disc': T('shield', 3.0, BARREL),
  'manifested/flame-sword': T('blade', 0.9, { element: 'fire' }), 'manifested/ice-spear': T('polearm', 1.5, { ...TWO, element: 'frost' }),
  'manifested/crystal-scythe': T('polearm', 2.5, { ...TWO, element: 'crystal' }), 'manifested/light-blade': T('blade', 0.5, { element: 'light' }),
  'manifested/void-disc': T('thrown', 1.0, { ...BARREL, element: 'void' }),
  'deployables/turret': T('deployable', 9.0, { ...BARREL, carried: true }), 'deployables/trip-mine': T('deployable', 1.0, { carried: true }),
  'deployables/combat-drone': T('deployable', 2.0, { carried: true }), 'deployables/pulse-pylon': T('deployable', 6.0, { carried: true }),
  'deployables/sentry-node': T('deployable', 7.0, { ...BARREL, carried: true }),
});

const RANGED = new Set(['bow', 'crossbow', 'firearm', 'heavy-firearm']);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (v) => Math.hypot(v[0], v[1], v[2]);
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const inside = (p, { min, max }, pad = 0.02) => p.every((v, i) => v >= min[i] - pad && v <= max[i] + pad);

/** Long axis of a bounds box, from the end nearest `from` to the far end. */
function boundsAxis(bounds, from) {
  const size = sub(bounds.max, bounds.min);
  const axis = size.indexOf(Math.max(...size));
  const near = [...from], far = [...from];
  const lowFar = Math.abs(from[axis] - bounds.min[axis]) > Math.abs(from[axis] - bounds.max[axis]);
  far[axis] = lowFar ? bounds.min[axis] : bounds.max[axis];
  near[axis] = from[axis] + (far[axis] - from[axis]) * 0.25;
  return { base: near.map(r4), tip: far.map(r4) };
}

function weaponEntry(raw) {
  const slug = raw.id.replace('arsenal:', '');
  const spec = CLASS_TABLE[slug];
  if (!spec) throw new Error(`No weapon class for ${raw.id}`);
  const flags = [];
  const m = raw.markers;
  const center = raw.bounds.min.map((v, i) => r4((v + raw.bounds.max[i]) / 2));

  let grip = { primary: m['grip.primary'], secondary: m['grip.secondary'] ?? null, source: 'glb' };
  if (!grip.primary || !inside(grip.primary, raw.bounds)) {
    grip = { primary: [center[0], r4(raw.bounds.min[1] + 0.12 * (raw.bounds.max[1] - raw.bounds.min[1])), center[2]], secondary: grip.secondary ?? null, source: 'derived' };
    flags.push('grip-derived-from-bounds');
  }
  if (grip.secondary && len(sub(grip.secondary, grip.primary)) < 0.01) {
    grip.secondary = null;
    flags.push('secondary-grip-coincident');
  }

  let edge = { base: m['edge.base'], tip: m['edge.tip'], source: 'glb' };
  if (!edge.base || !edge.tip || len(sub(edge.tip, edge.base)) < 0.03) {
    edge = { ...boundsAxis(raw.bounds, grip.primary), source: 'derived' };
    flags.push('edge-derived-from-bounds');
  }
  const muzzle = m['vfx.muzzle'] ? { position: m['vfx.muzzle'], source: 'glb' } : { position: edge.tip, source: 'derived' };

  const sectionRadius = raw.section?.p90 ?? 0.03;
  const radius = r4(clamp(sectionRadius, 0.015, 0.25));
  if (sectionRadius > 0.25) flags.push('sweep-radius-clamped');
  // Reach: farthest point of the swept capsule from the hand.
  const reach = r4(Math.max(len(sub(edge.tip, grip.primary)), len(sub(edge.base, grip.primary))) + radius);
  // Timing from a rod-inertia proxy relative to the reference katana (1.1 kg, 0.86 m reach).
  const centreOfMass = 0.45 * reach;
  const inertia = spec.kg * centreOfMass ** 2 / (spec.twoHanded ? 1.6 : 1);
  const reference = 1.1 * (0.45 * 0.8541) ** 2;
  const k = (inertia / reference) ** 0.25;
  const timing = {
    startupScale: r4(clamp(k, 0.72, 1.6)),
    activeScale: r4(clamp(k ** 0.5, 0.85, 1.25)),
    recoveryScale: r4(clamp(k ** 1.1, 0.7, 1.75)),
    hitStopScale: r4(clamp((spec.kg / 1.1) ** 0.3, 0.6, 1.8)),
    basis: 'rod-inertia proxy: kg x (0.45 reach)^2, two-handed / 1.6, relative to katana; quarter-power',
  };
  if (spec.mount !== 'hand') flags.push(`mount-${spec.mount}`);
  if (spec.carried) flags.push('carried-deployable');
  if (spec.weaponClass === 'flexible') flags.push('rigid-flexible-mesh');
  if (spec.weaponClass === 'shield') flags.push('needs-shield-guard-pose');

  return {
    kind: 'weapon', id: raw.id, slug, key: slug.split('/')[1], name: raw.name, family: raw.family,
    weaponClass: spec.weaponClass, moveset: MOVESET_FALLBACK[spec.weaponClass], hitProfile: raw.hitProfile,
    ranged: RANGED.has(spec.weaponClass), element: spec.element ?? null,
    handling: {
      mount: spec.mount, frame: spec.frame, twoHanded: spec.twoHanded, carried: Boolean(spec.carried),
      // Shields face outward at rest and in locomotion with the 'barrel' frame. The lab's guard pose
      // is authored for blades and turns a shield's face inward; a shield guard needs its own pose.
      ...(spec.weaponClass === 'shield' ? { needsPose: 'shield guard: lab blade guard turns the face inward' } : {}),
    },
    grip, edge, muzzle,
    sweep: { from: 'edge.base', to: 'edge.tip', a: edge.base, b: edge.tip, radius, radiusSource: raw.section ? 'measured-p90' : 'default' },
    reach, weight: { kg: spec.kg, basis: 'nominal-table' }, timing,
    path: raw.path, sha256: raw.sha256, bytes: raw.bytes, triangles: raw.triangles, lods: raw.lods,
    bounds: raw.bounds, preview: raw.preview, flags,
  };
}

/** Armor slot → rig binding. `bones` are the bones whose vertices define the fit region. */
export const ARMOR_SLOTS = Object.freeze({
  helmet: { mode: 'rigid', bone: 'head', region: ['head'], hides: ['head'], axis: 'y' },
  mask: { mode: 'rigid', bone: 'head', region: ['head'], hides: ['head'], axis: 'y', front: true },
  chest: { mode: 'skin', region: ['spine1', 'spine2'], skin: ['spine', 'spine1', 'spine2', 'neck', 'shoulder.L', 'shoulder.R'], hides: ['spine2'], axis: 'y' },
  belt: { mode: 'skin', region: ['hips', 'spine'], skin: ['hips', 'spine', 'thigh.L', 'thigh.R'], hides: ['hips'], axis: 'y', band: 'hips' },
  legs: { mode: 'skin', region: ['thigh.L', 'thigh.R', 'shin.L', 'shin.R'], skin: ['hips', 'thigh.L', 'thigh.R', 'shin.L', 'shin.R'], hides: ['shinL', 'shinR'], axis: 'y', split: true },
  robe: { mode: 'skin', region: ['spine', 'spine1', 'spine2', 'hips', 'thigh.L', 'thigh.R', 'shin.L', 'shin.R'], skin: ['hips', 'spine', 'spine1', 'spine2', 'neck', 'shoulder.L', 'shoulder.R', 'upperarm.L', 'upperarm.R', 'thigh.L', 'thigh.R', 'shin.L', 'shin.R'], hides: ['spine2', 'hips'], axis: 'y' },
  cloak: { mode: 'skin', region: ['spine', 'spine1', 'spine2', 'hips'], skin: ['spine', 'spine1', 'spine2', 'neck', 'shoulder.L', 'shoulder.R', 'hips'], hides: [], axis: 'y', back: true },
  shoulder: { mode: 'rigid', bone: 'upperarm', region: ['upperarm'], hides: ['upperarm'], axis: 'bone', paired: true, authoredSide: 'L' },
  arm: { mode: 'rigid', bone: 'forearm', region: ['forearm'], hides: ['forearm'], axis: 'bone', paired: true, authoredSide: 'L' },
  glove: { mode: 'rigid', bone: 'hand', region: ['hand'], hides: [], axis: 'bone-reversed', paired: true, authoredSide: 'L' },
  boot: { mode: 'skin', region: ['foot', 'toe', 'shin'], skin: ['shin', 'foot', 'toe'], hides: ['shin'], axis: 'y', paired: true, authoredSide: 'L', floor: true },
  accessory: { mode: 'rigid', bone: 'spine2', region: ['spine2'], hides: [], axis: 'y', front: true, charm: true },
});

function armorEntry(raw) {
  const slot = ARMOR_SLOTS[raw.slot];
  if (!slot) throw new Error(`No armor slot for ${raw.id}`);
  return {
    kind: 'armor', id: raw.id, slug: raw.id.replace('arsenal:armor/', ''), name: `${raw.slot[0].toUpperCase()}${raw.slot.slice(1)} ${raw.id.slice(-2)}`,
    slot: raw.slot, binding: slot, attach: raw.attach, path: raw.path, sha256: raw.sha256, bytes: raw.bytes,
    triangles: raw.triangles, bounds: raw.bounds, preview: raw.preview, materialNames: raw.materialNames,
  };
}

/** Where an attachment kind mounts on a weapon, expressed with the weapon's own markers. */
export const ATTACHMENT_RULES = Object.freeze({
  scope: { classes: ['firearm', 'heavy-firearm', 'crossbow'], at: 'barrel-top' },
  suppressor: { classes: ['firearm', 'heavy-firearm'], at: 'muzzle' },
  bayonet: { classes: ['firearm', 'heavy-firearm', 'crossbow', 'polearm'], at: 'muzzle-under' },
  magazine: { classes: ['firearm', 'heavy-firearm', 'crossbow'], at: 'receiver-under' },
  foregrip: { classes: ['firearm', 'heavy-firearm', 'crossbow'], at: 'secondary-grip' },
  stock: { classes: ['firearm', 'heavy-firearm', 'crossbow'], at: 'stock' },
  quiver: { classes: ['bow', 'crossbow'], at: 'back' },
  scabbard: { classes: ['blade', 'heavy-blade', 'dagger', 'dual'], at: 'hip' },
  'power cell': { classes: ['firearm', 'heavy-firearm', 'focus', 'deployable', 'fist'], at: 'receiver-side' },
  charm: { classes: WEAPON_CLASSES, at: 'pommel' },
});

function attachmentEntry(raw) {
  const rule = ATTACHMENT_RULES[raw.attachKind];
  if (!rule) throw new Error(`No attachment rule for ${raw.id} (${raw.attachKind})`);
  return { kind: 'attachment', id: raw.id, name: raw.name, attachKind: raw.attachKind, rule, attach: raw.attach, path: raw.path, sha256: raw.sha256, bytes: raw.bytes, bounds: raw.bounds, preview: raw.preview };
}

/** PBR specimen → which authored material categories (prefix before " / ") it may replace. */
export const MATERIAL_TARGETS = Object.freeze({
  'Forged steel': { categories: ['steel', 'darksteel', 'edge', 'iron', 'plate', 'metal', 'alloy', 'bevel'], metalness: 1 },
  'Cast iron': { categories: ['steel', 'darksteel', 'iron', 'plate', 'metal', 'alloy'], metalness: 1 },
  'Hammered brass': { categories: ['brass', 'bronze', 'gold', 'trim'], metalness: 1 },
  'Oak grain': { categories: ['wood', 'oak', 'ash', 'haft', 'shaft'], metalness: 0 },
  'Stitched leather': { categories: ['leather', 'cord', 'grip', 'wrap', 'strap'], metalness: 0 },
  'Woven linen': { categories: ['cloth', 'linen', 'cord', 'wrap', 'fabric'], metalness: 0 },
  Granite: { categories: ['stone', 'granite'], metalness: 0 },
  'Veined crystal': { categories: ['crystal', 'glass', 'gem', 'emitter'], metalness: 0 },
  'Glazed ceramic': { categories: ['ceramic', 'stone', 'polymer'], metalness: 0 },
  Basalt: { categories: ['stone', 'basalt'], metalness: 0 },
});

function materialEntry(raw) {
  return { kind: 'material', id: raw.id, name: raw.name, specimen: raw.specimen, targets: MATERIAL_TARGETS[raw.specimen] ?? { categories: [], metalness: 0 }, textures: raw.textures, path: raw.path, sha256: raw.sha256, preview: raw.preview };
}

function propEntry(raw) {
  const [setName, ...rest] = raw.name.split(' ');
  return { kind: 'prop', id: raw.id, name: raw.name, family: raw.family, set: setName, type: rest.join(' '), animations: raw.animations, path: raw.path, sha256: raw.sha256, bytes: raw.bytes, triangles: raw.triangles, bounds: raw.bounds, preview: raw.preview };
}

export const weapons = Object.freeze(data.weapons.map(weaponEntry));
export const armor = Object.freeze(data.armor.map(armorEntry));
export const attachments = Object.freeze(data.attachments.map(attachmentEntry));
export const materials = Object.freeze(data.materials.map(materialEntry));
export const props = Object.freeze(data.props.map(propEntry));

const index = new Map([...weapons, ...armor, ...attachments, ...materials, ...props].map((entry) => [entry.id, entry]));
for (const weapon of weapons) index.set(weapon.slug, weapon).set(weapon.key, weapon);
for (const piece of armor) index.set(`armor/${piece.slug}`, piece);

/** Look up by full id ("arsenal:polearms/spear"), id without prefix ("attachments/001"), slug, key ("spear") or "armor/helmet/01". */
export function resolve(idOrKey) {
  return idOrKey ? index.get(idOrKey) ?? index.get(`arsenal:${idOrKey}`) ?? null : null;
}

/** URL of a pack file relative to the site base. `level` 1 or 2 picks a weapon LOD. */
export function assetURL(entry, level = 0, base = '/') {
  const path = level && entry.lods?.length ? entry.lods.find((lod) => lod.level === level)?.path ?? entry.path : entry.path;
  return `${base}${ARSENAL_BASE}${path}`;
}

/** Distance → LOD level for weapons (LOD1 past 9 m, LOD2 past 20 m of camera distance). */
export function lodForDistance(distance) {
  return distance > 20 ? 2 : distance > 9 ? 1 : 0;
}

export const counts = Object.freeze({ weapons: weapons.length, armor: armor.length, attachments: attachments.length, materials: materials.length, props: props.length });
export const WEAPON_FAMILIES = Object.freeze([...new Set(weapons.map((w) => w.family))]);
export const ARMOR_SLOT_NAMES = Object.freeze(Object.keys(ARMOR_SLOTS));

/** Map the two legacy lab weapon keys onto registry entries. */
export const LEGACY_WEAPONS = Object.freeze({ katana: 'arsenal:swords/katana', greatsword: 'arsenal:swords/greatsword' });

/** Short, URL-friendly id (no "arsenal:" prefix) used in loadout query strings. */
export const shortId = (entry) => entry.id.replace('arsenal:', '');

/** Parse a loadout from query parameters with a prefix ("p" player, "r" rival): pw, pa, pat, pm. */
export function loadoutFromQuery(params, prefix) {
  const list = (key) => (params.get(`${prefix}${key}`) ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  const weapon = params.get(`${prefix}w`);
  return {
    weapon: weapon && resolve(weapon)?.kind === 'weapon' ? weapon : undefined,
    armor: list('a').filter((id) => resolve(id)?.kind === 'armor'),
    attachments: list('at').filter((id) => resolve(id)?.kind === 'attachment'),
    material: resolve(params.get(`${prefix}m`))?.kind === 'material' ? params.get(`${prefix}m`) : undefined,
  };
}
