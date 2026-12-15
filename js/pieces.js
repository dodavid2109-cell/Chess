// Builds David's Orbital chess pieces from the Rhino model.
// Round parts (rings, hubs, sphere, spine) are revolved from their exact Rhino profiles;
// the rest (rook, knight, cloak, queen bars, king monolith) come from orbital.glb.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toCreasedNormals, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const LATHE_SEGMENTS = 96;

// ---------- materials ----------
function woodTexture(seed = 1) {
  // light olive wood: cream to honey base, dark wandering streaks, grain runs up the piece
  const w = 1024, h = 1024;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const base = g.createLinearGradient(0, 0, w, 0);
  base.addColorStop(0, '#dcae68'); base.addColorStop(0.5, '#cf9a52'); base.addColorStop(1, '#dbab63');
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  // broad warm bands
  for (let i = 0; i < 26; i++) {
    const x = rnd() * w, bw = 20 + rnd() * 90;
    g.fillStyle = `rgba(${150 + rnd() * 40 | 0},${95 + rnd() * 30 | 0},${40 + rnd() * 20 | 0},${0.08 + rnd() * 0.14})`;
    g.fillRect(x, 0, bw, h);
  }
  // dark streaks that wander (figure of olive wood)
  for (let i = 0; i < 95; i++) {
    let x = rnd() * w; const amp = 10 + rnd() * 70, freq = 1 + rnd() * 3, ph = rnd() * 6.28;
    const lw = 0.6 + rnd() * (rnd() < 0.2 ? 7 : 2.4);
    const a = 0.25 + rnd() * 0.55;
    g.strokeStyle = `rgba(${55 + rnd() * 40 | 0},${32 + rnd() * 20 | 0},${14 + rnd() * 10 | 0},${a})`;
    g.lineWidth = lw; g.beginPath();
    for (let y = 0; y <= h; y += 8) {
      const xx = x + Math.sin(y / h * Math.PI * 2 * freq + ph) * amp + Math.sin(y / 37 + ph) * 2;
      y === 0 ? g.moveTo(xx, y) : g.lineTo(xx, y);
    }
    g.stroke();
  }
  // fine pores
  const img = g.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * 14; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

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

export function makeMaterials() {
  const brush = brushedTexture();
  const metal = new THREE.MeshPhysicalMaterial({
    color: 0x8f9398, metalness: 1, roughness: 0.32, roughnessMap: brush,
    anisotropy: 0.6, clearcoat: 0, envMapIntensity: 0.8,
  });
  const wood = new THREE.MeshPhysicalMaterial({
    color: 0xf2c98f, map: woodTexture(7), roughness: 0.5, metalness: 0,
    clearcoat: 0.25, clearcoatRoughness: 0.45, sheen: 0.2, sheenRoughness: 0.6,
  });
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
  const [profiles, gltf] = await Promise.all([
    fetch('assets/profiles.json').then(r => r.json()),
    new GLTFLoader().loadAsync('assets/orbital.glb'),
  ]);
  const geos = {};
  for (const [k, pts] of Object.entries(profiles)) geos[k] = latheFromProfile(pts);
  gltf.scene.traverse(o => {
    if (!o.isMesh) return;
    let g = o.geometry.clone();
    o.updateWorldMatrix(true, false);
    g.applyMatrix4(o.matrixWorld);
    g.deleteAttribute('normal');
    g = mergeVertices(g, 1e-3);
    g = toCreasedNormals(g, Math.PI / 6);
    geos[o.name] = g;
  });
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
