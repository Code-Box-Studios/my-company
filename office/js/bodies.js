// A figure built from a look (looks.js). The whole figure is one mesh: its origin is at its feet and it faces +z.
// Its two legs and two arms are runs of points inside that one mesh. poseFigure() turns each of them about its hip
// or shoulder, so a figure walks, sits and types without costing a second draw call.
import * as THREE from '../vendor/three/three.module.js';
import { Batch } from './dressing.js';

const shade = (hex, k) => { const c = new THREE.Color(hex); c.multiplyScalar(k); return c.getHex(); };
const INK = 0x1d2033; const WHITE = 0xf4f6f8; const EYE = 0xfafcff; const STEEL = 0x8b90a3;

// Half the width and half the depth of the body, in parts of the height.
const BUILD = { tall: [0.15, 0.1], stocky: [0.21, 0.135], slim: [0.125, 0.09], round: [0.22, 0.2] };

function torso(b, look, H, w, d) {
  const y = 0.43 * H; const h = 0.44 * H; const c = look.outfit === 'lab-coat' ? WHITE : look.outfit === 'vest' ? 0x4a4f66 : look.colour;
  if (look.build === 'round') b.ball(1, 0, y, 0, c, w, h * 0.56, d);
  else if (look.build === 'slim') b.caps(w, h - 2 * w, 0, y, 0, c);
  else b.box(2 * w, h, 2 * d, 0, y, 0, c);
  return { y, h, c };
}

function outfit(b, look, H, w, d, t) {
  const front = d + 0.004 * H; const dark = shade(look.colour, 0.6);
  const lapel = (colour) => { b.box(0.05 * H, 0.2 * H, 0.012 * H, -0.045 * H, t.y + 0.1 * H, front, colour, 0, 0, 0.32).box(0.05 * H, 0.2 * H, 0.012 * H, 0.045 * H, t.y + 0.1 * H, front, colour, 0, 0, -0.32); };
  switch (look.outfit) {
    case 'blazer': b.box(0.07 * H, 0.2 * H, 0.008 * H, 0, t.y + 0.1 * H, front, WHITE); lapel(look.accent); b.box(0.02 * H, 0.02 * H, 0.012 * H, 0, t.y - 0.06 * H, front, look.accent); break;
    case 'suit': b.box(0.08 * H, 0.22 * H, 0.008 * H, 0, t.y + 0.09 * H, front, WHITE); lapel(shade(look.colour, 1.5)); b.box(0.028 * H, 0.17 * H, 0.012 * H, 0, t.y + 0.08 * H, front + 0.004 * H, look.accent); break;
    case 'hoodie': b.ball(0.13 * H, 0, t.y + 0.21 * H, -d * 0.75, dark, 1, 0.8, 0.8).box(w * 1.1, 0.085 * H, 0.014 * H, 0, t.y - 0.1 * H, front, dark).cyl(0.007 * H, 0.11 * H, -0.035 * H, t.y + 0.1 * H, front, look.accent).cyl(0.007 * H, 0.11 * H, 0.035 * H, t.y + 0.1 * H, front, look.accent); break;
    case 'lab-coat': b.box(0.02 * H, 0.4 * H, 0.008 * H, 0, t.y, front, 0xcfd5de).box(0.085 * H, 0.06 * H, 0.012 * H, w * 0.5, t.y + 0.07 * H, front, look.colour).box(2 * w + 0.01 * H, 0.05 * H, 2 * d + 0.01 * H, 0, t.y + 0.2 * H, 0, look.colour); break;
    case 'vest': b.box(2 * w + 0.014 * H, 0.3 * H, 2 * d + 0.014 * H, 0, t.y + 0.04 * H, 0, look.colour).box(2 * w + 0.02 * H, 0.03 * H, 2 * d + 0.02 * H, 0, t.y + 0.1 * H, 0, WHITE).box(2 * w + 0.02 * H, 0.03 * H, 2 * d + 0.02 * H, 0, t.y - 0.03 * H, 0, WHITE); break;
    case 'trench': b.box(2 * w + 0.03 * H, 0.2 * H, 2 * d + 0.03 * H, 0, 0.19 * H, 0, look.colour).box(2 * w + 0.02 * H, 0.03 * H, 2 * d + 0.02 * H, 0, t.y - 0.05 * H, 0, dark).box(0.05 * H, 0.05 * H, 0.016 * H, 0, t.y - 0.05 * H, front, look.accent).box(2 * w, 0.07 * H, 0.03 * H, 0, t.y + 0.23 * H, -d * 0.6, dark); break;
    case 'polo': b.box(0.11 * H, 0.03 * H, 0.012 * H, 0, t.y + 0.2 * H, front, look.accent).box(0.025 * H, 0.12 * H, 0.01 * H, 0, t.y + 0.13 * H, front, look.accent); break;
    case 'fur': b.ball(1, 0, t.y - 0.03 * H, d * 0.55, look.accent === '#ff8a5c' ? 0xffffff : look.accent, w * 0.62, 0.15 * H, d * 0.6).ball(0.05 * H, 0, t.y - 0.02 * H, -d - 0.02 * H, 0xffffff); break;
    default:
  }
  // A visitor wears a lanyard with a badge, in the colour of its engine.
  if (look.visitor) b.box(0.012 * H, 0.2 * H, 0.008 * H, -0.03 * H, t.y + 0.11 * H, front, look.colour, 0, 0, 0.16).box(0.012 * H, 0.2 * H, 0.008 * H, 0.03 * H, t.y + 0.11 * H, front, look.colour, 0, 0, -0.16).box(0.07 * H, 0.085 * H, 0.012 * H, 0, t.y - 0.02 * H, front + 0.004 * H, WHITE).box(0.07 * H, 0.022 * H, 0.014 * H, 0, t.y + 0.01 * H, front + 0.005 * H, look.colour);
}

