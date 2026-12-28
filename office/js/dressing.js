// What the office is made of: one builder that packs many pieces into one mesh, the floor textures, the furniture
// and the light. Everything is drawn in code: no picture or model is fetched from anywhere.
//
// The PC comes first. A piece of furniture is not a mesh of its own: every piece is written into a Batch, and a
// Batch becomes one mesh, so a whole building costs a handful of draw calls however much stands in it.
import * as THREE from '../vendor/three/three.module.js';

const base = (g) => { const n = g.index ? g.toNonIndexed() : g; return { pos: n.attributes.position.array, nor: n.attributes.normal.array, uv: n.attributes.uv?.array ?? null, count: n.attributes.position.count }; };
const cache = new Map();
const shape = (key, make) => { if (!cache.has(key)) cache.set(key, base(make())); return cache.get(key); };
const BOX = () => shape('box', () => new THREE.BoxGeometry(1, 1, 1));
const CYL = (taper = 1, seg = 14) => shape(`cyl:${taper}:${seg}`, () => new THREE.CylinderGeometry(taper, 1, 1, seg));
const BALL = () => shape('ball', () => new THREE.SphereGeometry(1, 16, 10));
const HALF = () => shape('half', () => new THREE.SphereGeometry(1, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2));
const CONE = () => shape('cone', () => new THREE.ConeGeometry(1, 1, 12));
const CAPS = (ratio) => shape(`caps:${ratio}`, () => new THREE.CapsuleGeometry(1, ratio, 4, 12));
const RING = (tube) => shape(`ring:${tube}`, () => new THREE.TorusGeometry(1, tube, 6, 18));

const _m = new THREE.Matrix4(); const _p = new THREE.Vector3(); const _q = new THREE.Quaternion(); const _s = new THREE.Vector3(); const _e = new THREE.Euler();
const _v = new THREE.Vector3(); const _n3 = new THREE.Matrix3(); const _c = new THREE.Color(); const _full = new THREE.Matrix4();

export class Batch {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.stack = [new THREE.Matrix4()]; }
  // Everything written inside fn stands at (x, z), turned by ry, as one piece of furniture.
  at(x, z, ry, fn, y = 0) { const m = new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(1, 1, 1)); this.stack.push(this.stack.at(-1).clone().multiply(m)); fn(this); this.stack.pop(); return this; }
  put(b, x, y, z, sx, sy, sz, colour, rx = 0, ry = 0, rz = 0) {
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz));
    _full.multiplyMatrices(this.stack.at(-1), _m); _n3.getNormalMatrix(_full); _c.set(colour);
    for (let i = 0; i < b.count; i++) {
      _v.fromArray(b.pos, i * 3).applyMatrix4(_full); this.p.push(_v.x, _v.y, _v.z);
      _v.fromArray(b.nor, i * 3).applyMatrix3(_n3).normalize(); this.n.push(_v.x, _v.y, _v.z);
      this.c.push(_c.r, _c.g, _c.b); this.u.push(0, 0);
    }
    return this;
  }
  // The centre of every piece is at (x, y, z).
  box(w, h, d, x, y, z, colour, ry = 0, rx = 0, rz = 0) { return this.put(BOX(), x, y, z, w, h, d, colour, rx, ry, rz); }
  cyl(r, h, x, y, z, colour, taper = 1, rx = 0, rz = 0) { return this.put(CYL(taper), x, y, z, r, h, r, colour, rx, 0, rz); }
  ball(r, x, y, z, colour, sx = 1, sy = 1, sz = 1) { return this.put(BALL(), x, y, z, r * sx, r * sy, r * sz, colour); }
  half(r, x, y, z, colour, sy = 1, rx = 0) { return this.put(HALF(), x, y, z, r, r * sy, r, colour, rx); }
  cone(r, h, x, y, z, colour, rx = 0, rz = 0) { return this.put(CONE(), x, y, z, r, h, r, colour, rx, 0, rz); }
  caps(r, len, x, y, z, colour, rx = 0, rz = 0) { return this.put(CAPS(Math.round((len / r) * 10) / 10), x, y, z, r, r, r, colour, rx, 0, rz); }
  ring(r, x, y, z, colour, tube = 0.12, rx = 0, ry = 0) { return this.put(RING(tube), x, y, z, r, r, r, colour, rx, ry); }
  // A flat piece of floor seen from above. Its picture repeats every 1 / k units, laid out by its place in the
  // world, so two pieces that touch show no seam.
  floor(x, z, w, d, y, colour = 0xffffff, k = 0.25) {
    _c.set(colour); const m = this.stack.at(-1);
    for (const [px, pz] of [[x, z], [x, z + d], [x + w, z + d], [x, z], [x + w, z + d], [x + w, z]]) {
      _v.set(px, y, pz).applyMatrix4(m); this.p.push(_v.x, _v.y, _v.z); this.n.push(0, 1, 0); this.c.push(_c.r, _c.g, _c.b); this.u.push(_v.x * k, _v.z * k);
    }
    return this;
  }
  get empty() { return this.p.length === 0; }
  mesh(material, { cast = false, receive = true } = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, material); mesh.castShadow = cast; mesh.receiveShadow = receive;
    return mesh;
  }
}

