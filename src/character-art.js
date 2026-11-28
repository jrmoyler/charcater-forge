import {
  Box3, BufferGeometry, CatmullRomCurve3, Color, DataTexture, DoubleSide, ExtrudeGeometry,
  Float32BufferAttribute, LinearMipmapLinearFilter, Mesh, MeshPhysicalMaterial, NoColorSpace, RepeatWrapping, Shape,
  SphereGeometry, TubeGeometry, Vector2, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { outfittings } from './character-outfittings.js';

function outfit(art, pieces) {
  for (const [method, ...args] of pieces) art[method](...args);
}

const designs = {
  ...Object.fromEntries(Object.entries(outfittings).map(([id, design]) => [id, { ...design, build: (art) => outfit(art, design.pieces) }])),
  'oath-01-ninja': {
    title: 'Kiln · Fired Lamella',
    colors: [0xaf4b32, 0xd99159, 0x423031, 0x59221f, 0xffa254],
    build: kiln,
  },
  'oath-02-ninja': {
    title: 'Rime · Glacial Mantle',
    colors: [0xaecbda, 0xb3dcf6, 0x263a4f, 0x39556b, 0xa3ddff],
    build: rime,
  },
  'oath-01-sorcerer': {
    title: 'Kiln · Ash Vessel',
    colors: [0xa24c2e, 0xc98c52, 0x382b29, 0x713923, 0xf69849],
    build: ashVessel,
  },
  'oath-02-sorcerer': {
    title: 'Rime · Folio Seal',
    colors: [0x859cb1, 0xc7e2eb, 0x293240, 0x394957, 0x8dd5fa],
    build: folio,
  },
  'oath-03-ninja': {
    title: 'Storm · Relay Harness',
    colors: [0x8e5030, 0xce925d, 0x263b53, 0x26313f, 0x86c5fa],
    build: storm,
  },
  'oath-04-ninja': {
    title: 'Tidal · Nacre Scales',
    colors: [0x68989a, 0xd3d4b4, 0x1c4851, 0x224e51, 0x8de0cc],
    build: tidal,
  },
  'oath-05-ninja': {
    title: 'Fault · Shale Breaker',
    colors: [0x63576b, 0xbea285, 0x37343b, 0x594f54, 0xbda1e2],
    build: fault,
  },
  'oath-07-ninja': {
    title: 'Graft · Bark Mantle',
    colors: [0x64794b, 0xbaa85f, 0x3d3329, 0x566545, 0xc7cb81],
    build: graft,
  },
  'oath-09-ninja': {
    title: 'Daybreak · Folded Wing',
    colors: [0xd4c9aa, 0xd0a356, 0x57544c, 0x858078, 0xffda8b],
    build: daybreak,
  },
  'oath-13-ninja': {
    title: 'Folded Theatre · Mirror Case',
    colors: [0x79485d, 0xc6b6c8, 0x312836, 0x50334b, 0xdfbcee],
    build: theatre,
  },
};

export function characterArtTitle(id) {
  return designs[id]?.title;
}

// ---------------------------------------------------------------------------------
// Surface detail. The first finish pass used one 64 px noise bump for every material,
// so lacquer, leather, cloth and brass all read as the same smooth plastic. Each
// material now gets its own tiling micro-normal: hammered metal, grained leather,
// woven cloth and a fine fired glaze.
// ---------------------------------------------------------------------------------
const detailCache = new Map();
function hash(x, y, seed) {
  let h = Math.imul(x * 374761393 + y * 668265263 + seed * 2246822519, 3266489917) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function valueNoise(x, y, period, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), w = fy * fy * (3 - 2 * fy);
  const at = (i, j) => hash(((xi + i) % period + period) % period, ((yi + j) % period + period) % period, seed);
  return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - w) + (at(0, 1) * (1 - u) + at(1, 1) * u) * w;
}
function heightField(kind, size) {
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      let h = 0;
      if (kind === 'hammered') {
        // Worley-style dents: distance to jittered cell centres on a tiling grid.
        const cells = 9;
        let nearest = 9;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const cx = Math.floor(u * cells) + i, cy = Math.floor(v * cells) + j;
          const px = (cx + hash((cx + cells) % cells, (cy + cells) % cells, 7)) / cells;
          const py = (cy + hash((cx + cells) % cells, (cy + cells) % cells, 11)) / cells;
          nearest = Math.min(nearest, Math.hypot(u - px, v - py) * cells);
        }
        h = Math.min(1, nearest) ** 2 + 0.15 * valueNoise(u * 32, v * 32, 32, 3);
      } else if (kind === 'leather') {
        h = 0.6 * valueNoise(u * 24, v * 24, 24, 5) + 0.3 * valueNoise(u * 64, v * 64, 64, 9)
          + 0.25 * Math.abs(valueNoise(u * 12, v * 12, 12, 13) - 0.5);
      } else if (kind === 'weave') {
        const threads = 96;
        const a = Math.sin(u * threads * Math.PI * 2), b = Math.sin(v * threads * Math.PI * 2);
        const over = (Math.floor(u * threads) + Math.floor(v * threads)) % 2 ? a : b;
        h = 0.5 + 0.35 * Math.abs(over) + 0.15 * valueNoise(u * 96, v * 96, 96, 17);
      } else {
        h = 0.7 * valueNoise(u * 16, v * 16, 16, 19) + 0.3 * valueNoise(u * 48, v * 48, 48, 23);
      }
      height[y * size + x] = h;
    }
  }
  return height;
}
export function detailNormalMap(kind = 'glaze', size = 128, strength = 2.2) {
  const key = kind + size;
  if (detailCache.has(key)) return detailCache.get(key);
  const h = heightField(kind, size);
  const data = new Uint8Array(size * size * 4);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      data.set([(-dx / l * 0.5 + 0.5) * 255, (-dy / l * 0.5 + 0.5) * 255, (1 / l * 0.5 + 0.5) * 255, 255], (y * size + x) * 4);
    }
  }
  const map = new DataTexture(data, size, size);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.colorSpace = NoColorSpace;
  map.generateMipmaps = true;
  map.minFilter = LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  detailCache.set(key, map);
  return map;
}