function head(b, look, H) {
  const y = 0.81 * H; const person = look.outfit === 'suit'; const c = person ? 0xe9b996 : look.outfit === 'fur' ? look.colour : look.accent;
  let top = y; let r = 0.14 * H; let front = r;
  b.cyl(0.04 * H, 0.06 * H, 0, 0.675 * H, 0, person ? 0xe9b996 : STEEL);
  switch (look.head) {
    case 'square': r = 0.135 * H; b.box(2 * r, 2 * r * 0.92, 2 * r * 0.9, 0, y, 0, c); top = y + r * 0.92; front = r * 0.9; break;
    case 'capsule': r = 0.115 * H; b.caps(r, 0.1 * H, 0, y + 0.02 * H, 0, c); top = y + 0.07 * H + r; front = r; break;
    case 'dome': r = 0.14 * H; b.cyl(r, 0.13 * H, 0, y - 0.045 * H, 0, c).half(r, 0, y + 0.02 * H, 0, c); top = y + 0.02 * H + r; front = r; break;
    default: r = 0.15 * H; b.ball(r, 0, y, 0, c); top = y + r; front = r * 0.96;
  }
  return { y, r, top, front, c, person };
}

function face(b, look, H, h) {
  const z = h.front + 0.004 * H; const y = h.y + 0.012 * H; const e = 0.05 * H;
  if (!h.person && look.outfit !== 'fur') b.box(h.r * 1.5, h.r * 0.62, 0.012 * H, 0, y, z - 0.004 * H, INK);
  const eye = h.person || look.outfit === 'fur' ? INK : EYE;
  switch (look.face) {
    case 'bar': b.box(h.r * 1.1, 0.02 * H, 0.012 * H, 0, y, z, eye); break;
    case 'glasses': b.ring(0.036 * H, -e, y, z, h.person ? INK : EYE, 0.2).ring(0.036 * H, e, y, z, h.person ? INK : EYE, 0.2).box(0.03 * H, 0.008 * H, 0.008 * H, 0, y, z, h.person ? INK : EYE).ball(0.012 * H, -e, y, z, eye).ball(0.012 * H, e, y, z, eye); break;
    case 'wide': b.ball(0.03 * H, -e * 1.1, y, z, eye, 1, 1, 0.4).ball(0.03 * H, e * 1.1, y, z, eye, 1, 1, 0.4); break;
    case 'sleepy': b.box(0.05 * H, 0.012 * H, 0.012 * H, -e, y - 0.004 * H, z, eye, 0, 0, -0.2).box(0.05 * H, 0.012 * H, 0.012 * H, e, y - 0.004 * H, z, eye, 0, 0, 0.2); break;
    default: b.ball(0.019 * H, -e, y, z, eye, 1, 1, 0.4).ball(0.019 * H, e, y, z, eye, 1, 1, 0.4);
  }
  if (look.outfit === 'fur') b.ball(0.016 * H, 0, y - 0.035 * H, z + 0.004 * H, 0xff9aa2);
}

