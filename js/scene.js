// The 3D board: scene, camera, pieces, move animations and capture physics.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// The composer tone-maps every pixel, flat colours included. toneComp finds the scene colour that
// comes out of ACES tone mapping as the exact display colour wanted (paper white, grid grey).
function acesOut(v) {
  const e = 1 / 0.6, [r, g, b] = v.map(x => x * e);
  const i = [0.59719 * r + 0.35458 * g + 0.04823 * b, 0.07600 * r + 0.90834 * g + 0.01566 * b, 0.02840 * r + 0.13383 * g + 0.83777 * b];
  const f = i.map(x => (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081));
  return [1.60475 * f[0] - 0.53108 * f[1] - 0.07367 * f[2], -0.10208 * f[0] + 1.10813 * f[1] - 0.00605 * f[2], -0.00327 * f[0] - 0.07276 * f[1] + 1.07602 * f[2]];
}
export function toneComp(hex) {
  const want = new THREE.Color(hex); // linear display target
  const t = [want.r, want.g, want.b]; let L = t.slice();
  for (let k = 0; k < 60; k++) { const o = acesOut(L); L = L.map((x, j) => Math.max(1e-5, x * (t[j] / Math.max(1e-5, o[j])) ** 0.7)); }
  return new THREE.Color(L[0], L[1], L[2]);
}