function armorMaterials([plate, edge, binding, fabric, inlay]) {
  const coat = (name, color, kind, extras) => new MeshPhysicalMaterial({
    name, color, vertexColors: true, envMapIntensity: 1.1,
    normalMap: detailNormalMap(kind), normalScale: new Vector2(0.45, 0.45), ...extras,
  });
  const sheenTint = new Color(fabric).lerp(new Color(0xffffff), 0.12);
  return {
    // Fired, lacquered lamellae: a dielectric base under a thin clear coat.
    plate: coat('Forge · Finished plates', plate, 'glaze', { roughness: 0.5, metalness: 0.08, clearcoat: 0.45, clearcoatRoughness: 0.32 }),
    // Fittings are real metal: colour lives in the specular, roughness carries the hammering.
    edge: coat('Forge · Burnished fittings', edge, 'hammered', { roughness: 0.34, metalness: 0.86, normalScale: new Vector2(0.6, 0.6) }),
    binding: coat('Forge · Dark binding', binding, 'leather', { roughness: 0.66, metalness: 0, sheen: 0.25, sheenRoughness: 0.6, sheenColor: new Color(binding).lerp(new Color(0xffffff), 0.2) }),
    fabric: coat('Forge · Woven cloth', fabric, 'weave', { roughness: 0.86, metalness: 0, sheen: 0.55, sheenRoughness: 0.75, sheenColor: sheenTint, side: DoubleSide, normalScale: new Vector2(0.28, 0.28) }),
    inlay: coat('Forge · Sealed inlay', inlay, 'glaze', { roughness: 0.24, metalness: 0.1, clearcoat: 0.8, clearcoatRoughness: 0.12, emissive: inlay, emissiveIntensity: 0.16 }),
  };
}

const v = (coordinates) => new Vector3(...coordinates);

function rigParts(scene) {
  const names = ['spine2', 'hips', 'head', 'upperarmL', 'upperarmR', 'forearmL', 'forearmR', 'shinL', 'shinR'];
  return Object.fromEntries(names.map((name) => [name, scene.getObjectByName(name)]));
}

function wear(geometry, origin, scale) {
  const position = geometry.attributes.position;
  if (!geometry.attributes.uv) geometry.setAttribute('uv', new Float32BufferAttribute(new Float32Array(position.count * 2), 2));
  const uv = geometry.attributes.uv;
  const colors = new Float32Array(position.count * 3);
  const tone = new Color();
  const edge = geometry.userData.edgeWear;
  const cavity = geometry.userData.cavity;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const waviness = Math.sin(29 * x + 17 * z) * Math.cos(45 * y - 31 * z);
    const mottling = Math.cos(138 * x + 50 * y - 83 * z);
    // Worn bevels catch light; recessed faces and undersides hold grime.
    const worn = edge ? edge[i] * (0.65 + 0.35 * Math.max(0, mottling)) : 0;
    const grime = cavity ? cavity[i] : 0;
    const brightness = (0.86 + waviness * 0.07 + mottling * 0.03) * (1 + 0.22 * worn) * (1 - 0.28 * grime);
    tone.setRGB(brightness, brightness * 0.985, brightness * 0.975);
    tone.toArray(colors, i * 3);
    uv.setXY(i, (x - origin.x + 0.38 * z) / scale * 7, (y - origin.y + 0.25 * z) / scale * 7);
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
}