function crown(b, look, H, h) {
  const a = look.accent; const c = look.colour;
  switch (look.top) {
    case 'antenna': b.cyl(0.008 * H, 0.12 * H, 0, h.top + 0.06 * H, 0, STEEL).ball(0.028 * H, 0, h.top + 0.13 * H, 0, 0xff6b5e); break;
    case 'twin-antenna': b.cyl(0.007 * H, 0.1 * H, -0.06 * H, h.top + 0.04 * H, 0, STEEL, 1, 0, 0.3).cyl(0.007 * H, 0.1 * H, 0.06 * H, h.top + 0.04 * H, 0, STEEL, 1, 0, -0.3).ball(0.022 * H, -0.075 * H, h.top + 0.09 * H, 0, 0xffd166).ball(0.022 * H, 0.075 * H, h.top + 0.09 * H, 0, 0xffd166); break;
    case 'cap': b.half(h.r * 1.04, 0, h.top - h.r * 0.42, 0, c, 0.62).box(h.r * 1.5, 0.014 * H, h.r * 0.95, 0, h.top - h.r * 0.4, h.r * 1.1, c); break;
    case 'beanie': b.half(h.r * 1.06, 0, h.top - h.r * 0.55, 0, c, 0.82).cyl(h.r * 1.08, 0.035 * H, 0, h.top - h.r * 0.55, 0, shade(c, 0.7)).ball(0.035 * H, 0, h.top + h.r * 0.36, 0, a); break;
    case 'headphones': b.ring(h.r * 1.02, 0, h.top - h.r * 0.98, 0, INK, 0.09, 0, 0).cyl(0.045 * H, 0.04 * H, -h.r * 1.04, h.y, 0, c, 1, 0, Math.PI / 2).cyl(0.045 * H, 0.04 * H, h.r * 1.04, h.y, 0, c, 1, 0, Math.PI / 2); break;
    case 'visor': b.box(h.r * 2.1, 0.03 * H, h.r * 2.0, 0, h.y + h.r * 0.52, 0, c).box(h.r * 1.7, 0.012 * H, h.r * 0.8, 0, h.y + h.r * 0.5, h.r * 1.2, shade(c, 0.75)); break;
    case 'hard-hat': b.half(h.r * 1.1, 0, h.top - h.r * 0.5, 0, 0xffd23f, 0.8).cyl(h.r * 1.3, 0.02 * H, 0, h.top - h.r * 0.5, 0, 0xffd23f).box(0.03 * H, h.r * 0.75, h.r * 1.9, 0, h.top - h.r * 0.12, 0, 0xf2b705); break;
    case 'headset': b.ring(h.r * 1.02, 0, h.top - h.r * 0.98, 0, INK, 0.07, 0, 0).cyl(0.04 * H, 0.035 * H, -h.r * 1.04, h.y, 0, INK, 1, 0, Math.PI / 2).box(0.012 * H, 0.012 * H, h.r * 1.1, -h.r * 1.0, h.y - h.r * 0.45, h.r * 0.5, INK, 0, -0.25).ball(0.02 * H, -h.r * 0.86, h.y - h.r * 0.45, h.r * 1.02, 0xff6b5e); break;
    case 'bun': b.ball(0.055 * H, 0, h.top + 0.02 * H, -h.r * 0.25, shade(c, 0.7)).cyl(0.03 * H, 0.015 * H, 0, h.top - 0.012 * H, -h.r * 0.25, a); break;
    case 'mohawk': for (let i = 0; i < 5; i++) b.box(0.03 * H, (0.07 + 0.02 * Math.sin((i / 4) * Math.PI)) * H, 0.045 * H, 0, h.top + 0.015 * H, (i - 2) * 0.05 * H, c); break;
    case 'ears': b.caps(0.035 * H, 0.16 * H, -0.065 * H, h.top + 0.1 * H, 0, look.colour, 0, 0.14).caps(0.035 * H, 0.16 * H, 0.065 * H, h.top + 0.1 * H, 0, look.colour, 0, -0.14).caps(0.016 * H, 0.12 * H, -0.065 * H, h.top + 0.1 * H, 0.022 * H, 0xffb3ba, 0, 0.14).caps(0.016 * H, 0.12 * H, 0.065 * H, h.top + 0.1 * H, 0.022 * H, 0xffb3ba, 0, -0.14); break;
    default:
  }
  // JB has hair, not a helmet.
  if (h.person) b.half(h.r * 1.03, 0, h.y + h.r * 0.12, -h.r * 0.06, 0x3a2a1e, 0.95);
}

