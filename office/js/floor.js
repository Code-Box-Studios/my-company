// The floor: the campus in 3D, the figures on it, the camera and the view from a bot's eyes.
//
// The PC comes first: a building is a handful of meshes (dressing.js), a figure is one mesh (bodies.js), nothing is
// drawn while the tab is hidden, and the pixel ratio is capped at 2.
import * as THREE from '../vendor/three/three.module.js';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import { campus, standOf, CEO } from './campus.js';
import { lookOf } from './looks.js';
import { povPose } from './pov.js';
import { shortName, dutyOf, roleOf, saysRole } from './ceo-screen.js';
import { typed, typingChars, wrap, typeFrom, tookWords, tokens, langOf, badgeOf, actWords } from './bot-screen.js';
import { Batch, floorTextures, canvasTexture, screenTexture, palette, clockHours, lights, desk, chair, stool, plant, shelf, sofa, poolTable, arcade, arcadeGlow, coffee, highTable, counter, lampPost, floorLamp, tree, whiteboardFrame, wall, hoopCourt, pickleCourt, bench, fountain, flowerBed, yogaMat, canteenTable, servery, vending, snackKiosk, parasolTable } from './dressing.js';
import { makeFigure, figureMaterial, poseFigure } from './bodies.js';
import { breakPlan } from './breaks.js';

const PALE = 0xf1ece3; const GAME_FROM = 20; // the game room starts this far from a company's door
// Outside, in front of the CEO room: the park, the two courts, the canteen and the snack bar.
const PARK = { x: -34, z: 10, w: 70, d: 32 }; const WALK = 14; // the north walk of the park runs along z = WALK
const faceTo = (sx, sz, tx, tz) => Math.atan2(tx - sx, tz - sz);
const hash = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const STAGE_WORDS = { queued: 'in the queue', setup: 'being set up', steps: '', built: 'built', dropped: 'dropped' };

// Text on a canvas, cut to a width with an ellipsis.
function fit(g, text, max) { let t = String(text ?? ''); if (g.measureText(t).width <= max) return t; while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1); return `${t}…`; }
function board(w, h, wu, hu) {
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(wu, hu), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  return { canvas, g: canvas.getContext('2d'), tex, mesh, key: null };
}