// Film grain laid over the finished frame, so it sits on pieces, shadows and floor alike.
const GrainShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uAmount: { value: 0.06 }, uCell: { value: 1.5 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime, uAmount, uCell; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 px = floor(gl_FragCoord.xy / uCell);
      float n = h(px + floor(uTime * 24.0) * vec2(17.13, 31.7)) + h(px * 1.7 + 3.1) - 1.0;
      float lum = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      c.rgb += n * uAmount * (0.55 + 0.45 * (1.0 - lum * 0.6));
      gl_FragColor = c;
    }`,
};
import * as CANNON from 'cannon-es';
import { loadPieceKit, buildPiece, makeMaterials } from './pieces.js';
import { sfx } from './sound.js';

export const SQ = 50;
const PS = 0.725;                     // pieces sit a little smaller than the squares
const FILES = 'abcdefgh';
const BG = 0xf4f4f1;
const G = 4200;                      // gravity, mm/s² (a little floaty, so the clatter reads)

const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOut = t => 1 - Math.pow(1 - t, 3);
const bell = t => Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
const clamp01 = t => Math.min(1, Math.max(0, t));
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function sqToXZ(sq) {
  const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
  return [(f - 3.5) * SQ, (3.5 - r) * SQ];
}
function xzToSq(x, z) {
  const f = Math.floor(x / SQ + 4), r = Math.floor(4 - z / SQ);
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return FILES[f] + (r + 1);
}

export class BoardScene {
  constructor(container, { onSquare } = {}) {
    this.container = container;
    this.onSquare = onSquare;
    this.pieces = new Map();       // square -> piece root
    this.fallen = [];              // { obj, body }
    this.tweens = new Set();
    this.orientation = 'w';
    this.sides = { w: 'metal', b: 'wood' };
    this.animSpeed = 1;

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.VSMShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0;
    r.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(r.domElement);

    const s = this.scene = new THREE.Scene();
    s.background = toneComp(BG);
    const pm = new THREE.PMREMGenerator(r);
    s.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    s.environmentIntensity = 0.85;

    this.camera = new THREE.PerspectiveCamera(28, 1, 10, 6000);
    this.controls = new OrbitControls(this.camera, r.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, enablePan: false,
      minDistance: 380, maxDistance: 1900, maxPolarAngle: Math.PI * 0.46, minPolarAngle: 0.05, rotateSpeed: 0.6 });

    s.add(new THREE.HemisphereLight(0xffffff, 0xe8e4dc, 0.75));
    const key = this.key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(-260, 620, 300); key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -420, right: 420, top: 420, bottom: -420, near: 100, far: 1500 });
    key.shadow.radius = 6; key.shadow.blurSamples = 16; key.shadow.bias = -0.0004; key.shadow.normalBias = 0.6;
    s.add(key);
    const rim = new THREE.DirectionalLight(0xfff6ea, 0.6); rim.position.set(400, 300, -500); s.add(rim);

    // floor that only shows shadows
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.ShadowMaterial({ opacity: 0.3 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; s.add(floor);

    this.boardGroup = new THREE.Group(); s.add(this.boardGroup);
    this.buildGrid();
    this.marks = new THREE.Group(); s.add(this.marks);
    this.pieceGroup = new THREE.Group(); s.add(this.pieceGroup);

    // physics for fallen pieces
    const w = this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, -G, 0) });
    w.allowSleep = true;
    w.defaultContactMaterial.friction = 0.6; w.defaultContactMaterial.restitution = 0.22;
    const ground = new CANNON.Body({ mass: 0, shape: new CANNON.Plane() });
    ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0); w.addBody(ground);

    // render through a composer so the grain covers everything
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(r, rt);
    this.composer.addPass(new RenderPass(s, this.camera));
    this.composer.addPass(new OutputPass());
    this.grain = new ShaderPass(GrainShader);
    this.composer.addPass(this.grain);

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    let down = null;
    r.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
    r.domElement.addEventListener('pointerup', e => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
      const sq = this.pick(e); if (sq && this.onSquare) this.onSquare(sq);
    });

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.setOrientation('w', true);
    this.lastT = performance.now();
    r.setAnimationLoop(() => this.frame());
  }

  async init() {
    this.kit = await loadPieceKit();
    this.mats = makeMaterials();
  }

  buildGrid() {
    const g = this.boardGroup; g.clear();
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const v = (i - 4) * SQ;
      pts.push(-4 * SQ, 0.05, v, 4 * SQ, 0.05, v, v, 0.05, -4 * SQ, v, 0.05, 4 * SQ);
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: toneComp(0xcfcfca) })));
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio()); this.composer?.setSize(w, h);
    if (this.grain) this.grain.uniforms.uCell.value = Math.max(1, this.renderer.getPixelRatio() * 0.9);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.fitDistance();
  }

  fitDistance() {
    // keep the board and both capture zones in view on narrow screens
    const a = this.camera.aspect, vfov = this.camera.fov * Math.PI / 180;
    const need = a < 1 ? 560 : 680; // mm across that should fit
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * a);
    const d = Math.max(980, (need / 2) / Math.tan(hfov / 2) * 1.05);
    this.baseDist = Math.min(d, 1850);
  }

  setOrientation(color, instant = false) {
    this.orientation = color;
    const sgn = color === 'w' ? 1 : -1;
    this.fitDistance();
    const d = this.baseDist, el = this.camera.aspect < 1 ? 1.12 : 0.98; // elevation angle (rad)
    const target = new THREE.Vector3(0, 0, sgn * 18);
    const pos = new THREE.Vector3(0, Math.sin(el) * d, sgn * Math.cos(el) * d);
    if (instant) { this.camera.position.copy(pos); this.controls.target.copy(target); this.controls.update(); return; }
    const p0 = this.camera.position.clone(), t0 = this.controls.target.clone();
    // swing around the board instead of cutting through it
    const sph0 = new THREE.Spherical().setFromVector3(p0), sph1 = new THREE.Spherical().setFromVector3(pos);
    let dth = sph1.theta - sph0.theta; if (dth > Math.PI) dth -= 2 * Math.PI; if (dth < -Math.PI) dth += 2 * Math.PI;
    this.tween(900, t => {
      const e = ease(t);
      const sp = new THREE.Spherical(sph0.radius + (sph1.radius - sph0.radius) * e, sph0.phi + (sph1.phi - sph0.phi) * e, sph0.theta + dth * e);
      this.camera.position.setFromSpherical(sp);
      this.controls.target.lerpVectors(t0, target, e);
    });
  }

  setSides(sides) { this.sides = sides; }

  pick(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects([...this.pieces.values()], true);
    for (const h of hits) {
      let o = h.object; while (o && !o.userData.square) o = o.parent;
      if (o && o.userData.square) return o.userData.square;
    }
    const p = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p)) return xzToSq(p.x, p.z);
    return null;
  }

  // ---------- pieces ----------
  makePiece(type, color, sq) {
    const side = this.sides[color];
    const seed = (FILES.indexOf(sq[0]) + 1) * (color === 'w' ? 3 : 7) + Math.floor(Math.random() * 1000);
    const p = buildPiece(this.kit, this.mats, type, side, seed);
    p.userData.color = color;
    // each side faces its opponent
    p.rotation.y = color === 'w' ? Math.PI : 0;
    p.scale.setScalar(PS);
    return p;
  }

  placeAt(p, sq) {
    const [x, z] = sqToXZ(sq); p.position.set(x, 0, z); p.userData.square = sq;
    this.pieces.set(sq, p);
  }

  clearFallen() {
    for (const f of this.fallen) { this.pieceGroup.remove(f.obj); this.world.removeBody(f.body); }
    this.fallen = [];
  }

  setPosition(chess, { clearFallen = true } = {}) {
    for (const p of this.pieces.values()) this.pieceGroup.remove(p);
    this.pieces.clear();
    if (clearFallen) this.clearFallen();
    const b = chess.board();
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const c = b[r][f]; if (!c) continue;
      const p = this.makePiece(c.type, c.color, c.square);
      this.placeAt(p, c.square); this.pieceGroup.add(p);
    }
    this.highlight({});
  }

  // Rebuild only the pieces that differ (used when stepping backwards in a replay)
  syncTo(chess) {
    const want = new Map();
    for (const row of chess.board()) for (const c of row) if (c) want.set(c.square, c);
    for (const [sq, p] of [...this.pieces]) {
      const w = want.get(sq);
      if (!w || w.type !== p.userData.type || w.color !== p.userData.color) { this.pieceGroup.remove(p); this.pieces.delete(sq); }
    }
    for (const [sq, c] of want) if (!this.pieces.has(sq)) {
      const p = this.makePiece(c.type, c.color, sq); this.placeAt(p, sq); this.pieceGroup.add(p);
      p.scale.setScalar(0.001); this.tween(260, t => p.scale.setScalar(Math.max(0.001, PS * easeOut(t))));
    }
  }

  // ---------- marks ----------
  highlight({ selected, targets = [], last, check } = {}) {
    const m = this.marks; m.clear();
    const fill = (sq, color, op) => {
      const [x, z] = sqToXZ(sq);
      const q = new THREE.Mesh(new THREE.PlaneGeometry(SQ - 1, SQ - 1), new THREE.MeshBasicMaterial({ color: toneComp(color), transparent: true, opacity: op, depthWrite: false }));
      q.rotation.x = -Math.PI / 2; q.position.set(x, 0.02, z); m.add(q);
    };
    if (last) { fill(last.from, 0xd9d5c6, 0.55); fill(last.to, 0xd9d5c6, 0.8); }
    if (check) {
      const [x, z] = sqToXZ(check);
      const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
      const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64); gr.addColorStop(0, 'rgba(214,60,40,0.75)'); gr.addColorStop(1, 'rgba(214,60,40,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
      const q = new THREE.Mesh(new THREE.PlaneGeometry(SQ * 1.25, SQ * 1.25), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
      q.rotation.x = -Math.PI / 2; q.position.set(x, 0.03, z); m.add(q);
    }
    if (selected) {
      const [x, z] = sqToXZ(selected);
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(SQ - 2, SQ - 2)), new THREE.LineBasicMaterial({ color: toneComp(0x1a1a1a) }));
      e.rotation.x = -Math.PI / 2; e.position.set(x, 0.06, z); m.add(e);
    }
    for (const t of targets) {
      const [x, z] = sqToXZ(t.to);
      const geo = t.capture ? new THREE.RingGeometry(SQ * 0.42, SQ * 0.47, 48) : new THREE.CircleGeometry(4.2, 32);
      const d = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: toneComp(0x1a1a1a), transparent: true, opacity: t.capture ? 0.5 : 0.38, depthWrite: false }));
      d.rotation.x = -Math.PI / 2; d.position.set(x, 0.07, z); m.add(d);
    }
    this.checkSq = check || null;
  }

  // ---------- animation ----------
  tween(ms, fn) {
    return new Promise(res => this.tweens.add({ t0: performance.now(), ms: ms / this.animSpeed, fn, res }));
  }

  async animateMove(mv, { promoteTo } = {}) {
    const p = this.pieces.get(mv.from);
    if (!p) return;
    const [x0, z0] = sqToXZ(mv.from), [x1, z1] = sqToXZ(mv.to);
    const flags = mv.flags || '';
    let victimSq = null;
    if (mv.captured) victimSq = flags.includes('e') ? mv.to[0] + mv.from[1] : mv.to;
    const victim = victimSq ? this.pieces.get(victimSq) : null;
    this.pieces.delete(mv.from);
    if (victim) this.pieces.delete(victimSq);
    p.userData.square = mv.to; this.pieces.set(mv.to, p);

    const type = p.userData.type;
    const dist = Math.hypot(x1 - x0, z1 - z0);
    const dur = { p: 760, n: 820, b: 820, r: 700, q: 980, k: 760 }[type] + Math.min(dist, 300) * 0.6;
    const hop = type === 'n' ? 46 : 4;
    const parts = p.userData.parts;
    let launched = false;
    const castle = flags.includes('k') || flags.includes('q');
    let castleP = null;
    if (castle) {
      const rank = mv.from[1];
      const [rf, rt] = flags.includes('k') ? ['h' + rank, 'f' + rank] : ['a' + rank, 'd' + rank];
      castleP = this.animateRook(rf, rt, dur);
    }
    sfx.lift(this.sides[p.userData.color]);
    await this.tween(dur, t => {
      const e = ease(clamp01((t - 0.12) / 0.76));
      p.position.set(x0 + (x1 - x0) * e, hop * bell((t - 0.12) / 0.76), z0 + (z1 - z0) * e);
      this.animateParts(type, parts, t);
      if (victim && !launched && t > 0.62) { launched = true; this.launch(victim, [x1 - x0, z1 - z0]); }
    });
    p.position.set(x1, 0, z1);
    this.restParts(parts);
    if (victim && !launched) this.launch(victim, [x1 - x0, z1 - z0]);
    sfx.land(this.sides[p.userData.color], type);
    if (castleP) await castleP;
    if (promoteTo) await this.promote(mv.to, promoteTo, p.userData.color);
  }

  async animateRook(from, to, dur) {
    const r = this.pieces.get(from); if (!r) return;
    const [x0, z0] = sqToXZ(from), [x1, z1] = sqToXZ(to);
    this.pieces.delete(from); r.userData.square = to; this.pieces.set(to, r);
    await this.tween(dur, t => {
      const e = ease(clamp01((t - 0.3) / 0.65));
      r.position.set(x0 + (x1 - x0) * e, 3 * bell((t - 0.3) / 0.65), z0 + (z1 - z0) * e);
    });
    r.position.set(x1, 0, z1);
  }

  // per-piece choreography while travelling; t runs 0..1
  animateParts(type, parts, t) {
    const by = n => parts.find(p => p.name.startsWith(n));
    if (type === 'p') {
      // the floating rings rise in a wave, tilt like gyroscopes, and settle back on their magnets
      const r2 = by('ring2'), r3 = by('ring3'), h2 = by('ring2_clear'), h3 = by('ring3_clear'), sph = by('totem');
      const w2 = bell(t / 0.85), w3 = bell((t - 0.08) / 0.85), ws = bell((t - 0.14) / 0.82);
      if (r2) { r2.position.y = r2.userData.baseY + 4.5 * w2; r2.rotation.x = 0.22 * w2 * Math.sin(t * 9); r2.rotation.z = 0.16 * w2 * Math.cos(t * 7); }
      if (r3) { r3.position.y = r3.userData.baseY + 7.5 * w3; r3.rotation.x = -0.26 * w3 * Math.sin(t * 10); r3.rotation.z = 0.2 * w3 * Math.cos(t * 8); }
      if (h2) { h2.position.y = r2.position.y; h2.rotation.copy(r2.rotation); }
      if (h3) { h3.position.y = r3.position.y; h3.rotation.copy(r3.rotation); }
      if (sph) sph.position.y = 7 * ws;
    } else if (type === 'q') {
      // the bars turn on one another, alternating direction, a half-turn each
      for (let i = 1; i <= 4; i++) {
        const b = by('totem_bar_' + i); if (!b) continue;
        const local = ease(clamp01((t - 0.06 * i) / 0.7));
        b.rotation.y = b.userData.baseRotY + (i % 2 ? 1 : -1) * Math.PI * local;
        b.position.y = (i - 1) * 1.6 * bell(t);
      }
    } else if (type === 'k') {
      const m = by('totem'); if (m) { m.position.y = 7 * bell(t); m.rotation.y = Math.PI * ease(clamp01((t - 0.1) / 0.8)); }
    } else if (type === 'b') {
      const cloak = by('cloak'), col = by('ring2_collar'), hub = by('ring2_collar_clear');
      if (cloak) cloak.position.y = 5 * bell(t);
      if (col) { col.position.y = 9 * bell((t - 0.05) / 0.9); col.rotation.x = 0.25 * bell(t) * Math.sin(t * 8); }
      if (hub && col) { hub.position.y = col.position.y; hub.rotation.copy(col.rotation); }
    } else if (type === 'n') {
      const b = by('totem'); if (b) b.rotation.x = -0.35 * bell((t - 0.12) / 0.76);
    } else if (type === 'r') {
      const b = by('totem'); if (b) { const s = 1 - 0.05 * bell((t - 0.86) / 0.14); b.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s)); }
    }
  }

  restParts(parts) {
    for (const p of parts) {
      p.position.y = p.userData.baseY; p.rotation.set(0, p.userData.baseRotY, 0);
      p.children[0].scale.set(1, 1, 1);
      if (p.name.startsWith('totem')) p.scale.set(1, 1, 1);
    }
  }

  async promote(sq, type, color) {
    const old = this.pieces.get(sq);
    const np = this.makePiece(type, color, sq);
    this.placeAt(np, sq); np.scale.setScalar(0.001); this.pieceGroup.add(np);
    sfx.promote();
    await this.tween(700, t => {
      if (old) { old.scale.setScalar(Math.max(0.001, PS * (1 - ease(t)))); old.position.y = 30 * ease(t); }
      np.scale.setScalar(Math.max(0.001, PS * easeOut(clamp01((t - 0.25) / 0.75))));
    });
    if (old) this.pieceGroup.remove(old);
  }

  // ---------- physics: captured pieces clatter off the board ----------
  bodyFor(p) {
    const t = p.userData.type;
    const body = new CANNON.Body({ mass: 1, linearDamping: 0.2, angularDamping: 0.35, allowSleep: true, sleepSpeedLimit: 6, sleepTimeLimit: 0.6 });
    const k = PS;
    const V = (x, y, z) => new CANNON.Vec3(x * k, y * k, z * k);
    const cyl = (r, h, y) => body.addShape(new CANNON.Cylinder(r * k, r * k, h * k, 14), V(0, y, 0));
    if (t === 'p') { cyl(18, 3.2, 1.6); cyl(9, 18, 14); body.addShape(new CANNON.Sphere(7.7 * k), V(0, 30, 0)); }
    else if (t === 'r') cyl(11.5, 42, 21);
    else if (t === 'n') cyl(11, 44, 22);
    else if (t === 'b') { cyl(17.5, 3.4, 1.7); body.addShape(new CANNON.Cylinder(9 * k, 19 * k, 44 * k, 14), V(0, 24, 0)); }
    else if (t === 'q') { body.addShape(new CANNON.Box(V(10, 24, 10)), V(0, 24, 0)); }
    else if (t === 'k') { cyl(21, 4, 2); body.addShape(new CANNON.Box(V(10.7, 24, 2.7)), V(0, 28, 0)); }
    return body;
  }

  launch(p, dir) {
    // fling toward its owner's side, so each colour's losses gather in their own heap
    const white = p.userData.color === 'w';
    const sideSign = white ? -1 : 1;
    const target = new THREE.Vector3(sideSign * (4 * SQ + 42 + Math.random() * 40), 0, (Math.random() - 0.62) * 6.4 * SQ);
    const T = 0.62;
    const start = p.position.clone();
    const body = this.bodyFor(p);
    body.position.set(start.x, start.y + 0.5, start.z);
    body.quaternion.set(p.quaternion.x, p.quaternion.y, p.quaternion.z, p.quaternion.w);
    body.velocity.set((target.x - start.x) / T, 0.5 * G * T, (target.z - start.z) / T);
    // spin about a horizontal axis so it lands on its side and rattles
    const ax = Math.random() * Math.PI * 2, spin = 9 + Math.random() * 7;
    body.angularVelocity.set(Math.cos(ax) * spin, (Math.random() - 0.5) * 5, Math.sin(ax) * spin);
    this.world.addBody(body);
    let lastHit = 0;
    body.addEventListener('collide', e => {
      const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
      const now = performance.now();
      if (v > 120 && now - lastHit > 70) { lastHit = now; sfx.clatter(this.sides[p.userData.color], Math.min(1, v / 1400)); }
    });
    this.fallen.push({ obj: p, body });
  }

  async topple(sq) {
    // checkmate: the beaten king tips over where it stands
    const k = this.pieces.get(sq); if (!k) return;
    this.pieces.delete(sq);
    const body = this.bodyFor(k);
    body.position.set(k.position.x, 0.2, k.position.z);
    body.quaternion.set(k.quaternion.x, k.quaternion.y, k.quaternion.z, k.quaternion.w);
    const a = Math.random() * Math.PI * 2;
    body.angularVelocity.set(Math.cos(a) * 2.4, 0, Math.sin(a) * 2.4);
    body.velocity.set(Math.cos(a + Math.PI / 2) * 60, 120, Math.sin(a + Math.PI / 2) * 60);
    this.world.addBody(body);
    body.addEventListener('collide', e => { if (Math.abs(e.contact.getImpactVelocityAlongNormal()) > 120) sfx.clatter(this.sides[k.userData.color], 0.8); });
    this.fallen.push({ obj: k, body });
    await sleep(1600);
  }

  // ---------- loop ----------
  frame() {
    const now = performance.now();
    const dt = Math.min((now - this.lastT) / 1000, 1 / 20); this.lastT = now;
    for (const tw of [...this.tweens]) {
      const t = Math.min(1, (now - tw.t0) / tw.ms);
      tw.fn(t);
      if (t >= 1) { this.tweens.delete(tw); tw.res(); }
    }
    if (this.fallen.length) {
      this.world.step(1 / 120, dt, 6);
      for (const f of this.fallen) {
        f.obj.position.copy(f.body.position); f.obj.quaternion.copy(f.body.quaternion);
      }
    }
    // idle: the floating rings breathe a little on their hidden magnets
    const time = now / 1000;
    for (const p of this.pieces.values()) {
      const ud = p.userData; if (ud.type !== 'p' && ud.type !== 'b') continue;
      for (const part of ud.parts) {
        if (part.userData.role !== 'ring' && part.userData.role !== 'hub') continue;
        if (this.isMoving(p)) continue;
        part.position.y = part.userData.baseY + 0.35 * Math.sin(time * 1.3 + part.userData.idlePhase);
      }
    }
    // pulse the king in check
    if (this.checkSq) {
      const k = this.pieces.get(this.checkSq);
      const m = k?.userData.parts.find(x => x.name.startsWith('totem'));
      if (m && !this.tweens.size) m.position.y = 1.2 * (0.5 + 0.5 * Math.sin(time * 6));
    }
    this.controls.update();
    this.grain.uniforms.uTime.value = now / 1000;
    this.composer.render();
  }
  isMoving() { return this.tweens.size > 0; }

  snapshot() { return this.renderer.domElement.toDataURL('image/jpeg', 0.9); }
}