// ---------- pictures made on a canvas ----------

export function canvasTexture(w, h, draw, { repeat = false } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) { t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; }
  return t;
}
// The same picture every time: a small generator with a fixed start, never Math.random.
const dice = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
// What a desk screen shows: an editor with lines of code. The screen's own colour (dark when off, the bot's colour
// while it works) is multiplied in, so one texture serves every screen.
export const screenTexture = () => canvasTexture(256, 160, (g, w, h) => {
  const r = dice(29); g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); g.fillStyle = '#aeb5c8'; g.fillRect(0, 0, w, 16); g.fillStyle = '#d5d9e4'; g.fillRect(0, 16, 34, h - 16);
  for (let y = 28, depth = 0; y < h - 8; y += 12) {
    const roll = r(); if (roll < 0.14) continue; depth = Math.max(0, Math.min(3, depth + (roll > 0.8 ? 1 : roll < 0.3 ? -1 : 0)));
    g.fillStyle = '#8f98b3'; g.fillRect(10, y, 14, 5);
    let x = 44 + depth * 14; for (let i = 0, n = 1 + Math.floor(r() * 4); i < n && x < w - 30; i++) { const len = 14 + r() * 46; g.fillStyle = ['#4a5270', '#6b7391', '#39405c'][i % 3]; g.fillRect(x, y, Math.min(len, w - 12 - x), 5); x += len + 7; }
  }
});