function prop(b, look, H, w, d) {
  const x = w + 0.075 * H; const y = 0.36 * H; const z = d + 0.07 * H;
  switch (look.prop) {
    case 'tablet': b.box(0.16 * H, 0.21 * H, 0.014 * H, x - 0.04 * H, y + 0.06 * H, z, INK, 0, -0.5).box(0.14 * H, 0.18 * H, 0.004 * H, x - 0.04 * H, y + 0.065 * H, z + 0.008 * H, 0x7fc8ff, 0, -0.5); break;
    case 'laptop': b.box(0.22 * H, 0.014 * H, 0.15 * H, 0, y + 0.02 * H, z + 0.04 * H, STEEL).box(0.22 * H, 0.14 * H, 0.012 * H, 0, y + 0.09 * H, z + 0.12 * H, STEEL, 0, 0.3).box(0.19 * H, 0.11 * H, 0.004 * H, 0, y + 0.09 * H, z + 0.112 * H, 0x9be7b4, 0, 0.3); break;
    case 'clipboard': b.box(0.15 * H, 0.2 * H, 0.012 * H, x - 0.05 * H, y + 0.05 * H, z, 0x9c6b3f, 0, -0.45).box(0.125 * H, 0.16 * H, 0.004 * H, x - 0.05 * H, y + 0.045 * H, z + 0.008 * H, WHITE, 0, -0.45).box(0.05 * H, 0.02 * H, 0.02 * H, x - 0.05 * H, y + 0.145 * H, z + 0.006 * H, STEEL, 0, -0.45); break;
    case 'wrench': b.cyl(0.014 * H, 0.26 * H, x, y + 0.08 * H, z - 0.04 * H, STEEL).box(0.07 * H, 0.05 * H, 0.02 * H, x, y + 0.22 * H, z - 0.04 * H, STEEL).box(0.03 * H, 0.03 * H, 0.03 * H, x, y + 0.235 * H, z - 0.04 * H, INK); break;
    case 'magnifier': b.cyl(0.012 * H, 0.15 * H, x, y + 0.02 * H, z, 0x5a4632).ring(0.06 * H, x, y + 0.155 * H, z, 0xd9a35c, 0.16).cyl(0.055 * H, 0.006 * H, x, y + 0.155 * H, z, 0xbfe6ff, 1, Math.PI / 2); break;
    case 'phone': b.box(0.05 * H, 0.1 * H, 0.014 * H, x - 0.02 * H, y + 0.02 * H, z, INK).box(0.04 * H, 0.08 * H, 0.004 * H, x - 0.02 * H, y + 0.02 * H, z + 0.008 * H, 0x9fe0ff); break;
    case 'mug': b.cyl(0.035 * H, 0.07 * H, x, y + 0.02 * H, z, WHITE).ring(0.022 * H, x + 0.04 * H, y + 0.02 * H, z, WHITE, 0.25).cyl(0.03 * H, 0.004 * H, x, y + 0.056 * H, z, 0x5a3a22); break;
    case 'carrot': b.cone(0.03 * H, 0.16 * H, x, y + 0.06 * H, z, 0xff8a3c, Math.PI).ball(0.03 * H, x, y + 0.15 * H, z, 0x4c9a52, 0.8, 1.2, 0.8); break;
    default:
  }
}

