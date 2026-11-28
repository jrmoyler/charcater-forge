// Coordinates are in rest-pose meters, relative to the named source bone.
// Each identity picks its own plate cut, material palette and placement.
const chest = 'spine2', waist = 'hips', left = 'upperarmL', right = 'upperarmR';
const leftCuff = 'forearmL', rightCuff = 'forearmR';
const plate = (...args) => ['plate', ...args];
const tube = (...args) => ['tube', ...args];
const stud = (...args) => ['stud', ...args];
const cloth = (bone, rows, options) => ['panel', bone, rows, options];

const shapes = {
  scallop: [[-0.061, 0.015], [-0.046, 0.055], [-0.008, 0.068], [0.036, 0.056], [0.063, 0.018], [0.044, -0.038], [-0.006, -0.047], [-0.046, -0.034]],
  crag: [[-0.064, 0.042], [0.004, 0.069], [0.061, 0.037], [0.057, -0.031], [0.006, -0.052], [-0.064, -0.032]],
  vane: [[-0.068, -0.033], [-0.036, 0.051], [0.071, 0.077], [0.094, 0.050], [0.062, -0.005], [0.009, -0.046]],
  leaf: [[-0.041, -0.041], [-0.073, 0.035], [-0.035, 0.093], [0.073, 0.118], [0.049, 0.026], [0.025, -0.014]],
  shard: [[-0.057, 0.052], [-0.006, 0.085], [0.063, 0.042], [0.049, -0.038], [-0.013, -0.079], [-0.058, -0.025]],
  hinge: [[-0.042, 0.057], [0.033, 0.057], [0.051, 0.043], [0.051, -0.042], [0.031, -0.064], [-0.042, -0.047]],
  petal: [[-0.052, -0.029], [-0.070, 0.035], [-0.033, 0.057], [0.009, 0.032], [0.039, 0.061], [0.073, 0.041], [0.062, -0.019], [0.011, -0.052]],
  diamond: [[-0.055, 0.003], [-0.005, 0.069], [0.056, 0.011], [0.011, -0.054]],
};

const scale = (shape, sx, sy) => shape.map(([x, y]) => [x * sx, y * sy]);
const offset = ([x, y, z], dx, dy, dz) => [x + dx, y + dy, z + dz];

function etched(bone, centre, profile, sx = 1, sy = 1, front = 1) {
  return [
    plate(bone, centre, scale(shapes[profile], sx, sy), 'binding', 0.012, 0.004, 0.25, front),
    plate(bone, offset(centre, 0, 0, front * 0.011), scale(shapes[profile], sx * 0.9, sy * 0.86), 'edge', 0.008, 0.003, 0.23, front),
    plate(bone, offset(centre, 0, 0, front * 0.018), scale(shapes[profile], sx * 0.79, sy * 0.73), 'plate', 0.008, 0.003, 0.20, front),
  ];
}

function coil(bone, centre, rx, ry, material = 'edge', radius = 0.006) {
  const points = Array.from({ length: 13 }, (_, i) => {
    const a = i * Math.PI / 6;
    return offset(centre, Math.sin(a) * rx, Math.cos(a) * ry, -0.007 * Math.sin(a) ** 2);
  });
  return tube(bone, points, radius, material);
}

function rivet(bone, centre, size = 0.008) {
  return stud(bone, centre, [size, size, size * 0.62], 'edge');
}

