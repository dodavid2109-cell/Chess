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

// Solid olive wood: the grain is computed in 3D from each point of the piece, like a real block
// carved to shape, so the figure wraps the forms with dark contour streaks on a light honey ground.
function makeWood() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.58, metalness: 0, envMapIntensity: 0.55 });
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWoodP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWoodP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWoodP;
float wh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float wn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(wh(i), wh(i + vec3(1,0,0)), f.x), mix(wh(i + vec3(0,1,0)), wh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(wh(i + vec3(0,0,1)), wh(i + vec3(1,0,1)), f.x), mix(wh(i + vec3(0,1,1)), wh(i + vec3(1,1,1)), f.x), f.y), f.z); }
float wfbm(vec3 p){ float a = 0.5, s = 0.0; for (int k = 0; k < 5; k++) { s += a * wn(p); p *= 2.03; a *= 0.5; } return s; }
vec3 woodColor(vec3 p){
  vec3 q = p * vec3(1.0, 0.2, 1.0);                   // figure stretched up the height of the piece
  float d = wfbm(q * 0.035 + 3.1) * 7.0;              // slow wandering of the grain
  float x = q.x * 0.9 + q.z * 0.35 + d * 2.8;
  float rings = 0.5 + 0.5 * sin(x * 1.7);             // growth rings
  float fine = 0.5 + 0.5 * sin(x * 7.3 + wn(q * 0.8) * 2.0); // close grain lines
  float streak = 1.0 - smoothstep(0.0, 0.16, rings);  // dark contour streaks
  float blot = smoothstep(0.45, 0.95, wfbm(q * 0.05 + 11.0)); // darker olive patches
  vec3 light = vec3(0.62, 0.38, 0.15);                // linear: warm honey
  vec3 mid   = vec3(0.42, 0.22, 0.075);
  vec3 dark  = vec3(0.075, 0.032, 0.01);
  vec3 c = mix(light, mid, blot * 0.75 + (1.0 - fine) * 0.18);
  c = mix(c, dark, streak * 0.9);
  c *= 0.93 + 0.12 * wn(p * vec3(3.0, 0.3, 3.0));      // pores along the grain
  return c;
}`)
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
  const wood = makeWood();
  const spine = new THREE.MeshStandardMaterial({ color: 0x8c9096, metalness: 1, roughness: 0.28 });
  const hub = new THREE.MeshPhysicalMaterial({
    color: 0xeaf4ff, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.16, depthWrite: false,
  });
  return { metal, wood, spine, hub };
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
  const body = side === 'metal' ? mats.metal : mats.wood;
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