export function floorTextures() {
  const wood = canvasTexture(256, 256, (g, w, h) => {
    const r = dice(7); g.fillStyle = '#c59a6a'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) {
      const shift = (y / 32) % 2 ? 64 : 0;
      for (let x = -128; x < w; x += 128) { const t = 0.9 + r() * 0.2; g.fillStyle = `rgb(${Math.round(197 * t)},${Math.round(154 * t)},${Math.round(106 * t)})`; g.fillRect(x + shift + 1, y + 1, 126, 30); }
      for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(90,60,30,${0.05 + r() * 0.07})`; g.fillRect(r() * w, y + r() * 30, 20 + r() * 50, 1); }
    }
  }, { repeat: true });
  const carpet = canvasTexture(128, 128, (g, w, h) => {
    // pale, so that each carpet takes its own colour from the floor piece it lies on
    const r = dice(11); g.fillStyle = '#d3d8e2'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) { g.fillStyle = r() > 0.5 ? 'rgba(255,255,255,.22)' : 'rgba(0,0,30,.1)'; g.fillRect(r() * w, r() * h, 2, 2); }
    g.strokeStyle = 'rgba(0,0,30,.08)'; g.lineWidth = 2; g.strokeRect(0, 0, w, h);
  }, { repeat: true });
  const stone = canvasTexture(256, 256, (g, w, h) => {
    const r = dice(3); g.fillStyle = '#8d9099'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 64) for (let x = 0; x < w; x += 64) { const t = 0.86 + r() * 0.22; g.fillStyle = `rgb(${Math.round(176 * t)},${Math.round(178 * t)},${Math.round(186 * t)})`; g.fillRect(x + 2, y + 2, 60, 60); }
    for (let i = 0; i < 500; i++) { g.fillStyle = 'rgba(40,40,50,.08)'; g.fillRect(r() * w, r() * h, 2, 2); }
  }, { repeat: true });
  const grass = canvasTexture(256, 256, (g, w, h) => {
    const r = dice(5); g.fillStyle = '#5d9a52'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 5200; i++) { g.fillStyle = ['rgba(120,180,90,.35)', 'rgba(50,110,50,.3)', 'rgba(150,200,110,.2)'][Math.floor(r() * 3)]; g.fillRect(r() * w, r() * h, 2, 3); }
  }, { repeat: true });
  return { wood, carpet, stone, grass };
}

// ---------- furniture: each writes into a batch, at its own origin, facing +z ----------

const INK = 0x2b2f44; const STEEL = 0x8b90a3; const WOOD = 0xa9784d; const PALE = 0xf1ece3;

export const desk = (b, top = 0xe8dcc8) => b.box(1.9, 0.08, 0.9, 0, 0.76, 0, top).box(0.08, 0.74, 0.8, -0.86, 0.37, 0, STEEL).box(0.08, 0.74, 0.8, 0.86, 0.37, 0, STEEL).box(0.34, 0.03, 0.22, 0, 0.815, -0.2, INK).box(0.05, 0.3, 0.05, 0, 0.95, -0.2, INK);
export const chair = (b, colour = 0x3b4160) => b.cyl(0.05, 0.42, 0, 0.21, 0, STEEL).cyl(0.3, 0.05, 0, 0.03, 0, STEEL).box(0.52, 0.1, 0.5, 0, 0.46, 0, colour).box(0.5, 0.56, 0.09, 0, 0.82, -0.24, colour);
export const stool = (b, colour = 0xd9a35c) => b.cyl(0.05, 0.62, 0, 0.31, 0, STEEL).cyl(0.24, 0.07, 0, 0.66, 0, colour);
export const plant = (b, s = 1) => b.cyl(0.26 * s, 0.42 * s, 0, 0.21 * s, 0, 0xc9714a, 1.25).ball(0.4 * s, 0, 0.78 * s, 0, 0x3f8f4f, 1, 1.1, 1).ball(0.28 * s, 0.22 * s, 1.08 * s, 0.06 * s, 0x58a85e).ball(0.25 * s, -0.2 * s, 1.0 * s, -0.1 * s, 0x2f7a43);
export const shelf = (b) => {
  b.box(1.7, 1.9, 0.36, 0, 0.95, 0, WOOD);
  const books = [0xd9534f, 0x4f8ad9, 0xe3ad2f, 0x4fae7a, 0x8e6ad8, 0xe08a3c];
  for (let row = 0; row < 3; row++) { b.box(1.56, 0.5, 0.04, 0, 0.42 + row * 0.6, 0.17, 0x7a5636); for (let i = 0; i < 7; i++) b.box(0.13, 0.34 + ((i + row) % 3) * 0.05, 0.2, -0.62 + i * 0.2, 0.36 + row * 0.6, 0.2, books[(i + row * 2) % books.length]); }
  return b;
};
export const sofa = (b, colour = 0xd9735a) => b.box(3.1, 0.42, 0.95, 0, 0.3, 0, colour).box(3.1, 0.62, 0.22, 0, 0.74, -0.38, colour).box(0.24, 0.6, 0.95, -1.5, 0.5, 0, colour).box(0.24, 0.6, 0.95, 1.5, 0.5, 0, colour).box(0.9, 0.12, 0.7, -0.98, 0.56, 0.06, 0xf3d9c6).box(0.9, 0.12, 0.7, 0, 0.56, 0.06, 0xf3d9c6).box(0.9, 0.12, 0.7, 0.98, 0.56, 0.06, 0xf3d9c6);
export const poolTable = (b) => {
  b.box(2.9, 0.2, 1.65, 0, 0.82, 0, 0x6b4226).box(2.6, 0.06, 1.36, 0, 0.93, 0, 0x2f8f5b);
  for (const [x, z] of [[-1.25, -0.65], [1.25, -0.65], [-1.25, 0.65], [1.25, 0.65]]) b.box(0.18, 0.74, 0.18, x, 0.37, z, 0x4e2f1a);
  [[0xffffff, -0.7, 0.1], [0xd9534f, 0.5, -0.2], [0xe3ad2f, 0.62, 0.02], [0x2f5fd0, 0.74, -0.24], [0x111111, 0.86, 0.14], [0x8e6ad8, 0.36, 0.3]].forEach(([c, x, z]) => b.ball(0.07, x, 1.03, z, c));
  return b.cyl(0.025, 1.7, -0.2, 1.0, 0.5, 0xe8d4a8, 0.6, 0, Math.PI / 2 - 0.05);
};
// The cabinet only: its lit screen and sign go into the glow batch.
export const arcade = (b, colour) => b.box(0.86, 1.9, 0.8, 0, 0.95, 0, colour).box(0.9, 0.12, 0.5, 0, 1.02, 0.42, INK, 0, -0.35).cyl(0.03, 0.14, -0.14, 1.12, 0.5, 0xd9534f).ball(0.05, -0.14, 1.2, 0.5, 0xd9534f).ball(0.04, 0.1, 1.1, 0.5, 0xe3ad2f).ball(0.04, 0.22, 1.1, 0.5, 0x4f8ad9);
export const arcadeGlow = (g, colour) => g.box(0.66, 0.5, 0.03, 0, 1.45, 0.41, colour).box(0.8, 0.2, 0.03, 0, 1.82, 0.41, 0xfff0b3);
export const coffee = (b) => b.box(3.4, 0.9, 0.7, 0, 0.45, 0, 0x4a4f66).box(3.5, 0.06, 0.78, 0, 0.93, 0, PALE).box(0.5, 0.56, 0.44, -1.1, 1.24, 0, 0x2b2f44).cyl(0.07, 0.14, -1.1, 1.03, 0.26, 0xffffff).cyl(0.07, 0.13, 0.2, 1.02, 0.1, 0xd9534f).cyl(0.07, 0.13, 0.45, 1.02, -0.05, 0x4f8ad9).cyl(0.07, 0.13, 0.7, 1.02, 0.12, 0xe3ad2f).box(0.5, 0.34, 0.4, 1.2, 1.13, 0, 0xf1ece3);
export const highTable = (b) => b.cyl(0.05, 1.02, 0, 0.51, 0, STEEL).cyl(0.34, 0.04, 0, 0.02, 0, STEEL).cyl(0.52, 0.05, 0, 1.05, 0, 0xe8dcc8);
export const counter = (b, colour = 0x5b6abf) => b.box(3.2, 1.02, 0.6, 0, 0.51, 0, colour).box(3.34, 0.06, 0.74, 0, 1.05, 0, PALE).box(0.5, 0.36, 0.05, -0.9, 1.26, 0.1, INK);
export const lampPost = (b, g) => { b.cyl(0.05, 2.5, 0, 1.25, 0, 0x3b4160).cyl(0.2, 0.06, 0, 0.03, 0, 0x3b4160); g.ball(0.24, 0, 2.62, 0, 0xffe0a3); return b; };
export const floorLamp = (b, g) => { b.cyl(0.035, 1.5, 0, 0.75, 0, STEEL).cyl(0.18, 0.04, 0, 0.02, 0, STEEL); g.cyl(0.24, 0.34, 0, 1.62, 0, 0xffd99a, 0.7); return b; };
export const tree = (b, s = 1, tone = 0) => {
  const leaves = [0x3f8f4f, 0x4c9a52, 0x2f7a43, 0x6aa84f]; const c = leaves[tone % 4];
  return b.cyl(0.22 * s, 1.6 * s, 0, 0.8 * s, 0, 0x7a5636, 0.7).ball(1.15 * s, 0, 2.5 * s, 0, c, 1, 0.95, 1).ball(0.8 * s, 0.6 * s, 3.2 * s, 0.2 * s, leaves[(tone + 1) % 4]).ball(0.7 * s, -0.55 * s, 3.05 * s, -0.3 * s, leaves[(tone + 2) % 4]);
};
export const whiteboardFrame = (b, w, h) => b.box(w + 0.24, h + 0.24, 0.08, 0, 0, 0, 0xd7dbe6).box(w * 0.5, 0.06, 0.16, 0, -h / 2 - 0.14, 0.08, STEEL);
// A wall from (x1, z1) to (x2, z2), standing on the ground.
export function wall(b, x1, z1, x2, z2, h, colour, t = 0.22) {
  const len = Math.hypot(x2 - x1, z2 - z1); if (len < 0.01) return b;
  return b.box(len, h, t, (x1 + x2) / 2, h / 2, (z1 + z2) / 2, colour, -Math.atan2(z2 - z1, x2 - x1));
}

// ---------- light, by JB's clock ----------

const DAY = { sky: 0xbfd9f2, sun: 0xfff4e0, sunPower: 2.4, skyLight: 0xdfeeff, ground: 0x6d7f5a, skyPower: 1.25, glow: 0.82, expo: 1.0 };
const EVENING = { sky: 0x1b2140, sun: 0xaebfff, sunPower: 0.75, skyLight: 0x8ea0d8, ground: 0x2a2f44, skyPower: 0.95, glow: 1.0, expo: 1.05 };
const MOON = [-0.55, 1.25, 0.75];

// hours: the time on JB's own clock as a number, 13.5 for 13:30. Full day from 07:00 to 18:00, evening after
// 19:00 and before 06:00, and the hour between them is dawn or dusk. The sun rises in the east at 06:00, stands
// highest at 12:30 and sets in the west at 19:00, so the shadows turn with the day.
export function palette(hours) {
  const h = ((Number(hours) % 24) + 24) % 24;
  const k = h < 6 ? 0 : h < 7 ? h - 6 : h <= 18 ? 1 : h < 19 ? 19 - h : 0; // how much of the day look
  const low = 4 * k * (1 - k);                                             // 1 in the middle of dawn or dusk
  const colour = (a, b, warm, much) => { const c = new THREE.Color(a).lerp(new THREE.Color(b), k); return c.lerp(new THREE.Color(warm), low * much).getHex(); };
  const n = (a, b) => a + (b - a) * k;
  const t = Math.min(1, Math.max(0, (h - 6) / 13)); const up = Math.sin(Math.PI * t);
  const sunAt = [-Math.cos(Math.PI * t), 0.3 + 0.95 * up, 0.75].map((v, i) => MOON[i] + (v - MOON[i]) * k);
  return {
    day: k >= 0.5, k, sunAt,
    sky: colour(EVENING.sky, DAY.sky, 0xf0a988, 0.55), fog: colour(EVENING.sky, DAY.sky, 0xf0a988, 0.55),
    sun: colour(EVENING.sun, DAY.sun, 0xff9d5c, 0.7), sunPower: n(EVENING.sunPower, DAY.sunPower) * (0.75 + 0.25 * (k < 1 ? 1 : up)),
    skyLight: colour(EVENING.skyLight, DAY.skyLight, 0xffc9a8, 0.4), ground: colour(EVENING.ground, DAY.ground, 0x6b5a4a, 0.3), skyPower: n(EVENING.skyPower, DAY.skyPower),
    glow: n(EVENING.glow, DAY.glow), expo: n(EVENING.expo, DAY.expo),
  };
}
export const clockHours = (d = new Date()) => d.getHours() + d.getMinutes() / 60;

// One sun with soft shadows and a sky light. The lamps are lit shapes, not lights: they cast nothing and cost nothing.
export function lights(scene, bounds) {
  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 1); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04; sun.shadow.radius = 5;
  scene.add(sun); scene.add(sun.target);
  let box = bounds; let from = MOON;
  const place = () => {
    const cx = box.x + box.w / 2; const cz = box.z + box.d / 2; const half = Math.hypot(box.w, box.d) / 2 + 6;
    const len = Math.hypot(...from); const far = half * 2 + 40;
    sun.target.position.set(cx, 0, cz); sun.position.set(cx + (from[0] / len) * far, (from[1] / len) * far, cz + (from[2] / len) * far);
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: far + half * 2 }); sun.shadow.camera.updateProjectionMatrix();
  };
  place();
  return {
    fit(r) { box = r; place(); },
    apply(p) { hemi.color.set(p.skyLight); hemi.groundColor.set(p.ground); hemi.intensity = p.skyPower; sun.color.set(p.sun); sun.intensity = p.sunPower; from = p.sunAt; place(); },
  };
}

// ---------- outside: the park, the courts, the canteen and the snack bar ----------
// These take a place in the world (x, z), not a batch transform, because each writes into more than one mesh.

const LINE = 0xf4f6f8;
// A painted line that follows a circle, as short straight pieces lying on the ground.
export function arcLine(b, cx, cz, r, from, to, n, y = 0.068, colour = LINE) {
  const step = (to - from) / n;
  for (let i = 0; i < n; i++) { const a = from + (i + 0.5) * step; b.box(r * Math.abs(step) * 1.06, 0.01, 0.1, cx + r * Math.cos(a), y, cz + r * Math.sin(a), colour, Math.atan2(-Math.cos(a), -Math.sin(a))); }
  return b;
}

// A basketball half court. (ox, oz) is the middle of the baseline under the hoop; the court runs 14.5 towards +z.
// → the place of the rim, for the ball.
export function hoopCourt(b, ox, oz) {
  b.box(16, 0.06, 15.6, ox, 0.03, oz + 7.3, 0x2f6f8f).box(4.9, 0.062, 5.8, ox, 0.03, oz + 3.4, 0xd9683c);
  const line = (w, d, x, z) => b.box(w, 0.01, d, ox + x, 0.068, oz + z, LINE);
  line(15, 0.1, 0, 0.5); line(15, 0.1, 0, 14.5); line(0.1, 14, -7.5, 7.5); line(0.1, 14, 7.5, 7.5);
  line(0.1, 5.8, -2.45, 3.4); line(0.1, 5.8, 2.45, 3.4); line(4.9, 0.1, 0, 6.3);
  arcLine(b, ox, oz + 6.3, 1.8, 0, Math.PI, 10); arcLine(b, ox, oz + 1.6, 6.6, 0.1, Math.PI - 0.1, 22);
  // the hoop: post, arm, board, rim and net
  b.cyl(0.11, 3.4, ox, 1.7, oz - 0.35, 0x3b4160).box(0.14, 0.14, 1.3, ox, 3.3, oz + 0.3, 0x3b4160).box(1.8, 1.1, 0.06, ox, 3.4, oz + 0.95, LINE).box(0.62, 0.46, 0.02, ox, 3.25, oz + 0.99, 0xd9683c).box(0.5, 0.34, 0.022, ox, 3.25, oz + 0.992, LINE);
  b.ring(0.24, ox, 3.05, oz + 1.3, 0xff6b1a, 0.1, Math.PI / 2).cyl(0.19, 0.42, ox, 2.83, oz + 1.3, 0xe6e9f0, 1.25);
  return [ox, 3.05, oz + 1.3];
}

// A pickleball court, 13.41 by 6.1, with its long side along x and (cx, cz) under the net.
export function pickleCourt(b, cx, cz) {
  b.box(17, 0.06, 9.6, cx, 0.03, cz, 0x2e7d5b).box(13.41, 0.064, 6.1, cx, 0.032, cz, 0x2f6fb0).box(4.27, 0.066, 6.1, cx, 0.033, cz, 0x66a9de);
  const line = (w, d, x, z) => b.box(w, 0.01, d, cx + x, 0.072, cz + z, LINE);
  line(13.41, 0.08, 0, -3.05); line(13.41, 0.08, 0, 3.05);
  for (const s of [-1, 1]) { line(0.08, 6.1, s * 6.705, 0); line(0.08, 6.1, s * 2.135, 0); line(4.57, 0.08, s * 4.42, 0); }
  b.box(0.05, 0.82, 6.7, cx, 0.47, cz, 0x3a4258).box(0.08, 0.07, 6.7, cx, 0.9, cz, LINE).cyl(0.05, 0.95, cx, 0.475, cz - 3.4, STEEL).cyl(0.05, 0.95, cx, 0.475, cz + 3.4, STEEL);
  return b;
}

export const bench = (b, colour = WOOD) => b.box(1.9, 0.08, 0.5, 0, 0.46, 0, colour).box(1.9, 0.45, 0.07, 0, 0.82, -0.24, colour).box(0.08, 0.46, 0.46, -0.8, 0.23, 0, 0x3b4160).box(0.08, 0.46, 0.46, 0.8, 0.23, 0, 0x3b4160);
export const fountain = (b) => b.cyl(2.3, 0.5, 0, 0.25, 0, 0x9aa0ad).cyl(2.0, 0.06, 0, 0.5, 0, 0x5fb3e6).cyl(0.22, 1.5, 0, 1.0, 0, 0x9aa0ad).cyl(0.75, 0.2, 0, 1.76, 0, 0x9aa0ad, 1.35).cyl(0.92, 0.04, 0, 1.86, 0, 0x8fd0f5).cone(0.13, 0.75, 0, 2.25, 0, 0xd7efff);
export function flowerBed(b, shift = 0) {
  b.box(3.2, 0.22, 1.8, 0, 0.11, 0, 0x6b4a2e);
  const petals = [0xff6b8b, 0xffd23f, 0xb39ddb, 0xffffff, 0xff8a5c];
  for (let i = 0; i < 10; i++) { const x = -1.25 + (i % 5) * 0.62; const z = i < 5 ? -0.42 : 0.42; b.ball(0.16, x, 0.36, z + ((i + shift) % 2) * 0.12, petals[(i + shift) % 5]).ball(0.2, x + 0.3, 0.27, z - 0.1, 0x3f8f4f, 1, 0.7, 1); }
  return b;
}
export const yogaMat = (b, colour) => b.box(0.8, 0.03, 1.9, 0, 0.02, 0, colour).box(0.8, 0.032, 0.12, 0, 0.02, -0.7, 0xffffff);
// A long canteen table with a bench on each side and plates on it.
export function canteenTable(b) {
  b.box(3.4, 0.08, 0.9, 0, 0.78, 0, 0xe8dcc8).box(0.1, 0.76, 0.8, -1.5, 0.38, 0, STEEL).box(0.1, 0.76, 0.8, 1.5, 0.38, 0, STEEL);
  for (const s of [-1, 1]) b.box(3.2, 0.07, 0.36, 0, 0.46, s * 0.85, 0xd9a35c).box(0.08, 0.44, 0.3, -1.4, 0.22, s * 0.85, STEEL).box(0.08, 0.44, 0.3, 1.4, 0.22, s * 0.85, STEEL);
  const food = [0xd9534f, 0xe3ad2f, 0x4fae7a, 0xf1ece3];
  [[-1.0, -0.2], [0.1, 0.22], [1.05, -0.18], [-0.45, 0.2]].forEach(([x, z], i) => { b.cyl(0.19, 0.025, x, 0.835, z, 0xffffff).ball(0.11, x, 0.88, z, food[i], 1, 0.6, 1); if (i % 2 === 0) b.cyl(0.05, 0.14, x + 0.3, 0.89, z + 0.05, 0x9fd3ff); });
  return b;
}
// The line where the food is given out: a counter with a glass guard, warm trays, a stack of plates and the menu.
export function servery(b, g) {
  b.box(8, 0.95, 0.9, 0, 0.475, 0, 0x4a4f66).box(8.1, 0.06, 1.0, 0, 0.98, 0, PALE).box(8.2, 0.04, 0.35, 0, 0.99, 0.62, STEEL);
  const dish = [0xd9683c, 0xe3ad2f, 0x4fae7a, 0xb5651d, 0xf4e3b1];
  for (let i = 0; i < 5; i++) b.box(1.1, 0.1, 0.6, -2.9 + i * 1.3, 1.05, -0.05, STEEL).box(0.98, 0.06, 0.48, -2.9 + i * 1.3, 1.09, -0.05, dish[i]);
  for (let i = 0; i < 6; i++) b.cyl(0.17, 0.02, 3.55, 1.02 + i * 0.022, 0.1, 0xffffff);
  b.box(6.4, 1.3, 0.08, -0.6, 2.35, -0.55, 0x22263a); // the menu board
  for (let i = 0; i < 4; i++) g.box(1.3, 0.12, 0.02, -2.9 + i * 1.55, 2.72, -0.5, 0xffd99a).box(1.1, 0.07, 0.02, -2.9 + i * 1.55, 2.45, -0.5, 0xe6e9f0).box(0.8, 0.07, 0.02, -3.05 + i * 1.55, 2.25, -0.5, 0xe6e9f0);
  return b;
}
// A vending machine: the cabinet goes into the solid mesh, its lit front into the glow mesh.
export function vending(b, g, colour, lit) {
  b.box(1.0, 1.95, 0.8, 0, 0.975, 0, colour).box(0.3, 0.5, 0.02, 0.28, 1.1, 0.41, 0x22263a).box(0.7, 0.16, 0.02, -0.08, 0.3, 0.41, 0x22263a);
  g.box(0.56, 1.25, 0.02, -0.14, 1.2, 0.41, lit);
  const cans = [0xd9534f, 0x4f8ad9, 0xe3ad2f, 0x4fae7a];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) g.box(0.1, 0.18, 0.025, -0.3 + c * 0.16, 1.68 - r * 0.3, 0.413, cans[(r + c) % 4]);
  return b;
}
// The snack bar: a kiosk with a striped awning, a counter with jars and a drinks tap.
export function snackKiosk(b, g) {
  b.box(5.2, 1.05, 1.0, 0, 0.525, 0, 0xd9534f).box(5.4, 0.07, 1.25, 0, 1.085, 0.05, PALE).box(5.2, 2.6, 0.14, 0, 1.3, -1.3, 0x7a5636).box(0.14, 2.6, 1.3, -2.6, 1.3, -0.7, 0x7a5636).box(0.14, 2.6, 1.3, 2.6, 1.3, -0.7, 0x7a5636);
  for (let i = 0; i < 8; i++) b.box(0.69, 0.08, 2.0, -2.42 + i * 0.69, 2.72, -0.05, i % 2 ? 0xf4f6f8 : 0xd9534f, 0, 0.22);
  const jar = [0xffd23f, 0xff8a5c, 0xb39ddb, 0x4fae7a];
  for (let i = 0; i < 4; i++) b.cyl(0.13, 0.3, -2.0 + i * 0.5, 1.27, -0.15, jar[i]).cyl(0.14, 0.04, -2.0 + i * 0.5, 1.44, -0.15, STEEL);
  b.box(0.5, 0.55, 0.4, 1.7, 1.39, -0.15, STEEL).cyl(0.05, 0.14, 1.55, 1.19, 0.12, 0xffffff).cyl(0.05, 0.14, 1.85, 1.19, 0.12, 0xffffff);
  b.box(2.4, 0.9, 0.06, 0, 1.9, -1.2, 0x22263a);
  for (let i = 0; i < 3; i++) g.box(1.9 - i * 0.4, 0.09, 0.02, 0, 2.15 - i * 0.22, -1.16, i ? 0xe6e9f0 : 0xffd99a);
  return b;
}
// A round table under a parasol.
export const parasolTable = (b, colour) => b.cyl(0.05, 2.4, 0, 1.2, 0, STEEL).cyl(0.6, 0.05, 0, 0.74, 0, PALE).cyl(0.3, 0.04, 0, 0.02, 0, STEEL).cone(1.5, 0.55, 0, 2.5, 0, colour);