function author(scene, bones, colors) {
  scene.updateMatrixWorld(true);
  const locations = Object.fromEntries(Object.entries(bones).map(([key, bone]) => [
    key, scene.worldToLocal(bone.getWorldPosition(new Vector3())),
  ]));
  const scale = (locations.head.y - locations.hips.y) / 0.58;
  const bins = new Map();
  const materials = armorMaterials(colors);
  function place(bone, offset) {
    return locations[bone].clone().addScaledVector(v(offset), scale);
  }
  function add(bone, geometry, material, sway = null) {
    wear(geometry, locations[bone], scale);
    const local = bones[bone].matrixWorld.clone().invert().multiply(scene.matrixWorld);
    geometry.applyMatrix4(local);
    const key = bone + '/' + material + (sway ? '/' + sway : '');
    if (!bins.has(key)) bins.set(key, { bone, material, sway, geometries: [] });
    bins.get(key).geometries.push(geometry);
  }
  function plate(bone, centre, profile, material, thickness = 0.014, bevel = 0.004, bend = 0.32, side = 1) {
    const shape = new Shape();
    shape.moveTo(profile[0][0] * scale, profile[0][1] * scale);
    for (const [x, y] of profile.slice(1)) shape.lineTo(x * scale, y * scale);
    shape.closePath();
    const geometry = new ExtrudeGeometry(shape, {
      depth: thickness * scale, bevelEnabled: true, bevelSize: scale * bevel * 1.25,
      bevelThickness: scale * bevel * 1.1, bevelSegments: 4, steps: 1, curveSegments: 6,
    });
    const positions = geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
      positions.setZ(i, side * (z - bend * (Math.abs(x) + 0.22 * Math.abs(y)) ** 2 / (0.06 * scale)));
    }
    if (side < 0) {
      // Reflection reverses face winding. Swap triangle vertices before rebuilding normals.
      const uv = geometry.attributes.uv;
      for (let i = 0; i < positions.count; i += 3) {
        const u = uv.getX(i + 1), v = uv.getY(i + 1);
        const x = positions.getX(i + 1), y = positions.getY(i + 1), z = positions.getZ(i + 1);
        positions.setXYZ(i + 1, positions.getX(i + 2), positions.getY(i + 2), positions.getZ(i + 2));
        positions.setXYZ(i + 2, x, y, z);
        uv.setXY(i + 1, uv.getX(i + 2), uv.getY(i + 2));
        uv.setXY(i + 2, u, v);
      }
    }
    geometry.computeVertexNormals();
    // Bevel and side faces (normals away from the plate axis) wear bright; the back darkens.
    const normals = geometry.attributes.normal;
    geometry.userData.edgeWear = new Float32Array(normals.count);
    geometry.userData.cavity = new Float32Array(normals.count);
    for (let i = 0; i < normals.count; i++) {
      const facing = normals.getZ(i) * side;
      geometry.userData.edgeWear[i] = Math.max(0, 1 - Math.abs(facing) * 1.15);
      geometry.userData.cavity[i] = Math.max(0, -facing);
    }
    geometry.translate(...place(bone, centre));
    add(bone, geometry, material);
  }
  function tube(bone, route, radius, material) {
    const points = route.map((point) => place(bone, point));
    // Fine lacing stays round. Anything thicker is a strap: a flat band with rounded
    // edges and real thickness, laid on the body, instead of a drawn line.
    if (radius < 0.0035 || points.length < 2) {
      const path = new CatmullRomCurve3(points);
      add(bone, new TubeGeometry(path, Math.max(8, route.length * 4), radius * scale, 8, false).toNonIndexed(), material);
      return;
    }
    add(bone, strap(points, locations[bone], radius * 3.1 * scale, radius * 1.15 * scale), material);
  }
  function strap(points, centre, width, thickness) {
    const path = new CatmullRomCurve3(points);
    const segments = Math.max(10, points.length * 6);
    const profile = [];
    const corners = 3;
    // Rounded-rectangle cross-section: u across the band, v through its thickness.
    for (const [cx, cy, start] of [[0.5, 0.5, 0], [-0.5, 0.5, 0.5], [-0.5, -0.5, 1], [0.5, -0.5, 1.5]]) {
      for (let k = 0; k <= corners; k++) {
        const a = (start + k / corners * 0.5) * Math.PI;
        const r = thickness * 0.45;
        profile.push([cx * (width - 2 * r) + Math.cos(a) * r, cy * (thickness - 2 * r) + Math.sin(a) * r, Math.abs(Math.cos(a))]);
      }
    }
    const ring = profile.length;
    const positions = [], uvs = [], faces = [];
    const edge = [];
    const tangent = new Vector3(), out = new Vector3(), across = new Vector3(), point = new Vector3();
    let travelled = 0;
    let previous = null;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      path.getPointAt(t, point);
      path.getTangentAt(t, tangent);
      if (previous) travelled += previous.distanceTo(point);
      previous = point.clone();
      // Lay the band flat against the body: its face points away from the bone.
      out.copy(point).sub(centre);
      out.addScaledVector(tangent, -out.dot(tangent));
      if (out.lengthSq() < 1e-10) out.set(0, 0, 1);
      out.normalize();
      across.crossVectors(tangent, out).normalize();
      for (const [u, v, rim] of profile) {
        positions.push(point.x + across.x * u + out.x * (v + thickness * 0.5), point.y + across.y * u + out.y * (v + thickness * 0.5), point.z + across.z * u + out.z * (v + thickness * 0.5));
        uvs.push(u / width, travelled / width);
        edge.push(rim);
      }
      if (i) {
        for (let k = 0; k < ring; k++) {
          const a = (i - 1) * ring + k, b = (i - 1) * ring + (k + 1) % ring, c = i * ring + k, d = i * ring + (k + 1) % ring;
          faces.push(a, c, b, b, c, d);
        }
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
    geometry.setIndex(faces);
    geometry.computeVertexNormals();
    const flat = geometry.toNonIndexed();
    const index = faces;
    flat.userData.edgeWear = Float32Array.from(index, (vertex) => edge[vertex]);
    geometry.dispose();
    return flat;
  }
  function stud(bone, centre, radii, material) {
    const geometry = new SphereGeometry(1, 9, 7).toNonIndexed();
    geometry.scale(...radii.map((radius) => radius * scale));
    geometry.translate(...place(bone, centre));
    add(bone, geometry, material);
  }
  function panel(bone, rows, { fold = 0.012, fringe = 0, lining = 'fabric' } = {}) {
    const positions = [], texcoords = [], faces = [];
    const widthSteps = 16;
    const get = (row, step) => row * (widthSteps + 1) + step;
    rows.forEach(([x, y, z, width, sweep = 0], row) => {
      for (let j = 0; j <= widthSteps; j++) {
        const u = j / widthSteps, across = u * 2 - 1;
        const drape = Math.cos(u * Math.PI * 6 + row * 0.45) * Math.sin(Math.PI * (u * 0.84 + 0.08));
        const taper = 0.35 + 0.65 * row / (rows.length - 1);
        const point = place(bone, [
          x + across * width / 2,
          y + across * sweep + (row === rows.length - 1 ? Math.sin(u * 31) * fringe : 0),
          z + (drape * fold * taper) + across * across * fold,
        ]);
        positions.push(...point);
        texcoords.push(u, row / (rows.length - 1));
        if (row && j) faces.push(get(row - 1, j - 1), get(row, j - 1), get(row, j), get(row - 1, j - 1), get(row, j), get(row - 1, j));
      }
    });
    const geometry = solidify(positions, texcoords, faces, rows.length, widthSteps + 1, 0.006 * scale);
    const back = rows.reduce((sum, row) => sum + row[2], 0) < 0;
    add(bone, geometry, lining, back ? 'back' : 'front');
  }
  // Give a cloth sheet real thickness: a back layer plus side walls, with a heavier hem.
  function solidify(positions, texcoords, faces, rowCount, columns, thickness) {
    const sheet = new BufferGeometry();
    sheet.setAttribute('position', new Float32BufferAttribute(positions, 3));
    sheet.setIndex(faces);
    sheet.computeVertexNormals();
    const normal = sheet.attributes.normal;
    const count = positions.length / 3;
    const all = positions.slice(), uv = texcoords.slice(), index = faces.slice();
    const edgeWear = new Array(count).fill(0);
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / columns);
      const hem = row === rowCount - 1 ? 1.8 : 1;
      all.push(positions[i * 3] - normal.getX(i) * thickness * hem, positions[i * 3 + 1] - normal.getY(i) * thickness * hem, positions[i * 3 + 2] - normal.getZ(i) * thickness * hem);
      uv.push(texcoords[i * 2], texcoords[i * 2 + 1]);
      edgeWear.push(0);
    }
    for (let f = 0; f < faces.length; f += 3) index.push(faces[f] + count, faces[f + 2] + count, faces[f + 1] + count);
    const border = [];
    for (let j = 0; j < columns; j++) border.push(j);
    for (let r = 1; r < rowCount; r++) border.push(r * columns + columns - 1);
    for (let j = columns - 2; j >= 0; j--) border.push((rowCount - 1) * columns + j);
    for (let r = rowCount - 2; r > 0; r--) border.push(r * columns);
    for (let k = 0; k < border.length; k++) {
      const a = border[k], b = border[(k + 1) % border.length];
      index.push(a, b, a + count, b, b + count, a + count);
      edgeWear[a] = edgeWear[b] = 0.8;
    }
    sheet.dispose();
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(all, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    const flat = geometry.toNonIndexed();
    flat.userData.edgeWear = Float32Array.from(index, (vertex) => edgeWear[vertex] ?? 0);
    geometry.dispose();
    return flat;
  }
  function hood(bone, rings, material, facets = 32) {
    const positions = [], texcoords = [], faces = [];
    const get = (row, step) => row * (facets + 1) + step;
    rings.forEach(([height, width, depth, center, rise, seam = 0], row) => {
      for (let j = 0; j <= facets; j++) {
        const u = j / facets, angle = (u - 0.5) * Math.PI * 2;
        const forward = Math.cos(angle);
        const pleat = 1 + seam * Math.cos(angle * 8);
        positions.push(...place(bone, [
          Math.sin(angle) * width * pleat, height + Math.max(0, forward) ** 4 * rise,
          center + forward * depth * pleat,
        ]));
        texcoords.push(u, row / (rings.length - 1));
        if (row && j) faces.push(get(row - 1, j - 1), get(row - 1, j), get(row, j), get(row - 1, j - 1), get(row, j), get(row, j - 1));
      }
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(texcoords, 2));
    geometry.setIndex(faces);
    geometry.computeVertexNormals();
    add(bone, geometry.toNonIndexed(), material);
    geometry.dispose();
  }
  function finish(title) {
    for (const { bone, material, sway, geometries } of bins.values()) {
      for (const g of geometries) {
        for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
        g.userData = {};
      }
      const geometry = mergeGeometries(geometries);
      const mesh = new Mesh(geometry, materials[material]);
      mesh.name = title + ' / ' + bone + ' / ' + material + (sway ? ' / ' + sway : '');
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (sway) {
        // Hang cloth from its top edge so the fighter's secondary-motion springs swing it.
        const box = new Box3().setFromBufferAttribute(geometry.attributes.position);
        const pivot = new Vector3((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2);
        geometry.translate(-pivot.x, -pivot.y, -pivot.z);
        mesh.position.copy(pivot);
        mesh.userData.forgeSway = sway;
      }
      bones[bone].add(mesh);
      for (const source of geometries) source.dispose();
    }
    const usedMaterials = new Set([...bins.values()].map(({ material }) => material));
    for (const [key, material] of Object.entries(materials)) {
      if (!usedMaterials.has(key)) material.dispose();
    }
  }
  return { plate, tube, stud, panel, hood, finish };
}

/** Add an identity-specific equipment pass in the source rig's bind pose. */
export function applyCharacterArt(scene, id) {
  const design = designs[id];
  if (!design || scene.userData.forgeCharacterArt) return false;
  const bones = rigParts(scene);
  if (Object.values(bones).some((bone) => !bone?.isBone)) return false;
  const kit = author(scene, bones, design.colors);
  design.build(kit);
  kit.finish(design.title);
  scene.userData.forgeCharacterArt = design.title;
  return true;
}

const bevelStrip = [
  [-0.095, 0.019], [0.073, 0.023], [0.097, 0.010], [0.082, -0.014],
  [-0.071, -0.023], [-0.095, -0.008],
];
const tapered = [
  [-0.042, 0.11], [0.027, 0.107], [0.049, 0.072], [0.033, -0.055],
  [0.005, -0.108], [-0.025, -0.072], [-0.047, 0.042],
];
const iris = [[-0.026, 0.005], [-0.015, 0.029], [0.010, 0.033], [0.025, 0.012], [0.020, -0.019], [-0.004, -0.032], [-0.024, -0.017]];

function scaled(profile, sx, sy = sx) {
  return profile.map(([x, y]) => [x * sx, y * sy]);
}

function medallion(art, bone, x, y, z, outline = iris) {
  art.plate(bone, [x, y, z], outline, 'binding', 0.018);
  art.plate(bone, [x, y, z + 0.018], scaled(outline, 0.83), 'edge', 0.008, 0.002);
  art.plate(bone, [x, y, z + 0.027], scaled(outline, 0.48), 'inlay', 0.006, 0.002);
}

function kilnMask(art) {
  const bone = 'head';
  art.hood(bone, [
    [0.089, 0.124, 0.156, -0.020, 0.056, 0.022],
    [0.123, 0.145, 0.176, -0.022, 0.044, 0.025],
    [0.166, 0.155, 0.173, -0.031, 0.028, 0.021],
    [0.193, 0.145, 0.161, -0.033, 0.022, 0.020],
    [0.212, 0.120, 0.149, -0.022, 0.013, 0.016],
    [0.237, 0.074, 0.100, -0.014, 0.006],
    [0.250, 0.018, 0.022, -0.015, 0],
    [0.251, 0.001, 0.001, -0.015, 0],
  ], 'binding', 24);
  const crest = [[-0.041, -0.021], [-0.032, 0.006], [-0.013, 0.028], [0.013, 0.028], [0.032, 0.006], [0.041, -0.021], [0, -0.027]];
  art.plate(bone, [0, 0.182, 0.143], crest, 'edge', 0.009, 0.003, 0.33);
  art.plate(bone, [0, 0.183, 0.152], scaled(crest, 0.78, 0.75), 'plate', 0.009, 0.002, 0.30);
  const visor = [[-0.103, 0.014], [-0.078, 0.028], [-0.041, 0.020], [0, 0.038], [0.041, 0.020], [0.078, 0.028], [0.103, 0.014],
    [0.086, -0.021], [0.057, -0.046], [0.028, -0.056], [-0.028, -0.056], [-0.057, -0.046], [-0.086, -0.021]];
  art.plate(bone, [0, 0.060, 0.127], visor, 'binding', 0.013, 0.004, 0.56);
  const jaw = [[-0.089, 0.013], [-0.047, 0.007], [0, 0.022], [0.047, 0.007], [0.089, 0.013], [0.067, -0.020], [0.028, -0.040], [-0.028, -0.04], [-0.067, -0.020]];
  art.plate(bone, [0, 0.054, 0.137], jaw, 'plate', 0.007, 0.003, 0.55);
  for (const side of [-1, 1]) {
    art.tube(bone, [[side * 0.046, 0.235, 0.056], [side * 0.056, 0.239, -0.018],
      [side * 0.075, 0.227, -0.086], [side * 0.092, 0.200, -0.148],
      [side * 0.083, 0.154, -0.177], [side * 0.074, 0.113, -0.171]], 0.0026, 'fabric');
    for (let i = 0; i < 3; i++) {
      const x = side * (0.021 + i * 0.015), y = 0.044 + i * 0.005, z = 0.148 - i * 0.006;
      art.tube(bone, [[x, y - 0.012, z], [x + side * 0.005, y + 0.001, z + 0.001]], 0.0027, 'binding');
    }
    art.tube(bone, [[side * 0.031, 0.162, 0.144], [side * 0.066, 0.158, 0.130],
      [side * 0.108, 0.135, 0.070], [side * 0.125, 0.122, -0.02]], 0.0042, 'edge');
    art.tube(bone, [[side * 0.081, 0.082, 0.081], [side * 0.092, 0.067, 0.037],
      [side * 0.096, 0.072, -0.021], [side * 0.097, 0.097, -0.066]], 0.0075, 'binding');
  }
}

function rimeHood(art) {
  const bone = 'head';
  art.hood(bone, [
    [0.012, 0.101, 0.123, -0.035, 0.114, 0.034],
    [0.082, 0.127, 0.149, -0.025, 0.069, 0.038],
    [0.139, 0.118, 0.152, -0.022, 0.044, 0.036],
    [0.187, 0.103, 0.139, -0.018, 0.026, 0.035],
    [0.23, 0.083, 0.112, -0.025, 0.008, 0.024],
    [0.256, 0.046, 0.077, -0.037, 0.003],
    [0.268, 0.011, 0.021, -0.044, 0],
    [0.269, 0.001, 0.001, -0.045, 0],
  ], 'fabric');
  art.tube(bone, [[0, 0.160, 0.133], [0, 0.208, 0.132], [0, 0.239, 0.091],
    [0, 0.263, 0.035], [0, 0.271, -0.044], [0, 0.261, -0.110],
    [0, 0.233, -0.140], [0, 0.156, -0.179], [0, 0.081, -0.181]], 0.0036, 'plate');
  const mask = [[-0.091, 0.027], [-0.058, 0.011], [-0.032, 0.008], [-0.009, 0.029], [0.012, 0.029], [0.041, 0.006], [0.066, 0.011], [0.093, 0.032],
    [0.081, -0.013], [0.023, -0.050], [-0.026, -0.052], [-0.073, -0.024]];
  art.plate(bone, [0, 0.057, 0.133], mask, 'binding', 0.011, 0.004, 0.48);
  for (const side of [-1, 1]) {
    const jaw = [[-0.01, 0.007], [0.031, 0.014], [0.08, 0.03], [0.068, -0.011], [0.033, -0.039], [0.007, -0.042]];
    art.plate(bone, [0, 0.052, 0.143], scaled(jaw, side, 1), 'plate', 0.006, 0.003, 0.47);
    art.tube(bone, [[side * 0.013, 0.152, 0.124], [side * 0.065, 0.147, 0.102],
      [side * 0.098, 0.114, 0.056], [side * 0.110, 0.060, 0.011], [side * 0.103, 0.02, -0.043]], 0.004, 'edge');
    art.tube(bone, [[side * 0.068, 0.068, 0.104], [side * 0.084, 0.059, 0.062],
      [side * 0.101, 0.057, 0.015]], 0.006, 'binding');
  }
}

function kiln(art) {
  kilnMask(art);
  const chest = 'spine2';
  // Each slat is bevelled and mounted separately over the existing firecloth.
  for (let i = 0; i < 4; i++) {
    const y = 0.078 - i * 0.043;
    const width = 1.13 - i * 0.09;
    const z = 0.153 + Math.sin(i * 0.7) * 0.008;
    art.plate(chest, [-0.025 + i * 0.006, y, z], scaled(bevelStrip, width, 0.98), 'binding', 0.018, 0.003, 0.18);
    art.plate(chest, [-0.025 + i * 0.006, y + 0.003, z + 0.016], scaled(bevelStrip, width * 0.94, 0.73), 'plate', 0.011, 0.003, 0.17);
    for (const side of [-1, 1]) {
      art.stud(chest, [-0.025 + i * 0.006 + side * 0.062 * width, y + 0.004, z + 0.023], [0.009, 0.009, 0.008], 'edge');
    }
  }
  medallion(art, chest, 0.102, 0.098, 0.147);
  const slab = [[-0.058, 0.072], [0.02, 0.094], [0.076, 0.065], [0.097, -0.005], [0.07, -0.044], [-0.037, -0.040], [-0.063, 0.007]];
  for (let i = 2; i >= 0; i--) {
    const x = -0.022 + i * 0.027, y = 0.071 - i * 0.044, z = 0.101 - i * 0.008;
    art.plate('upperarmL', [x, y, z], scaled(slab, 1 - i * 0.1), 'edge', 0.011, 0.004, 0.64);
    art.plate('upperarmL', [x, y + 0.005, z + 0.009], scaled(slab, 0.91 - i * 0.1, 0.83 - i * 0.1), 'plate', 0.013, 0.006, 0.59);
  }
  art.panel(chest, [
    [0.097, 0.177, -0.153, 0.19, -0.04], [0.088, 0.108, -0.189, 0.30, -0.035],
    [0.061, 0.026, -0.198, 0.36, -0.026], [0.018, -0.071, -0.191, 0.41, -0.03],
    [-0.039, -0.175, -0.203, 0.37, -0.034], [-0.093, -0.263, -0.212, 0.30, -0.045],
  ], { fold: 0.022, fringe: 0.004 });
  art.tube(chest, [[0.091, 0.092, 0.150], [0.129, 0.147, 0.096], [0.141, 0.163, 0.016],
    [0.127, 0.171, -0.083], [0.115, 0.155, -0.156]], 0.015, 'binding');
  art.tube(chest, [[0.192, 0.142, -0.156], [0.249, 0.08, -0.171], [0.246, 0.008, -0.194], [0.228, -0.096, -0.189], [0.146, -0.208, -0.208], [0.054, -0.31, -0.216]], 0.006, 'edge');
  for (const [side, bone] of [[1, 'shinL'], [-1, 'shinR']]) {
    art.plate(bone, [side * 0.008, -0.141, 0.072], tapered, 'binding', 0.016, 0.004, 0.48);
    art.plate(bone, [side * 0.008, -0.142, 0.086], scaled(tapered, 0.83), 'plate', 0.01, 0.004, 0.51);
    art.stud(bone, [side * 0.008, -0.092, 0.096], [0.010, 0.010, 0.007], 'edge');
  }
}

function rime(art) {
  rimeHood(art);
  const chest = 'spine2';
  const shard = [[-0.090, 0.024], [-0.038, 0.073], [0.054, 0.078], [0.116, 0.026], [0.076, -0.028], [-0.048, -0.039]];
  const shoulder = 'upperarmR';
  const flare = (profile) => profile.map(([x, y]) => [-x, y]);
  for (let i = 2; i >= 0; i--) {
    const x = 0.007 - i * 0.036, y = 0.052 - i * 0.043, z = 0.093 - i * 0.005;
    art.plate(shoulder, [x, y, z], scaled(flare(shard), 1 - i * 0.07), 'binding', 0.020, 0.005, 0.40);
    art.plate(shoulder, [x, y + 0.004, z + 0.018], scaled(flare(shard), 0.88 - i * 0.07), 'plate', 0.010, 0.003, 0.37);
    art.tube(shoulder, [[x + 0.052, y + 0.026, z + 0.017], [x + 0.010, y + 0.053, z + 0.028], [x - 0.035, y + 0.053, z + 0.023]], 0.0034, 'edge');
  }
  const breast = [[-0.105, 0.048], [-0.041, 0.086], [0.055, 0.050], [0.126, 0.017], [0.078, -0.030], [0.013, -0.036], [-0.078, -0.011]];
  for (let i = 0; i < 3; i++) {
    const y = 0.059 - i * 0.040;
    art.plate(chest, [0.013, y, 0.148], scaled(breast, 1 - i * 0.12, 0.55), 'binding', 0.015, 0.003, 0.19);
    art.plate(chest, [0.014, y + 0.003, 0.163], scaled(breast, 0.92 - i * 0.12, 0.48), 'plate', 0.008, 0.003, 0.18);
  }
  medallion(art, chest, -0.097, 0.105, 0.129);
  art.tube(chest, [[-0.042, 0.153, 0.118], [-0.099, 0.165, 0.069], [-0.112, 0.161, -0.022],
    [-0.087, 0.173, -0.096], [-0.044, 0.179, -0.140]], 0.013, 'binding');
  art.panel(chest, [[-0.03, 0.184, -0.133, 0.112], [-0.08, 0.141, -0.168, 0.14, 0.016],
    [-0.098, 0.06, -0.166, 0.142], [-0.139, -0.055, -0.17, 0.135, 0.026],
    [-0.152, -0.162, -0.177, 0.104, 0.038], [-0.175, -0.254, -0.18, 0.065, 0.052]], { fold: 0.016, fringe: 0.004 });
  art.panel(chest, [[-0.01, 0.175, -0.156, 0.093], [0.02, 0.103, -0.196, 0.102, -0.008],
    [0.044, 0.009, -0.202, 0.11], [0.072, -0.102, -0.207, 0.075], [0.10, -0.185, -0.208, 0.045, -0.025]],
  { fold: 0.012 });
  for (const [side, bone] of [[1, 'shinL'], [-1, 'shinR']]) {
    const centre = [side * 0.006, -0.129, 0.059];
    art.plate(bone, centre, scaled(tapered, 0.86, 1.03), 'binding', 0.014, 0.004, 0.41);
    art.plate(bone, [centre[0], centre[1], centre[2] + 0.014], scaled(tapered, 0.66, 0.89), 'plate', 0.010, 0.004, 0.42);
    art.tube(bone, [[centre[0] + side * 0.01, -0.048, 0.083], [centre[0] + side * 0.008, -0.119, 0.090], [centre[0], -0.195, 0.080]], 0.0035, 'edge');
  }
}

function ashVessel(art) {
  // Replace the kiln's smooth back face visually with a vent frame and recessed slats.
  const bone = 'spine2';
  const frame = [[-0.086, 0.19], [0.081, 0.19], [0.1, 0.16], [0.103, -0.165], [0.077, -0.197], [-0.09, -0.197], [-0.104, -0.159], [-0.105, 0.166]];
  art.plate(bone, [0.014, 0.24, -0.425], frame, 'binding', 0.010, 0.007, 0, -1);
  for (let i = 0; i < 6; i++) {
    const y = 0.382 - i * 0.052;
    art.plate(bone, [0.014, y, -0.44], scaled(bevelStrip, 0.81, 0.62), 'plate', 0.014, 0.004, 0, -1);
    art.stud(bone, [-0.05, y, -0.456], [0.008, 0.008, 0.005], 'edge');
    art.stud(bone, [0.077, y, -0.456], [0.008, 0.008, 0.005], 'edge');
  }
  for (const x of [-0.081, 0.109]) {
    art.tube(bone, [[x, 0.089, -0.43], [x, 0.222, -0.45], [x, 0.375, -0.45], [x * 0.94, 0.419, -0.429]], 0.010, 'edge');
  }
  medallion(art, bone, 0.023, 0.028, 0.235);
}

function folio(art) {
  const bone = 'hips';
  const leaf = [[-0.043, 0.073], [0.035, 0.083], [0.062, 0.05], [0.058, -0.072], [0, -0.098], [-0.045, -0.067]];
  for (let i = 0; i < 3; i++) {
    const x = 0.087 + i * 0.02, y = 0.023 + i * 0.020, z = 0.13 + i * 0.016;
    art.plate(bone, [x, y, z], leaf, 'binding', 0.019, 0.004, 0.13);
    art.plate(bone, [x, y, z + 0.017], scaled(leaf, 0.86, 0.90), 'plate', 0.012, 0.003, 0.13);
    art.tube(bone, [[x - 0.030, y + 0.034, z + 0.034], [x, y + 0.064, z + 0.037], [x + 0.035, y + 0.042, z + 0.034]], 0.0032, 'edge');
  }
  medallion(art, bone, 0.124, 0.062, 0.196, [[-0.027, 0], [0, 0.036], [0.027, 0], [0, -0.036]]);
}

function storm(art) {
  const bone = 'spine2';
  const hook = [[-0.096, -0.048], [-0.045, 0.041], [0.057, 0.083], [0.103, 0.067], [0.061, 0.039], [-0.007, 0.005], [-0.037, -0.044]];
  art.plate(bone, [0.044, 0.04, 0.117], hook, 'binding', 0.014);
  art.plate(bone, [0.044, 0.043, 0.127], scaled(hook, 0.91), 'plate', 0.012, 0.003);
  art.tube(bone, [[-0.034, -0.006, 0.138], [0.016, 0.068, 0.144], [0.095, 0.105, 0.123], [0.140, 0.121, 0.103]], 0.006, 'edge');
  for (const sign of [-1, 1]) {
    const x = sign * 0.043;
    art.tube(bone, [[x * 1.4, -0.066, -0.178], [x * 1.9, 0.025, -0.19], [x * 1.34, 0.12, -0.168], [x * 0.82, 0.235, -0.144]], 0.007, 'edge');
    art.stud(bone, [x * 0.82, 0.235, -0.144], [0.013, 0.014, 0.013], 'inlay');
  }
}

function tidal(art) {
  const shell = [[-0.059, 0.021], [-0.030, 0.063], [0.023, 0.076], [0.077, 0.055], [0.095, 0.019], [0.046, -0.033], [-0.009, -0.047], [-0.050, -0.027]];
  for (let i = 3; i >= 0; i--) {
    const x = -0.004 + i * 0.017, y = 0.060 - i * 0.032, z = 0.100 - i * 0.003;
    art.plate('upperarmL', [x, y, z], scaled(shell, 0.97 - i * 0.10), 'plate', 0.018, 0.005, 0.41);
    art.tube('upperarmL', [[x + 0.055, y + 0.018, z + 0.016], [x + 0.023, y + 0.042, z + 0.023], [x - 0.022, y + 0.034, z + 0.020]], 0.004, 'edge');
  }
  medallion(art, 'spine2', 0.071, 0.061, 0.126);
}

function fault(art) {
  const shale = [[-0.092, 0.054], [-0.024, 0.097], [0.05, 0.073], [0.093, 0.023], [0.084, -0.036], [0.005, -0.056], [-0.074, -0.023]];
  for (const [sign, bone] of [[1, 'upperarmL'], [-1, 'upperarmR']]) {
    for (let i = 1; i >= 0; i--) {
      const x = sign * (0.03 + i * 0.04), y = 0.043 - i * 0.06;
      const outline = scaled(shale, sign * (0.87 - i * 0.11), 1 - i * 0.18);
      art.plate(bone, [x, y, 0.096], outline, 'binding', 0.022, 0.006, 0.34);
      art.plate(bone, [x, y + 0.006, 0.115], scaled(outline, 0.86), 'plate', 0.015, 0.006, 0.33);
      art.stud(bone, [x - sign * 0.031, y + 0.036, 0.124], [0.01, 0.014, 0.009], 'edge');
    }
  }
  medallion(art, 'spine2', 0, 0.071, 0.176);
}

function graft(art) {
  const leaf = [[-0.034, 0.034], [-0.007, 0.074], [0.064, 0.099], [0.097, 0.125], [0.089, 0.058], [0.051, 0.009], [-0.017, -0.037]];
  for (let i = 0; i < 4; i++) {
    const x = 0.011 + i * 0.012, y = 0.073 - i * 0.035, z = 0.092 + i * 0.015;
    art.plate('upperarmL', [x, y, z], scaled(leaf, 1.0 - i * 0.10), i % 2 ? 'plate' : 'fabric', 0.014, 0.009, 0.54);
    art.tube('upperarmL', [[x, y, z + 0.011], [x + 0.041, y + 0.043, z + 0.019], [x + 0.069, y + 0.073, z + 0.012]], 0.004, 'edge');
  }
  art.panel('hips', [[0.062, 0.081, 0.157, 0.086], [0.086, 0.012, 0.16, 0.105], [0.124, -0.087, 0.139, 0.126], [0.148, -0.16, 0.141, 0.092, -0.021]], { fold: 0.012, fringe: 0.005 });
  medallion(art, 'hips', 0.064, 0.070, 0.163);
}

function daybreak(art) {
  const feather = [[-0.069, 0.018], [-0.008, 0.060], [0.104, 0.107], [0.157, 0.121], [0.091, 0.043], [0.050, -0.001], [-0.036, -0.032]];
  for (let i = 2; i >= 0; i--) {
    const x = 0.006 + i * 0.025, y = 0.054 - i * 0.045;
    art.plate('upperarmL', [x, y, 0.093 + i * 0.008], scaled(feather, 1 - i * 0.13), 'edge', 0.016, 0.004, 0.32);
    art.plate('upperarmL', [x, y + 0.005, 0.108 + i * 0.008], scaled(feather, 0.9 - i * 0.13), 'plate', 0.011, 0.003, 0.31);
  }
  medallion(art, 'spine2', 0.028, 0.065, 0.128, [[-0.037, 0.005], [-0.034, 0.023], [-0.012, 0.016], [0, 0.036], [0.012, 0.016], [0.034, 0.023], [0.037, 0.005], [0.021, -0.024], [-0.021, -0.024]]);
}

function theatre(art) {
  const prism = [[-0.030, 0.067], [0.008, 0.081], [0.076, 0.035], [0.059, -0.034], [-0.002, -0.065], [-0.063, -0.022]];
  art.plate('spine2', [-0.045, 0.043, 0.110], prism, 'binding', 0.020);
  art.plate('spine2', [-0.045, 0.043, 0.128], scaled(prism, 0.85), 'plate', 0.015, 0.004);
  art.plate('spine2', [-0.035, 0.046, 0.146], [[-0.031, 0.011], [0, 0.042], [0.027, 0.003], [-0.003, -0.035]], 'edge', 0.006, 0.003);
  for (const [side, bone] of [[1, 'forearmL'], [-1, 'forearmR']]) {
    const x = side * 0.064;
    const caseBody = [[-0.045, 0.037], [-0.022, 0.060], [0.041, 0.021], [0.050, -0.027], [0.027, -0.052], [-0.040, -0.015]];
    art.plate(bone, [x, -0.079, 0.050], scaled(caseBody, side, 1), 'binding', 0.016);
    art.plate(bone, [x, -0.079, 0.068], scaled(caseBody, side * 0.84, 0.87), 'plate', 0.009);
    art.tube(bone, [[x - side * 0.022, -0.047, 0.082], [x + side * 0.007, -0.073, 0.087], [x + side * 0.027, -0.104, 0.083]], 0.004, 'edge');
  }
}

// ---------------------------------------------------------------------------------
// Source surface refinement (used for the shipped look, never for "Source GLB" review).
// ---------------------------------------------------------------------------------

/**
 * The Aetherion textures are baked into hundreds of small atlas islands on a black
 * background. Trilinear mips average those islands with the background, which draws a
 * dark outline round every island at arena distance: the hand-inked look. Push-pull
 * padding fills the background from each island's own colour so mips stay clean.
 */
export function padAtlas(pixels, width, height, isEmpty) {
  const levels = [];
  let w = width, h = height;
  let color = new Float32Array(w * h * 4), weight = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const valid = isEmpty(i) ? 0 : 1;
    weight[i] = valid;
    for (let c = 0; c < 4; c++) color[i * 4 + c] = pixels[i * 4 + c] * valid;
  }
  levels.push({ w, h, color, weight });
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1);
    const nc = new Float32Array(nw * nh * 4), nwgt = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      const o = y * nw + x;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const sx = Math.min(w - 1, x * 2 + dx), sy = Math.min(h - 1, y * 2 + dy), i = sy * w + sx;
        nwgt[o] += weight[i];
        for (let c = 0; c < 4; c++) nc[o * 4 + c] += color[i * 4 + c];
      }
    }
    w = nw; h = nh; color = nc; weight = nwgt;
    levels.push({ w, h, color, weight });
  }
  // Pull: from the coarsest level down, every texel becomes an average, and empty texels
  // take the average of the coarser texel above them.
  const top = levels[levels.length - 1];
  for (let o = 0; o < top.w * top.h; o++) {
    const wgt = top.weight[o] || 1;
    for (let k = 0; k < 4; k++) top.color[o * 4 + k] /= wgt;
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const fine = levels[l], coarse = levels[l + 1];
    for (let y = 0; y < fine.h; y++) for (let x = 0; x < fine.w; x++) {
      const o = y * fine.w + x;
      const wgt = fine.weight[o];
      if (wgt > 0) {
        for (let k = 0; k < 4; k++) fine.color[o * 4 + k] /= wgt;
      } else {
        const c = Math.min(coarse.h - 1, y >> 1) * coarse.w + Math.min(coarse.w - 1, x >> 1);
        for (let k = 0; k < 4; k++) fine.color[o * 4 + k] = coarse.color[c * 4 + k];
      }
    }
  }
  const out = new Uint8ClampedArray(width * height * 4);
  const base = levels[0];
  for (let i = 0; i < width * height; i++) for (let k = 0; k < 4; k++) out[i * 4 + k] = base.color[i * 4 + k];
  return out;
}