// → a THREE.Mesh. `material` is shared by every figure: one material with the colours kept in the mesh.
export function makeFigure(look, material) {
  const H = look.height; const [bw, bd] = BUILD[look.build] ?? BUILD.tall; const w = bw * H; const d = bd * H;
  const b = new Batch(); const limbs = []; const count = () => b.p.length / 3;
  // A limb is what fn writes: a run of points, and the place it turns about.
  const limb = (pivot, held, fn) => { const start = count(); fn(); limbs.push({ start, end: count(), pivot, held }); };
  const person = look.outfit === 'suit'; const legs = person ? look.colour : look.outfit === 'trench' ? look.colour : look.outfit === 'fur' ? look.colour : 0x2b2f44;
  for (const s of [-1, 1]) limb([s * w * 0.45, 0.23 * H, 0], false, () => b.cyl(0.05 * H, 0.22 * H, s * w * 0.45, 0.12 * H, 0, legs).box(0.1 * H, 0.04 * H, 0.15 * H, s * w * 0.45, 0.02 * H, 0.025 * H, look.outfit === 'fur' ? 0xffffff : INK));
  const t = torso(b, look, H, w, d);
  const sleeve = look.outfit === 'vest' ? 0x4a4f66 : t.c;
  const hand = person ? 0xe9b996 : look.outfit === 'fur' ? 0xffffff : look.accent;
  // The hand that carries something stays where its thing is: a laptop is held in both, anything else in the right.
  const carries = (s) => (HELD.has(look.prop) ? look.prop === 'laptop' || s > 0 : false);
  for (const s of [-1, 1]) limb([s * (w + 0.035 * H), 0.62 * H, 0], carries(s), () => b.cyl(0.04 * H, 0.27 * H, s * (w + 0.035 * H), 0.5 * H, 0.03 * H, sleeve, 1, -0.22, s * 0.1).ball(0.045 * H, s * (w + 0.05 * H), 0.365 * H, 0.07 * H, hand));
  outfit(b, look, H, w, d, t);
  const h = head(b, look, H);
  face(b, look, H, h); crown(b, look, H, h); prop(b, look, H, w, d);
  const mesh = b.mesh(material, { cast: true, receive: false });
  const g = mesh.geometry; g.attributes.position.setUsage(THREE.DynamicDrawUsage); g.attributes.normal.setUsage(THREE.DynamicDrawUsage);
  mesh.userData.height = H; mesh.userData.leg = 0.23 * H; mesh.userData.limbs = limbs; mesh.userData.pose = '';
  mesh.userData.rest = { p: Float32Array.from(g.attributes.position.array), n: Float32Array.from(g.attributes.normal.array) };
  return mesh;
}

const HELD = new Set(['tablet', 'laptop', 'clipboard', 'wrench', 'magnifier', 'phone', 'mug', 'carrot']);

// Turns the limbs of a figure: angles = [left leg, right leg, left arm, right arm] in radians, 0 as it was built,
// below 0 to the front. Only the points of the limbs are written again, and nothing is when the pose is the same.
export function poseFigure(mesh, angles) {
  const u = mesh.userData; const key = angles.map((a) => Math.round(a * 150)).join(' '); if (key === u.pose) return false; u.pose = key;
  const pos = mesh.geometry.attributes.position; const nor = mesh.geometry.attributes.normal; const P = pos.array; const N = nor.array; const p0 = u.rest.p; const n0 = u.rest.n;
  pos.clearUpdateRanges(); nor.clearUpdateRanges();
  u.limbs.forEach((L, k) => {
    const a = L.held ? 0 : angles[k]; const c = Math.cos(a); const s = Math.sin(a); const py = L.pivot[1]; const pz = L.pivot[2];
    for (let i = L.start * 3; i < L.end * 3; i += 3) {
      const dy = p0[i + 1] - py; const dz = p0[i + 2] - pz; P[i + 1] = py + dy * c - dz * s; P[i + 2] = pz + dy * s + dz * c;
      N[i + 1] = n0[i + 1] * c - n0[i + 2] * s; N[i + 2] = n0[i + 1] * s + n0[i + 2] * c;
    }
    pos.addUpdateRange(L.start * 3, (L.end - L.start) * 3); nor.addUpdateRange(L.start * 3, (L.end - L.start) * 3);
  });
  pos.needsUpdate = true; nor.needsUpdate = true;
  return true;
}

export const figureMaterial = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.02 });
