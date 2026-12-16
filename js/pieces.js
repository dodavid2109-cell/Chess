// Builds David's Orbital chess pieces from the Rhino model.
// Round parts (rings, hubs, sphere, spine) are revolved from their exact Rhino profiles;
// the rest (rook, knight, cloak, queen bars, king monolith) come from meshes.json.
import * as THREE from 'three';
import { toCreasedNormals, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const LATHE_SEGMENTS = 192;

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

// Light hardwood (pale maple / ash, after David's reference sets), modelled as solid wood after
// Liu, Dye & Marschner ("Procedural wood textures", 2016). Each piece is carved from its own log:
// growth rings around an off-centre pith, ring spacing from a time volume, gentle noise warp,
// a smoothed earlywood-to-latewood wave per ring, and Beer's-law colour. The ground is pale
// cream; latewood lines are only a few shades darker, so the grain reads soft and fine.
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
  r += m * 2.2;                                          // rings wander gently: mostly straight grain
  // time volume: smoothed triangle wave + 1D noise in growth rate
  float W = 2.8;                                         // mean ring width, mm
  float tp = r / W;
  float tri = abs(fract(tp * 0.13) * 2.0 - 1.0);
  tp += 0.5 * (tri * tri * (3.0 - 2.0 * tri) - 0.5);
  float t = tp + 0.3 * n1(tp * 0.35);
  float f = fract(t), id = floor(t);
  // smoothed rectangular wave: earlywood plateau, cubic rise, latewood plateau, quick fall
  float g = smoothstep(0.55, 0.85, f) * (1.0 - smoothstep(0.93, 1.0, f));
  // pigment varies a little from ring to ring
  float hr = wh(vec3(id, uSeed, 4.1));
  float pig = 0.55 + 0.5 * hr;
  // a faint, slow cloud of warmer tone
  float cloud = smoothstep(0.1, 0.7, band4(q * vec3(1.0 / 55.0, 1.0 / 140.0, 1.0 / 55.0) + 9.0) * 0.5 + 0.5);
  // pores: tiny, even, stretched along the fibres (diffuse-porous)
  float ang = atan(q.z, q.x);
  vec3 pc = vec3(r * 3.2, q.y * 0.35, ang * r * 3.2);
  float pore = smoothstep(0.82, 0.95, wn(pc));
  // Beer's law: absorption per channel (from earlywood cream and latewood brown)
  vec3 sE = -log(vec3(0.15, 0.068, 0.026));              // earlywood: warm dark walnut (about #6c4a2c)
  vec3 sL = -log(vec3(0.07, 0.03, 0.011)) - sE;          // latewood: deep chocolate (about #4a301c)
  vec3 A = sE * (1.0 + 0.18 * cloud) + sL * g * pig + sL * 0.2 * pore;
  vec3 c = exp(-A);
  c *= 0.96 + 0.06 * wn(vec3(r * 9.0, q.y * 0.08, ang * r * 9.0));  // fine fibre texture
  return c;
}`;
function woodMaterial(seed) {
  let s = seed * 2654435761 % 4294967296;
  const r = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const ang = r() * Math.PI * 2, dist = 30 + r() * 90;
  const uni = {
    uOff: { value: new THREE.Vector3(Math.cos(ang) * dist, r() * 200, Math.sin(ang) * dist) },
    uTilt: { value: new THREE.Vector2((r() - 0.5) * 0.2, (r() - 0.5) * 0.2) },
    uSeed: { value: r() * 100 },
  };
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.52, metalness: 0, envMapIntensity: 0.35 });
  m.customProgramCacheKey = () => 'light-wood-v4';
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
    color: 0x9a9ea3, metalness: 1, roughness: 0.42,
    clearcoat: 0, envMapIntensity: 0.85,
  });
  const spine = new THREE.MeshStandardMaterial({ color: 0x8c9096, metalness: 1, roughness: 0.5, envMapIntensity: 0.6 });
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
  let area = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a[0] * b[1] - b[0] * a[1]; }
  const closed = pts[0][0] > 0.01; // a ring's loop does not touch the axis
  let P = pts.map(([r, z]) => new THREE.Vector2(r, z));
  if (closed) P.push(P[0].clone());
  // faces point outward when the loop runs counter-clockwise (outer wall going up)
  if (closed ? area < 0 : area <= 0) P.reverse();
  const out = [];
  const n = P.length;
  for (let i = 0; i < n; i++) {
    const p = P[i];
    const isEnd = !closed && (i === 0 || i === n - 1);
    const prev = closed ? P[(i - 1 + n - 1) % (n - 1)] : P[i - 1], next = closed ? P[(i + 1) % (n - 1)] : P[i + 1];
    let corner = false;
    if (!isEnd && prev && next) {
      const d1 = p.clone().sub(prev).normalize(), d2 = next.clone().sub(p).normalize();
      corner = Math.acos(Math.max(-1, Math.min(1, d1.dot(d2)))) > Math.PI / 6;
    }
    if (closed && (i === 0 || i === n - 1)) {
      // the seam point: treat as a corner if the loop turns sharply there
      const a = P[n - 2], b = P[1];
      const d1 = P[0].clone().sub(a).normalize(), d2 = b.clone().sub(P[0]).normalize();
      corner = Math.acos(Math.max(-1, Math.min(1, d1.dot(d2)))) > Math.PI / 6;
      if (corner) { out.push(p.clone()); if (i === 0) out.push(p.clone()); continue; }
    }
    out.push(p.clone()); if (corner) out.push(p.clone());
  }
  const geo = new THREE.LatheGeometry(out, LATHE_SEGMENTS);
  // points on the axis (sphere poles, disc centres) face straight up or down
  const pa = geo.attributes.position, na = geo.attributes.normal;
  for (let i = 0; i < pa.count; i++) {
    if (Math.hypot(pa.getX(i), pa.getZ(i)) < 1e-4) na.setXYZ(i, 0, Math.sign(na.getY(i)) || 1, 0);
  }
  return geo;
}

let cache = null;
export async function loadPieceKit() {
  if (cache) return cache;
  const [profiles, meshes] = await Promise.all([
    fetch('assets/profiles.json?v=1797401113').then(r => r.json()),
    fetch('assets/meshes.json?v=1797401113').then(r => r.json()),
  ]);
  const geos = {};
  for (const [k, pts] of Object.entries(profiles)) {
    if (k.endsWith('totem_sphere')) {
      // the pawn's head is a true sphere: build it analytically so it shades perfectly
      const R = Math.max(...pts.map(p => p[0])), top = Math.max(...pts.map(p => p[1]));
      const g = new THREE.SphereGeometry(R, 128, 96); g.translate(0, top - R, 0); geos[k] = g;
    } else geos[k] = latheFromProfile(pts);
  }
  for (const [k, m] of Object.entries(meshes)) {
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.p, 3));
    g.setIndex(m.i);
    if (m.n) g.setAttribute('normal', new THREE.Float32BufferAttribute(m.n, 3));   // Rhino's own normals: hard edges stay hard
    else { g = mergeVertices(g, 1e-3); g = toCreasedNormals(g, Math.PI / 6); }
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