function readPixels(image) {
  if (typeof document === 'undefined' || !image?.width) return null;
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  return { canvas, ctx, data: ctx.getImageData(0, 0, image.width, image.height) };
}

const paddedSources = new WeakMap();
function padTextures(material) {
  const orm = material.roughnessMap ?? material.metalnessMap ?? material.aoMap;
  const reference = readPixels(orm?.image ?? material.map?.image);
  if (!reference) return false;
  const { width, height } = reference.data;
  const ref = reference.data.data;
  // The atlas background is the colour in the corner texel of the ORM map.
  const bg = [ref[0], ref[1], ref[2]];
  const empty = (i) => Math.abs(ref[i * 4] - bg[0]) + Math.abs(ref[i * 4 + 1] - bg[1]) + Math.abs(ref[i * 4 + 2] - bg[2]) < 10;
  for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
    const texture = material[key];
    if (!texture?.image || paddedSources.has(texture)) continue;
    if (paddedSources.has(texture.image)) {
      texture.image = paddedSources.get(texture.image);
      texture.needsUpdate = true;
      paddedSources.set(texture, true);
      continue;
    }
    const original = texture.image;
    const pixels = readPixels(texture.image);
    if (!pixels || pixels.data.width !== width || pixels.data.height !== height) continue;
    const padded = padAtlas(pixels.data.data, width, height, empty);
    pixels.data.data.set(padded);
    pixels.ctx.putImageData(pixels.data, 0, 0);
    texture.image = pixels.canvas;
    texture.needsUpdate = true;
    paddedSources.set(texture, true);
    if (typeof original === 'object') paddedSources.set(original, pixels.canvas);
  }
  return true;
}

