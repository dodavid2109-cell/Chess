// Builds David's Orbital chess pieces from the Rhino model.
// Round parts (rings, hubs, sphere, spine) are revolved from their exact Rhino profiles;
// the rest (rook, knight, cloak, queen bars, king monolith) come from meshes.json.
import * as THREE from 'three';
import { toCreasedNormals, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const LATHE_SEGMENTS = 96;

// ---------- materials ----------
function brushedTexture() {
  // fine vertical brushing for the aluminium roughness
  const w = 256, h = 512, c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 1400; i++) {
    const x = Math.random() * w, v = 100 + Math.random() * 70 | 0;
    g.fillStyle = `rgba(${v},${v},${v},0.35)`; g.fillRect(x, 0, 0.6 + Math.random(), h);
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

// Solid olive wood, after the procedural model of Liu, Dye & Marschner ("Procedural wood
// textures", 2016). Each piece is carved from its own virtual log:
//  - growth rings are cylinders around a pith axis (off to one side and slightly tilted),
//  - ring spacing comes from a "time volume": t = r + w(r) + n(r), with w a smoothed triangle
//    wave (fast and slow growth) and n a 1D noise,
//  - lookups are warped by multiband noise (4 bands, each half the size, amplitude falling by a
//    power law): radial warp changes ring shape, which gives olive its wild, wavy figure,
//  - within a ring, a smoothed rectangular wave g runs from light earlywood to dark latewood,
//  - colour follows Beer's law, c = exp(-sigma * (l0 + lg*g + lp*pores)), so dark latewood stays
//    rich rather than grey; some rings carry far more pigment, the dark brown-to-black streaks of
//    olive heartwood over its cream to yellow-brown ground,
//  - olive is diffuse-porous with a fine texture, so pores are tiny, even specks stretched along
//    the fibres.
const WOOD_GLSL = `
uniform vec3 uOff; uniform vec2 uTilt; uniform float uSeed;
varying vec3 vWoodP;
float wh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float wn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(wh(i), wh(i + vec3(1,0,0)), f.x), mix(wh(i + vec3(0,1,0)), wh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(wh(i + vec3(0,0,1)), wh(i + vec3(1,0,1)), f.x), mix(wh(i + vec3(0,1,1)), wh(i + vec3(1,1,1)), f.x), f.y), f.z); }
float n1(float x){ float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(wh(vec3(i, uSeed, 1.7)), wh(vec3(i + 1.0, uSeed, 1.7)), f) * 2.0 - 1.0; }
// multiband noise: 4 bands, size halves, amplitude falls as size^1.5
float band4(vec3 p){ float a = 1.0, s = 0.0, n = 0.0; for (int k = 0; k < 4; k++) { s += a * (wn(p) * 2.0 - 1.0); n += a; p *= 2.0; a *= 0.354; } return s / n; }
vec3 woodColor(vec3 p){
  vec3 q = p + uOff;
  q.xz -= q.y * uTilt;                                   // tilted pith
  // radial distortion of the log (figure): big slow bands plus detail
  vec3 qa = q * vec3(1.0 / 34.0, 1.0 / 90.0, 1.0 / 34.0);
  float m = band4(qa + uSeed);
  float r = length(q.xz);
  r += m * 6.5;                                          // ring shape wanders: wavy, wild grain
  // time volume: smoothed triangle wave + 1D noise in growth rate
  float W = 2.1;                                         // mean ring width, mm
  float tp = r / W;
  float tri = abs(fract(tp * 0.13) * 2.0 - 1.0);
  tp += 0.9 * (tri * tri * (3.0 - 2.0 * tri) - 0.5);
  float t = tp + 0.55 * n1(tp * 0.35);
  float f = fract(t), id = floor(t);
  // smoothed rectangular wave: earlywood plateau, cubic rise, latewood plateau, quick fall
  float g = smoothstep(0.46, 0.8, f) * (1.0 - smoothstep(0.92, 1.0, f));
  // pigment varies ring to ring; a few rings carry olive's near-black streaks
  float hr = wh(vec3(id, uSeed, 4.1));
  float pig = 0.55 + 0.9 * hr * hr + 2.4 * smoothstep(0.86, 0.98, hr);
  // a slow heartwood cloud that darkens whole regions
  float cloud = smoothstep(0.1, 0.7, band4(q * vec3(1.0 / 55.0, 1.0 / 140.0, 1.0 / 55.0) + 9.0) * 0.5 + 0.5);
  // pores: tiny, even, stretched along the fibres (diffuse-porous)
  float ang = atan(q.z, q.x);
  vec3 pc = vec3(r * 3.2, q.y * 0.35, ang * r * 3.2);
  float pore = smoothstep(0.82, 0.95, wn(pc));
  // Beer's law: absorption per channel (from earlywood cream and latewood brown)
  vec3 sE = -log(vec3(0.66, 0.47, 0.22));                // earlywood: cream to yellow-brown
  vec3 sL = -log(vec3(0.24, 0.12, 0.045)) - sE;          // extra absorption of latewood
  vec3 A = sE * (1.0 + 0.35 * cloud) + sL * g * pig + sL * 0.35 * pore;
  vec3 c = exp(-A);
  c *= 0.94 + 0.1 * wn(vec3(r * 9.0, q.y * 0.08, ang * r * 9.0));   // fine fibre shimmer
  return c;
}`;
function woodMaterial(seed) {
  let s = seed * 2654435761 % 4294967296;
  const r = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const ang = r() * Math.PI * 2, dist = 26 + r() * 70;
  const uni = {
    uOff: { value: new THREE.Vector3(Math.cos(ang) * dist, r() * 200, Math.sin(ang) * dist) },
    uTilt: { value: new THREE.Vector2((r() - 0.5) * 0.2, (r() - 0.5) * 0.2) },
    uSeed: { value: r() * 100 },
  };
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.48, metalness: 0, envMapIntensity: 0.6 });
  m.customProgramCacheKey = () => 'olive-wood-v3';
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWoodP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWoodP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + WOOD_GLSL)
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= woodColor(vWoodP);');
  };
  return m;
}

