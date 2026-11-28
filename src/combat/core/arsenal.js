/**
 * Lab weapon definitions (Arsenal Forge role stand-in).
 *
 * Arsenal Forge owns the real GLB weapon definitions, sockets and material
 * collision profiles. Until its pack manifest is bound, the lab ships these
 * code-built stand-ins with the same fields the contract asks for: socket,
 * grip, edge segment (metres along the blade axis), collision material,
 * damage family and mass. `source: 'lab-standin'` keeps them from being
 * mistaken for canon Aetherion arms.
 */
export const WEAPONS = Object.freeze({
  sword: { id: 'lab:weapon/arming-sword', label: 'Arming sword', socket: 'hand.R', length: 0.98, edge: [0.16, 0.98], material: 'steel', family: 'edged', mass: 1.3, source: 'lab-standin' },
  greatblade: { id: 'lab:weapon/greatblade', label: 'Greatblade', socket: 'hand.R', length: 1.48, edge: [0.3, 1.48], material: 'steel', family: 'heavy-edged', mass: 3.4, source: 'lab-standin' },
  dagger: { id: 'lab:weapon/rondel', label: 'Rondel dagger', socket: 'hand.R', length: 0.42, edge: [0.1, 0.42], material: 'steel', family: 'piercing', mass: 0.4, source: 'lab-standin' },
  spear: { id: 'lab:weapon/partisan', label: 'Partisan', socket: 'hand.R', length: 1.55, edge: [1.15, 1.55], tail: 0.75, material: 'steel', family: 'polearm', mass: 2.6, source: 'lab-standin' },
  whip: { id: 'lab:weapon/chain-whip', label: 'Chain whip', socket: 'hand.R', length: 2.6, edge: [1.7, 2.6], material: 'iron', family: 'flexible', mass: 1.1, links: 22, source: 'lab-standin' },
  gauntlet: { id: 'lab:weapon/kinetic-gauntlet', label: 'Kinetic gauntlet', socket: 'hand.R', length: 0.16, edge: [0, 0.16], material: 'energy', family: 'kinetic', mass: 1.8, source: 'lab-standin' },
  shield: { id: 'lab:weapon/heater-shield', label: 'Heater shield', socket: 'forearm.L', length: 0.0, radius: 0.36, material: 'wood', face: 'steel', family: 'shield', mass: 4.2, source: 'lab-standin' },
  crossbow: { id: 'lab:weapon/arbalest', label: 'Arbalest', socket: 'hand.R', length: 0.7, edge: [0, 0], material: 'wood', family: 'ranged', mass: 3.0, source: 'lab-standin' },
  // Arena kit (original designs, lab stand-ins like the rest)
  katana: { id: 'arena:weapon/vow-blade', label: 'Vow blade', socket: 'hand.R', length: 1.06, edge: [0.2, 1.06], material: 'steel', family: 'edged', mass: 1.1, source: 'lab-standin' },
  breaker: { id: 'arena:weapon/breaker', label: 'Breaker scattergun', socket: 'hand.R', length: 0.78, muzzle: 0.74, edge: [0, 0], material: 'steel', family: 'firearm', mass: 3.6, source: 'lab-standin' },
  lancet: { id: 'arena:weapon/lancet', label: 'Lancet pulse rifle', socket: 'hand.R', length: 0.86, muzzle: 0.82, edge: [0, 0], material: 'steel', family: 'firearm', mass: 3.1, source: 'lab-standin' },
  arc: { id: 'arena:weapon/arc-caster', label: 'Arc caster', socket: 'hand.R', length: 0.64, muzzle: 0.6, edge: [0, 0], material: 'energy', family: 'firearm', mass: 2.4, source: 'lab-standin' },
  havoc: { id: 'arena:weapon/havoc', label: 'Havoc launcher', socket: 'hand.R', length: 0.95, muzzle: 0.9, edge: [0, 0], material: 'steel', family: 'firearm', mass: 6.2, source: 'lab-standin' }
});

export const WEAPON_IDS = Object.freeze(Object.keys(WEAPONS));