const SURFACE_SHADER_KEY = 'forge-surface-v1';
/**
 * Material response for the baked character atlas: specular anti-aliasing against
 * sparkling normal-map edges, a warm wrap term on skin so faces and hands are not grey
 * plastic, and a soft sheen on rough cloth.
 */
function refineMaterial(material) {
  if (material.userData.forgeSurface) return;
  material.userData.forgeSurface = true;
  for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
    if (material[key]) material[key].anisotropy = 8;
  }
  material.aoMapIntensity = 1;
  material.envMapIntensity = 1.2;
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // Geometric specular AA: widen roughness where the normal changes fast on screen.
          vec3 dN = max(abs(dFdx(normal)), abs(dFdy(normal)));
          float variance = max(dN.x, max(dN.y, dN.z));
          roughnessFactor = max(roughnessFactor, min(0.7, sqrt(variance) * 0.55));
        }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          vec3 albedo = diffuseColor.rgb;
          float lum = dot(albedo, vec3(0.299, 0.587, 0.114));
          float warm = albedo.r - albedo.b;
          float skin = smoothstep(0.035, 0.12, warm) * smoothstep(0.05, 0.12, albedo.g - albedo.b * 0.75)
            * smoothstep(0.02, 0.08, lum) * (1.0 - smoothstep(0.55, 0.8, lum)) * (1.0 - metalnessFactor);
          vec3 viewDir = normalize(vViewPosition);
          float facing = saturate(dot(normal, viewDir));
          // Subsurface stand-in: blood-warm light in the terminator and shadow side.
          vec3 scatter = albedo * vec3(1.0, 0.42, 0.28) * (reflectedLight.indirectDiffuse + reflectedLight.directDiffuse * 0.35);
          reflectedLight.indirectDiffuse += skin * scatter * 0.55;
          // Cloth sheen: rough non-metals glow softly at grazing angles.
          float cloth = smoothstep(0.62, 0.85, roughnessFactor) * (1.0 - metalnessFactor) * (1.0 - skin);
          reflectedLight.indirectSpecular += cloth * pow(1.0 - facing, 4.0) * (albedo * 0.6 + 0.04) * (reflectedLight.indirectDiffuse * 2.0 + 0.02);
        }`);
  };
  material.customProgramCacheKey = () => SURFACE_SHADER_KEY;
  material.needsUpdate = true;
}

function refineWeapon(scene) {
  scene.traverse((node) => {
    if (!node.isMesh) return;
    const geometry = node.geometry;
    for (const material of [node.material].flat()) {
      // Anisotropic GGX on meshes without tangents produced NaN pixels that bloom blew
      // into white squares. Build tangents where possible; otherwise drop anisotropy.
      if (material.anisotropy > 0) {
        if (geometry.index && geometry.attributes.uv && geometry.attributes.normal && !geometry.attributes.tangent) {
          try { geometry.computeTangents(); } catch { /* keep going without tangents */ }
        }
        if (!geometry.attributes.tangent) material.anisotropy = 0;
        material.roughness = Math.max(material.roughness, 0.2);
        material.needsUpdate = true;
      }
      for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) if (material[key]) material[key].anisotropy = 8;
    }
  });
}

/** Rendering-side refinement of a loaded fighter (and its weapon). Idempotent. */
export function refineCharacterSurface(scene, { weapon } = {}) {
  if (scene.userData.forgeSurface) return false;
  scene.userData.forgeSurface = true;
  const materials = new Set();
  scene.traverse((node) => {
    if (!node.isSkinnedMesh) return;
    for (const material of [node.material].flat()) if (material?.isMeshStandardMaterial) materials.add(material);
  });
  for (const material of materials) {
    padTextures(material);
    refineMaterial(material);
  }
  if (weapon) refineWeapon(weapon);
  return true;
}