export function createFloor({ stage, labels, onPick = () => {}, reduced = () => false }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  stage.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.3, 900);
  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.12, maxPolarAngle: 1.3, minDistance: 6, maxDistance: 320, screenSpacePanning: false, zoomToCursor: true });
  const sun = lights(scene, { x: -40, z: -40, w: 80, d: 80 });
  const tex = floorTextures();
  const mats = {
    solid: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.02 }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    glass: new THREE.MeshStandardMaterial({ color: 0x9fd3ff, transparent: true, opacity: 0.22, roughness: 0.08, metalness: 0.1, depthWrite: false }),
    wood: new THREE.MeshStandardMaterial({ map: tex.wood, roughness: 0.75, vertexColors: true }), carpet: new THREE.MeshStandardMaterial({ map: tex.carpet, roughness: 1, vertexColors: true }),
    stone: new THREE.MeshStandardMaterial({ map: tex.stone, roughness: 0.95, vertexColors: true }), grass: new THREE.MeshStandardMaterial({ map: tex.grass, roughness: 1, vertexColors: true }),
    screen: new THREE.MeshBasicMaterial({ toneMapped: false, map: screenTexture() }), figure: figureMaterial(),
  };
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.78, 28), new THREE.MeshBasicMaterial({ color: 0x7aa2ff, toneMapped: false, transparent: true, opacity: 0.9 }));
  ring.rotation.x = -Math.PI / 2; ring.visible = false; scene.add(ring);
  // the two balls of the courts: they move only while somebody plays
  const balls = { hoop: new THREE.Mesh(new THREE.SphereGeometry(0.19, 14, 10), new THREE.MeshStandardMaterial({ color: 0xe8752a, roughness: 0.85 })), pickle: new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), new THREE.MeshStandardMaterial({ color: 0xd8f24a, roughness: 0.6 })) };
  for (const m of Object.values(balls)) { m.visible = false; m.castShadow = true; scene.add(m); }

  let world = null;          // what the last plan built: { group, plan, spots, boards, signs, screens, bounds, zones }
  let planKey = ''; let offices = { companies: [], unplaced: [] }; let state = null;
  const actors = new Map();  // id → { id, mesh, look, x, y, z, facing, route, spot, el, info }
  const ceoBoard = board(1000, 800, 1.5, 1.2); const limitsBoard = board(1024, 460, 5.2, 2.34);
  // The screen of the bot whose eyes are held: it stands on that bot's desk only while JB looks through them.
  const BOT_W = 0.96; const BOT_H = 0.6; const botBoard = board(1280, 800, BOT_W, BOT_H); botBoard.mesh.visible = false; botBoard.mesh.renderOrder = 20; botBoard.mesh.material.depthTest = false; botBoard.mesh.material.depthWrite = false; scene.add(botBoard.mesh); // read through a desk edge or a booth wall: nothing hides it
  // The hands of that bot, at the bottom of the picture, on a keyboard: they type while something is written on
  // its screen, and rest while it thinks or waits for a command. They hang on the camera.
  scene.add(camera); const hands = new THREE.Group(); hands.visible = false; camera.add(hands); let handsOn = 0; const HAND_X = 0.095; const HAND_Y = -0.262;
  // They are the body of the one who looks: a desk or a booth wall is never drawn over them.
  const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x5b8cff, roughness: 0.9, depthTest: false }); const gloveMat = new THREE.MeshStandardMaterial({ color: 0xdde2f0, roughness: 0.7, depthTest: false });
  { const keys = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.014, 0.13), new THREE.MeshStandardMaterial({ color: 0x2b3050, roughness: 0.6, depthTest: false })); keys.position.set(0, -0.292, -0.62); keys.rotation.x = 0.16; keys.renderOrder = 21; hands.add(keys); }
  const hand = [-1, 1].map((side) => {
    const g = new THREE.Group(); const arm = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.04, 0.3), sleeveMat); arm.position.set(0, -0.006, 0.19); const palm = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.024, 0.085), gloveMat);
    arm.renderOrder = 22; palm.renderOrder = 23; g.add(palm, arm); g.position.set(side * HAND_X, HAND_Y, -0.6); g.rotation.set(0.16, side * 0.3, 0); hands.add(g); return g;
  });
  let botView = null;        // { id, model }: what that screen shows (bot-screen.js)
  let typing = null;         // { key, t0, total, cps, done }: the change being typed on it
  let thought = null;        // { text, from, t0, cps, done }: its thought, as it is being written there
  let line = null;           // { key, t0, len, done }: the newest line of its terminal, as it is being typed
  ceoBoard.mesh.userData.pick = 'ceo-screen'; limitsBoard.mesh.userData.pick = 'limits';
  let view = { at: 'campus' }; let pov = null; let before = null; let flight = null; let selected = null;
  let light = palette(clockHours());

  // ---------- the world, built from the ground plan ----------

  function build() {
    if (world) { scene.remove(world.group); world.group.traverse((o) => { if (o.isMesh && o !== ceoBoard.mesh && o !== limitsBoard.mesh) { o.geometry.dispose(); if (o.material.map && !Object.values(tex).includes(o.material.map)) { o.material.map.dispose(); o.material.dispose(); } } }); for (const z of world.zones) z.el.remove(); }
    const plan = campus(offices); const group = new THREE.Group();
    const b = { solid: new Batch(), glow: new Batch(), glass: new Batch(), wood: new Batch(), carpet: new Batch(), stone: new Batch(), grass: new Batch() };
    const spots = { ceo: { seat: null, door: [] }, co: {}, repo: {} }; const screens = []; const boards = new Map(); const signs = []; const zones = [];
    const spot = (x, z, face, more = {}) => ({ x, z, face, ...more });
    const screenAt = (x, y, z, ry) => screens.push({ x, y, z, ry }) - 1;
    // A lamp is two parts in two meshes: its post and its lit shade. Both stand at the same place.
    const lit = (x, z, ry, piece) => b.solid.at(x, z, ry, (so) => b.glow.at(x, z, ry, (gl) => piece(so, gl)));
    const zone = (text, x, z, y = 2.6) => { const el = document.createElement('div'); el.className = 'room'; el.textContent = text; labels.append(el); zones.push({ el, x, y, z, w: String(text).length * 6.6 + 8, covered: false }); };
    const rects = [plan.ceo, ...plan.companies];
    const minX = Math.min(...rects.map((r) => r.x)); const maxX = Math.max(...rects.map((r) => r.x + r.w)); const minZ = Math.min(...rects.map((r) => r.z)); const maxZ = Math.max(...rects.map((r) => r.z + r.d));
    const x0 = Math.min(minX - 6, PARK.x - 2); const x1 = Math.max(maxX + 6, PARK.x + PARK.w + 2); const z1 = Math.max(maxZ + 6, PARK.z + PARK.d + 2);
    const bounds = { x: x0, z: minZ - 6, w: x1 - x0, d: z1 - (minZ - 6) };

    // the ground, the passage and its pergola
    b.grass.floor(minX - 70, minZ - 60, maxX - minX + 140, maxZ - minZ + 150, -0.03, 0xffffff, 0.12);
    b.stone.floor(minX - 3, -1.8, maxX - minX + 6, 3.6, 0);
    const taken = rects.map((r) => [r.x, r.x + r.w]).sort((p, q) => p[0] - q[0]);
    for (let i = 0; i + 1 < taken.length; i++) {
      const from = taken[i][1]; const to = taken[i + 1][0]; if (to - from < 2) continue;
      for (let x = from + 1.5; x <= to - 1.5; x += 3) { for (const s of [-1, 1]) b.solid.cyl(0.07, 2.7, x, 1.35, s * 2.1, 0x6b4a2e); b.solid.box(0.14, 0.12, 4.7, x, 2.76, 0, 0x7a5636); }
      for (const s of [-1, 1]) b.solid.box(to - from - 2, 0.1, 0.12, (from + to) / 2, 2.66, s * 2.1, 0x7a5636);
      lit((from + to) / 2, -3.2, 0, lampPost); lit((from + to) / 2, 3.2, 0, lampPost);
    }
    // trees: the same places every time, never inside a building or on the passage
    let seed = 20261228; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0, put = 0; i < 600 && put < 60; i++) {
      const x = minX - 34 + rnd() * (maxX - minX + 68); const z = minZ - 30 + rnd() * (maxZ - minZ + 84);
      if (Math.abs(z) < 5 || [...rects, PARK].some((r) => x > r.x - 3.5 && x < r.x + r.w + 3.5 && z > r.z - 3.5 && z < r.z + r.d + 3.5)) continue;
      b.solid.at(x, z, rnd() * 6, (s) => tree(s, 0.8 + rnd() * 0.7, put)); put += 1;
    }
    // a building's shell: tall back wall, side walls open where the passage goes through, a glass front with a sill
    const shell = (r, back = 3.1) => {
      wall(b.solid, r.x, r.z, r.x + r.w, r.z, back, PALE);
      for (const x of [r.x, r.x + r.w]) { wall(b.solid, x, r.z, x, -1.8, 2.3, PALE); wall(b.solid, x, 1.8, x, r.z + r.d, 2.3, PALE); }
      wall(b.solid, r.x, r.z + r.d, r.x + r.w, r.z + r.d, 0.5, PALE); b.solid.box(r.w, 0.1, 0.24, r.x + r.w / 2, 2.3, r.z + r.d, 0x3b4160);
      b.glass.box(r.w, 1.75, 0.06, r.x + r.w / 2, 1.38, r.z + r.d, 0xffffff);
      for (let x = r.x; x <= r.x + r.w + 0.01; x += r.w / Math.max(2, Math.round(r.w / 4))) b.solid.box(0.08, 1.8, 0.1, x, 1.4, r.z + r.d, 0x3b4160);
    };

    // the CEO's room
    {
      const r = plan.ceo; b.wood.floor(r.x, r.z, r.w, r.d, 0.01); b.carpet.floor(-4.4, -5.4, 8.8, 5.2, 0.02, 0x8f7fd6); shell(r, 3.4);
      b.solid.box(3.2, 0.1, 1.25, 0, 0.8, -2.45, 0x5a3a22).box(0.1, 0.78, 1.1, -1.45, 0.39, -2.45, 0x4e2f1a).box(0.1, 0.78, 1.1, 1.45, 0.39, -2.45, 0x4e2f1a).box(2.7, 0.5, 0.06, 0, 0.5, -1.9, 0x4e2f1a);
      b.solid.at(0, -3.75, 0, (s) => chair(s, 0x22263a));
      b.solid.box(1.6, 1.3, 0.05, 0, 1.55, -2.05, 0x1d2033).box(0.12, 0.4, 0.08, 0, 1.0, -2.08, 0x8b90a3).box(0.6, 0.04, 0.3, 0, 0.87, -2.1, 0x8b90a3); // the back of JB's screen
      ceoBoard.mesh.position.set(0, 1.55, -2.085); ceoBoard.mesh.rotation.y = Math.PI; group.add(ceoBoard.mesh);
      b.solid.box(5.5, 2.6, 0.1, 0, 2.0, r.z + 0.16, 0x2b2f44); limitsBoard.mesh.position.set(0, 2.0, r.z + 0.225); group.add(limitsBoard.mesh);
      b.solid.at(-7.9, 3.4, Math.PI / 2, (s) => sofa(s, 0x5b6abf)); b.solid.at(8.5, -4.2, -Math.PI / 2, shelf); b.solid.at(7.7, -5.9, 0, (s) => plant(s, 1.25)); b.solid.at(-7.7, -5.9, 0, (s) => plant(s, 1.1)); lit(-7.6, 0.6, 0, floorLamp);
      spots.ceo.seat = spot(0, -3.75, 0, { y: 0.0, mode: 'sit' });
      for (const [x, z] of [[-2.6, 0.9], [0, 1.1], [2.6, 0.9], [-2.6, 3.1], [0, 3.3], [2.6, 3.1], [-2.6, 5.3], [0, 5.5], [2.6, 5.3]]) spots.ceo.door.push(spot(x, z, faceTo(x, z, 0, -3.75)));
      zone('CEO room', 0, r.z + r.d - 0.4, 2.9);
    }

    // ---------- outside: where the bots go on a break ----------
    const hoop = (() => {
      // A place outside: `gate` is where its path leaves the passage, `tail` the way from the north walk to it.
      const WHERE = { hoops: 'the basketball court', pickle: 'the pickleball court', bench: 'the park', stroll: 'the park', stretch: 'the park', canteen: 'the canteen', food: 'the canteen', snack: 'the snack bar', vend: 'the snack bar' };
      const outside = (zoneId, act, doing, x, z, face, tail, more = {}) => spot(x, z, face, { out: true, zone: zoneId, act, doing, where: WHERE[act], gate: (tail[0]?.[0] ?? x) < 0 ? -15 : 15, tail, ...more });
      const O = { hoops: [], pickle: [], bench: [], stroll: [], stretch: [], canteen: [], food: [], snack: [], vend: [] };
      // paths: from the passage down to the north walk, the loop of the park, and the ways to the canteen and the snack bar
      for (const gx of [-15, 15]) b.stone.floor(gx - 1.2, 1.8, 2.4, 11.2, 0.004);
      b.stone.floor(-17, 13, 34, 2, 0.004); b.stone.floor(-10, 35, 20, 2, 0.004); b.stone.floor(-10, 15, 2, 20, 0.004); b.stone.floor(8, 15, 2, 20, 0.004);
      b.stone.floor(10, 30, 5, 2, 0.004); b.stone.floor(-17, 33, 7, 2, 0.004);
      // the park: a fountain, four benches, flower beds, mats to stretch on, lamps and trees
      b.solid.at(0, 25, 0, fountain);
      [[-6.5, 25, [[-9, WALK], [-9, 25]]], [6.5, 25, [[9, WALK], [9, 25]]], [0, 17.2, [[0, WALK]]], [0, 32.8, [[9, WALK], [9, 36], [0, 36]]]].forEach(([x, z, tail], i) => { const f = faceTo(x, z, 0, 25); b.solid.at(x, z, f, bench); O.bench.push(outside(`bench:${i}`, 'bench', 'sitting in the park', x, z, f, tail, { y: 0.27, mode: 'sit' })); });
      b.solid.at(-5.4, 19.6, 0, (s) => flowerBed(s, 0)); b.solid.at(5.4, 19.6, 0, (s) => flowerBed(s, 1)); b.solid.at(-5.4, 30.6, 0, (s) => flowerBed(s, 2));
      [[3.6, 0x8e6ad8], [5.1, 0x4fae7a], [6.6, 0xe08a3c]].forEach(([x, colour]) => { b.solid.at(x, 30.4, 0, (s) => yogaMat(s, colour)); O.stretch.push(outside('stretch', 'stretch', 'stretching', x, 30.4, 0, [[9, WALK], [9, 30.4]], { mode: 'stretch' })); });
      for (const [x, z] of [[-11.2, 11.8], [11.2, 11.8], [-11.2, 38.2], [11.2, 38.2]]) lit(x, z, 0, lampPost);
      [[-13, 20.5], [-13.2, 29], [13, 24.5], [-4.5, 39.6], [5.5, 39.8], [3.5, 21.5], [-3.6, 28.4]].forEach(([x, z], i) => b.solid.at(x, z, i * 1.3, (s) => tree(s, 0.75 + (i % 3) * 0.12, i)));
      // four who walk the loop, two each way, each on its own line of the path
      const corners = (k) => [[-9 - k, WALK - k], [9 + k, WALK - k], [9 + k, 36 + k], [-9 - k, 36 + k]];
      [[0.45, 0, 1], [-0.1, 1, -1], [0.15, 2, 1], [-0.45, 3, -1]].forEach(([k, start, dir], i) => { const loop = dir > 0 ? corners(k) : [...corners(k)].reverse(); const at = dir > 0 ? start : 3 - start; const [x, z] = loop[at]; O.stroll.push(outside(`stroll:${i}`, 'stroll', 'walking in the park', x, z, 0, z < 20 ? [] : [[x < 0 ? -9 : 9, WALK]], { loop, at })); });
      zone('Park', 0, 21.5);

      // the basketball half court
      const rim = hoopCourt(b.solid, -24.5, 12.2);
      for (const [dx, dz] of [[0, 6.9], [-5.2, 5.6], [5.2, 5.6], [-2.1, 3.0], [2.1, 3.0]]) { const x = -24.5 + dx; const z = 12.2 + dz; O.hoops.push(outside('hoops', 'hoops', 'shooting hoops', x, z, faceTo(x, z, rim[0], rim[2]), [[-16.2, WALK]], { mode: 'hop', game: 'hoops' })); }
      b.solid.at(-33.4, 21, Math.PI / 2, bench); lit(-33.2, 12.6, 0, lampPost); lit(-15.8, 27.6, 0, lampPost);
      zone('Basketball', -24.5, 21.5);

      // the pickleball court
      pickleCourt(b.solid, 25.5, 17.5);
      for (const [side, dz] of [[-1, -1.5], [-1, 1.5], [1, -1.5], [1, 1.5]]) O.pickle.push(outside('pickle', 'pickle', 'playing pickleball', 25.5 + side * 4.7, 17.5 + dz, side < 0 ? Math.PI / 2 : -Math.PI / 2, [[16.6, WALK]], { mode: 'hop', game: 'pickle', side }));
      b.solid.at(25.5, 23.1, Math.PI, bench); lit(34.6, 12.4, 0, lampPost);
      zone('Pickleball', 25.5, 17.5);

      // the canteen: the food line along the back, four long tables in front of it
      b.stone.floor(15, 26, 20, 14, 0.012, 0xf3d6ae);
      wall(b.solid, 15, 26, 35, 26, 2.9, PALE); for (const x of [15, 35]) { wall(b.solid, x, 26, x, 31, 1.1, PALE); b.solid.cyl(0.09, 3.0, x, 1.5, 39.8, 0x6b4a2e); b.solid.box(0.14, 0.14, 13.8, x, 3.0, 32.9, 0x7a5636); }
      b.solid.box(20.2, 0.14, 0.14, 25, 3.0, 39.8, 0x7a5636);
      b.solid.at(25, 27.3, 0, (so) => b.glow.at(25, 27.3, 0, (gl) => servery(so, gl)));
      for (const dx of [-2.4, -0.6, 1.2]) O.food.push(outside('food', 'food', 'getting food at the canteen', 25 + dx, 28.75, Math.PI, [[9, WALK], [9, 31], [14.4, 31]]));
      for (const [x, z] of [[20.4, 32.2], [29.6, 32.2], [20.4, 36.6], [29.6, 36.6]]) {
        b.solid.at(x, z, 0, canteenTable);
        for (const [dx, dz, f] of [[-0.85, -0.85, 0], [0.85, -0.85, 0], [0, 0.85, Math.PI]]) O.canteen.push(outside('canteen', 'canteen', 'eating at the canteen', x + dx, z + dz, f, [[9, WALK], [9, 31], [14.4, 31]], { y: 0.25, mode: 'sit' }));
      }
      b.solid.at(33.9, 27.1, 0, (s) => plant(s, 1.3)); b.solid.at(16.1, 38.9, 0, (s) => plant(s, 1.1)); b.solid.at(33.9, 38.9, 0, (s) => plant(s, 1.1)); lit(16, 27.2, 0, floorLamp);
      zone('Canteen', 25, 31, 3.4);

      // the snack bar: a kiosk with stools, two vending machines and two tables under parasols
      b.stone.floor(-33, 30, 16, 11, 0.012, 0xe9dcc6);
      b.solid.at(-26, 33.2, 0, (so) => b.glow.at(-26, 33.2, 0, (gl) => snackKiosk(so, gl)));
      for (const dx of [-1.8, -0.6, 0.6, 1.8]) { b.solid.at(-26 + dx, 34.35, 0, (s) => stool(s, 0xffd23f)); O.snack.push(outside('snack', 'snack', 'at the snack bar', -26 + dx, 34.35, Math.PI, [[-9, WALK], [-9, 34], [-16.6, 34]], { y: 0.36, mode: 'sit' })); }
      [[-20.6, 0x2f5fd0, 0x9fe0ff], [-19.3, 0xd9534f, 0xffe1a8]].forEach(([x, body, glow]) => { b.solid.at(x, 31.2, 0, (so) => b.glow.at(x, 31.2, 0, (gl) => vending(so, gl, body, glow))); O.vend.push(outside('snack', 'vend', 'at the vending machine', x, 32.3, Math.PI, [[-9, WALK], [-9, 34], [-16.6, 34]], { mode: 'type' })); });
      [[-29.6, 38.2, 0x4fae7a], [-22.4, 38.4, 0xe3ad2f]].forEach(([x, z, colour]) => { b.solid.at(x, z, 0, (s) => parasolTable(s, colour)); for (const dx of [-0.95, 0.95]) O.snack.push(outside('snack', 'snack', 'having a snack', x + dx, z, dx < 0 ? Math.PI / 2 : -Math.PI / 2, [[-9, WALK], [-9, 34], [-16.6, 34]])); });
      lit(-17.4, 39.6, 0, lampPost); b.solid.at(-32.2, 31, 0, (s) => plant(s, 1.2));
      zone('Snack bar', -26, 35.5, 3.2);

      // What there is to do on a break. The canteen fills at lunch, the snack bar in the middle of the morning and of the afternoon.
      spots.out = [
        { act: 'hoops', outdoor: true, spots: O.hoops }, { act: 'pickle', outdoor: true, spots: O.pickle }, { act: 'bench', outdoor: true, spots: O.bench },
        { act: 'stroll', outdoor: true, spots: O.stroll }, { act: 'stretch', outdoor: true, spots: O.stretch },
        { act: 'canteen', outdoor: false, far: true, peaks: [[11.5, 13.5]], spots: O.canteen }, { act: 'food', outdoor: false, far: true, peaks: [[11.5, 13.25]], spots: O.food },
        { act: 'snack', outdoor: false, far: true, peaks: [[9.75, 10.5], [15, 16]], spots: O.snack }, { act: 'vend', outdoor: false, far: true, peaks: [[15, 16]], spots: O.vend },
      ];
      return rim;
    })();

    for (const c of plan.companies) {
      const o = offices.companies.find((x) => x.id === c.id) ?? { name: c.id, repos: [] };
      const left = c.door[0] === c.x + c.w; const U = (u) => (left ? c.x + c.w - u : c.x + u);
      const co = { game: [], frontdesk: [], release: [], prcheck: [], touch: [], spare: [], rabbit: null }; spots.co[c.id] = co;
      const play = (act, doing, more = {}) => ({ zone: `game:${c.id}`, act, doing, where: 'the game room', ...more });
      b.wood.floor(c.x, c.z, c.w, c.d, 0.01); shell(c);
      // the sign over the glass front
      const sign = board(1024, 150, Math.min(c.w - 4, 11), Math.min(c.w - 4, 11) * 150 / 1024);
      sign.mesh.position.set(c.x + c.w / 2, 3.25, c.z + c.d + 0.02); group.add(sign.mesh); signs.push({ ...sign, id: c.id });
      for (const s of [-1, 1]) b.solid.cyl(0.06, 1.0, c.x + c.w / 2 + s * 3.5, 2.8, c.z + c.d, 0x3b4160);
      { const g = sign.g; g.fillStyle = '#141728'; g.fillRect(0, 0, 1024, 150); g.fillStyle = '#ffffff'; g.font = '700 84px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(fit(g, o.name ?? c.id, 960), 512, 80); sign.tex.needsUpdate = true; }

      // the shared part, from the door inwards: front desk, release desk, PR check, then the game room
      const fx = U(4.5); b.solid.at(fx, 3.5, Math.PI, (s) => counter(s)); co.frontdesk.push(spot(fx + 0.9, 4.6, Math.PI, { mode: 'type', screen: screenAt(fx + 0.9, 1.26, 3.44, 0) })); zone('Front desk', fx, 3.5);
      [9.6, 12.2].forEach((u) => { const x = U(u); b.solid.at(x, 4.4, 0, (s) => desk(s)); b.solid.at(x, 5.45, Math.PI, (s) => chair(s, 0x6b4a2e)); co.release.push(spot(x, 5.3, Math.PI, { mode: 'type', screen: screenAt(x, 1.2, 4.22, 0) })); });
      zone('Release desk', U(10.9), 4.4);
      { const x = U(16.6); b.solid.at(x, 4.4, 0, (s) => desk(s, 0xdcc9a8)); b.solid.at(x, 5.45, Math.PI, (s) => chair(s, 0x5a4632)); co.prcheck.push(spot(x, 5.3, Math.PI, { mode: 'type', screen: screenAt(x, 1.2, 4.22, 0) })); co.rabbit = spot(U(18.3), 5.2, Math.PI); lit(U(15), 5.6, 0, floorLamp); zone('PR check', x, 4.4); }
      [3.5, 6.5, 9.5, 12.5, 15.5, 18.5].forEach((u) => { const x = U(u); b.solid.at(x, -3.9, 0, highTable); co.touch.push(spot(x - 0.85, -3.9, Math.PI / 2, { mode: 'type' }), spot(x + 0.85, -3.9, -Math.PI / 2, { mode: 'type' })); });
      for (let k = 0; k < 14; k++) co.spare.push(spot(U(2.2 + k * 1.3), -2.3, 0));
      // the game room
      const G = (gu, z) => [U(GAME_FROM + gu), z]; const gw = c.w - GAME_FROM;
      b.carpet.floor(Math.min(U(GAME_FROM), U(c.w)), -6.5, gw, 13, 0.02, 0x5b7db8);
      { const [x, z] = G(4, -3); b.solid.at(x, z, 0, poolTable); for (const [dx, dz] of [[-2.1, 0], [2.1, 0], [0, -1.45], [0, 1.45]]) co.game.push(spot(x + dx, z + dz, faceTo(x + dx, z + dz, x, z), play('pool', 'playing pool'))); }
      [[8.6, 0xd9534f, 0x7fe8ff], [10, 0x4f8ad9, 0xffd166]].forEach(([gu, body, lit]) => { const [x, z] = G(gu, -5.75); b.solid.at(x, z, 0, (s) => arcade(s, body)); b.glow.at(x, z, 0, (s) => arcadeGlow(s, lit)); co.game.push(spot(x, z + 1.15, Math.PI, play('arcade', 'at the arcade', { mode: 'type' }))); });
      { const [x, z] = G(3.6, 5.6); b.solid.at(x, z, Math.PI, (s) => sofa(s)); for (const dx of [-1, 0, 1]) co.game.push(spot(x + dx, z - 0.12, Math.PI, play('sofa', 'resting on the sofa', { y: 0.3, mode: 'sit' }))); }
      { const [x, z] = G(9.2, 5.8); b.solid.at(x, z, Math.PI, coffee); for (const dx of [-1, 0, 1]) co.game.push(spot(x + dx, z - 1.05, 0, play('coffee', 'getting a coffee'))); }
      for (const [gu, z] of [[6.6, 0.6], [8.2, -1.2], [10.4, 0.9], [6.2, 2.4], [1.4, 1.2], [11.2, -2.6]]) { const [x, zz] = G(gu, z); co.game.push(spot(x, zz, faceTo(x, zz, ...G(8, 0)), play('chat', 'chatting'))); }
      b.solid.at(...G(0.8, -5.8), 0, (s) => plant(s, 1.2)); b.solid.at(...G(gw - 0.8, 5.7), 0, (s) => plant(s, 1.1)); lit(...G(6.4, -5.9), 0, floorLamp); b.solid.at(U(1.2), 5.8, 0, (s) => plant(s, 1));
      zone('Game room', ...G(gw / 2, 0));

      // the repo offices: the whiteboard with the Seniors' three desks under it, the Juniors' three desks, a review booth
      const rows = [...new Set(c.rooms.map((r) => r.z))].sort((p, q) => q - p);
      rows.forEach((z, i) => { if (i > 0) wall(b.solid, c.x, z + c.rooms[0].d, c.x + c.w, z + c.rooms[0].d, 3.1, PALE); });
      for (const r of c.rooms) {
        const ro = (o.repos ?? []).find((x) => x.id === r.id) ?? { name: r.id };
        const R = { plan: [], dev: [], review: [], mid: r.x + r.w / 2 }; spots.repo[r.id] = R;
        for (const x of [r.x, r.x + r.w]) wall(b.solid, x, r.z, x, r.z + r.d - 3.2, 2.3, 0xe6dfd2);
        b.carpet.floor(r.x + 1.6, r.z + 4.3, r.w - 4.8, 3.9, 0.02, 0xc7a377);
        const wb = board(1024, 440, 7, 3); wb.mesh.position.set(r.x + 8, 1.95, r.z + 0.2); group.add(wb.mesh); boards.set(r.id, { ...wb, name: ro.name ?? r.id });
        b.solid.at(r.x + 8, r.z + 0.14, 0, (s) => whiteboardFrame(s, 7, 3), 1.95);
        for (const lx of [5.5, 8, 10.5]) { const x = r.x + lx; b.solid.at(x, r.z + 1.6, 0, (s) => desk(s, 0xdcc9a8)); b.solid.at(x, r.z + 2.75, Math.PI, (s) => chair(s, 0x4a3f6b)); R.plan.push(spot(x, r.z + 2.6, Math.PI, { mode: 'type', screen: screenAt(x, 1.2, r.z + 1.42, 0) })); }
        for (const lx of [3.5, 8, 12.5]) { const x = r.x + lx; b.solid.at(x, r.z + 5.6, 0, (s) => desk(s)); b.solid.at(x, r.z + 6.75, Math.PI, (s) => chair(s)); R.dev.push(spot(x, r.z + 6.6, Math.PI, { mode: 'type', screen: screenAt(x, 1.2, r.z + 5.42, 0) })); }
        b.solid.box(0.62, 1.0, 4.4, r.x + 15.4, 0.5, r.z + 10.6, 0x4a4f66).box(0.7, 0.06, 4.5, r.x + 15.4, 1.03, r.z + 10.6, PALE); b.glass.box(0.06, 2.0, 4.4, r.x + 12.7, 1.0, r.z + 10.6, 0xffffff);
        for (const lz of [9.2, 10.6, 12]) R.review.push(spot(r.x + 14.3, r.z + lz, Math.PI / 2, { mode: 'type', screen: screenAt(r.x + 15.45, 1.3, r.z + lz, -Math.PI / 2) }));
        b.solid.at(r.x + 13.7, r.z + 0.42, 0, shelf); b.solid.at(r.x + 1.1, r.z + 1.1, 0, (s) => plant(s, 1.1)); lit(r.x + 15.1, r.z + 2.2, 0, floorLamp);
      }
    }

    // the meshes: one for each material
    const add = (batch, mat, opts) => { if (!batch.empty) group.add(batch.mesh(mat, opts)); };
    add(b.grass, mats.grass); add(b.stone, mats.stone); add(b.wood, mats.wood); add(b.carpet, mats.carpet);
    add(b.solid, mats.solid, { cast: true, receive: true }); add(b.glow, mats.glow, { receive: false }); add(b.glass, mats.glass, { receive: false });
    const sm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.62, 0.4, 0.04), mats.screen, Math.max(1, screens.length));
    const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const e = new THREE.Euler(); const one = new THREE.Vector3(1, 1, 1); const p = new THREE.Vector3(); const dark = new THREE.Color(0x1c1f30);
    screens.forEach((s, i) => { m.compose(p.set(s.x, s.y, s.z), q.setFromEuler(e.set(0, s.ry, 0)), one); sm.setMatrixAt(i, m); sm.setColorAt(i, dark); });
    sm.count = screens.length; sm.instanceMatrix.needsUpdate = true; if (sm.instanceColor) sm.instanceColor.needsUpdate = true; group.add(sm);
    scene.add(group); sun.fit(bounds);
    // the things to do on a break: the game room of the home company, and everything outside
    const homeCo = spots.co.browns ?? Object.values(spots.co)[0]; const inside = new Map();
    for (const g of homeCo?.game ?? []) inside.set(g.act, [...(inside.get(g.act) ?? []), g]);
    spots.breaks = [...[...inside].map(([act, list]) => ({ act, outdoor: false, spots: list })), ...spots.out];
    world = { group, plan, spots, boards, signs, screens: sm, screenAt: screens, lit: new Array(screens.length).fill(null), bounds, zones, hoop };
  }

  // ---------- the boards ----------

  const head = (g, w, text, sub) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, g.canvas.height); g.fillStyle = '#1d2033'; g.font = '700 54px system-ui, sans-serif'; g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.fillText(fit(g, text, w - 80), 40, 78); if (sub) { g.fillStyle = '#6a7088'; g.font = '500 30px system-ui, sans-serif'; g.fillText(sub, 40, 122); } };
  function drawWhiteboards() {
    if (!world) return;
    for (const [id, wb] of world.boards) {
      const here = Object.values(state?.tickets ?? {}).filter((t) => t.office?.repo === id && t.stage !== 'dropped' && t.stage !== 'built').slice(0, 4);
      const key = JSON.stringify([wb.name, here.map((t) => [t.code, t.title, t.stage, t.step, t.waiting?.door ? 1 : 0])]); if (key === wb.key) continue; wb.key = key;
      const g = wb.g; head(g, 1024, wb.name, here.length ? `${here.length} ticket${here.length > 1 ? 's' : ''} in work` : 'No ticket in work here');
      here.forEach((t, i) => {
        const y = 170 + i * 66; g.fillStyle = ['#2f5fd0', '#e08a3c', '#2fae7a', '#8e6ad8'][i]; g.fillRect(40, y - 34, 12, 46);
        g.fillStyle = '#1d2033'; g.font = '700 34px ui-monospace, monospace'; g.fillText(t.code, 68, y); const cw = g.measureText(t.code).width;
        g.font = '500 32px system-ui, sans-serif'; const tail = t.waiting?.door ? 'waits for JB' : t.step ?? STAGE_WORDS[t.stage] ?? t.stage; g.fillStyle = '#6a7088'; const tw = g.measureText(tail).width; g.fillText(tail, 1024 - 40 - tw, y);
        g.fillStyle = '#1d2033'; g.fillText(fit(g, t.title, 1024 - 68 - cw - tw - 70), 68 + cw + 22, y);
      });
      wb.tex.needsUpdate = true;
    }
  }
  const KIND = { approve: ['Approve', '#b26a00'], ask: ['Question', '#c22f2f'], note: ['Note', '#5d647d'] };
  function setCeoScreen(screen, codes = {}) {
    const key = JSON.stringify([screen, codes]); if (key === ceoBoard.key) return; ceoBoard.key = key;
    const g = ceoBoard.g; const W = 1000; g.fillStyle = '#0f1224'; g.fillRect(0, 0, W, 800);
    g.fillStyle = '#ffffff'; g.font = '700 58px system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    const n = screen.lines.length + screen.more;
    if (!n) { g.textAlign = 'center'; g.fillText('Nothing needs you', W / 2, 390); g.fillStyle = '#8f96b3'; g.font = '500 34px system-ui, sans-serif'; g.fillText('The bots are getting on with it.', W / 2, 450); ceoBoard.tex.needsUpdate = true; return; }
    g.fillText(`Needs you: ${n}`, 44, 86);
    screen.lines.forEach((l, i) => {
      const y = 132 + i * 104; const [named, colour] = KIND[l.kind]; const word = l.word ?? named;
      g.fillStyle = '#191d36'; g.fillRect(34, y, W - 68, 92); g.fillStyle = colour; g.fillRect(34, y, 12, 92);
      g.font = '700 26px system-ui, sans-serif'; g.fillStyle = colour === '#5d647d' ? '#aab1cc' : colour === '#b26a00' ? '#ffb84d' : '#ff7b7b'; g.fillText(word.toUpperCase(), 64, y + 36);
      const ww = g.measureText(word.toUpperCase()).width; g.fillStyle = '#aab1cc'; g.font = '500 26px system-ui, sans-serif'; g.fillText(fit(g, `${l.who}${codes[l.ticket] ? `  ·  ${codes[l.ticket]}` : ''}`, W - 150 - ww), 64 + ww + 18, y + 36);
      g.fillStyle = '#ffffff'; g.font = '500 30px system-ui, sans-serif'; g.fillText(fit(g, l.text, W - 130), 64, y + 76);
    });
    if (screen.more) { g.fillStyle = '#aab1cc'; g.font = '500 30px system-ui, sans-serif'; g.fillText(`and ${screen.more} more`, 64, 132 + screen.lines.length * 104 + 40); }
    ceoBoard.tex.needsUpdate = true;
  }
  // model: what bot-screen.js made of the bot's feed; null when there is nothing to show for that bot.
  // What is new on the screen is written there letter by letter, as the bot wrote it: its newest change, its
  // thought, the newest line of its terminal. When JB sits down, what is there is written once.
  function setBotScreen(id, model) {
    if (!id || !model) { if (!id || botView?.id === id) { botView = null; typing = null; thought = null; line = null; } return; }
    const first = botView?.id !== id; const t = performance.now();
    const key = model.code?.lines.length ? model.code.key : null;
    if (key == null) typing = null;
    else if (first || typing?.key !== key) { const total = typingChars(model.code.lines); typing = { key, t0: t, total, cps: Math.max(170, total / (first ? 3 : 5)), done: total === 0 }; }
    const text = model.think;
    if (first || !thought) thought = { text, from: 0, t0: t, cps: Math.max(90, text.length / 1.6), done: !text };
    else if (thought.text !== text) { const from = typeFrom(thought.text, thought.done ? thought.text.length : thought.from + ((t - thought.t0) / 1000) * thought.cps, text); thought = { text, from, t0: t, cps: Math.max(90, (text.length - from) / 2.2), done: from >= text.length }; }
    const act = model.acts.at(-1) ?? null; const shown = act ? actWords(act).words : ''; const lk = act ? `${act.at}\n${shown}` : null;
    if (lk == null) line = null; else if (first || line?.key !== lk) line = { key: lk, t0: t, len: shown.length, done: !shown };
    botView = { id, model }; botBoard.key = null;
  }
  const MONO = 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace'; const SANS = 'system-ui, sans-serif';
  const hhmm = (ms) => { const d = new Date(ms); return ms ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : ''; };
  // Is something being written on the bot's screen right now: then its hands type, and the screen is drawn often.
  const writingNow = () => Boolean((typing && !typing.done) || (thought && !thought.done) || (line && !line.done));
  // The bot's screen is a code editor, laid out as the editor JB knows: the files of this turn on the left, the
  // file it writes in the middle with the terminal under it, and on the right the chat with what it thinks and says.
  const VS = { title: '#3c3c3c', act: '#333333', side: '#252526', editor: '#1e1e1e', tabs: '#252526', tab: '#2d2d2d', rule: '#414141', status: '#007acc', busy: '#c2622d', off: '#4b4b55', text: '#d4d4d4', soft: '#bbbbbb', dim: '#858585', faint: '#5a5a5a', sel: '#37373d' };
  const INK = { key: '#569cd6', flow: '#c586c0', str: '#ce9178', com: '#6a9955', num: '#b5cea8', fn: '#dcdcaa', type: '#4ec9b0', name: '#9cdcfe', head: '#569cd6', text: '#d4d4d4' };
  const FILE_INK = { TypeScript: ['TS', '#3178c6'], 'TypeScript JSX': ['TS', '#3178c6'], JavaScript: ['JS', '#e8d44d'], 'JavaScript JSX': ['JS', '#e8d44d'], Markdown: ['M', '#519aba'], JSON: ['{}', '#cbcb41'], CSS: ['#', '#a074c4'], SCSS: ['#', '#f55385'], HTML: ['<>', '#e37933'], YAML: ['!', '#a074c4'], Python: ['PY', '#519aba'], 'Shell Script': ['$', '#89e051'], SQL: ['DB', '#f55385'] };
  const BADGE_INK = { M: '#e2c08d', A: '#73c991', D: '#c74e39' };
  const UI = '"Segoe UI", system-ui, sans-serif'; const baseOf = (file) => String(file ?? '').split('/').pop();
  function drawBot(now, still) {
    const m = botView.model; const g = botBoard.g; const W = 1280; const H = 800; const a = actors.get(botView.id);
    const tint = `#${new THREE.Color(a?.look.colour ?? 0x5b8cff).lerp(new THREE.Color(0xffffff), 0.35).getHexString()}`; const blink = still || Math.floor(now / 530) % 2 === 0;
    const live = m.state === 'working'; const code = m.code; const measure = (t) => g.measureText(t).width;
    const TB = 34; const AB = 50; const SW = 0; const Y1 = H - 28; const EX = AB + SW; const CW = code ? 336 : 0; const EW = W - EX - CW; // title bar, activity bar, side bar, status bar, chat
    const PH = m.state === 'idle' || m.state === 'starting' ? 0 : m.hands === 'terminal' ? 312 : 204; const PY = Y1 - PH;         // the panel with the terminal
    const put = (t, x, y, colour, font) => { if (font) g.font = font; g.fillStyle = colour; g.fillText(t, x, y); };
    const inside = (x, y, w, h, fn) => { g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); fn(); g.restore(); };
    const mark = (file, x, y) => { const [word, ink] = FILE_INK[langOf(file)] ?? ['≡', VS.dim]; g.textAlign = 'center'; put(word, x + 9, y, ink, `700 12px ${UI}`); g.textAlign = 'left'; };
    g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.lineWidth = 1.6; g.fillStyle = VS.editor; g.fillRect(0, 0, W, H);

    // ---- the title bar ----
    g.fillStyle = VS.title; g.fillRect(0, 0, W, TB);
    ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.arc(22 + i * 22, TB / 2, 6.5, 0, Math.PI * 2); g.fill(); });
    g.textAlign = 'center'; put(fit(g, [code && m.hands !== 'none' ? baseOf(code.file) : null, m.ticket || null, m.role && m.role !== m.name ? `${m.name} (${m.role})` : m.name].filter(Boolean).join(' — '), W - 320), W / 2, 23, '#cccccc', `500 16px ${UI}`); g.textAlign = 'left';

    // ---- the bar of icons ----
    g.fillStyle = VS.act; g.fillRect(0, TB, AB, Y1 - TB);
    const icon = (kind, cy, on) => {
      const cx = AB / 2; g.strokeStyle = on ? '#ffffff' : VS.dim; g.fillStyle = g.strokeStyle; g.beginPath();
      if (kind === 'files') { g.rect(cx - 9, cy - 7, 13, 17); g.moveTo(cx - 4, cy - 11); g.lineTo(cx + 9, cy - 11); g.lineTo(cx + 9, cy + 6); }
      else if (kind === 'search') { g.arc(cx + 2, cy - 2, 7.5, 0, Math.PI * 2); g.moveTo(cx - 3, cy + 4); g.lineTo(cx - 10, cy + 11); }
      else if (kind === 'git') { g.arc(cx - 6, cy - 8, 3, 0, Math.PI * 2); g.moveTo(cx - 3, cy + 9); g.arc(cx - 6, cy + 9, 3, 0, Math.PI * 2); g.moveTo(cx + 10, cy - 3); g.arc(cx + 7, cy - 3, 3, 0, Math.PI * 2); g.moveTo(cx - 6, cy - 5); g.lineTo(cx - 6, cy + 6); g.moveTo(cx + 7, cy); g.quadraticCurveTo(cx + 6, cy + 5, cx - 5, cy + 5); }
      else if (kind === 'run') { g.moveTo(cx - 6, cy - 10); g.lineTo(cx + 9, cy); g.lineTo(cx - 6, cy + 10); g.closePath(); }
      else if (kind === 'blocks') { g.rect(cx - 10, cy - 2, 8, 8); g.rect(cx - 1, cy - 2, 8, 8); g.rect(cx - 10, cy - 11, 8, 8); g.rect(cx + 3, cy - 13, 8, 8); }
      else if (kind === 'chat') { g.rect(cx - 10, cy - 9, 20, 14); g.moveTo(cx - 5, cy + 5); g.lineTo(cx - 8, cy + 11); g.lineTo(cx, cy + 5); }
      else if (kind === 'gear') { g.arc(cx, cy, 8, 0, Math.PI * 2); g.moveTo(cx + 3, cy); g.arc(cx, cy, 3, 0, Math.PI * 2); }
      g.stroke(); if (on) { g.fillStyle = '#ffffff'; g.fillRect(0, cy - 19, 2.5, 38); }
    };
    icon('files', TB + 30, SW > 0 && m.hands !== 'terminal'); icon('search', TB + 78, false); icon('git', TB + 126, false); icon('run', TB + 174, m.hands === 'terminal'); icon('blocks', TB + 222, false); icon('chat', TB + 270, false); icon('gear', Y1 - 30, false);
    if (m.changed) { g.fillStyle = VS.status; g.beginPath(); g.arc(AB - 13, TB + 137, 9.5, 0, Math.PI * 2); g.fill(); g.textAlign = 'center'; put(String(Math.min(99, m.changed)), AB - 13, TB + 141.5, '#ffffff', `700 12px ${UI}`); g.textAlign = 'left'; }

    // ---- the files of this turn ----
    // The side bar is shut (SW is 0), as JB asked: the code and the chat get its room. How many files changed stays
    // on the bar of icons, and the file in work is the editor's tab. With a width it is drawn as before.
    if (SW > 0) {
    g.fillStyle = VS.side; g.fillRect(AB, TB, SW, Y1 - TB);
    put('EXPLORER', AB + 20, TB + 25, VS.soft, `500 13px ${UI}`);
    g.fillStyle = '#2d2d30'; g.fillRect(AB, TB + 38, SW, 27); g.fillStyle = VS.soft; g.beginPath(); g.moveTo(AB + 9, TB + 48); g.lineTo(AB + 19, TB + 48); g.lineTo(AB + 14, TB + 55); g.fill();
    put(fit(g, (m.ticket || 'this turn').toUpperCase(), SW - 40), AB + 26, TB + 57, '#e7e7e7', `700 13px ${UI}`);
    inside(AB, TB + 65, SW, Y1 - TB - 65, () => {
      let y = TB + 70;
      if (!m.files.length) { put(live ? 'No file changed' : 'No file was changed', AB + 20, y + 22, VS.dim, `400 15px ${UI}`); put(live ? 'in this turn yet.' : 'in that turn.', AB + 20, y + 44, VS.dim); }
      const seen = new Set();
      for (const f of m.files) {
        if (seen.has(f.file) || y > Y1 - 30) continue; seen.add(f.file); const on = code?.file === f.file && m.hands === 'code'; const badge = badgeOf(f.change);
        if (on) { g.fillStyle = VS.sel; g.fillRect(AB, y, SW, 28); }
        mark(f.file, AB + 16, y + 19); g.font = `400 15px ${UI}`; put(fit(g, baseOf(f.file), SW - 74), AB + 42, y + 19, on ? '#ffffff' : BADGE_INK[badge]); g.textAlign = 'right'; put(badge, AB + SW - 12, y + 19, BADGE_INK[badge], `600 13px ${UI}`); g.textAlign = 'left';
        y += 28;
      }
    });
    }

    // its thought, as far as it is written by now
    let thinkShown = m.think; let writing = false;
    if (thought && !thought.done && !still && thought.text === m.think) { const n = Math.floor(thought.from + ((now - thought.t0) / 1000) * thought.cps); if (n >= thought.text.length) thought.done = true; else { thinkShown = thought.text.slice(0, n); writing = true; } } else if (thought) thought.done = true;
    // The chat: who, what it thinks and what it says, from y down to `end`.
    const chat = (x, y0, width, end, size) => {
      const lh = Math.round(size * 1.38); let y = y0;
      g.fillStyle = tint; g.beginPath(); g.arc(x + 13, y + 6, 13, 0, Math.PI * 2); g.fill(); put(fit(g, m.name, width - 40), x + 36, y + 12, '#ffffff', `700 ${size}px ${UI}`);
      g.font = `400 ${Math.round(size * 0.82)}px ${UI}`; g.textAlign = 'right'; put(m.thinking && live ? `thinking${still ? '' : '.'.repeat(1 + (Math.floor(now / 400) % 3))}` : m.running ? 'runs a command' : live ? 'working' : 'last turn', x + width, y + 12, m.thinking && live ? tint : VS.dim); g.textAlign = 'left';
      y += 30; g.font = `400 ${size}px ${UI}`;
      const says = m.say ? wrap(m.say, width, measure).slice(0, 5) : []; const room = Math.max(2, Math.floor((end - y - (says.length ? says.length * lh + 44 : 0)) / lh));
      const words = thinkShown || (m.think ? '' : m.thinking ? 'This model keeps the words of its thinking to itself.' : m.say ? '' : live ? 'The turn has started. No word yet.' : 'Its last turn has ended.');
      const tl = wrap(words, width - 16, measure).slice(-room);
      if (tl.length) { g.fillStyle = VS.faint; g.fillRect(x, y + 8, 3, tl.length * lh + 2); }
      tl.forEach((row, i) => { y += lh; put(row, x + 16, y, m.think ? '#b9b9b9' : VS.dim, `italic 400 ${size}px ${UI}`); if (i === tl.length - 1 && (writing || (m.thinking && live && blink))) { g.fillStyle = '#ffffff'; g.fillRect(x + 18 + measure(row), y - size * 0.82, 2.5, size); } });
      if (says.length) { y += 34; g.font = `400 ${size}px ${UI}`; for (const row of says) { put(row, x, y, '#e6e6e6', `400 ${size}px ${UI}`); y += lh; } }
    };

    // ---- the tabs and the editor ----
    g.fillStyle = VS.tabs; g.fillRect(EX, TB, W - EX, 36);
    const tabs = code ? [code.file, ...[...new Set(m.files.map((f) => f.file))].filter((f) => f !== code.file).slice(0, 2)] : ['Chat'];
    const shown = code?.lines.length ? (typing && !typing.done && !still && typing.key === code.key && m.hands === 'code' ? typed(code.lines, ((now - typing.t0) / 1000) * typing.cps) : { lines: code.lines, done: true }) : null;
    if (typing && (!shown || shown.done)) typing.done = true;
    inside(EX, TB, EW, 36, () => {
      let x = EX; g.font = `400 15px ${UI}`;
      tabs.forEach((file, i) => {
        const name = baseOf(file); g.font = `400 15px ${UI}`; const w = Math.round(measure(name)) + 70; const on = i === 0;
        g.fillStyle = on ? VS.editor : VS.tab; g.fillRect(x, TB, w, 36); if (on) { g.fillStyle = VS.status; g.fillRect(x, TB, w, 2); } g.fillStyle = VS.tabs; g.fillRect(x + w - 1, TB, 1, 36);
        if (file === 'Chat' && !code) { g.fillStyle = tint; g.beginPath(); g.arc(x + 20, TB + 19, 6, 0, Math.PI * 2); g.fill(); } else mark(file, x + 11, TB + 23);
        put(name, x + 36, TB + 24, on ? '#ffffff' : '#969696', `400 15px ${UI}`);
        if (on && shown && !shown.done) { g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x + w - 18, TB + 19, 4.5, 0, Math.PI * 2); g.fill(); } else put('×', x + w - 24, TB + 25, on ? '#cccccc' : VS.faint, `400 18px ${UI}`);
        x += w;
      });
    });
    let ln = 1; let col = 1;
    if (m.state === 'idle' || m.state === 'starting') {
      g.textAlign = 'center'; put(m.state === 'starting' ? 'Its turn is starting' : 'Nothing on this screen yet', EX + (W - EX) / 2, 380, '#ffffff', `600 40px ${UI}`);
      put('What it thinks, does and codes shows here while it works.', EX + (W - EX) / 2, 428, VS.dim, `400 22px ${UI}`); g.textAlign = 'left';
    } else if (!code) {
      // no file changed yet: the chat is the editor
      chat(EX + 40, TB + 36 + 44, W - EX - 96, PY - 16, 26);
    } else {
      const crumbs = code.file.split('/'); let cx = EX + 18; g.font = `400 14px ${UI}`;
      inside(EX, TB + 36, EW, 24, () => crumbs.forEach((part, i) => { put(part, cx, TB + 53, i === crumbs.length - 1 ? VS.text : VS.dim); cx += measure(part) + 8; if (i < crumbs.length - 1) { put('›', cx, TB + 53, VS.faint); cx += 14; } }));
      const top = TB + 62; const LH = 26; const gutter = 60; const mapW = 62; const max = Math.max(1, Math.floor((PY - top - 6) / LH));
      if (shown) {
        const nums = []; let n = 0; for (const l of shown.lines) nums.push(l.mark === '-' ? null : (n += 1)); ln = Math.max(1, n); col = (shown.lines.at(-1)?.text.length ?? 0) + 1;
        const from = Math.max(0, shown.lines.length - max); const lines = shown.lines.slice(from); g.font = `400 19px ${MONO}`; const cw = measure('M');
        lines.forEach((l, i) => {
          const y = top + i * LH; const add = l.mark === '+'; const lastRow = i === lines.length - 1;
          g.fillStyle = add ? 'rgba(155, 185, 85, 0.16)' : 'rgba(255, 60, 60, 0.17)'; g.fillRect(EX + gutter - 8, y, EW - gutter + 8 - mapW, LH); g.fillStyle = add ? '#2ea043' : '#f85149'; g.fillRect(EX + gutter - 8, y, 3, LH);
          g.textAlign = 'right'; put(nums[from + i] == null ? '−' : String(nums[from + i]), EX + gutter - 16, y + 19, lastRow && add ? '#c6c6c6' : VS.dim, `400 17px ${MONO}`); g.textAlign = 'left';
          g.font = `400 19px ${MONO}`; let x = EX + gutter + 4;
          inside(EX + gutter, y, EW - gutter - mapW - 4, LH, () => { for (const t of tokens(l.text, code.lang)) { put(t.text, x, y + 19, add ? INK[t.kind] ?? INK.text : '#c9a3a3'); x += t.text.length * cw; } });
          if (l.caret || (lastRow && shown.done && live && m.hands === 'code' && blink)) { g.fillStyle = '#ffffff'; g.fillRect(Math.min(x, EX + EW - mapW - 8), y + 3, 2.5, LH - 6); }
        });
        // the small map of the file at the right of the editor
        g.fillStyle = 'rgba(255, 255, 255, 0.05)'; g.fillRect(EX + EW - mapW, top, mapW, Math.min(PY - top, Math.max(20, lines.length * 3 + 6)));
        shown.lines.slice(0, 90).forEach((l, i) => { g.fillStyle = l.mark === '+' ? 'rgba(115, 201, 145, 0.75)' : 'rgba(248, 81, 73, 0.7)'; g.fillRect(EX + EW - mapW + 6, top + 3 + i * 3, Math.min(mapW - 12, 3 + l.text.length * 0.55), 2); });
        if (shown.done && code.cut) put('… the rest of this change is cut', EX + gutter + 4, Math.min(PY - 10, top + lines.length * LH + 22), VS.dim, `italic 400 16px ${UI}`);
      } else put('The text of this change is not shown.', EX + 24, top + 30, VS.dim, `italic 400 18px ${UI}`);
      // ---- the chat, at the right ----
      g.fillStyle = VS.side; g.fillRect(W - CW, TB + 36, CW, Y1 - TB - 36); g.fillStyle = VS.rule; g.fillRect(W - CW, TB, 1, Y1 - TB);
      g.fillStyle = VS.side; g.fillRect(W - CW + 1, TB, CW - 1, 36); put('CHAT', W - CW + 20, TB + 24, VS.soft, `500 13px ${UI}`);
      chat(W - CW + 20, TB + 62, CW - 40, Y1 - 16, 19);
    }

    // ---- the panel with the terminal ----
    if (PH) {
      const PW = (code ? EW : W - EX); const focus = m.hands === 'terminal';
      g.fillStyle = VS.editor; g.fillRect(EX, PY, PW, PH); g.fillStyle = focus ? VS.status : VS.rule; g.fillRect(EX, PY, PW, focus ? 2 : 1);
      let tx = EX + 20; for (const name of ['PROBLEMS', 'OUTPUT', 'DEBUG CONSOLE', 'TERMINAL']) { const on = name === 'TERMINAL'; put(name, tx, PY + 24, on ? '#e7e7e7' : VS.dim, `500 13px ${UI}`); const w = measure(name); if (on) { g.fillStyle = '#e7e7e7'; g.fillRect(tx, PY + 31, w, 1.5); } tx += w + 26; }
      const last = m.acts.at(-1) ?? null; const spin = ['|', '/', '-', '\\'][Math.floor(now / 160) % 4];
      g.textAlign = 'right'; put(m.running ? `running ${still ? '' : spin} ${tookWords(Date.now() - last.at)}` : m.done ? `${m.done} in this turn` : '', EX + PW - 18, PY + 24, m.running ? '#e2b93d' : VS.dim, `500 14px ${MONO}`); g.textAlign = 'left';
      const LH = 26; const rows = Math.max(1, Math.floor((PH - 44 - 8) / LH)); const prompt = live && !m.running; const acts = m.acts.slice(-(rows - (prompt ? 1 : 0)));
      let y = PY + 44; g.font = `400 18px ${MONO}`; const cw = measure('M');
      inside(EX, PY + 38, PW, PH - 38, () => {
        if (!acts.length && !prompt) put(live ? 'Nothing run in this turn yet.' : 'Nothing was run in that turn.', EX + 20, y + 18, VS.dim);
        acts.forEach((act, i) => {
          const newest = i === acts.length - 1; const run = newest && m.running; const said = actWords(act); let words = said.words; let caret = false;
          if (newest && line && !line.done && !still) { const n = Math.floor(((now - line.t0) / 1000) * Math.max(60, line.len / 1.2)); if (n >= line.len) line.done = true; else { words = words.slice(0, n); caret = true; } } else if (newest && line) line.done = true;
          const ended = act.took != null ? `${act.ok ? 'done' : 'failed'}${act.took >= 950 ? ` in ${tookWords(act.took)}` : ''}` : run ? tookWords(Date.now() - act.at) : ''; g.font = `400 18px ${MONO}`; const ew = ended ? measure(ended) + 30 : 14;
          let x = EX + 20; put(hhmm(act.at), x, y + 18, VS.faint); x += 6 * cw; put('$', x, y + 18, '#89d185'); x += 2 * cw; if (!said.command) { put(act.tool, x, y + 18, '#4fc1ff'); x += (act.tool.length + 1) * cw; } // a command is written as it was run
          const room = Math.max(4, Math.floor((EX + PW - ew - x) / cw)); const cut = words.length > room ? `${words.slice(0, room - 1)}…` : words; put(cut, x, y + 18, newest ? '#ffffff' : '#c5c5c5');
          const left = room - cut.length - 2; if (said.why && !caret && left >= 12) { const why = `# ${said.why}`; put(why.length > left ? `${why.slice(0, left - 1)}…` : why, x + (cut.length + 2) * cw, y + 18, VS.faint); } // what the command is for, when there is room
          if (newest && (caret || (run && blink))) { g.fillStyle = '#cccccc'; g.fillRect(x + cut.length * cw + 3, y + 2, cw, 20); }
          if (ended) { g.textAlign = 'right'; put(ended, EX + PW - 18, y + 18, act.took != null ? (act.ok ? '#89d185' : '#f48771') : '#e2b93d'); g.textAlign = 'left'; }
          y += LH;
        });
        if (prompt) { put('$', EX + 20 + 6 * cw, y + 18, '#89d185', `400 18px ${MONO}`); if (blink) { g.fillStyle = '#cccccc'; g.fillRect(EX + 20 + 8 * cw, y + 2, cw, 20); } }
      });
    }

    // ---- the bar at the bottom: the ticket, the step and the seconds on the left; the place in the file on the right ----
    g.fillStyle = m.running ? VS.busy : live ? VS.status : VS.off; g.fillRect(0, Y1, W, H - Y1);
    g.strokeStyle = '#ffffff'; g.lineWidth = 1.4; g.beginPath(); g.arc(18, Y1 + 9, 2.6, 0, Math.PI * 2); g.moveTo(20.6, Y1 + 20); g.arc(18, Y1 + 20, 2.6, 0, Math.PI * 2); g.moveTo(18, Y1 + 11.6); g.lineTo(18, Y1 + 17.4); g.stroke();
    const leftWords = [m.ticket || 'no ticket', m.step, live ? (m.startedAt ? `${m.running ? 'running' : 'working'} ${tookWords(Date.now() - m.startedAt)}` : 'working') : m.state === 'starting' ? 'starting' : m.state === 'ended' ? 'its last turn has ended' : 'idle'].filter(Boolean).join('     ');
    put(leftWords, 32, Y1 + 19, '#ffffff', `500 14px ${UI}`);
    g.textAlign = 'right'; put([code && m.hands === 'code' ? `Ln ${ln}, Col ${col}` : null, code ? 'Spaces: 2' : null, 'UTF-8', code ? code.lang : null, m.model || null].filter(Boolean).join('     '), W - 16, Y1 + 19, '#ffffff', `500 14px ${UI}`); g.textAlign = 'left';
    botBoard.tex.needsUpdate = true;
  }
  function setLimits(rows) {
    const key = JSON.stringify(rows); if (key === limitsBoard.key) return; limitsBoard.key = key;
    const g = limitsBoard.g; const W = 1024; g.fillStyle = '#12152a'; g.fillRect(0, 0, W, 460); g.textBaseline = 'alphabetic';
    g.fillStyle = '#8f96b3'; g.font = '600 26px system-ui, sans-serif'; g.textAlign = 'left'; g.fillText('SUBSCRIPTION LIMITS', 40, 50);
    rows.forEach((r, i) => {
      const x = 40 + i * 492; g.fillStyle = '#ffffff'; g.font = '700 40px system-ui, sans-serif'; g.fillText(r.name, x, 112);
      const nw = g.measureText(r.name).width; g.fillStyle = '#8f96b3'; g.font = '500 24px system-ui, sans-serif'; g.fillText(fit(g, [r.plan, r.age].filter(Boolean).join(' · '), 440 - nw), x + nw + 16, 112);
      if (!r.windows.length) { g.fillStyle = '#ffb84d'; g.font = '500 28px system-ui, sans-serif'; const words = String(r.why ?? '').split(' '); let line = ''; let y = 170; for (const w of words) { if (g.measureText(`${line} ${w}`).width > 440 && line) { g.fillText(line, x, y); y += 38; line = w; } else line = line ? `${line} ${w}` : w; } g.fillText(line, x, y); return; }
      r.windows.slice(0, 2).forEach((w, k) => {
        const y = 170 + k * 132; g.fillStyle = '#d5d9ea'; g.font = '600 28px system-ui, sans-serif'; g.textAlign = 'left'; g.fillText(w.label, x, y);
        g.textAlign = 'right'; g.fillStyle = '#ffffff'; g.font = '700 36px system-ui, sans-serif'; g.fillText(w.pct == null ? (w.resets === 'has reset' ? 'has reset' : '') : `${Math.round(w.pct)}%`, x + 440, y); g.textAlign = 'left';
        g.fillStyle = '#2a2f4d'; g.fillRect(x, y + 16, 440, 22); g.fillStyle = w.fill >= 1 ? '#ff5d5d' : w.fill >= 0.8 ? '#ffb84d' : '#7aa2ff'; g.fillRect(x, y + 16, Math.round(440 * w.fill), 22);
        if (w.pct != null && w.resets) { g.fillStyle = '#8f96b3'; g.font = '500 24px system-ui, sans-serif'; g.fillText(w.resets, x, y + 70); }
      });
    });
    limitsBoard.tex.needsUpdate = true;
  }

  // ---------- the figures ----------

  function actor(id, who) {
    let a = actors.get(id); if (a) return a;
    const look = lookOf(who); const mesh = makeFigure(look, mats.figure); mesh.userData.id = id; scene.add(mesh);
    const el = document.createElement('button'); el.className = 'tag'; el.type = 'button'; el.tabIndex = -1; el.setAttribute('aria-hidden', 'true'); el.dataset.id = id;
    el.style.setProperty('--c', look.colour); el.addEventListener('click', () => onPick({ type: 'actor', id })); el.addEventListener('pointerenter', () => aimCard(el)); labels.append(el);
    a = { id, mesh, look, x: 0, y: 0, z: 0, facing: 0, route: [], spot: null, placed: false, el, phase: (hash(id) % 628) / 100, text: '' };
    actors.set(id, a); return a;
  }
  function retire(id) { const a = actors.get(id); if (!a) return; scene.remove(a.mesh); a.mesh.geometry.dispose(); a.el.remove(); actors.delete(id); if (pov?.id === id) onPick({ type: 'gone', id }); if (selected === id) { selected = null; ring.visible = false; } }
  // Along the passage (z = 0), and never through a wall: out to the passage, along it, in again. A place outside is
  // reached down its gate path and along the north walk of the park; between two places outside nobody goes back
  // to the passage.
  const leg = (s) => (!s ? [] : s.out ? [[s.gate, WALK], ...s.tail] : [[s.via ?? s.x, s.z < 0 ? -1.6 : 1.6]]);
  function send(a, s) {
    if (a.spot === s) return; const from = a.spot; a.spot = s; a.loopAt = null;
    if (!a.placed) { a.placed = true; a.x = s.x; a.z = s.z; a.facing = s.face; a.route = []; return; }
    if (from?.zone && from.zone === s.zone) { a.route = [[s.x, s.z]]; return; }
    const lane = (hash(a.id) % 5) * 0.32 - 0.64; let way;
    if (from?.out && s.out) way = [...[...from.tail].reverse(), ...(from.tail.length ? [] : [[from.gate, WALK]]), ...(s.tail.length ? s.tail : [[s.gate, WALK]])];
    else { const out = leg(from).reverse(); const into = leg(s); way = [...out, [(out.at(-1) ?? [a.x])[0], lane], [(into[0] ?? [s.x])[0], lane], ...into]; }
    a.route = [...way, [s.x, s.z]].filter(([x, z], i, all) => i === all.length - 1 || Math.hypot(x - (i ? all[i - 1][0] : a.x), z - (i ? all[i - 1][1] : a.z)) > 0.3);
  }
  // What somebody on a break does. Until it has arrived it is on its way there.
  const doing = (a) => (!a?.spot?.doing ? null : a.spot.loop || a.route.length <= 1 ? a.spot.doing : `off to ${a.spot.where ?? 'a break'}`);
  // A name over a head: the bot's colour as a dot, its short name, and the code of its ticket when it has one. The
  // chip never changes its shape, also when it has shrunk to its dot. Under the pointer a card opens beside it: the
  // name, who this is, what it does, and its ticket or folder ({ role, state, code, note, mono }). The chip's width is
  // reckoned from the text, so that no frame has to ask the page for it.
  function label(a, name, cls, code, card) {
    const text = JSON.stringify([name, cls, code, card]); if (text === a.text) return; a.text = text;
    a.tw = String(name).length * 6.2 + 26 + (card.badge ? card.badge.word.length * 5.4 + 14 : 0) + (code ? String(code).length * 5.8 + 8 : 0);
    a.el.className = `tag ${cls}${a.mini ? ' mini' : ''}${a.el.classList.contains('below') ? ' below' : ''}`;
    const part = (tag, c, words) => { const e = document.createElement(tag); if (c) e.className = c; if (words != null) e.textContent = words; return e; };
    const tip = part('span', 'tip'); tip.append(part('b', '', name)); if (card.role) tip.append(part('span', 'ro', card.role));
    if (card.state) { const st = part('span', 'st'); st.append(part('i'), part('span', '', card.state)); tip.append(st); }
    if (card.note) { const on = part('span', `on${card.mono ? ' mono' : ''}`); if (card.code) on.append(part('code', '', card.code)); on.append(part('span', '', card.note)); tip.append(on); }
    a.el.replaceChildren(part('i'), part('span', 'nm', name), ...(card.badge ? [part('span', `rb ${card.badge.key}`, card.badge.word)] : []), ...(code ? [part('span', 'tk', code)] : []), tip);
  }
  // Where the card opens: over the chip, or under it when the chip is near the top of the window; and moved
  // sideways as far as it takes to stay clear of the window's edges and of the side panels.
  function aimCard(el) {
    const tip = el.querySelector('.tip'); if (!tip) return; const r = el.getBoundingClientRect(); const w = tip.offsetWidth; const cx = r.left + r.width / 2;
    const edge = (id, side) => { const p = document.getElementById(id)?.getBoundingClientRect(); return p && p.width && p.right > 0 && p.left < window.innerWidth ? p[side] : null; };
    const lo = Math.max(8, (edge('left', 'right') ?? 0) + 8); const hi = Math.min(window.innerWidth - 8, (edge('right', 'left') ?? window.innerWidth) - 8);
    const dx = hi - lo < w ? 0 : Math.max(lo - (cx - w / 2), Math.min(0, hi - (cx + w / 2)));
    el.style.setProperty('--dx', `${Math.round(dx)}px`); el.classList.toggle('below', r.top - tip.offsetHeight < 76);
  }

  function sync() {
    if (!state || !world) return;
    const { spots } = world; const tickets = state.tickets ?? {}; const seen = new Set(['ceo']); const lit = new Map();
    const home = spots.co.browns ? 'browns' : Object.keys(spots.co)[0];
    const pickOf = (list, i) => (list?.length ? list[i % list.length] : null);
    const tagRepo = (s, zone, via) => (s ? Object.assign(s, { zone, via }) : s);
    for (const [id, R] of Object.entries(spots.repo)) for (const k of ['plan', 'dev', 'review']) R[k].forEach((s) => tagRepo(s, id, R.mid));
    const waiting = state.staff.filter((x) => x.status === 'door').map((x) => x.id).sort();
    // the bots on a break: each picks something to do, and something else a minute or so later
    const resting = state.staff.filter((x) => standOf(x, null, offices).room === 'game');
    const breaks = breakPlan(resting.map((x) => ({ id: x.id, near: x.status === 'waiting' })), spots.breaks, { now: Date.now(), still: reduced(), night: !light.day, hours: clockHours(), held: new Map(resting.map((x) => [x.id, actors.get(x.id)?.spot]).filter(([, sp]) => sp)) });
    const used = new Set(breaks.values());
    for (const b of state.staff) {
      const a = actor(b.id, b); seen.add(b.id);
      const t = b.ticketId ? tickets[b.ticketId] : null; const st = standOf(b, t, offices); const co = spots.co[st.company] ?? spots.co[home];
      let s = null; const team = (b.team ?? 1) - 1;
      if (st.room === 'door') s = pickOf(spots.ceo.door, waiting.indexOf(b.id));
      else if (st.room === 'game') s = breaks.get(b.id) ?? pickOf(spots.co[home]?.spare, state.staff.indexOf(b));
      else if (st.room === 'frontdesk') s = co?.frontdesk[0]; else if (st.room === 'release') s = pickOf(co?.release, b.id === 'qa-branch' ? 1 : 0); else if (st.room === 'prcheck') s = co?.prcheck[0];
      else if (st.repo && spots.repo[st.repo]) s = pickOf(spots.repo[st.repo][st.room], team);
      else s = pickOf(co?.touch, team * 2 + (b.role === 'junior' ? 1 : 0));
      if (s) send(a, s);
      if (b.status === 'working' && s?.screen != null) lit.set(s.screen, a.look.colour);
      const how = b.status === 'working' ? ['Working', b.step] : b.status === 'door' ? ['Waits for you'] : ['On a break', doing(a)];
      // The badge says the role beside a nickname. A bot with no nickname wears its role as its name ("Senior 1").
      const role = roleOf(b); const worn = shortName(b);
      label(a, worn, b.status === 'door' ? 'need' : b.status, t?.code ?? '', { badge: role && !saysRole(worn, role) ? role : null, role: [b.title, dutyOf(b)].filter(Boolean).join(' · '), state: how.filter(Boolean).join(' · '), code: t?.code ?? '', note: t ? t.title ?? '' : '' });
    }
    // sessions JB runs by hand: visitors of their company
    const count = {};
    for (const h of state.hand ?? []) {
      const co = spots.co[h.office]; if (!co) continue;
      const id = `hand-${h.pid}`; const a = actor(id, { id, kind: h.kind, pid: h.pid }); seen.add(id); const n = count[h.office] = (count[h.office] ?? 0) + 1;
      const R = h.repo ? spots.repo[h.repo] : null;
      const rest = h.working ? null : [...co.game].reverse().find((x) => !used.has(x)) ?? co.spare[n % co.spare.length]; if (rest) used.add(rest);
      send(a, h.working ? (n <= 6 ? co.touch[12 - n] : co.spare[(n - 7) % co.spare.length]) : rest);
      const engine = h.kind === 'codex' ? 'Codex' : 'Claude';
      label(a, `${engine} by hand`, `hand${h.working ? ' working' : ''}`, '', { role: 'A session you run yourself', state: h.working ? 'Working' : 'Idle', note: String(h.cwd ?? '').split('/').filter(Boolean).at(-1) ?? '', mono: true });
    }
    // JB, and CodeRabbit beside the PR checker
    const ceo = actor('ceo', { id: 'ceo' }); send(ceo, spots.ceo.seat); const asks = (state.door ?? []).filter((d) => d.blocking).length; label(ceo, 'CEO JB', '', '', { role: 'You, at your desk', state: asks ? `${asks} wait${asks > 1 ? '' : 's'} for you` : 'Nobody waits for you' });
    if (spots.co[home]?.rabbit) { const r = actor('coderabbit', { id: 'coderabbit' }); seen.add('coderabbit'); send(r, spots.co[home].rabbit); label(r, 'CodeRabbit', '', '', { role: 'Reviews pull requests on GitHub', state: 'Starts in phase 4' }); }
    for (const id of [...actors.keys()]) if (!seen.has(id)) retire(id);
    // screens light up while their bot's turn runs
    const sm = world.screens; const c = new THREE.Color(); let changed = false;
    for (let i = 0; i < world.lit.length; i++) { const want = lit.get(i) ?? null; if (world.lit[i] === want) continue; world.lit[i] = want; sm.setColorAt(i, c.set(want ?? 0x1c1f30).lerp(new THREE.Color(0xffffff), want ? 0.45 : 0)); changed = true; }
    if (changed && sm.instanceColor) sm.instanceColor.needsUpdate = true;
    drawWhiteboards();
  }

  // ---------- the camera ----------

  const rectOf = (v) => {
    if (!world) return { x: -30, z: -20, w: 60, d: 40 };
    if (v.at === 'ceo') return world.plan.ceo;
    if (v.at === 'park') return PARK;
    if (v.at === 'company') return world.plan.companies.find((c) => c.id === v.id) ?? world.bounds;
    if (v.at === 'repo') { for (const c of world.plan.companies) { const r = c.rooms.find((x) => x.id === v.id); if (r) return r; } }
    return world.bounds;
  };
  // The two side panels cover the floor on a wide window: a view is fitted into what is left between them.
  const insets = () => (w > 1150 ? { l: 360, r: 340 } : { l: 0, r: 0 });
  function poseFor(v) {
    const r = rectOf(v); const side = insets(); const free = w ? Math.max(0.4, (w - side.l - side.r) / w) : 1;
    const vf = THREE.MathUtils.degToRad(camera.fov); const half = Math.tan(vf / 2) * camera.aspect; // half the width seen at distance 1
    const el = v.at === 'campus' ? 0.92 : 0.86;
    const dist = Math.max((r.w * (v.at === 'campus' ? 1.0 : 1.1)) / (2 * half * free), ((r.d * 1.25) / (2 * Math.tan(vf / 2))) * Math.sin(el) + r.d * 0.2) + 4;
    const tx = r.x + r.w / 2 - (w ? ((side.l - side.r) / w) * dist * half : 0); const tz = r.z + r.d / 2;
    return { pos: [tx, Math.sin(el) * dist, tz + Math.cos(el) * dist], target: [tx, 0.6, tz] };
  }
  function fly(pos, target, then) {
    const quick = reduced(); const from = { pos: camera.position.toArray(), target: controls.target.toArray() };
    if (quick) { camera.position.fromArray(pos); controls.target.fromArray(target); camera.lookAt(...target); flight = null; then?.(); return; }
    flight = { from, to: { pos, target }, t0: performance.now(), ms: 650, then };
  }
  function setView(v, { instant = false } = {}) {
    view = v; if (pov) return;
    const p = poseFor(v); if (instant) { camera.position.fromArray(p.pos); controls.target.fromArray(p.target); controls.update(); flight = null; } else fly(p.pos, p.target);
  }
  // The screen of the desk an actor has arrived at, if it works at one.
  const screenOf = (a) => (a && !a.route.length && a.spot?.screen != null ? world?.screenAt[a.spot.screen] ?? null : null);
  // The eyes of an actor. A bot at its desk looks at its own screen (`pov.desk` goes from 0 to 1 as it sits down
  // to it, so the view turns to the screen and does not jump). JB looks at the screen on his desk.
  const eyes = (a) => {
    const pose = povPose({ x: a.x, z: a.z, facing: a.facing + pov.yaw, height: a.look.height });
    pose.eye[1] += a.y; pose.look[1] += a.y + pov.pitch * 6;
    const sc = pov.desk > 0 ? screenOf(a) : null;
    if (sc) {
      // It leans in until its screen takes half of the picture's width (most of it on a phone), so the screen can
      // be read and the panels beside the picture do not lie on it.
      const away = Math.hypot(sc.x - a.x, sc.z - a.z) || 1; const share = camera.aspect < 0.8 ? 0.94 : camera.aspect < 1.3 ? 0.72 : 0.5;
      const dist = BOT_W / (share * 2 * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
      const at = povPose({ x: a.x, z: a.z, height: a.look.height, screen: sc, turn: pov.yaw, lean: Math.min(0.45, Math.max(0, 1 - dist / away)) }); at.look[1] += pov.pitch * at.reach;
      const k = pov.desk; for (let i = 0; i < 3; i++) { pose.eye[i] += (at.eye[i] - pose.eye[i]) * k; pose.look[i] += (at.look[i] - pose.look[i]) * k; }
    }
    if (a.id === 'ceo') { pose.eye[1] = 1.72; pose.look = [a.x + 6 * Math.sin(pov.yaw), 1.72 - 0.62 + pov.pitch * 6, a.z + 6 * Math.cos(pov.yaw)]; }
    return pose;
  };
  function setPov(id, { toView = false } = {}) {
    const a = id ? actors.get(id) : null;
    if (!a) {
      if (!pov) return; const was = actors.get(pov.id); if (was) was.mesh.visible = true; pov = null; labels.classList.remove('pov'); controls.enabled = true; camera.fov = 42; camera.updateProjectionMatrix();
      const back = toView ? poseFor(view) : before ?? poseFor(view); before = null; fly(back.pos, back.target); return;
    }
    if (!pov) before = { pos: camera.position.toArray(), target: controls.target.toArray() }; else { const was = actors.get(pov.id); if (was) was.mesh.visible = true; }
    pov = { id, yaw: 0, pitch: 0, held: false, desk: screenOf(a) ? 1 : 0 }; controls.enabled = false; labels.classList.add('pov'); sleeveMat.color.set(a.look.colour);
    camera.fov = camera.aspect < 0.8 ? 92 : camera.aspect < 1.3 ? 74 : 60; camera.updateProjectionMatrix();
    const p = eyes(a); fly(p.eye, p.look, () => { if (pov?.id === id) { pov.held = true; a.mesh.visible = false; } });
  }
  function select(id) { selected = id && actors.has(id) ? id : null; ring.visible = Boolean(selected) && !pov; }

  // ---------- pointer ----------

  const ray = new THREE.Raycaster(); const ndc = new THREE.Vector2(); let down = null;
  const canvas = renderer.domElement;
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, moved: false }; });
  window.addEventListener('pointermove', (e) => {
    if (!down) return; const dx = e.clientX - down.x; const dy = e.clientY - down.y; if (Math.hypot(dx, dy) > 5) down.moved = true;
    if (pov && down.moved) { pov.yaw = THREE.MathUtils.clamp(pov.yaw - e.movementX * 0.005, -1.4, 1.4); pov.pitch = THREE.MathUtils.clamp(pov.pitch - e.movementY * 0.003, -0.5, 0.5); } // the head turns; the eye stays
  });
  window.addEventListener('pointerup', (e) => {
    const was = down; down = null; if (!was || was.moved || e.target !== canvas) return;
    const r = canvas.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects([...[...actors.values()].filter((a) => a.mesh.visible).map((a) => a.mesh), ceoBoard.mesh, limitsBoard.mesh], false)[0];
    if (!hit) return;
    if (hit.object.userData.pick) onPick({ type: hit.object.userData.pick }); else onPick({ type: 'actor', id: hit.object.userData.id });
  });

  // ---------- the loop ----------

  // The balls: a shot at the hoop every few seconds, a rally over the net. They rest when nobody plays.
  function play(t, still) {
    const here = (game) => [...actors.values()].filter((a) => a.spot?.game === game && !a.route.length);
    const hs = world?.hoop ? here('hoops') : []; balls.hoop.visible = hs.length > 0;
    if (hs.length) {
      const T = 2.8; const k = still ? 0 : (t % T) / T; const a = hs[Math.floor(t / T) % hs.length]; const [hx, hy, hz] = world.hoop;
      const fx = a.x + Math.sin(a.facing) * 0.4; const fy = a.y + a.look.height * 0.95; const fz = a.z + Math.cos(a.facing) * 0.4;
      if (k < 0.6) { const u = k / 0.6; balls.hoop.position.set(fx + (hx - fx) * u, fy + (hy + 0.15 - fy) * u + Math.sin(Math.PI * u) * 2.0, fz + (hz - fz) * u); }
      else { const u = (k - 0.6) / 0.4; balls.hoop.position.set(hx, 0.19 + (hy - 0.4) * (1 - u) * Math.abs(Math.cos(u * Math.PI * 1.5)), hz + u * 1.4); }
    }
    const ps = here('pickle'); balls.pickle.visible = ps.length > 0;
    if (ps.length) {
      const L = ps.filter((a) => a.spot.side < 0); const R = ps.filter((a) => a.spot.side > 0); const at = (a) => [a.x + Math.sin(a.facing) * 0.45, a.z + Math.cos(a.facing) * 0.45];
      if (L.length && R.length) {
        const T = 1.5; const n = Math.floor(t / T); const u = still ? 0.5 : (t % T) / T; const one = L[Math.floor(n / 2) % L.length]; const two = R[Math.floor((n + 1) / 2) % R.length];
        const [ax, az] = at(n % 2 ? two : one); const [bx, bz] = at(n % 2 ? one : two);
        balls.pickle.position.set(ax + (bx - ax) * u, 0.95 + Math.sin(Math.PI * u) * 1.05, az + (bz - az) * u);
      } else { const [ax, az] = at(ps[0]); balls.pickle.position.set(ax, 0.95 + (still ? 0 : Math.abs(Math.sin(t * 4.2)) * 0.6), az); }
    }
  }

  const v3 = new THREE.Vector3(); let last = performance.now(); let w = 0; let h = 0; let lastMinute = -1;
  function resize() {
    const nw = stage.clientWidth; const nh = stage.clientHeight; if (!nw || !nh || (nw === w && nh === h)) return;
    w = nw; h = nh; renderer.setSize(w, h, false); canvas.style.width = '100%'; canvas.style.height = '100%'; camera.aspect = w / h; camera.updateProjectionMatrix();
    if (!pov) setView(view, { instant: true });
  }
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) { last = now; return; } // nothing is drawn while the tab is hidden
    // walking follows the clock, also on a slow PC; the cap is for a tab that was away
    const dt = Math.min(0.5, (now - last) / 1000); last = now; const t = now / 1000; const still = reduced();
    resize();
    // the light follows JB's own clock, minute by minute
    const minute = Math.floor(Date.now() / 60_000); if (minute !== lastMinute) { lastMinute = minute; light = palette(clockHours()); scene.background = new THREE.Color(light.sky); scene.fog = new THREE.Fog(light.fog, 180, 520); sun.apply(light); renderer.toneMappingExposure = light.expo; mats.glow.color.setScalar(light.glow); }
    for (const a of actors.values()) {
      let walking = false;
      // somebody who walks in the park goes round and round its loop, slowly
      if (!a.route.length && a.spot?.loop && !still) { a.loopAt = ((a.loopAt ?? a.spot.at) + 1) % a.spot.loop.length; a.route.push(a.spot.loop[a.loopAt]); }
      if (a.route.length) {
        // a stroll is slow, a walk to a break is a walk, and who is called to work runs
        a.pace = a.loopAt != null ? 1.9 : a.spot?.act ? 3.6 : 10;
        const [tx, tz] = a.route[0]; const dx = tx - a.x; const dz = tz - a.z; const dist = Math.hypot(dx, dz); const step = a.pace * dt;
        if (dist <= step) { a.x = tx; a.z = tz; a.route.shift(); } else { a.x += (dx / dist) * step; a.z += (dz / dist) * step; a.facing = Math.atan2(dx, dz); }
        walking = a.route.length > 0 || a.loopAt != null;
      } else if (a.spot) { let d = a.spot.face - a.facing; d = Math.atan2(Math.sin(d), Math.cos(d)); a.facing += d * Math.min(1, dt * 8); }
      // Nobody floats. Who walks swings legs and arms in step with the pace, and the body sinks as the legs open,
      // so the feet stay on the floor. Who stands keeps its feet where they are and only breathes. Who sits has
      // its legs to the front and its hips on the seat. A seat's height counts only once the bot is there: on the
      // way to a bench or a stool it walks on the ground, and it gets on in a moment when it arrives.
      const seat = walking ? 0 : a.spot?.y ?? 0; a.lift = still || a.lift == null ? seat : a.lift + (seat - a.lift) * Math.min(1, dt * 10);
      const rest = Math.abs(seat - a.lift) < 0.004 ? seat : a.lift; const m = a.spot?.mode; const H = a.look.height; const leg = a.mesh.userData.leg;
      const want = walking && !still ? Math.min(1, 0.42 + a.pace * 0.058) : 0; a.swing = (a.swing ?? 0) + (want - (a.swing ?? 0)) * Math.min(1, dt * 9);
      if (walking && !still) a.gait = (a.gait ?? a.phase) + Math.min(13.5, 4.6 + a.pace * 0.85) * dt;
      const sw = a.swing < 0.02 ? 0 : Math.sin(a.gait ?? 0) * a.swing;
      let pose = [-sw * 0.95, sw * 0.95, sw * 0.8, -sw * 0.8]; let y = rest - leg * (1 - Math.cos(sw * 0.95)); let lean = sw === 0 ? 0 : 0.03 + a.swing * 0.11; let sway = 0; let breath = 0;
      if (!walking) {
        const sits = m === 'sit' && seat > 0;
        if (sits) { pose = [-1.3, -1.3, -0.35, -0.35]; y = rest + 0.245 - 0.18 * H; }
        if (!still) {
          breath = Math.sin(t * 1.7 + a.phase) * 0.012;
          if (m === 'type') pose = [0, 0, -0.62 + Math.sin(t * 11 + a.phase) * 0.07, -0.62 + Math.sin(t * 11 + a.phase + 2.1) * 0.07];
          else if (m === 'hop') { const up = Math.abs(Math.sin(t * 3.4 + a.phase)); y = rest + up * 0.16; pose = [0.18 * (1 - up), 0.18 * (1 - up), -2.5 * up, -2.5 * up]; }
          else if (m === 'stretch') { sway = Math.sin(t * 1.1 + a.phase) * 0.3; pose = [0, 0, -2.7, -2.7]; }
        }
      }
      poseFigure(a.mesh, pose); a.y = y;
      a.mesh.position.set(a.x, a.y, a.z); a.mesh.rotation.set(lean, a.facing, sway); a.mesh.scale.y = 1 + breath;
    }
    play(t, still);
    if (pov) { const to = screenOf(actors.get(pov.id)) ? 1 : 0; pov.desk = still ? to : pov.desk + (to - pov.desk) * Math.min(1, dt * 3.5); if (Math.abs(to - pov.desk) < 0.002) pov.desk = to; }
    // The screen of the bot whose eyes are held, on its desk, facing it. It is drawn again when what it shows
    // changed, while a change is typed, and when the caret blinks.
    { const pa = pov && pov.id !== 'ceo' ? actors.get(pov.id) : null; const sc = pa && botView?.id === pov.id && pov.desk > 0.3 ? screenOf(pa) : null;
      botBoard.mesh.visible = Boolean(sc); hands.visible = Boolean(sc) && pov.held && !flight && pov.desk > 0.9;
      if (hands.visible) {
        handsOn += ((writingNow() && !still ? 1 : 0) - handsOn) * Math.min(1, dt * 10);
        hand.forEach((g, i) => { const ph = (now / 1000) * (i ? 11.3 : 9.7) + i * 1.7; g.position.y = HAND_Y + handsOn * 0.012 * Math.abs(Math.sin(ph)); g.position.x = (i ? 1 : -1) * HAND_X + handsOn * 0.024 * Math.sin(ph * 0.37); g.rotation.x = 0.16 - handsOn * 0.12 * Math.abs(Math.sin(ph + 0.6)); });
      }
      if (sc) {
        const dir = Math.atan2(pa.x - sc.x, pa.z - sc.z); botBoard.mesh.position.set(sc.x + Math.sin(dir) * 0.04, sc.y, sc.z + Math.cos(dir) * 0.04); botBoard.mesh.rotation.y = dir;
        // In a narrow window the bot cannot lean back far enough for its whole screen to be in the picture: there the
        // screen is drawn as small as fits.
        const seen = 2 * Math.max(0.2, Math.hypot(camera.position.x - botBoard.mesh.position.x, camera.position.z - botBoard.mesh.position.z)) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
        botBoard.mesh.scale.setScalar(Math.min(1, (seen * 0.96) / BOT_W));
        // drawn again: at once when what it shows changed; twenty times a second while something is written on it;
        // four times a second while a command runs (its seconds, its spinner); else twice (the caret, the clock).
        const every = still ? 1000 : writingNow() ? 48 : botView.model.running ? 240 : 500;
        if (botBoard.key == null || now - (botBoard.drawn ?? 0) >= every) { drawBot(now, still); botBoard.key = 1; botBoard.drawn = now; }
      } }
    if (flight) {
      const k = Math.min(1, (now - flight.t0) / flight.ms); const e = k < 0.5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2; const to = pov && actors.get(pov.id) ? (() => { const p = eyes(actors.get(pov.id)); return { pos: p.eye, target: p.look }; })() : flight.to;
      camera.position.set(...flight.from.pos.map((v, i) => v + (to.pos[i] - v) * e)); const tg = flight.from.target.map((v, i) => v + (to.target[i] - v) * e); controls.target.fromArray(tg); camera.lookAt(...tg);
      if (k >= 1) { const then = flight.then; flight = null; then?.(); }
    } else if (pov) { const a = actors.get(pov.id); if (a) { const p = eyes(a); camera.position.fromArray(p.eye); camera.lookAt(...p.look); } } else controls.update();
    if (selected && !pov) { const a = actors.get(selected); if (a) { ring.visible = true; ring.position.set(a.x, 0.06, a.z); } }
    else ring.visible = false;
    renderer.render(scene, camera);
    // the names over the figures, and the names of the rooms
    const away = camera.position.distanceTo(controls.target); const far = !pov && away > 72; labels.classList.toggle('far', far);
    const place = (el, x, y, z) => { v3.set(x, y, z).project(camera); const on = v3.z > -1 && v3.z < 1 && Math.abs(v3.x) < 1.15 && Math.abs(v3.y) < 1.15; el.style.display = on ? '' : 'none'; if (on) { el.style.left = `${(v3.x * 0.5 + 0.5) * w}px`; el.style.top = `${(-v3.y * 0.5 + 0.5) * h}px`; } return on; };
    // Where the bots stand close together their names would lie on each other: the name of the one further back
    // moves up until it is free. Sizes are reckoned from the text, so that no frame has to ask the page for them.
    // On a phone, seen from far, a name is a dot in the bot's colour: the names would cover the whole campus.
    const dots = far && w < 600; labels.classList.toggle('dots', dots);
    const tags = [];
    // From JB's chair his screen is the thing to read: a name that would lie on it is not shown.
    let glass = null;
    if (pov?.id === 'ceo') { const m = ceoBoard.mesh.position; const c = [[-0.8, 0.65], [0.8, -0.65]].map(([dx, dy]) => { v3.set(m.x + dx, m.y + dy, m.z).project(camera); return [(v3.x * 0.5 + 0.5) * w, (-v3.y * 0.5 + 0.5) * h]; }); glass = { l: Math.min(c[0][0], c[1][0]), r: Math.max(c[0][0], c[1][0]), t: Math.min(c[0][1], c[1][1]), b: Math.max(c[0][1], c[1][1]) }; }
    if (botBoard.mesh.visible) { botBoard.mesh.updateMatrixWorld(); const c = [[-BOT_W / 2, BOT_H / 2], [BOT_W / 2, -BOT_H / 2]].map(([dx, dy]) => { v3.set(dx, dy, 0).applyMatrix4(botBoard.mesh.matrixWorld).project(camera); return [(v3.x * 0.5 + 0.5) * w, (-v3.y * 0.5 + 0.5) * h]; }); glass = { l: Math.min(c[0][0], c[1][0]), r: Math.max(c[0][0], c[1][0]), t: Math.min(c[0][1], c[1][1]), b: Math.max(c[0][1], c[1][1]) }; }
    for (const a of actors.values()) {
      if (pov?.id === a.id) { a.el.style.display = 'none'; continue; }
      if (!place(a.el, a.x, (a.spot?.y ?? 0) + a.look.height + 0.42, a.z)) continue;
      const y = parseFloat(a.el.style.top); const tag = { a, x: parseFloat(a.el.style.left), y, y0: y, w: dots ? 12 : a.tw, h: dots ? 12 : 20 };
      if (glass && tag.x + tag.w / 2 > glass.l && tag.x - tag.w / 2 < glass.r && tag.y > glass.t && tag.y - tag.h < glass.b) { a.el.style.display = 'none'; continue; }
      tags.push(tag);
    }
    tags.sort((p, q) => (Math.round(q.y / 8) - Math.round(p.y / 8)) || (p.a.id < q.a.id ? -1 : 1));
    for (let i = 0; i < tags.length; i++) {
      const t = tags[i];
      const settle = () => { for (let n = 0; n < 24; n++) { let hit = null; for (let k = 0; k < i && !hit; k++) { const d = tags[k]; if (Math.abs(d.x - t.x) < (d.w + t.w) / 2 + 3 && t.y > d.y - d.h - 3 && t.y - t.h < d.y + 3) hit = d; } if (!hit) break; t.y = hit.y - hit.h - 4; } };
      settle();
      // A name that would have to climb far from its bot shrinks to the bot's own dot, which stays on its head;
      // the pointer opens it again. It grows back only when there is clearly room, so it does not flicker.
      const climb = t.y0 - t.y; const mini = !dots && (t.a.mini ? climb > 22 : climb > 46);
      if (mini) { t.w = 20; t.y = t.y0; settle(); }
      if (mini !== Boolean(t.a.mini)) { t.a.mini = mini; t.a.el.classList.toggle('mini', mini); }
      if (t.y !== t.y0) t.a.el.style.top = `${t.y}px`;
    }
    // The name of a room gives way to the name of a bot that stands in front of it.
    if (world) for (const z of world.zones) {
      if (pov || away > 100) { z.el.style.display = 'none'; continue; }
      if (!place(z.el, z.x, z.y, z.z)) continue;
      const zx = parseFloat(z.el.style.left); const zy = parseFloat(z.el.style.top);
      const covered = tags.some((t) => Math.abs(t.x - zx) < (t.w + z.w) / 2 + 4 && zy + 9 > t.y - t.h - 2 && zy - 9 < t.y + 2);
      if (covered !== z.covered) { z.covered = covered; z.el.style.opacity = covered ? '0' : ''; }
    }
  }

  return {
    setState(next) {
      state = next; const key = JSON.stringify(next.offices ?? {});
      if (key !== planKey) { planKey = key; offices = next.offices ?? { companies: [] }; for (const a of actors.values()) { a.spot = null; a.placed = false; } build(); setView(view.at === 'campus' || rectOf(view) !== world.bounds ? view : { at: 'campus' }, { instant: !w }); }
      sync();
    },
    setView, view: () => view, setPov, pov: () => pov?.id ?? null, select, setCeoScreen, setLimits, setBotScreen,
    // for the checks: is the screen of the bot whose eyes are held on its desk, and is a change being typed on it
    botScreenOn: () => botBoard.mesh.visible, typing: () => writingNow(),
    // for the checks: is the camera on its way, is this actor's body drawn, and where does it stand
    flying: () => Boolean(flight), shown: (id) => actors.get(id)?.mesh.visible ?? null, placeOf: (id) => { const a = actors.get(id); return a ? { x: Math.round(a.x * 10) / 10, z: Math.round(a.z * 10) / 10, y: Math.round((a.y ?? 0) * 1000) / 1000, seat: a.spot?.y ?? 0, walking: a.route.length > 0 || a.loopAt != null, eye: camera.position.toArray().map((n) => Math.round(n * 10) / 10) } : null; },
    start() { resize(); setView(view, { instant: true }); requestAnimationFrame(frame); },
    calls: () => renderer.info.render.calls, frames: () => renderer.info.render.frame, plan: () => world?.plan ?? null,
    has: (id) => actors.has(id), doingOf: (id) => doing(actors.get(id)),
  };
}