export function makeMaterials() {
  const brush = brushedTexture();
  const metal = new THREE.MeshPhysicalMaterial({
    color: 0x8f9398, metalness: 1, roughness: 0.32, roughnessMap: brush,
    anisotropy: 0.6, clearcoat: 0, envMapIntensity: 0.8,
  });
  const spine = new THREE.MeshStandardMaterial({ color: 0x8c9096, metalness: 1, roughness: 0.28 });
  const hub = new THREE.MeshPhysicalMaterial({
    color: 0xeaf4ff, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.16, depthWrite: false,
  });
  return { metal, woodFor: woodMaterial, spine, hub };
}

// cylindrical UVs so the wood grain runs up every piece
function addCylUV(geo, scale = 1) {
  const p = geo.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    uv[i * 2] = (Math.atan2(z, x) / (Math.PI * 2) + 0.5) * 1.2 * scale;
    uv[i * 2 + 1] = y / 60;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function latheFromProfile(pts) {
  // ensure the outline winds so faces point outward
  let area = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a[0] * b[1] - b[0] * a[1]; }
  const closed = pts[0][0] > 0.01; // a ring's loop does not touch the axis
  let P = pts.map(([r, z]) => new THREE.Vector2(r, z));
  if (closed) P.push(P[0].clone());
  if ((area > 0) === closed) P.reverse();
  let geo = new THREE.LatheGeometry(P, LATHE_SEGMENTS);
  geo.deleteAttribute('normal');
  geo = toCreasedNormals(geo, Math.PI / 5);
  return geo;
}

let cache = null;
export async function loadPieceKit() {
  if (cache) return cache;
  const [profiles, meshes] = await Promise.all([
    fetch('assets/profiles.json').then(r => r.json()),
    fetch('assets/meshes.json').then(r => r.json()),
  ]);
  const geos = {};
  for (const [k, pts] of Object.entries(profiles)) geos[k] = latheFromProfile(pts);
  for (const [k, m] of Object.entries(meshes)) {
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.p, 3));
    g.setIndex(m.i);
    g = mergeVertices(g, 1e-3);
    g = toCreasedNormals(g, Math.PI / 6);
    geos[k] = g;
  }
  for (const g of Object.values(geos)) { addCylUV(g); g.computeBoundingBox(); }
  cache = geos;
  return geos;
}

// part name -> role used by the animator
const ROLE = n => n.includes('hub') ? 'hub' : n.includes('spine') ? 'spine'
  : n.includes('ground') ? 'base' : /ring|collar/.test(n) ? 'ring' : 'body';

export function buildPiece(kit, mats, type, side, variantSeed = 0) {
  const names = { p: 'pawn', r: 'rook', n: 'knight', b: 'bishop', q: 'queen', k: 'king' };
  const prefix = names[type] + '__';
  const root = new THREE.Group();
  const inner = new THREE.Group(); // animated parts live here; root carries board position
  root.add(inner);
  const body = side === 'metal' ? mats.metal : mats.woodFor(variantSeed + 1);
  const parts = [];
  let rnd = variantSeed * 7919 + 13;
  const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  for (const [k, geo] of Object.entries(kit)) {
    if (!k.startsWith(prefix)) continue;
    const role = ROLE(k);
    const mat = role === 'hub' ? mats.hub : role === 'spine' ? mats.spine : body;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = k.slice(prefix.length);
    mesh.castShadow = role !== 'hub';
    mesh.receiveShadow = true;
    mesh.userData.role = role;
    const g = new THREE.Group(); g.add(mesh); g.name = mesh.name;
    g.userData = { role, baseY: 0, baseRotY: 0, mesh };
    // each pawn's floating rings differ a little, so no two pawns match
    if (type === 'p' && role === 'ring') {
      const s = 0.92 + rand() * 0.16; g.scale.set(s, 1, s);
      g.userData.baseY = (rand() - 0.5) * 1.6; g.position.y = g.userData.baseY;
      const hub = parts.find(p => p.name === mesh.name + '_clear_hub');
      if (hub) { hub.scale.copy(g.scale); hub.position.y = g.position.y; }
    }
    if (type === 'p' && role === 'hub') {
      const ring = parts.find(p => p.name + '_clear_hub' === mesh.name);
      if (ring) { g.scale.copy(ring.scale); g.position.y = ring.position.y; g.userData.baseY = ring.userData.baseY; }
    }
    inner.add(g); parts.push(g);
  }
  // queen bars rest in their designed angles; record them
  parts.forEach(p => { p.userData.baseRotY = p.rotation.y; p.userData.idlePhase = rand() * Math.PI * 2; });
  root.userData = { type, side, inner, parts };
  // radius for the physics proxy
  const box = new THREE.Box3().setFromObject(root);
  root.userData.size = box.getSize(new THREE.Vector3());
  return root;
}