export const outfittings = {
  'oath-03-sorcerer': {
    title: 'Storm · Copper Aerials',
    colors: [0x2c455e, 0xba875b, 0x2a3036, 0x34435d, 0x94d2ee],
    pieces: [
      ...etched(chest, [0, 0.05, 0.284], 'petal', 0.85, 0.7),
      tube(chest, [[-0.16, 0.084, 0.252], [-0.104, 0.145, 0.226], [-0.039, 0.137, 0.223], [0.028, 0.118, 0.245], [0.121, 0.150, 0.218], [0.176, 0.100, 0.207]], 0.005, 'edge'),
      tube(chest, [[-0.088, 0.14, -0.159], [-0.11, 0.231, -0.161], [-0.157, 0.294, -0.164]], 0.008, 'edge'),
      tube(chest, [[0.071, 0.14, -0.164], [0.077, 0.265, -0.189], [0.137, 0.318, -0.171]], 0.008, 'edge'),
      stud(chest, [-0.157, 0.294, -0.164], [0.013, 0.019, 0.013], 'inlay'),
      stud(chest, [0.137, 0.318, -0.171], [0.013, 0.019, 0.013], 'inlay'),
    ],
  },
  'oath-04-sorcerer': {
    title: 'Tidal · Reservoir Collar',
    colors: [0x879a9d, 0xba956a, 0x284451, 0x315363, 0x6cbcae],
    pieces: [
      ...etched(chest, [-0.118, 0.111, 0.155], 'scallop', 0.87, 0.80),
      ...etched(chest, [0.118, 0.111, 0.153], 'scallop', 0.87, 0.80),
      tube(chest, [[-0.118, 0.102, 0.184], [-0.071, 0.064, 0.167], [0, 0.05, 0.163], [0.071, 0.064, 0.167], [0.118, 0.102, 0.182]], 0.006, 'edge'),
      ...etched(waist, [0.075, 0.035, 0.284], 'diamond', 0.64, 0.61),
      stud(waist, [0.075, 0.038, 0.311], [0.015, 0.022, 0.007], 'inlay'),
    ],
  },
  'oath-05-sorcerer': {
    title: 'Fault · Quarry Guard',
    colors: [0x6e5e61, 0xb29265, 0x3a3331, 0x655049, 0xb995d0],
    pieces: [
      ...etched(waist, [-0.065, 0.035, 0.217], 'crag', 1.13, 0.85),
      ...etched(waist, [0.065, 0.035, 0.217], 'crag', -1.13, 0.85),
      ...etched(waist, [0, -0.040, 0.211], 'crag', 1.45, 0.96),
      ...etched(rightCuff, [-0.059, -0.058, 0.103], 'crag', 0.75, 0.98),
      stud(chest, [0.008, 0.098, 0.160], [0.021, 0.025, 0.011], 'inlay'),
    ],
  },
  'oath-06-ninja': {
    title: 'Reed · Woven Reedcase',
    colors: [0xaa8156, 0xcb9c67, 0x4e3730, 0x813e32, 0xdfba78],
    pieces: [
      cloth(chest, [[-0.123, 0.139, -0.139, 0.05], [-0.159, 0.032, -0.17, 0.064], [-0.187, -0.063, -0.177, 0.08], [-0.209, -0.174, -0.160, 0.065, 0.032]], { fold: 0.013, fringe: 0.004 }),
      tube(chest, [[0.052, -0.102, -0.179], [0.094, 0.065, -0.187], [0.151, 0.19, -0.172]], 0.017, 'plate'),
      tube(chest, [[0.085, -0.118, -0.174], [0.132, 0.035, -0.181], [0.189, 0.178, -0.156]], 0.012, 'edge'),
      tube(chest, [[-0.021, -0.002, 0.153], [0.06, 0.055, 0.153], [0.114, 0.120, 0.127]], 0.008, 'binding'),
      ...etched(chest, [0.088, 0.079, 0.152], 'diamond', 0.55, 0.66),
    ],
  },
  'oath-06-sorcerer': {
    title: 'Reed · Resonance Fork',
    colors: [0x9d734c, 0xd3b17b, 0x564031, 0x885b47, 0xe6b269],
    pieces: [
      tube(chest, [[-0.154, 0.204, -0.18], [-0.133, 0.089, -0.185], [-0.076, 0.028, -0.183], [0.043, 0.022, -0.187], [0.112, 0.091, -0.179], [0.149, 0.217, -0.15]], 0.018, 'binding'),
      tube(chest, [[-0.154, 0.204, -0.19], [-0.127, 0.087, -0.194], [-0.072, 0.027, -0.191], [0.043, 0.024, -0.197], [0.106, 0.091, -0.193], [0.149, 0.217, -0.160]], 0.009, 'edge'),
      ...etched(chest, [0.044, 0.072, 0.125], 'leaf', 0.70, 0.6),
      cloth(waist, [[0.068, 0.071, 0.157, 0.05], [0.087, -0.012, 0.159, 0.062], [0.093, -0.123, 0.156, 0.074], [0.130, -0.242, 0.137, 0.054, 0.028]], { fold: 0.014, fringe: 0.005 }),
    ],
  },
  'oath-07-sorcerer': {
    title: 'Graft · Seedkeeper Basket',
    colors: [0x71825a, 0xb09863, 0x443926, 0x7d794b, 0xe6ba6f],
    pieces: [
      tube(chest, [[-0.145, -0.093, -0.448], [-0.176, 0.029, -0.488], [-0.155, 0.123, -0.514], [0, 0.144, -0.514], [0.150, 0.127, -0.503], [0.17, 0.028, -0.482], [0.14, -0.090, -0.448]], 0.010, 'edge'),
      tube(chest, [[-0.155, 0.120, -0.508], [-0.174, 0.16, -0.516], [-0.157, 0.232, -0.487]], 0.008, 'binding'),
      tube(chest, [[0.044, 0.112, -0.52], [0.028, 0.18, -0.502], [0.061, 0.248, -0.478]], 0.008, 'binding'),
      ...etched(chest, [0.057, 0.069, 0.155], 'leaf', 0.72, 0.59),
      stud(chest, [-0.150, 0.230, -0.487], [0.018, 0.026, 0.016], 'plate'),
      stud(chest, [0.061, 0.246, -0.478], [0.019, 0.027, 0.016], 'plate'),
    ],
  },
  'oath-08-ninja': {
    title: 'Bitterglass · Field Filter',
    colors: [0x695753, 0xa58d64, 0x2e3d38, 0x3c4842, 0xb2d38b],
    pieces: [
      ...etched(chest, [0.105, 0.056, 0.144], 'scallop', 0.51, 0.57),
      coil(chest, [0.106, 0.056, 0.178], 0.033, 0.039),
      stud(chest, [0.106, 0.056, 0.181], [0.021, 0.028, 0.008], 'inlay'),
      tube(chest, [[0.106, 0.021, 0.177], [0.151, -0.033, 0.153], [0.179, -0.100, 0.074], [0.154, -0.131, -0.048], [0.106, -0.094, -0.19]], 0.011, 'binding'),
      ...etched(rightCuff, [-0.052, -0.062, 0.094], 'hinge', 0.61, 0.96),
    ],
  },
  'oath-08-sorcerer': {
    title: 'Bitterglass · Sealed Retorts',
    colors: [0x4b6558, 0xb29460, 0x372f2f, 0x463f40, 0xa9c674],
    pieces: [
      ...etched(left, [0.047, 0.030, 0.093], 'scallop', 0.94, 0.70),
      ...etched(right, [-0.048, 0.028, 0.088], 'scallop', -0.94, 0.70),
      tube(chest, [[-0.098, 0.092, 0.146], [-0.06, 0.039, 0.158], [0, 0.018, 0.161], [0.06, 0.039, 0.155], [0.098, 0.09, 0.14]], 0.007, 'edge'),
      coil(waist, [-0.092, 0.035, 0.163], 0.024, 0.042),
      coil(waist, [0.092, 0.035, 0.163], 0.024, 0.042),
      stud(waist, [-0.092, 0.035, 0.168], [0.016, 0.034, 0.011], 'inlay'),
      stud(waist, [0.092, 0.035, 0.168], [0.016, 0.034, 0.011], 'inlay'),
    ],
  },
  'oath-09-sorcerer': {
    title: 'Daybreak · Petalled Seal',
    colors: [0xd6cfaf, 0xc6a255, 0x625b4a, 0x9b948a, 0xffd38a],
    pieces: [
      ...etched(waist, [0, 0.059, 0.229], 'petal', 1.08, 0.90),
      stud(waist, [0.001, 0.062, 0.259], [0.015, 0.018, 0.009], 'inlay'),
      ...etched(left, [0.03, 0.039, 0.099], 'vane', 0.91, 0.77),
      ...etched(right, [-0.03, 0.039, 0.099], 'vane', -0.91, 0.77),
      tube(chest, [[-0.1, 0.097, 0.141], [-0.045, 0.055, 0.151], [0.052, 0.052, 0.147], [0.109, 0.096, 0.141]], 0.005, 'edge'),
    ],
  },
  'oath-10-ninja': {
    title: 'Tidal Observatory · Meteoritic Crescents',
    colors: [0x505776, 0x9893af, 0x282936, 0x3b3753, 0xba9eee],
    pieces: [
      ...etched(right, [-0.015, 0.062, 0.132], 'scallop', -1.1, 1.0),
      ...etched(left, [0.044, 0.050, 0.128], 'scallop', 0.80, 0.80),
      tube(right, [[-0.077, 0.059, 0.145], [-0.045, 0.126, 0.138], [-0.002, 0.142, 0.131], [0.052, 0.104, 0.146]], 0.006, 'edge'),
      ...etched(chest, [0.025, 0.054, 0.166], 'diamond', 0.85, 0.78),
      stud(chest, [0.025, 0.061, 0.202], [0.014, 0.018, 0.009], 'inlay'),
    ],
  },
  'oath-10-sorcerer': {
    title: 'Tidal Observatory · Astrolabe Clasp',
    colors: [0x515076, 0xa99dba, 0x303143, 0x3b385d, 0xbe9ce9],
    pieces: [
      ...etched(chest, [-0.028, 0.049, 0.180], 'scallop', 1.02, 0.90),
      coil(chest, [-0.028, 0.051, 0.216], 0.044, 0.046),
      stud(chest, [-0.028, 0.052, 0.221], [0.022, 0.026, 0.01], 'inlay'),
      tube(chest, [[-0.117, 0.060, -0.157], [-0.128, 0.175, -0.162], [-0.087, 0.248, -0.145], [0.027, 0.275, -0.135], [0.116, 0.219, -0.145], [0.138, 0.101, -0.157]], 0.008, 'edge'),
      stud(chest, [0.027, 0.275, -0.135], [0.014, 0.019, 0.012], 'inlay'),
    ],
  },
  'oath-11-ninja': {
    title: 'Missing Court · Bailiff Harness',
    colors: [0x55535d, 0xaab0b5, 0x272831, 0x343240, 0xc1bfd4],
    pieces: [
      ...etched(chest, [-0.073, 0.072, 0.148], 'hinge', 0.69, 0.73),
      tube(chest, [[-0.118, 0.128, 0.131], [-0.067, 0.074, 0.159], [-0.022, 0.029, 0.165], [0.038, -0.052, 0.151]], 0.007, 'binding'),
      ...etched(waist, [-0.107, -0.030, 0.153], 'hinge', 0.76, 1.12),
      rivet(waist, [-0.107, 0.008, 0.179]),
      cloth(chest, [[0.10, 0.119, -0.124, 0.095], [0.13, 0.018, -0.155, 0.11], [0.16, -0.103, -0.17, 0.10], [0.17, -0.187, -0.181, 0.068, 0.028]],
        { fold: 0.013 }),
    ],
  },
  'oath-11-sorcerer': {
    title: 'Missing Court · Silver Writ',
    colors: [0x53535d, 0xb2aeb0, 0x282832, 0x343341, 0xaab2dd],
    pieces: [
      ...etched(chest, [-0.047, 0.056, 0.126], 'hinge', 0.49, 0.53),
      ...etched(chest, [0.047, 0.056, 0.126], 'hinge', -0.49, 0.53),
      ...etched(chest, [-0.040, -0.010, 0.131], 'hinge', 0.42, 0.43),
      ...etched(chest, [0.040, -0.010, 0.131], 'hinge', -0.42, 0.43),
      ...etched(leftCuff, [0.045, -0.065, 0.121], 'hinge', 0.60, 0.86),
      ...etched(rightCuff, [-0.045, -0.065, 0.119], 'hinge', -0.60, 0.86),
    ],
  },
  'oath-12-ninja': {
    title: 'Sanguine · Oxide Harness',
    colors: [0x783840, 0x917263, 0x36242b, 0x583744, 0xcc6f74],
    pieces: [
      ...etched(chest, [0.006, 0.042, 0.149], 'shard', 0.73, 0.85),
      stud(chest, [0.004, 0.048, 0.181], [0.026, 0.036, 0.008], 'inlay'),
      tube(chest, [[-0.127, 0.111, 0.137], [-0.08, 0.080, 0.148], [-0.035, 0.054, 0.167]], 0.008, 'edge'),
      tube(chest, [[0.127, 0.111, 0.137], [0.08, 0.080, 0.148], [0.036, 0.054, 0.167]], 0.008, 'edge'),
      ...etched(waist, [-0.113, -0.016, 0.151], 'crag', 0.65, 0.74),
      ...etched(waist, [0.112, -0.019, 0.150], 'crag', -0.65, 0.74),
    ],
  },
  'oath-12-sorcerer': {
    title: 'Sanguine · Corded Vessels',
    colors: [0x863944, 0xb18878, 0x483035, 0x683c48, 0xe17883],
    pieces: [
      ...etched(left, [0.045, 0.027, 0.112], 'shard', 0.68, 0.91),
      ...etched(right, [-0.045, 0.027, 0.107], 'shard', -0.68, 0.91),
      tube(chest, [[-0.145, 0.091, 0.134], [-0.114, 0.024, 0.151], [-0.068, -0.032, 0.151], [-0.005, -0.069, 0.144], [0.072, -0.027, 0.150], [0.133, 0.065, 0.135]], 0.008, 'plate'),
      ...etched(chest, [0.017, 0.059, 0.135], 'diamond', 0.68, 0.66),
      stud(chest, [0.018, 0.062, 0.166], [0.010, 0.018, 0.006], 'inlay'),
    ],
  },
  'oath-13-sorcerer': {
    title: 'Folded Theatre · Hinged Enamel',
    colors: [0x79506d, 0xbaafb9, 0x332735, 0x513950, 0xd7a6cf],
    pieces: [
      ...etched(right, [-0.028, 0.063, 0.094], 'vane', -0.92, 0.8),
      ...etched(chest, [-0.041, 0.066, 0.153], 'shard', 0.61, 0.83),
      tube(chest, [[-0.104, 0.107, 0.143], [-0.053, 0.070, 0.178], [0.004, 0.026, 0.157], [0.072, 0.007, 0.144]], 0.004, 'edge'),
      ...etched(leftCuff, [0.052, -0.061, 0.102], 'hinge', 0.74, 0.85),
      rivet(leftCuff, [0.052, -0.036, 0.134]),
    ],
  },
  'oath-14-ninja': {
    title: 'Escapement · Flywheel Harness',
    colors: [0x4c7472, 0xb39052, 0x463b33, 0x397074, 0xdaac68],
    pieces: [
      ...etched(waist, [0.123, 0.033, 0.192], 'scallop', 1.02, 0.92),
      coil(waist, [0.123, 0.033, 0.226], 0.046, 0.040),
      tube(waist, [[0.123, 0.072, 0.227], [0.123, 0.033, 0.242], [0.123, -0.006, 0.228]], 0.005, 'edge'),
      ...etched(leftCuff, [0.066, -0.066, 0.083], 'hinge', 0.66, 0.85),
      ...etched('shinL', [0.007, -0.136, 0.077], 'vane', 0.52, 1.25),
      ...etched('shinR', [-0.007, -0.136, 0.077], 'vane', -0.52, 1.25),
    ],
  },
  'oath-14-sorcerer': {
    title: 'Escapement · Counterweight',
    colors: [0x4c7473, 0xb3905b, 0x343532, 0x3a5b61, 0xd7b479],
    pieces: [
      ...etched(chest, [0.067, 0.078, 0.159], 'hinge', 0.75, 0.88),
      coil(chest, [0.067, 0.079, 0.192], 0.024, 0.027),
      ...etched(chest, [0.009, 0.038, -0.178], 'leaf', 0.92, 1.38, -1),
      tube(chest, [[-0.091, 0.107, -0.148], [-0.043, 0.094, -0.171], [0.002, 0.047, -0.208], [0.016, -0.056, -0.218], [0.024, -0.107, -0.208]], 0.009, 'edge'),
      stud(chest, [0.024, -0.107, -0.211], [0.021, 0.031, 0.012], 'edge'),
    ],
  },
  'oath-15-ninja': {
    title: 'Impulse Foundry · Ceramic Actuators',
    colors: [0xb76f3a, 0xa08c78, 0x3b3736, 0x5a4740, 0xeaa65c],
    pieces: [
      ...etched(chest, [0.041, 0.038, 0.171], 'crag', 1.04, 0.84),
      ...etched(leftCuff, [0.058, -0.063, 0.092], 'hinge', 0.74, 0.99),
      ...etched(rightCuff, [-0.058, -0.063, 0.093], 'hinge', -0.74, 0.99),
      tube(leftCuff, [[0.039, -0.035, 0.118], [0.062, -0.063, 0.135], [0.084, -0.085, 0.127]], 0.007, 'inlay'),
      tube(rightCuff, [[-0.039, -0.035, 0.118], [-0.062, -0.063, 0.135], [-0.084, -0.085, 0.127]], 0.007, 'inlay'),
    ],
  },
  'oath-15-sorcerer': {
    title: 'Impulse Foundry · Shock Breaker',
    colors: [0xb56b3e, 0x99908a, 0x383736, 0x594940, 0xf0a76a],
    pieces: [
      ...etched(leftCuff, [0.068, -0.067, 0.129], 'crag', 1.05, 0.81),
      ...etched(rightCuff, [-0.068, -0.067, 0.129], 'crag', -1.05, 0.81),
      ...etched(chest, [-0.032, 0.062, 0.142], 'hinge', 0.66, 0.78),
      ...etched(chest, [-0.045, 0.139, -0.292], 'crag', 1.07, 1.29, -1),
      tube(chest, [[-0.103, 0.181, -0.315], [-0.066, 0.216, -0.321], [0.002, 0.173, -0.312]], 0.007, 'inlay'),
      rivet(chest, [-0.081, 0.061, -0.322]),
    ],
  },
};
