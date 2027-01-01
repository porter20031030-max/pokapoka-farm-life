import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createFarmingSystem, FarmingError } from './farming-system.js';
import { createCookingSystem } from './cooking-system.js';
import { createAnimalSystem } from './animal-system.js';
import { createProcessingWorkshop } from './processing-workshop.js';
import { createGameDayCoordinator } from './game-day-coordinator.js';

const statusEl = document.getElementById('status');
const app = document.getElementById('app');

// --- Renderer (smartphone-friendly settings) ---
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbfe3ea);
scene.fog = new THREE.Fog(0xcfe9ee, 55, 120);

const camera = new THREE.PerspectiveCamera(46, innerWidth / innerHeight, 0.1, 300);

// --- Camera orbit state (custom, touch friendly) ---
const camTarget = new THREE.Vector3(0, 1.2, 0);
let azimuth = 0.65, polar = 0.92, distance = 46;
function applyCamera() {
  polar = THREE.MathUtils.clamp(polar, 0.35, 1.35);
  distance = THREE.MathUtils.clamp(distance, 16, 78);
  camera.position.set(
    camTarget.x + distance * Math.sin(polar) * Math.sin(azimuth),
    camTarget.y + distance * Math.cos(polar),
    camTarget.z + distance * Math.sin(polar) * Math.cos(azimuth)
  );
  camera.lookAt(camTarget);
}
applyCamera();

// --- Lights ---
scene.add(new THREE.HemisphereLight(0xfff6e0, 0x9fc48f, 1.05));
const sun = new THREE.DirectionalLight(0xfff1d6, 1.9);
sun.position.set(18, 28, 12);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -24; sun.shadow.camera.right = 24;
sun.shadow.camera.top = 24; sun.shadow.camera.bottom = -24;
sun.shadow.camera.far = 80;
scene.add(sun);

// --- Helpers ---
const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...opts });
function box(w, h, d, color, x = 0, y = 0, z = 0, opts) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, opts));
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  return m;
}
function cyl(rt, rb, h, color, x = 0, y = 0, z = 0, seg = 14, opts) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat(color, opts));
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  return m;
}
function ball(r, color, x = 0, y = 0, z = 0, opts) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), mat(color, opts));
  m.position.set(x, y, z); m.castShadow = true;
  return m;
}
function label(text, x, y, z, scale = 1) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 72;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(255,250,240,0.92)';
  g.beginPath(); g.roundRect(6, 8, 244, 56, 18); g.fill();
  g.fillStyle = '#514638'; g.font = 'bold 30px sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 128, 38);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(3.4 * scale, 0.96 * scale, 1);
  sp.position.set(x, y, z);
  return sp;
}

// --- Floating island ---
const island = new THREE.Group();
scene.add(island);
const ISLAND_R = 17;
function wavyShape(w, d, seed) {
  // 写真のような波打つ輪郭（四角にしない）
  const pts = [];
  const N = 56;
  for (let i = 0; i < N; i++) {
    const a = i / N * Math.PI * 2;
    const wave = 1 + Math.sin(a * 3 + seed) * .045 + Math.sin(a * 5 + seed * 2) * .035 + Math.sin(a * 8 + seed) * .02;
    // 角丸四角寄りの楕円に波を足す
    const cx = Math.cos(a), sz = Math.sin(a);
    const px = Math.sign(cx) * Math.pow(Math.abs(cx), .62) * w / 2 * wave;
    const pz = Math.sign(sz) * Math.pow(Math.abs(sz), .62) * d / 2 * wave;
    pts.push(new THREE.Vector2(px, pz));
  }
  const s = new THREE.Shape();
  s.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < N; i++) {
    const p0 = pts[i], p1 = pts[(i + 1) % N];
    s.quadraticCurveTo(p0.x, p0.y, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
  }
  s.closePath();
  return s;
}
function groundTex(base, speck, n = 2600) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < n; i++) {
    g.fillStyle = speck[i % speck.length];
    g.globalAlpha = .25 + Math.random() * .5;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 3, 1 + Math.random() * 3);
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(7, 6);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const grassMat = new THREE.MeshStandardMaterial({ map: groundTex('#8fce62', ['#7fbf6a', '#a8dc82', '#6db35e', '#b5e39a']), roughness: 1 });
const rockMat = new THREE.MeshStandardMaterial({ map: groundTex('#b08a68', ['#9c7856', '#c29b76', '#8a684c', '#cbb08c'], 1600), roughness: 1, flatShading: true });
const rockMat2 = new THREE.MeshStandardMaterial({ map: groundTex('#a37c5c', ['#8f6a4c', '#b58f6a', '#7d5c40'], 1600), roughness: 1, flatShading: true });
function islandLayer(w, d, depth, material, y, seed = 1) {
  const geo = new THREE.ExtrudeGeometry(wavyShape(w, d, seed), { depth, bevelEnabled: true, bevelThickness: .35, bevelSize: .4, bevelSegments: 2, curveSegments: 6 });
  geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, material);
  m.position.y = y; m.receiveShadow = true; m.castShadow = true;
  island.add(m);
  return m;
}
islandLayer(50, 38, 1.1, grassMat, -1.1, 1.3);        // 草地（波打つ縁）
islandLayer(48.6, 36.6, 2.6, rockMat, -3.7, 2.1);     // 崖 上段
islandLayer(44.5, 32.8, 3.2, rockMat2, -6.9, 3.4);    // 崖 中段
islandLayer(36.5, 26.5, 3.4, rockMat, -10.3, 4.2);    // 崖 下段
islandLayer(24.5, 17.5, 3.8, rockMat2, -14.1, 5.0);   // 島の底
// 縁の草むら・花・茂み
const bushCols = [0x6db35e, 0x7fbf6a, 0x5d9c4e];
for (let i = 0; i < 70; i++) {
  const a = Math.random() * Math.PI * 2;
  const cx = Math.cos(a), sz = Math.sin(a);
  const wave = 1 + Math.sin(a * 3 + 1.3) * .045 + Math.sin(a * 5 + 2.6) * .035;
  const x = Math.sign(cx) * Math.pow(Math.abs(cx), .62) * 24.2 * wave;
  const z = Math.sign(sz) * Math.pow(Math.abs(sz), .62) * 18.2 * wave;
  if (Math.abs(x) < 3 && z > 14) continue; // 階段前は空ける
  const s = .5 + Math.random() * .8;
  const bush = ball(s, bushCols[i % 3], x, s * .55, z, { flatShading: true });
  bush.scale.y = .75; island.add(bush);
  if (i % 3 === 0) {
    const fc = [0xf6c6d9, 0xffffff, 0xc3a6e8, 0xf9dc8a][i % 4];
    island.add(ball(.13, fc, x + .3, s * 1.05, z + .2));
    island.add(ball(.11, fc, x - .35, s * .95, z - .15));
  }
}
// 石畳の道（施設・予定地に被らない区間だけ敷く）
const pathTexC = document.createElement('canvas'); pathTexC.width = pathTexC.height = 256;
{
  const g = pathTexC.getContext('2d');
  g.fillStyle = '#b98d5f'; g.fillRect(0, 0, 256, 256);
  const cols = ['#a67c52', '#c69c6c', '#96714a', '#d0aa7a', '#8a6844'];
  for (let i = 0; i < 5200; i++) {
    g.fillStyle = cols[i % cols.length];
    g.globalAlpha = .3 + Math.random() * .55;
    const s = 1.5 + Math.random() * 4;
    g.beginPath(); g.ellipse(Math.random() * 256, Math.random() * 256, s, s * .6, Math.random() * 3, 0, 7); g.fill();
  }
  g.globalAlpha = 1;
  for (let i = 0; i < 260; i++) { // 小石
    g.fillStyle = ['#cbb59d', '#b59a7d', '#e0cdb2'][i % 3];
    g.beginPath(); g.ellipse(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 3, 1.5 + Math.random() * 2, 0, 0, 7); g.fill();
  }
}
const pathTexture = new THREE.CanvasTexture(pathTexC);
pathTexture.wrapS = pathTexture.wrapT = THREE.RepeatWrapping;
pathTexture.colorSpace = THREE.SRGBColorSpace;
function pathSeg(x1, z1, x2, z2, w = 1.6) {
  const len = Math.hypot(x2 - x1, z2 - z1);
  const tex = pathTexture.clone(); tex.needsUpdate = true; tex.repeat.set(len / 1.6, 1);
  const m = new THREE.Mesh(new THREE.BoxGeometry(len, .07, w),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
  m.position.set((x1 + x2) / 2, .42, (z1 + z2) / 2);
  m.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
  m.receiveShadow = true; island.add(m);
}
// 中央の縦道：階段〜畑南〜家前（畑の中は通らない）
pathSeg(0, 17.8, 0, 2.6, 1.8);
pathSeg(0, -8.8, 0, -11.2, 1.8);
// 畑の左右の縦道（動物小屋・水田の手前で止める）
pathSeg(-9.5, 12.8, -9.5, -10.6, 1.5);
pathSeg(9.5, 12.8, 9.5, -10.6, 1.5);
// 横道：畑の南（予定地の南側を通る）
pathSeg(-9.5, 3.2, 9.5, 3.2, 1.6);
pathSeg(-9.5, 4.6, -11, 4.6, 1.5);   // 羊小屋の門へ
pathSeg(9.5, 3.2, 11.2, 3.2, 1.5);   // 水田・作業場の西で止める
// 横道：畑の北（家・温室の南、鶏小屋予定地には入らない）
pathSeg(-9.5, -9.8, 9.5, -9.8, 1.5);
pathSeg(-9.5, -9.8, -16, -9.8, 1.5); // 牛小屋の北
pathSeg(9.5, -9.8, 11.2, -9.8, 1.5); // 水田の西で止める
// 前庭の横道
pathSeg(-9.5, 11.5, 9.5, 11.5, 1.5);
// 手前の階段
for (let i = 0; i < 5; i++) island.add(box(3.2, 0.32, 0.9, 0xc9a189, 0, -0.2 - i * 0.34, 18.1 + i * 0.85));
// 柵
function fenceRun(x1, z1, x2, z2) {
  const len = Math.hypot(x2 - x1, z2 - z1), n = Math.max(2, Math.round(len / 1.15));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    island.add(box(0.13, 0.85, 0.13, 0xf3ead8, x1 + (x2 - x1) * t, 0.43, z1 + (z2 - z1) * t));
  }
  const rail = box(len, 0.1, 0.07, 0xe8dcc4, (x1 + x2) / 2, 0.68, (z1 + z2) / 2);
  rail.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
  island.add(rail);
  const rail2 = box(len, 0.1, 0.07, 0xe8dcc4, (x1 + x2) / 2, 0.36, (z1 + z2) / 2);
  rail2.rotation.y = rail.rotation.y;
  island.add(rail2);
}
// 畑の柵（南に門）
fenceRun(-7.2, -8.6, 7.2, -8.6); fenceRun(-7.2, 2.2, -1.6, 2.2); fenceRun(1.6, 2.2, 7.2, 2.2);
fenceRun(-7.2, -8.6, -7.2, 2.2); fenceRun(7.2, -8.6, 7.2, 2.2);
// 牛小屋予定地の柵（外周ぴったり・東に門）
fenceRun(-20.9, -8.3, -11.1, -8.3); fenceRun(-20.9, -2.5, -11.1, -2.5);
fenceRun(-20.9, -8.3, -20.9, -2.5); fenceRun(-11.1, -8.3, -11.1, -6.2); fenceRun(-11.1, -4.6, -11.1, -2.5);
// 羊小屋予定地の柵（牛小屋の下・東に門）
fenceRun(-20.9, 1.6, -11.1, 1.6); fenceRun(-20.9, 7.6, -11.1, 7.6);
fenceRun(-20.9, 1.6, -20.9, 7.6); fenceRun(-11.1, 1.6, -11.1, 3.8); fenceRun(-11.1, 5.4, -11.1, 7.6);
// 鶏小屋予定地の柵（予定地の外周ぴったり・西に門）
fenceRun(17.3, -10, 23.9, -10); fenceRun(17.3, 0, 23.9, 0);
fenceRun(23.9, -10, 23.9, 0); fenceRun(17.3, -10, 17.3, -6.2); fenceRun(17.3, -4.6, 17.3, 0);
// 前庭の柵（階段の両脇）
fenceRun(-10.5, 13.5, -2.2, 13.5); fenceRun(2.2, 13.5, 10.5, 13.5);
// ランプ
function lamp(x, z) {
  const g = new THREE.Group();
  g.add(box(0.12, 1.5, 0.12, 0x6b5844, 0, 0.75, 0));
  g.add(box(0.34, 0.4, 0.34, 0xf9dc8a, 0, 1.65, 0, { emissive: 0xcc9933, emissiveIntensity: 0.55 }));
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.3, 4), mat(0x8a6248, { flatShading: true }));
  cap.rotation.y = Math.PI / 4; cap.position.y = 1.98; cap.castShadow = true;
  g.add(cap);
  g.position.set(x, 0, z);
  island.add(g);
}
lamp(-1.6, 12.5); lamp(1.6, 12.5); lamp(-1.6, 4.2); lamp(1.6, -8.6); lamp(-9.5, 4.2); lamp(9.5, 4.2); lamp(-1.6, -11); lamp(-10.5, -8.6); lamp(10.5, -8.6);
// ポスト
const mailboxPost = new THREE.Group();
mailboxPost.add(box(0.14, 0.9, 0.14, 0x8a6248, 0, 0.45, 0));
mailboxPost.add(box(0.62, 0.5, 0.45, 0xd96a5a, 0, 1.1, 0));
mailboxPost.position.set(-3.8, 0, 5.2);
island.add(mailboxPost);

// --- Waterfall ---
function makeWaterfall(x, z, rotY) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(170,220,240,0.85)'; g.fillRect(0, 0, 64, 128);
  g.fillStyle = 'rgba(255,255,255,0.75)';
  for (let i = 0; i < 14; i++) g.fillRect(4 + Math.random() * 54, Math.random() * 128, 3, 26 + Math.random() * 30);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(1, 2);
  const fall = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 12),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false })
  );
  fall.position.set(x, -6.2, z); fall.rotation.y = rotY;
  fall.userData.tex = tex;
  scene.add(fall);
  return fall;
}
const waterfalls = [makeWaterfall(-8, 17.9, 0), makeWaterfall(18, 15.5, 0.5)];

// --- Clouds ---
const clouds = [];
function makeCloud(x, y, z, s) {
  const grp = new THREE.Group();
  const cm = mat(0xffffff, { roughness: 1, flatShading: true });
  [[0, 0, 0, 1.6], [1.5, -0.2, 0.3, 1.15], [-1.5, -0.25, -0.2, 1.05], [0.5, 0.45, -0.4, 1.0]].forEach(([px, py, pz, r]) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 9), cm);
    m.position.set(px, py, pz); m.scale.y = 0.62;
    grp.add(m);
  });
  grp.position.set(x, y, z); grp.scale.setScalar(s);
  grp.userData.speed = 0.14 + Math.random() * 0.18;
  scene.add(grp); clouds.push(grp);
}
makeCloud(-24, -3, -10, 1.7); makeCloud(25, -5, 6, 2.0); makeCloud(6, -8, 26, 1.5);
makeCloud(-18, 3, 20, 1.1); makeCloud(28, 4, -16, 1.25); makeCloud(-30, -6, 2, 1.9);
makeCloud(0, -11, -26, 2.2);

// --- Normal fields: 12 plots (4 x 3) ---
const fieldGroup = new THREE.Group();
const plots = []; // {group,x,z,grown,wet,sprouts[],soilMats[],timer}
const sproutColors = [0x7fbf6a, 0x93cc74, 0x6db35e];
for (let row = 0; row < 3; row++) {
  for (let col = 0; col < 4; col++) {
    const x = -4.65 + col * 3.1, z = -6.9 + row * 3.1;
    const plot = new THREE.Group();
    const soil = box(2.7, 0.32, 2.7, 0x8a6248, 0, 0.16, 0);
    plot.add(soil);
    const ridges = [];
    for (let r = -1; r <= 1; r++) { const rg = box(2.5, 0.14, 0.5, 0x75513a, 0, 0.36, r * 0.85); ridges.push(rg); plot.add(rg); }
    const sprouts = [];
    const cropGroup = new THREE.Group(); plot.add(cropGroup);
    plot.position.set(x, 0, z);
    const rec = { id: `plot_${plots.length + 1}`, group: plot, x, z, grown: false, wet: false, sprouts, cropGroup, soilMats: [soil.material, ...ridges.map(r => r.material)], timer: 0, visualKey: '' };
    plot.traverse(o => { o.userData.plot = rec; });
    plots.push(rec);
    fieldGroup.add(plot);
  }
}
scene.add(fieldGroup);
scene.add(label('畑 12区画', 0, 2.1, -9.9, 0.9));
// --- 農業システム（ChatGPT製モジュール）接続 ---
const FARM_SAVE_KEY = 'pokapoka-farm3d-v1';
let farm;
try {
  const saved = JSON.parse(localStorage.getItem(FARM_SAVE_KEY) || 'null');
  farm = saved ? createFarmingSystem({ state: saved }) : null;
} catch { farm = null; }
if (!farm) {
  farm = createFarmingSystem({ season: 'autumn', money: 500 });
  farm.addSeeds('sweet_potato', 12);
  farm.addSeeds('eggplant', 6);
  for (let i = 0; i < 6; i++) {
    farm.till(`plot_${i + 1}`);
    farm.plant(`plot_${i + 1}`, i % 2 ? 'eggplant' : 'sweet_potato');
  }
}
const COOK_SAVE_KEY = 'pokapoka-cooking-v1';
const cooking = createCookingSystem({});
try { const cs = JSON.parse(localStorage.getItem(COOK_SAVE_KEY) || 'null'); if (cs) cooking.loadState(cs); } catch {}
const ANIMAL_SAVE_KEY = 'pokapoka-animals-v1';
const animals = createAnimalSystem();
try { const as = JSON.parse(localStorage.getItem(ANIMAL_SAVE_KEY) || 'null'); if (as) animals.loadState(as); } catch {}
const WORKSHOP_SAVE_KEY = 'pokapoka-workshop-v1';
const workshop = createProcessingWorkshop();
workshop.setWorkshopBuilt(true);
try { const ws = JSON.parse(localStorage.getItem(WORKSHOP_SAVE_KEY) || 'null'); if (ws) workshop.loadState(ws); } catch {}
function saveWorkshop() { try { localStorage.setItem(WORKSHOP_SAVE_KEY, JSON.stringify(workshop.getStateForSave())); } catch {} }
function saveAnimals() { try { localStorage.setItem(ANIMAL_SAVE_KEY, JSON.stringify(animals.getStateForSave())); } catch {} }
function saveCooking() { try { localStorage.setItem(COOK_SAVE_KEY, JSON.stringify(cooking.getStateForSave())); } catch {} }
function saveFarm() {
  try { localStorage.setItem(FARM_SAVE_KEY, JSON.stringify(farm.getState())); } catch {}
}
// --- 作物ごとの3Dモデル（絵本調・段階で育つ） ---
function leaf(x, y, z, s, color, rz = 0.6) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), mat(color, { flatShading: true }));
  m.scale.set(1.4 * s, 0.35 * s, 0.8 * s); m.position.set(x, y, z); m.rotation.z = rz; m.castShadow = true;
  return m;
}
function buildCrop(cropId, stage) {
  const g = new THREE.Group();
  const fruit = stage === 'nearly_mature' || stage === 'mature';
  const big = stage === 'mature' ? 1.15 : stage === 'nearly_mature' ? 1 : stage === 'growing' ? 0.75 : 0.45;
  const spots = [[-0.85, -0.8], [0, -0.85], [0.85, -0.8], [-0.45, 0.75], [0.5, 0.75]];
  for (const [sx, sz] of spots) {
    const p = new THREE.Group(); p.position.set(sx, 0.42, sz); p.scale.setScalar(big);
    const stem = cyl(0.035, 0.05, 0.55, 0x5d9c4e, 0, 0.27, 0, 6); p.add(stem);
    if (cropId === 'sweet_potato') { // 地を這う葉
      for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; p.add(leaf(Math.cos(a) * 0.3, 0.12, Math.sin(a) * 0.3, 1.1, i % 2 ? 0x6db35e : 0x7fbf6a, 0.2)); }
      if (fruit) p.add(ball(0.16, 0xa85b8a, 0.25, 0.1, 0.2));
    } else if (cropId === 'eggplant') {
      p.add(leaf(-0.25, 0.45, 0, 1.2, 0x5d9c4e)); p.add(leaf(0.25, 0.55, 0.1, 1.2, 0x6db35e, -0.6)); p.add(leaf(0, 0.7, -0.15, 1.1, 0x7fbf6a, 0));
      if (fruit) { const e = ball(0.17, 0x5b3a8a, 0.28, 0.35, 0.15); e.scale.y = 1.5; p.add(e); const e2 = ball(0.14, 0x6b4a9a, -0.3, 0.42, -0.1); e2.scale.y = 1.5; p.add(e2); }
    } else if (cropId === 'tomato') {
      p.add(leaf(-0.28, 0.5, 0, 1, 0x5d9c4e)); p.add(leaf(0.28, 0.65, 0, 1, 0x6db35e, -0.6)); p.add(leaf(0, 0.85, 0.1, 0.9, 0x7fbf6a, 0));
      if (fruit) { p.add(ball(0.16, 0xe0503c, 0.3, 0.45, 0.18)); p.add(ball(0.14, 0xe86a4a, -0.3, 0.6, -0.12)); p.add(ball(0.12, 0xd94f3d, 0.05, 0.75, 0.22)); }
    } else if (cropId === 'corn') {
      stem.scale.y = 2.2; stem.position.y = 0.6;
      for (let i = 0; i < 4; i++) p.add(leaf(i % 2 ? 0.3 : -0.3, 0.4 + i * 0.28, 0, 1.3, 0x8fce62, i % 2 ? -0.9 : 0.9));
      if (fruit) { const c = cyl(0.11, 0.13, 0.42, 0xf2c94c, 0.22, 0.95, 0.1, 8); c.rotation.z = -0.4; p.add(c); }
    } else if (cropId === 'cucumber') {
      for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2; p.add(leaf(Math.cos(a) * 0.32, 0.18 + i * 0.08, Math.sin(a) * 0.32, 1.15, 0x6db35e, 0.3)); }
      if (fruit) { const c = cyl(0.08, 0.08, 0.45, 0x3f8a4a, 0.3, 0.25, 0.15, 8); c.rotation.z = 1.1; p.add(c); }
    } else if (cropId === 'turnip') {
      for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2; p.add(leaf(Math.cos(a) * 0.18, 0.42, Math.sin(a) * 0.18, 0.9, 0x7fbf6a, Math.cos(a) * 0.7)); }
      if (fruit) p.add(ball(0.24, 0xf7f3e8, 0, 0.16, 0));
    } else if (cropId === 'cabbage') {
      p.add(ball(0.34, 0x9fd08a, 0, 0.28, 0));
      for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; p.add(leaf(Math.cos(a) * 0.36, 0.16, Math.sin(a) * 0.36, 1.2, 0x7fbf6a, 0.15)); }
    } else if (cropId === 'spinach') {
      for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; p.add(leaf(Math.cos(a) * 0.2, 0.3, Math.sin(a) * 0.2, 1, 0x4a8a4e, Math.cos(a) * 0.8)); }
    } else if (cropId === 'rice') {
      for (let i = 0; i < 5; i++) { const s2 = cyl(0.02, 0.03, 0.9, 0xa8c686, (i - 2) * 0.12, 0.45, (i % 2) * 0.12, 5); s2.rotation.z = (i - 2) * 0.12; p.add(s2); }
      if (fruit) p.add(ball(0.13, 0xf2d98a, 0.15, 0.92, 0.05));
    } else {
      p.add(leaf(-0.2, 0.5, 0, 1, 0x7fbf6a)); p.add(leaf(0.2, 0.6, 0, 1, 0x93cc74, -0.6));
      if (fruit) p.add(ball(0.15, 0xf2a65a, 0.25, 0.4, 0.15));
    }
    g.add(p);
  }
  return g;
}
function refreshPlotVisuals() {
  for (const p of plots) {
    const v = farm.getPlotVisualState(p.id);
    p.soilMats.forEach((m, i) => m.color.set(v.stage === 'empty_soil' ? (i ? 0xb59a7d : 0xcbb59d) : v.wateredToday ? (i ? 0x4e3826 : 0x5f4632) : (i ? 0x75513a : 0x8a6844)));
    const key = `${v.cropId || ''}:${v.stage}`;
    if (key !== p.visualKey) {
      p.visualKey = key;
      p.cropGroup.clear();
      if (v.cropId && v.stage !== 'empty_soil' && v.stage !== 'tilled_soil') {
        const model = buildCrop(v.cropId, v.stage);
        model.traverse(o => { o.userData.plot = p; });
        p.cropGroup.add(model);
      }
    }
  }
}
function farmHud(prefix) {
  const o = farm.getFarmOverview();
  const seasonNames = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
  statusEl.textContent = `${prefix}（${seasonNames[o.season]}${o.day}日目・体力${o.stamina}・${o.money}G${o.harvestReadyCount ? `・収穫可能${o.harvestReadyCount}` : ''}）`;
}

// --- Paddy field (independent) ---
const paddy = new THREE.Group();
paddy.add(box(7.6, 0.4, 5.2, 0xa8c686, 0, 0.2, 0));
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(7.0, 4.6),
  mat(0x9fd4e8, { roughness: 0.25, transparent: true, opacity: 0.88 })
);
water.rotation.x = -Math.PI / 2; water.position.y = 0.43; water.receiveShadow = true;
paddy.add(water);
for (let i = 0; i < 24; i++) {
  const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.6, 6), mat(0x8fce72, { flatShading: true }));
  tuft.position.set(-3.1 + (i % 8) * 0.9, 0.68, -1.7 + Math.floor(i / 8) * 1.7);
  tuft.castShadow = true;
  paddy.add(tuft);
}
paddy.position.set(13, 0, -5); paddy.rotation.y = Math.PI / 2;
scene.add(paddy);
scene.add(label('水田', 13, 2.0, -9.6, 0.85));
// 水田の柵（西に門）
fenceRun(10.2, -9, 15.8, -9); fenceRun(10.2, -1, 15.8, -1);
fenceRun(15.8, -9, 15.8, -1); fenceRun(10.2, -9, 10.2, -6); fenceRun(10.2, -4, 10.2, -1);

// --- 自宅（写真参考：赤い瓦屋根・木組み・石壁・ランタン） ---
function canvasTex(w, h, draw, rx = 1, ry = 1) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const stoneTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#f7efe0'; g.fillRect(0, 0, w, h);
  const cols = ['#efe2cc', '#f3e8d4', '#e9d8bc', '#f8f1e2'];
  for (let y = 0; y < 6; y++) for (let x = 0; x < 4; x++) {
    g.fillStyle = cols[(x + y) % 4];
    g.beginPath(); g.roundRect(x * 64 + 3 + (y % 2) * 18 - 9, y * 43 + 3, 58, 37, 10); g.fill();
    g.strokeStyle = 'rgba(180,155,120,.55)'; g.lineWidth = 2; g.stroke();
  }
  for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(160,130,95,${Math.random() * .12})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
}, 2, 1.4);
const woodTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#c47b3a'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 46; i++) {
    g.strokeStyle = `rgba(${120 + Math.random() * 60},${60 + Math.random() * 30},25,${.25 + Math.random() * .3})`;
    g.lineWidth = 1 + Math.random() * 2.5; g.beginPath();
    const y = Math.random() * h; g.moveTo(0, y);
    g.bezierCurveTo(w * .3, y + 6 - Math.random() * 12, w * .7, y - 6 + Math.random() * 12, w, y); g.stroke();
  }
}, 1, 1);
const roofTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#c63a2e'; g.fillRect(0, 0, w, h);
  for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) {
    const px = x * 43 + (y % 2) * 21 - 10, py = y * 43;
    const grad = g.createLinearGradient(px, py, px, py + 48);
    grad.addColorStop(0, '#e0523f'); grad.addColorStop(.75, '#cf4234'); grad.addColorStop(1, '#a82e24');
    g.fillStyle = grad; g.beginPath(); g.roundRect(px + 2, py, 39, 48, 12); g.fill();
    g.strokeStyle = 'rgba(120,25,18,.6)'; g.lineWidth = 2.5; g.stroke();
    g.fillStyle = 'rgba(255,180,150,.28)'; g.fillRect(px + 7, py + 4, 8, 34);
  }
}, 3, 2);
const doorTex = canvasTex(128, 256, (g, w, h) => {
  g.fillStyle = '#d85a35'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 30; i++) { g.strokeStyle = `rgba(150,55,25,${.2 + Math.random() * .25})`; g.beginPath(); const x = Math.random() * w; g.moveTo(x, 0); g.lineTo(x + 4 - Math.random() * 8, h); g.stroke(); }
  g.strokeStyle = 'rgba(140,50,22,.75)'; g.lineWidth = 5;
  g.strokeRect(14, 108, 100, 56); g.strokeRect(14, 178, 100, 62);
});
const stoneMat = new THREE.MeshStandardMaterial({ map: stoneTex, roughness: .95 });
const woodMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: .8 });
const roofMat = new THREE.MeshStandardMaterial({ map: roofTex, roughness: .65 });
const glassWarm = new THREE.MeshStandardMaterial({ color: 0xffe6b0, emissive: 0xffb85c, emissiveIntensity: .75, roughness: .25, metalness: .1 });
const metalMat = new THREE.MeshStandardMaterial({ color: 0x4a4a52, roughness: .45, metalness: .75 });
const brassMat = new THREE.MeshStandardMaterial({ color: 0xc9a44a, roughness: .3, metalness: .9 });
function tbox(w, h, d, material, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m;
}
const house = new THREE.Group();
// 石の基礎と壁
house.add(tbox(5.5, .42, 4.5, new THREE.MeshStandardMaterial({ color: 0x7a7a82, roughness: .95 }), 0, .21, 0));
house.add(tbox(5.2, 2.9, 4.2, stoneMat, 0, 1.85, 0));
// 木組み（柱・梁）
[[-2.55, 2.05], [2.55, 2.05], [-2.55, -2.05], [2.55, -2.05], [-1.05, 2.12], [1.05, 2.12]].forEach(([x, z]) =>
  house.add(tbox(.3, 3, .3, woodMat, x, 1.9, z)));
house.add(tbox(5.4, .32, .3, woodMat, 0, 3.35, 2.08));
house.add(tbox(5.4, .3, .3, woodMat, 0, .62, 2.08));
house.add(tbox(.3, .32, 4.4, woodMat, -2.58, 3.35, 0));
house.add(tbox(.3, .32, 4.4, woodMat, 2.58, 3.35, 0));
// 切妻屋根（瓦テクスチャの斜面＋棟）
const roofShape = new THREE.Shape();
roofShape.moveTo(-3.15, 0); roofShape.lineTo(3.15, 0); roofShape.lineTo(0, 2.35); roofShape.closePath();
const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 5.1, bevelEnabled: false });
const mainRoof = new THREE.Mesh(roofGeo, roofMat);
mainRoof.position.set(0, 3.45, -2.55); mainRoof.castShadow = true; mainRoof.receiveShadow = true;
house.add(mainRoof);
// 前面の三角破風（石壁＋木組み）
const gableShape = new THREE.Shape();
gableShape.moveTo(-2.6, 0); gableShape.lineTo(2.6, 0); gableShape.lineTo(0, 1.95); gableShape.closePath();
const gable = new THREE.Mesh(new THREE.ExtrudeGeometry(gableShape, { depth: .18, bevelEnabled: false }), stoneMat);
gable.position.set(0, 3.42, 2.02); gable.castShadow = true; house.add(gable);
[[-1.7, 4.05, .62], [1.7, 4.05, -.62], [0, 4.7, 0]].forEach(([x, y, rz]) => {
  const beam = tbox(.18, 1.5, .22, woodMat, x, y, 2.24); beam.rotation.z = rz; house.add(beam);
});
// 煙突（石・金属の縁）
house.add(tbox(.85, 1.7, .85, new THREE.MeshStandardMaterial({ color: 0x5c5c64, roughness: .95 }), 1.75, 5.35, -.7));
house.add(tbox(1, .18, 1, metalMat, 1.75, 6.25, -.7));
house.add(tbox(.62, .1, .62, new THREE.MeshStandardMaterial({ color: 0x2c2c32, roughness: 1 }), 1.75, 6.36, -.7));
// アーチ玄関ドア（木目＋ガラス窓＋真鍮ノブ）
const doorShape = new THREE.Shape();
doorShape.moveTo(-.62, 0); doorShape.lineTo(-.62, 1.55);
doorShape.absarc(0, 1.55, .62, Math.PI, 0, true);
doorShape.lineTo(.62, 0); doorShape.closePath();
const doorFrame = new THREE.Mesh(new THREE.ExtrudeGeometry(doorShape, { depth: .16, bevelEnabled: false }), woodMat);
doorFrame.scale.set(1.22, 1.1, 1); doorFrame.position.set(0, .38, 2.1); house.add(doorFrame);
const door = new THREE.Mesh(new THREE.ExtrudeGeometry(doorShape, { depth: .14, bevelEnabled: false }),
  new THREE.MeshStandardMaterial({ map: doorTex, roughness: .7 }));
door.position.set(0, .42, 2.2); door.castShadow = true; house.add(door);
[[-.28, 1.95], [.28, 1.95], [-.28, 1.55], [.28, 1.55]].forEach(([x, y]) =>
  house.add(tbox(.42, .34, .06, glassWarm, x, y, 2.36)));
const knob = new THREE.Mesh(new THREE.SphereGeometry(.1, 14, 10), brassMat);
knob.position.set(-.42, 1.25, 2.42); house.add(knob);
house.add(tbox(2.1, .24, .9, new THREE.MeshStandardMaterial({ color: 0x6e6e76, roughness: .95 }), 0, .3, 2.75));
house.add(tbox(2.4, .16, 1.15, new THREE.MeshStandardMaterial({ color: 0x83838c, roughness: .95 }), 0, .1, 2.9));
// 窓（木枠＋暖かいガラス＋十字桟）
function houseWindow(x, y, z, ry = 0, s = 1) {
  const win = new THREE.Group();
  win.add(tbox(1.05 * s, 1.15 * s, .14, woodMat, 0, 0, 0));
  win.add(tbox(.85 * s, .95 * s, .08, glassWarm, 0, 0, .06));
  win.add(tbox(.09 * s, .95 * s, .1, woodMat, 0, 0, .08));
  win.add(tbox(.85 * s, .09 * s, .1, woodMat, 0, 0, .08));
  win.add(tbox(1.25 * s, .14 * s, .3, woodMat, 0, -.64 * s, .06));
  win.position.set(x, y, z); win.rotation.y = ry;
  const glow = new THREE.PointLight(0xffc27a, 2.2, 5.5, 1.6);
  glow.position.set(0, 0, .7); win.add(glow);
  house.add(win);
}
houseWindow(-1.95, 2.05, 2.14); houseWindow(1.95, 2.05, 2.14);
houseWindow(0, 4.15, 2.26, 0, .92);
houseWindow(-2.66, 2.05, 0, -Math.PI / 2); houseWindow(2.66, 2.05, 0, Math.PI / 2);
houseWindow(-1.4, 2.05, -2.14, Math.PI); houseWindow(1.4, 2.05, -2.14, Math.PI);
// 玄関ランタン（金属＋暖かい光）
[-1.35, 1.35].forEach((x) => {
  const lan = new THREE.Group();
  lan.add(tbox(.1, .1, .42, metalMat, 0, .28, .18));
  const cap = new THREE.Mesh(new THREE.ConeGeometry(.3, .28, 4), metalMat);
  cap.rotation.y = Math.PI / 4; cap.position.set(0, .18, .4); cap.castShadow = true; lan.add(cap);
  lan.add(tbox(.34, .44, .34, glassWarm, 0, -.14, .4));
  lan.add(tbox(.4, .07, .4, metalMat, 0, -.4, .4));
  const light = new THREE.PointLight(0xffb85c, 5, 7, 1.7);
  light.position.set(0, -.1, .65); lan.add(light);
  lan.position.set(x, 2.55, 2.14); house.add(lan);
});
// ポスト
const houseMailbox = new THREE.Group();
houseMailbox.add(tbox(.12, .95, .12, woodMat, 0, .48, 0));
houseMailbox.add(tbox(.72, .5, .5, woodMat, 0, 1.15, 0));
houseMailbox.add(tbox(.78, .1, .56, metalMat, 0, 1.45, 0));
houseMailbox.position.set(-1.95, 0, 3.35); house.add(houseMailbox);
house.position.set(0, 0, -14);
scene.add(house);
scene.add(label('自宅', 0, 7.1, -14, 0.85));
// 駒田共有の家GLBを読み込み、仮の家と置き替える
(async () => {
  try {
    const res = await fetch('./assets/house.glb.gz.b64');
    if (!res.ok) throw new Error('house fetch failed');
    const b64 = (await res.text()).replace(/\s+/g, '');
    const bin = atob(b64);
    const gz = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
    const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    const gltf = await new GLTFLoader().parseAsync(bytes.buffer, '');
    const model = gltf.scene;
    model.rotation.x = -Math.PI / 2; // GLBはZ軸が上なので起こす
    model.updateMatrixWorld(true);
    const bbox = new THREE.Box3().setFromObject(model);
    const size = bbox.getSize(new THREE.Vector3());
    const center = bbox.getCenter(new THREE.Vector3());
    const scale = 6.6 / Math.max(size.y, .001);
    model.scale.setScalar(scale);
    model.position.set(-center.x * scale, -bbox.min.y * scale, -center.z * scale);
    // 回転後の中心ずれを補正
    model.updateMatrixWorld(true);
    const bbox2 = new THREE.Box3().setFromObject(model);
    const c2 = bbox2.getCenter(new THREE.Vector3());
    model.position.x -= c2.x; model.position.z -= c2.z; model.position.y -= bbox2.min.y;
    model.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    const holder = new THREE.Group();
    holder.add(model);
    holder.position.set(0, 0, -14);
    scene.add(holder);
    house.visible = false;
  } catch (e) { /* 読み込めなければ仮の家のまま */ }
})();

// --- Well ---
const well = new THREE.Group();
well.add(cyl(0.85, 0.95, 0.85, 0xcbb59d, 0, 0.43, 0, 12));
well.add(cyl(0.68, 0.68, 0.1, 0x7fb8cc, 0, 0.82, 0, 12));
well.add(box(0.14, 1.7, 0.14, 0xa9744f, -0.8, 1.25, 0));
well.add(box(0.14, 1.7, 0.14, 0xa9744f, 0.8, 1.25, 0));
const wellRoof = new THREE.Mesh(new THREE.ConeGeometry(1.35, 0.7, 4), mat(0x9ab77b, { flatShading: true }));
wellRoof.rotation.y = Math.PI / 4; wellRoof.position.y = 2.35; wellRoof.castShadow = true;
well.add(wellRoof);
well.add(box(0.42, 0.42, 0.42, 0xb08968, 0, 1.15, 0));
well.position.set(3.1, 0, 7.4);
scene.add(well);
scene.add(label('井戸', 3.1, 3.3, 7.4, 0.8));

// --- Shipping box / seed order box / craft space ---
function facilityBox(x, z, bodyColor, lidColor, text) {
  const grp = new THREE.Group();
  grp.add(box(1.5, 1.0, 1.1, bodyColor, 0, 0.5, 0));
  grp.add(box(1.65, 0.22, 1.25, lidColor, 0, 1.1, 0));
  grp.add(box(0.12, 1.5, 0.12, 0xa9744f, 0.95, 0.75, 0));
  grp.position.set(x, 0, z);
  scene.add(grp);
  scene.add(label(text, x, 2.15, z, 0.85));
  return grp;
}
facilityBox(6.4, 7.4, 0xd9a066, 0xb97e46, '出荷箱');
facilityBox(-4.8, 8, 0xa8c686, 0x7fa35e, '種の注文箱');

const craft = new THREE.Group();
craft.add(box(2.4, 0.18, 1.2, 0xc9a189, 0, 0.85, 0));
[[-1.05, -0.45], [1.05, -0.45], [-1.05, 0.45], [1.05, 0.45]].forEach(([x, z]) => craft.add(box(0.14, 0.85, 0.14, 0xa9744f, x, 0.43, z)));
craft.add(box(0.7, 0.35, 0.5, 0xe5989b, -0.6, 1.12, 0));
craft.add(cyl(0.16, 0.2, 0.55, 0x9fd4e8, 0.55, 1.22, 0, 10));
craft.position.set(14.2, 0, 5.2);
// 屋根付き作業場：柱＋切妻屋根＋窯
[[-2.2, -1.6], [2.2, -1.6], [-2.2, 1.6], [2.2, 1.6]].forEach(([x, z]) => craft.add(box(0.18, 2.6, 0.18, 0xa9744f, x, 1.3, z)));
const craftRoofL = box(5.4, 0.14, 2.3, 0xe5989b, 0, 3.05, -0.95);
craftRoofL.rotation.x = 0.42; craft.add(craftRoofL);
const craftRoofR = box(5.4, 0.14, 2.3, 0xe5989b, 0, 3.05, 0.95);
craftRoofR.rotation.x = -0.42; craft.add(craftRoofR);
craft.add(cyl(0.55, 0.7, 1.1, 0xcbb59d, 1.7, 0.55, 0.9, 12));
craft.add(ball(0.3, 0xf2a65a, 1.7, 0.55, 1.55, { emissive: 0xcc6600, emissiveIntensity: 0.7 }));
scene.add(craft);
scene.add(label('クラフト作業場', 14.2, 4.4, 5.2, 0.85));

// --- Reserved empty spaces: greenhouse / animal barn ---
function reservedSpace(x, z, w, d, text) {
  const grp = new THREE.Group();
  const base = box(w, 0.08, d, 0xb7d69e, 0, 0.04, 0);
  base.castShadow = false;
  grp.add(base);
  const pts = [
    new THREE.Vector3(-w / 2, 0.12, -d / 2), new THREE.Vector3(w / 2, 0.12, -d / 2),
    new THREE.Vector3(w / 2, 0.12, d / 2), new THREE.Vector3(-w / 2, 0.12, d / 2),
    new THREE.Vector3(-w / 2, 0.12, -d / 2)
  ];
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.45, gapSize: 0.3 })
  );
  line.computeLineDistances();
  grp.add(line);
  grp.add(box(0.12, 1.3, 0.12, 0xa9744f, 0, 0.65, d / 2));
  grp.position.set(x, 0, z);
  scene.add(grp);
  scene.add(label(text, x, 2.0, z + d / 2, 0.9));
}
// 魔法作物専用温室（ガラス張り・4区画）
const greenhouse = new THREE.Group();
const glassMat = new THREE.MeshStandardMaterial({ color: 0xbfe3ea, transparent: true, opacity: 0.35, roughness: 0.15 });
greenhouse.add(box(8.4, 0.18, 5, 0xd9c7a7, 0, 0.09, 0));
[[-4.1, -2.4], [4.1, -2.4], [-4.1, 2.4], [4.1, 2.4], [0, -2.4], [0, 2.4]].forEach(([x, z]) => greenhouse.add(box(0.16, 2.4, 0.16, 0x8a6844, x, 1.2, z)));
const ghWallF = new THREE.Mesh(new THREE.BoxGeometry(8.4, 2.2, 0.06), glassMat); ghWallF.position.set(0, 1.25, 2.45); greenhouse.add(ghWallF);
const ghWallB = ghWallF.clone(); ghWallB.position.z = -2.45; greenhouse.add(ghWallB);
const ghRoofL = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.06, 3), glassMat); ghRoofL.position.set(0, 3.05, -1.25); ghRoofL.rotation.x = 0.45; greenhouse.add(ghRoofL);
const ghRoofR = ghRoofL.clone(); ghRoofR.position.z = 1.25; ghRoofR.rotation.x = -0.45; greenhouse.add(ghRoofR);
for (let i = 0; i < 4; i++) greenhouse.add(box(1.6, 0.22, 3.6, 0x6b4f35, -3 + i * 2, 0.28, 0));
greenhouse.position.set(16, 0, -13.8);
scene.add(greenhouse);
scene.add(label('魔法作物温室', 16, 4.6, -13.8, 0.85));
reservedSpace(20.6, -5, 6.2, 9.6, '鶏小屋 予定地');
reservedSpace(-16, -5.4, 9.4, 5.4, '牛小屋 予定地');
reservedSpace(-16, 4.6, 9.4, 5.6, '羊小屋 予定地');

// --- Trees & flowers (light decoration) ---
function tree(x, z, s = 1) {
  const grp = new THREE.Group();
  grp.add(cyl(0.22, 0.3, 1.4, 0xa9744f, 0, 0.7, 0, 8));
  grp.add(ball(1.15, 0x8fce72, 0, 2.1, 0));
  grp.add(ball(0.8, 0xa5da8a, 0.65, 1.65, 0.25));
  grp.add(ball(0.7, 0x7fbf6a, -0.65, 1.75, -0.2));
  grp.position.set(x, 0, z); grp.scale.setScalar(s);
  scene.add(grp);
}
tree(-22.8, -13.5, 1.2); tree(-13, -16.2, 1.05); tree(7.5, -16.4, 1.1); tree(-23.2, 5.5, 1.15); tree(23.4, 13.5, 1.0); tree(-18.5, 15.8, 1.0); tree(19.5, 16.2, 0.95); tree(-7.5, -16.4, 0.95); tree(-23.4, -11.5, 1.0); tree(12.5, -16.6, 0.9);
const flowerGeo = new THREE.SphereGeometry(0.14, 8, 6);
const flowerColors = [0xf6b8c1, 0xf9dc8a, 0xc3b2ea, 0xffffff];
for (let i = 0; i < 36; i++) {
  const a = Math.random() * Math.PI * 2, r = 5 + Math.random() * 11;
  const f = new THREE.Mesh(flowerGeo, mat(flowerColors[i % 4]));
  f.position.set(Math.cos(a) * r, 0.16, Math.sin(a) * r);
  scene.add(f);
}

// --- Protagonist: GLB if present, placeholder otherwise ---
const HERO_SPEED = 1.7; // m/s（Walkの足ぶみに合わせる）
const RUN_SPEED = 3.3;
const hero = new THREE.Group();
hero.position.set(0, 0, 10.5);
scene.add(hero);
let mixer = null, heroIsPlaceholder = true;
const heroActions = {}; // Idle / Walk / Wave / Bow / Magic / Sit
let oneShotAction = null, sitting = false, currentActionName = null;
let heroState = 'idle'; // idle|walk|run|water|magic|harvest|wave|bow|sit
let actionT = 0, actionDur = 0, pendingPlotAction = null, activePlot = null;
let heroSpeedNow = HERO_SPEED;
const bones = {};
const additiveActions = {}; let currentAdditive = null;
const particleSystems = [];
const _q = new THREE.Quaternion(), _axisX = new THREE.Vector3(1, 0, 0);
const HERO_TARGET_HEIGHT = 1.65;
let heroScale = 1;

function makePlaceholder() {
  const grp = new THREE.Group();
  const dress = new THREE.Mesh(new THREE.ConeGeometry(0.52, 1.05, 12), mat(0xf2a7bb, { flatShading: true }));
  dress.position.y = 0.55; dress.castShadow = true;
  grp.add(dress);
  grp.add(ball(0.34, 0xffe3cf, 0, 1.38, 0));
  const hair = ball(0.37, 0x8a6248, 0, 1.5, -0.06);
  hair.scale.set(1, 0.82, 1);
  grp.add(hair);
  const hat = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.4, 12), mat(0xf9dc8a, { flatShading: true }));
  hat.position.y = 1.78; hat.castShadow = true;
  grp.add(hat);
  return grp;
}
const placeholder = makePlaceholder();
hero.add(placeholder);

// witch-doll 軽量版。GitHub連携がテキスト書き込み専用のため、
// モデルは gzip+base64 テキスト（assets/witch-doll-light.glb.gz.b64）として置き、
// ブラウザ側で元のGLBバイナリへ復元して読み込む。見た目は原本のまま。
async function loadHeroModel() {
  const res = await fetch('./assets/witch-doll-light.glb.gz.b64');
  if (!res.ok) throw new Error('model fetch failed: ' + res.status);
  const b64 = (await res.text()).replace(/\s+/g, '');
  const bin = atob(b64);
  const gz = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
  // gzip展開して元のGLBバイナリへ復元する（容量削減のため）
  const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return new GLTFLoader().parseAsync(bytes.buffer, '');
}

function playOnly(name, loopOnce = false) {
  const action = heroActions[name];
  if (!action) return null;
  for (const a of Object.values(heroActions)) if (a !== action) a.stop();
  action.reset();
  action.enabled = true;
  action.setEffectiveWeight(1);
  action.setLoop(loopOnce ? THREE.LoopOnce : THREE.LoopRepeat, loopOnce ? 1 : Infinity);
  action.clampWhenFinished = loopOnce;
  action.play();
  currentActionName = name;
  return action;
}
function stopOneShot() {
  oneShotAction = null;
}
function setSitting(on) {
  sitting = on;
  const btn = document.querySelector('[data-action="Sit"]');
  if (btn) btn.setAttribute('aria-pressed', String(on));
  if (!heroActions.Sit) return;
  if (on) {
    heroMoving = false; heroState = 'sit'; pendingPlotAction = null;
    oneShotAction = null;
    playOnly('Sit');
    statusEl.textContent = '座っているよ（もう一度「座る」で立つ）';
  } else {
    heroState = 'idle';
    playOnly('Idle');
    statusEl.textContent = '主人公 witch-doll 読み込み済み';
  }
}
function playOneShot(name) {
  if (!heroActions[name]) return;
  if (sitting) { sitting = false; const b = document.querySelector('[data-action="Sit"]'); if (b) b.setAttribute('aria-pressed', 'false'); }
  heroMoving = false;
  pendingPlotAction = null; activePlot = null;
  heroState = name.toLowerCase();
  actionT = 0; actionDur = heroActions[name].getClip().duration;
  oneShotAction = name === 'Magic' ? null : playOnly(name, true);
  if (name === 'Magic') { playOnly('Idle'); setTimeout(() => { if (heroState === 'magic') { heroState = 'idle'; playOnly('Idle'); statusEl.textContent = '主人公 witch-doll 読み込み済み'; } }, 6100); }
  statusEl.textContent = { Wave: '挨拶しているよ', Bow: 'お礼しているよ', Magic: '魔法を使っているよ' }[name] || name;
  if (name === 'Magic') {
    playAdditive('MagicRaise'); spawnMagicSparkles(); setTimeout(() => { if (heroState === 'magic') spawnMagicSparkles(); }, 1600); setTimeout(() => { if (heroState === 'magic') spawnMagicSparkles(); }, 3200);
    const p = nearestPlot();
    const nearIds = plots.filter((q) => Math.hypot(q.x - hero.position.x, q.z - hero.position.z) < 7).map((q) => q.id);
    try {
      const res = farm.waterWithMagic(nearIds);
      if (p && farm.getPlotSummary(p.id).cropId) farm.applyMagicBlessing(p.id, { spellId: 'watering_magic', growthBonus: 1, qualityBonus: 1 });
      saveFarm(); refreshPlotVisuals();
      if (res.watered.length) statusEl.textContent = `水やり魔法！${res.watered.length}区画に水が降ったよ`;
    } catch {}
  }
}
// 水やり・収穫：専用クリップが無いため Idle を土台に骨の上書きで演じる
function playAdditive(name) {
  if (currentAdditive) currentAdditive.stop();
  currentAdditive = additiveActions[name] || null;
  if (currentAdditive) { currentAdditive.reset(); currentAdditive.enabled = true; currentAdditive.setEffectiveWeight(1); currentAdditive.play(); }
}
function playFarmAction(type, plot) {
  if (sitting) { sitting = false; const b = document.querySelector('[data-action="Sit"]'); if (b) b.setAttribute('aria-pressed', 'false'); }
  heroMoving = false;
  heroState = type; actionT = 0;
  actionDur = type === 'water' ? 2.4 : 1.8;
  activePlot = plot || nearestPlot();
  if (activePlot) hero.rotation.y = Math.atan2(activePlot.x - hero.position.x, activePlot.z - hero.position.z);
  oneShotAction = null;
  playOnly('Idle');
  playAdditive(type === 'water' ? 'WaterArm' : 'HarvestBend');
  statusEl.textContent = { water: '水やりしているよ', harvest: '収穫しているよ', till: '耕しているよ', plant: '種をまいているよ' }[type];
  if (type === 'water') spawnWaterDrops(activePlot);
}
function nearestPlot() {
  let best = null, bd = 1e9;
  for (const p of plots) { const d = Math.hypot(p.x - hero.position.x, p.z - hero.position.z); if (d < bd) { bd = d; best = p; } }
  return best;
}
function finishFarmAction() {
  const p = activePlot;
  try {
    if (p && heroState === 'water') {
      farm.water(p.id);
      farmHud('水やり完了！土がしっとりしたよ');
    } else if (p && heroState === 'harvest') {
      const { item } = farm.harvest(p.id);
      spawnHarvestPop(p);
      farmHud(`${item.name}を収穫できたよ！🧺`);
    } else if (p && heroState === 'till') {
      farm.till(p.id);
      farmHud('耕したよ。もう一度タップで種まき');
    } else if (p && heroState === 'plant') {
      const st = farm.getState();
      const cropId = (st.inventory.seeds.sweet_potato || 0) > 0 ? 'sweet_potato' : 'eggplant';
      farm.plant(p.id, cropId);
      farmHud('種をまいたよ。水やりしてね');
    }
  } catch (e) {
    statusEl.textContent = e instanceof FarmingError ? e.message : 'うまくいかなかったよ';
  }
  refreshPlotVisuals(); saveFarm();
  heroState = 'idle'; activePlot = null;
  playOnly('Idle');
}
function growSprouts(p, scale) {
  if (p.sprouts.length === 0) {
    for (let i = 0; i < 5; i++) {
      const s = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.55, 7), mat(sproutColors[i % 3], { flatShading: true }));
      s.position.set(-0.95 + (i % 3) * 0.95, 0.66, -0.85 + Math.floor(i / 3) * 1.7);
      s.castShadow = true; s.userData.plot = p;
      p.group.add(s); p.sprouts.push(s);
    }
  }
  p.sprouts.forEach(s => { s.visible = true; s.scale.setScalar(scale); });
}
document.querySelectorAll('#actions button').forEach(btn => {
  btn.addEventListener('click', () => {
    const name = btn.dataset.action;
    if (name === 'Sit') setSitting(!sitting);
    else if (name === 'NextDay') {
      const st0 = farm.getState();
      const seasons = ['spring', 'summer', 'autumn', 'winter'];
      const seasonNames = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
      const nextSeason = st0.day % 28 === 0 ? seasons[(seasons.indexOf(st0.season) + 1) % 4] : st0.season;
      let grown = [], seasonCleared = [];
      try {
        const coord = createGameDayCoordinator({ farm, animals, workshop });
        const r = coord.advanceDay(nextSeason);
        grown = r.farm.grown || []; seasonCleared = r.farm.seasonCleared || [];
      } catch {
        const r = farm.advanceDay(nextSeason);
        grown = r.grown || []; seasonCleared = r.seasonCleared || [];
        try { animals.advanceDay(1); workshop.advanceDay(1); } catch {}
      }
      try {
        const inv = animals.getProductInventory();
        const req = (Array.isArray(inv) ? inv : Object.entries(inv).map(([productId, amount]) => ({ productId, amount })))
          .filter((x) => x.amount > 0);
        if (req.length) animals.transferProductsToCooking(cooking, req);
        saveAnimals(); saveCooking(); saveWorkshop();
      } catch {}
      refreshPlotVisuals(); saveFarm();
      farmHud(seasonCleared && seasonCleared.length
        ? `${seasonNames[nextSeason]}になったよ。季節が変わって作物は消えたよ`
        : grown.length ? `朝になったよ。${grown.length}区画が育ったよ` : '朝になったよ');
    }
    else if (name === 'Ship') {
      const st = farm.getState();
      let total = 0, count = 0;
      for (const [cropId, byQuality] of Object.entries(st.inventory.produce || {})) {
        const entries = typeof byQuality === 'number' ? [['normal', byQuality]] : Object.entries(byQuality);
        for (const [quality, amount] of entries) {
          if (amount > 0) { const r = farm.ship(cropId, amount, quality); total += r.shipment.revenue; count += amount; }
        }
      }
      saveFarm();
      farmHud(count ? `${count}個を出荷して${total}Gもらったよ` : '出荷できる作物がないよ');
    }
    else if (name === 'SeedOrder') {
      const catalog = farm.getSeedOrderCatalog();
      let bought = [];
      for (const item of catalog) {
        const amount = Math.min(3, item.maxAffordable ?? 3);
        if (amount > 0) { try { farm.buySeeds(item.id, amount); bought.push(`${item.name}×${amount}`); } catch {} }
      }
      saveFarm();
      farmHud(bought.length ? `種を注文したよ：${bought.join('・')}` : '買える種がないよ');
    }
    else if (name === 'Craft') {
      let made = null;
      for (const recipe of cooking.getRecipeCatalog()) {
        try { cooking.craft(recipe.id, farm); made = recipe; break; } catch {}
      }
      saveFarm(); saveCooking();
      farmHud(made ? `${made.name}を作ったよ🍳` : '材料が足りないよ。作物を収穫してね');
    }
    else if (name === 'Water') playFarmAction('water');
    else if (name === 'Harvest') playFarmAction('harvest');
    else playOneShot(name);
  });
});

loadHeroModel().then(gltf => {
    const model = gltf.scene;
    model.rotation.x = -Math.PI / 2; // GLBはZ軸が上なので起こす
    model.updateMatrixWorld(true);
    const bbox = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3(); bbox.getSize(size);
    heroScale = size.y > 0 ? HERO_TARGET_HEIGHT / size.y : 1;
    model.scale.setScalar(heroScale);
    model.position.y = -bbox.min.y * heroScale;
    model.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    hero.remove(placeholder);
    hero.add(model);
    heroIsPlaceholder = false;
    model.traverse(o => { if (o.isBone || ['armL','armR','foreL','foreR','torso','head','hips'].includes(o.name)) bones[o.name] = o; });
    mixer = new THREE.AnimationMixer(model);
    for (const clip of gltf.animations) heroActions[clip.name] = mixer.clipAction(clip);
    // 魔法・水やり・収穫の加算モーション（既存クリップの上に重ねる）
    const qx = a => { const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0), a); return [q.x,q.y,q.z,q.w]; };
    const track = (bone, times, angles) => new THREE.QuaternionKeyframeTrack(bone + '.quaternion', times, angles.flatMap(qx));
    const mkAdditive = (name, dur, tracks) => {
      const clip = new THREE.AnimationClip(name, dur, tracks);
      THREE.AnimationUtils.makeClipAdditive(clip);
      const act = mixer.clipAction(clip);
      act.setLoop(THREE.LoopOnce, 1); act.clampWhenFinished = true;
      additiveActions[name] = act;
    };
    mkAdditive('MagicRaise', 4, [
      track('armR', [0, 1.6, 4.8, 6], [0, -2.8, -2.8, 0]),
      track('armL', [0, 1.6, 4.8, 6], [0, -2.8, -2.8, 0]),
      track('foreR', [0, 1.6, 4.8, 6], [0, -0.25, -0.25, 0]),
      track('foreL', [0, 1.6, 4.8, 6], [0, -0.25, -0.25, 0]),
      track('torso', [0, 1.6, 4.8, 6], [0, -0.14, -0.14, 0]),
      track('head', [0, 1.6, 4.8, 6], [0, -0.22, -0.22, 0])
    ]);
    mkAdditive('WaterArm', 2.4, [
      track('armR', [0, 0.5, 1.0, 1.5, 2.0, 2.4], [0, -1.25, -1.05, -1.3, -1.1, 0]),
      track('foreR', [0, 0.5, 2.0, 2.4], [0, -0.3, -0.3, 0]),
      track('armL', [0, 0.5, 2.0, 2.4], [0, -0.35, -0.35, 0]),
      track('torso', [0, 0.5, 2.0, 2.4], [0, 0.24, 0.24, 0]),
      track('head', [0, 0.5, 2.0, 2.4], [0, 0.18, 0.18, 0])
    ]);
    mkAdditive('HarvestBend', 1.8, [
      track('torso', [0, 0.7, 1.2, 1.8], [0, 0.85, 0.85, 0]),
      track('head', [0, 0.7, 1.2, 1.8], [0, 0.25, 0.25, 0]),
      track('armR', [0, 0.7, 1.2, 1.8], [0, -0.75, -0.75, 0]),
      track('armL', [0, 0.7, 1.2, 1.8], [0, -0.75, -0.75, 0]),
      track('foreR', [0, 0.7, 1.2, 1.8], [0, -0.4, -0.4, 0]),
      track('foreL', [0, 0.7, 1.2, 1.8], [0, -0.4, -0.4, 0])
    ]);
    // Walk はその場足ぶみ。原本メモの「1秒に約0.46m（拡大倍率をかける）」に
    // 移動速度を合わせ、足がすべらないように再生速度を決める。
    if (heroActions.Walk) heroActions.Walk.timeScale = HERO_SPEED / (0.46 * heroScale);
    mixer.addEventListener('finished', e => {
      if (e.action === oneShotAction) {
        oneShotAction = null;
        if (!sitting) { heroState = 'idle'; playOnly('Idle'); statusEl.textContent = '主人公 witch-doll 読み込み済み'; }
      }
    });
    playOnly('Idle');
    statusEl.textContent = '主人公 witch-doll 読み込み済み';
  }).catch(() => {
    statusEl.textContent = '仮の主人公で移動を検証中（完成版ではありません）';
  });

// --- Tap-to-move + camera gestures ---
const raycaster = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const heroTarget = hero.position.clone();
let heroMoving = false;

function setHeroTargetFromScreen(clientX, clientY) {
  const ndc = new THREE.Vector2((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hit = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(groundPlane, hit)) return;
  hit.x = THREE.MathUtils.clamp(hit.x, -23, 23);
  hit.z = THREE.MathUtils.clamp(hit.z, -16.8, 17.2);
  // 畑をタップしたら、そばまで歩いて水やり／収穫する
  const plotHits = raycaster.intersectObjects(fieldGroup.children, true);
  const rec = plotHits.length ? plotHits[0].object.userData.plot : null;
  if (sitting) setSitting(false);
  stopOneShot();
  if (currentAdditive) { currentAdditive.stop(); currentAdditive = null; }
  if (rec) {
    heroTarget.set(rec.x, 0, rec.z + 2.3);
    const s = farm.getPlotSummary(rec.id);
    const type = s.status === 'ready' ? 'harvest' : s.cropId ? 'water' : s.soil === 'tilled' ? 'plant' : 'till';
    pendingPlotAction = { type, plot: rec };
    statusEl.textContent = { harvest: '収穫しに行くよ', water: '水やりしに行くよ', plant: '種をまきに行くよ', till: '耕しに行くよ' }[type];
  } else {
    heroTarget.set(hit.x, 0, hit.z);
    pendingPlotAction = null;
  }
  const d = Math.hypot(heroTarget.x - hero.position.x, heroTarget.z - hero.position.z);
  heroSpeedNow = d > 7 ? RUN_SPEED : HERO_SPEED;
  heroState = heroSpeedNow > HERO_SPEED ? 'run' : 'walk';
  if (!rec) statusEl.textContent = heroState === 'run' ? '走って行くよ' : '歩いて行くよ';
  heroMoving = true;
}

const pointers = new Map();
let downInfo = null, lastPinch = 0;
const el = renderer.domElement;
el.addEventListener('pointerdown', e => {
  el.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) downInfo = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    lastPinch = Math.hypot(a.x - b.x, a.y - b.y);
    if (downInfo) downInfo.moved = true;
  }
});
el.addEventListener('pointermove', e => {
  if (!pointers.has(e.pointerId)) return;
  const prev = pointers.get(e.pointerId);
  const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) {
    if (downInfo && Math.hypot(e.clientX - downInfo.x, e.clientY - downInfo.y) > 7) downInfo.moved = true;
    if (downInfo && downInfo.moved) {
      azimuth -= dx * 0.0055;
      polar -= dy * 0.004;
      applyCamera();
    }
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const pinch = Math.hypot(a.x - b.x, a.y - b.y);
    if (lastPinch > 0) { distance *= lastPinch / pinch; applyCamera(); }
    lastPinch = pinch;
  }
});
function endPointer(e) {
  const wasTap = pointers.size === 1 && downInfo && !downInfo.moved && performance.now() - downInfo.t < 450;
  pointers.delete(e.pointerId);
  if (wasTap) setHeroTargetFromScreen(e.clientX, e.clientY);
  if (pointers.size === 0) downInfo = null;
}
el.addEventListener('pointerup', endPointer);
el.addEventListener('pointercancel', endPointer);
el.addEventListener('wheel', e => { e.preventDefault(); distance *= e.deltaY > 0 ? 1.08 : 0.93; applyCamera(); }, { passive: false });

// --- Animation loop ---
const clock = new THREE.Clock();
let elapsed = 0;
function animate() {
  requestAnimationFrame(animate);
  if (document.hidden) { clock.getDelta(); return; }
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;

  // hero movement
  const toTarget = heroTarget.clone().sub(hero.position); toTarget.y = 0;
  const distLeft = toTarget.length();
  if (heroMoving && distLeft > 0.08) {
    const step = Math.min(distLeft, heroSpeedNow * dt);
    hero.position.addScaledVector(toTarget.normalize(), step);
    const targetRot = Math.atan2(toTarget.x, toTarget.z);
    let diff = targetRot - hero.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    hero.rotation.y += diff * Math.min(1, dt * 10);
    if (heroIsPlaceholder) hero.position.y = Math.abs(Math.sin(elapsed * 9)) * 0.09;
    if (heroActions.Walk && currentActionName !== 'Walk') playOnly('Walk');
    if (heroActions.Walk) heroActions.Walk.timeScale = heroSpeedNow / (0.46 * heroScale);
  } else if (heroMoving) {
    heroMoving = false;
    hero.position.y = 0;
    if (pendingPlotAction) {
      const pa = pendingPlotAction; pendingPlotAction = null;
      playFarmAction(pa.type, pa.plot);
    } else {
      heroState = 'idle';
      if (currentActionName === 'Walk' && !sitting && !oneShotAction) playOnly('Idle');
    }
  }
  if (mixer) mixer.update(dt);
  if (heroState === 'magic') hero.position.y = Math.sin(Math.min(actionT / 6, 1) * Math.PI) * 0.5;
  else if (!heroMoving) hero.position.y = 0;
  // 農作業・魔法の骨上書き（クリップの上に重ねる）
  if (['magic', 'water', 'harvest', 'till', 'plant'].includes(heroState)) {
    actionT += dt;
    if (heroState !== 'magic' && actionT >= actionDur) finishFarmAction();
  }
  updateParticles(dt);
  // clouds drift, waterfalls flow
  for (const c of clouds) {
    c.position.x += c.userData.speed * dt;
    if (c.position.x > 38) c.position.x = -38;
  }
  for (const w of waterfalls) w.userData.tex.offset.y -= dt * 0.55;

  renderer.render(scene, camera);
}
animate();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setSize(innerWidth, innerHeight);
});

// --- 骨の上書きモーション＆パーティクル ---
function bendBone(name, angle) {
  const b = bones[name]; if (!b || !angle) return;
  _q.setFromAxisAngle(_axisX, angle);
  b.quaternion.multiply(_q);
}
const easeInOut = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
function applyActionOverlay(t) {
  t = Math.min(t, 1);
  if (heroState === 'magic') {
    // 腕を頭上へ持ち上げて魔力を集め、終盤に自然に戻す
    const up = t < 0.3 ? easeInOut(t / 0.3) : t > 0.8 ? easeInOut((1 - t) / 0.2) : 1;
    bendBone('armR', -2.9 * up);
    bendBone('armL', -2.65 * up);
    bendBone('foreR', -0.35 * up);
    bendBone('foreL', -0.35 * up);
    bendBone('torso', -0.14 * up);
    bendBone('head', -0.22 * up);
  } else if (heroState === 'water') {
    const sway = Math.sin(t * Math.PI * 4) * 0.16;
    const env = Math.sin(Math.min(t, 1) * Math.PI);
    bendBone('armR', (-1.25 + sway) * env);
    bendBone('foreR', -0.3 * env);
    bendBone('armL', -0.35 * env);
    bendBone('torso', 0.24 * env);
    bendBone('head', 0.18 * env);
  } else if (heroState === 'harvest') {
    const bend = Math.sin(Math.min(t, 1) * Math.PI);
    bendBone('torso', 0.85 * bend);
    bendBone('head', 0.25 * bend);
    bendBone('armR', -0.75 * bend);
    bendBone('armL', -0.75 * bend);
    bendBone('foreR', -0.4 * bend);
    bendBone('foreL', -0.4 * bend);
  }
}
function spawnParticles(origin, count, color, spread, up, life, size = 0.09, gravity = -2.2) {
  const pos = new Float32Array(count * 3), vel = [];
  for (let i = 0; i < count; i++) {
    pos.set([origin.x, origin.y, origin.z], i * 3);
    vel.push(new THREE.Vector3((Math.random() - 0.5) * spread, up * (0.6 + Math.random() * 0.7), (Math.random() - 0.5) * spread));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color, size, transparent: true, opacity: 0.95, depthWrite: false }));
  scene.add(pts);
  particleSystems.push({ pts, vel, life, age: 0, gravity });
}
function spawnMagicSparkles() {
  const o = hero.position.clone(); o.y = 2.1;
  spawnParticles(o, 130, 0xa678e8, 2.2, 1.1, 2.8, 0.16, 0.35);
  spawnParticles(o, 80, 0xf2c94c, 1.6, 1.4, 2.4, 0.14, 0.3);
}
function spawnWaterDrops(plot) {
  const o = hero.position.clone(); o.y = 1.15;
  const fwd = new THREE.Vector3(Math.sin(hero.rotation.y), 0, Math.cos(hero.rotation.y));
  o.addScaledVector(fwd, 0.7);
  spawnParticles(o, 140, 0x4aa8dd, 1.7, 1.6, 1.8, 0.13, -4.5);
  setTimeout(() => { if (heroState === 'water') spawnParticles(o, 120, 0x4aa8dd, 1.7, 1.5, 1.6, 0.13, -4.5); }, 900);
}
function spawnHarvestPop(plot) {
  const o = new THREE.Vector3(plot.x, 0.9, plot.z);
  spawnParticles(o, 60, 0xa5da8a, 1.8, 2.0, 1.2, 0.09, -3.5);
  spawnParticles(o, 30, 0xf9dc8a, 1.2, 2.4, 1.1, 0.08, -3.5);
}
function updateParticles(dt) {
  for (let i = particleSystems.length - 1; i >= 0; i--) {
    const s = particleSystems[i];
    s.age += dt;
    const pos = s.pts.geometry.attributes.position;
    for (let k = 0; k < s.vel.length; k++) {
      s.vel[k].y += s.gravity * dt;
      pos.setXYZ(k, pos.getX(k) + s.vel[k].x * dt, Math.max(0.05, pos.getY(k) + s.vel[k].y * dt), pos.getZ(k) + s.vel[k].z * dt);
    }
    pos.needsUpdate = true;
    s.pts.material.opacity = Math.max(0, 0.95 * (1 - s.age / s.life));
    if (s.age >= s.life) {
      scene.remove(s.pts);
      s.pts.geometry.dispose(); s.pts.material.dispose();
      particleSystems.splice(i, 1);
    }
  }
}

// --- 公式立ち絵（会話・プロフィール・イベント用イラスト） ---
// 3Dモデルとは別に、承認済みイラストをそのまま表示する。
const portraitEl = document.getElementById('portrait');
const portraitImg = document.getElementById('portraitImg');
let portraitLoaded = false;
document.getElementById('portraitBtn').addEventListener('click', async () => {
  portraitEl.classList.add('open');
  if (portraitLoaded) return;
  try {
    const res = await fetch('./assets/witch-doll-portrait.webp.b64');
    if (!res.ok) throw new Error('portrait fetch failed: ' + res.status);
    const b64 = (await res.text()).replace(/\s+/g, '');
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    portraitImg.src = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }));
    portraitLoaded = true;
  } catch {
    portraitEl.classList.remove('open');
    statusEl.textContent = '立ち絵を読み込めなかったよ';
  }
});
portraitEl.addEventListener('click', () => portraitEl.classList.remove('open'));

refreshPlotVisuals();

// --- 持ち物欄（絵本調アイコン） ---
const ICONS = {
  seed: '<path d="M15 13 Q24 9 33 13 L36 40 Q35 44 30 44 L18 44 Q13 44 12 40Z" fill="#f0dcb2" stroke="#b89a6a" stroke-width="2.4" stroke-linejoin="round"/><path d="M15 13 Q24 17 33 13 L32 19 Q24 22 16 19Z" fill="#d9b87c" stroke="#b89a6a" stroke-width="2"/><path d="M16 22 L15 41 M32 22 L33 41" stroke="#d9c49a" stroke-width="1.6" stroke-dasharray="3 3"/><rect x="17" y="24" width="14" height="13" rx="4" fill="#fffaf0" stroke="#cbb59d" stroke-width="2"/><path d="M24 35 Q24 29 29.5 28 Q29.5 34 24 35 M24 35 Q24 30 19.5 29 Q19.5 34.5 24 35" fill="#8fce72" stroke="#5d9c4e" stroke-width="1.7" stroke-linejoin="round"/>',
  sweet_potato: '<path d="M10 30 Q14 16 30 15 Q40 16 38 27 Q35 39 21 38 Q11 37 10 30Z" fill="#b06a9a" stroke="#8a4a74" stroke-width="2.5"/><path d="M24 15 Q26 8 34 7 Q33 15 25 16" fill="#7fbf6a" stroke="#5d9c4e" stroke-width="2"/>',
  eggplant: '<path d="M28 14 Q40 20 37 32 Q34 42 24 41 Q15 39 16 29 Q17 18 28 14Z" fill="#6b4a9a" stroke="#4a3070" stroke-width="2.5"/><path d="M22 16 Q24 8 32 7 L30 15 Q26 18 22 16Z" fill="#5d9c4e" stroke="#477a3a" stroke-width="2"/>',
  tomato: '<circle cx="24" cy="29" r="14" fill="#e86a4a" stroke="#c44a30" stroke-width="2.5"/><path d="M24 16 L20 9 L24 12 L28 8 L28 15 Q33 12 35 16 Q29 19 24 16Z" fill="#5d9c4e" stroke="#477a3a" stroke-width="2"/><ellipse cx="18" cy="24" rx="4" ry="6" fill="#f6a58a" opacity=".7"/>',
  corn: '<ellipse cx="24" cy="24" rx="9" ry="16" fill="#f2c94c" stroke="#d9a832" stroke-width="2.5"/><path d="M15 30 Q6 34 8 44 Q16 42 19 34Z M33 30 Q42 34 40 44 Q32 42 29 34Z" fill="#7fbf6a" stroke="#5d9c4e" stroke-width="2"/>',
  cucumber: '<rect x="12" y="18" width="28" height="12" rx="6" fill="#5da85e" stroke="#3f7a42" stroke-width="2.5" transform="rotate(-24 26 24)"/><circle cx="20" cy="22" r="1.6" fill="#cdeac0"/><circle cx="28" cy="26" r="1.6" fill="#cdeac0"/>',
  turnip: '<path d="M13 24 Q24 15 35 24 Q34 37 24 43 Q14 37 13 24Z" fill="#fdf8ee" stroke="#cbb59d" stroke-width="2.5"/><path d="M24 18 Q20 8 12 8 Q15 17 22 19 M24 18 Q25 7 33 6 Q32 16 26 19" fill="#7fbf6a" stroke="#5d9c4e" stroke-width="2"/>',
  cabbage: '<circle cx="24" cy="27" r="15" fill="#b5dc9a" stroke="#7fa35e" stroke-width="2.5"/><path d="M12 22 Q24 14 36 22 M14 34 Q24 40 34 34 M24 13 Q19 27 24 41" fill="none" stroke="#7fa35e" stroke-width="2"/>',
  spinach: '<path d="M24 42 Q10 34 13 18 Q22 22 24 32 Q26 20 36 16 Q38 34 24 42Z" fill="#5da85e" stroke="#3f7a42" stroke-width="2.5"/><path d="M24 40 L24 20" stroke="#cdeac0" stroke-width="2.5"/>',
  rice: '<path d="M24 44 L24 16 M24 22 Q14 20 11 10 M24 18 Q34 16 37 7" stroke="#a8c686" stroke-width="3" fill="none" stroke-linecap="round"/><ellipse cx="13" cy="13" rx="4" ry="7" fill="#f2d98a" stroke="#d9b85c" stroke-width="2" transform="rotate(-30 13 13)"/><ellipse cx="35" cy="10" rx="4" ry="7" fill="#f2d98a" stroke="#d9b85c" stroke-width="2" transform="rotate(30 35 10)"/>',
  egg: '<ellipse cx="24" cy="27" rx="12" ry="15" fill="#fff6e8" stroke="#e0c9a8" stroke-width="2.5"/>',
  milk: '<path d="M17 14 L31 14 L33 42 L15 42Z" fill="#fdfdf8" stroke="#b8c9d4" stroke-width="2.5"/><rect x="19" y="7" width="10" height="7" rx="2" fill="#e5989b" stroke="#c4747a" stroke-width="2"/>',
  wool: '<circle cx="17" cy="28" r="9" fill="#fdf6ec" stroke="#d9c7a7" stroke-width="2.5"/><circle cx="28" cy="24" r="10" fill="#fffaf0" stroke="#d9c7a7" stroke-width="2.5"/><circle cx="25" cy="34" r="9" fill="#fdf6ec" stroke="#d9c7a7" stroke-width="2.5"/>',
  dish: '<path d="M8 28 Q24 20 40 28 Q38 40 24 40 Q10 40 8 28Z" fill="#f2a65a" stroke="#d9823a" stroke-width="2.5"/><path d="M16 20 Q19 14 16 9 M26 20 Q29 14 26 9" stroke="#c3a6e8" stroke-width="2.5" fill="none" stroke-linecap="round"/>',
};
function iconSvg(id) {
  if (id.startsWith('seed:')) {
    const crop = ICONS[id.slice(5)] || '';
    return `<svg viewBox="0 0 48 48" aria-hidden="true">${ICONS.seed}<g transform="translate(13.5,20) scale(.44)">${crop}</g></svg>`;
  }
  return `<svg viewBox="0 0 48 48" aria-hidden="true">${ICONS[id] || ICONS.dish}</svg>`;
}
function bagSection(title, items) {
  if (!items.length) return `<h3>${title}</h3><div class="bagEmpty">まだないよ</div>`;
  return `<h3>${title}</h3><div class="bagGrid">${items.map((it) =>
    `<div class="bagItem">${iconSvg(it.icon)}${it.name}<br>×${it.amount}</div>`).join('')}</div>`;
}
function renderBag() {
  const seeds = farm.getSeedInventory().map((s) => ({ icon: 'seed:' + s.cropId, name: `${s.name}の種`, amount: s.amount ?? s.count ?? s.owned ?? 0 }));
  const produce = farm.getProduceInventory().map((p) => ({
    icon: p.cropId || p.id, name: p.name || p.cropName || p.cropId,
    amount: p.amount ?? p.total ?? Object.values(p.byQuality || p.qualities || {}).reduce((a, b) => a + b, 0),
  }));
  const dishesRaw = cooking.getDishInventory();
  const dishes = (Array.isArray(dishesRaw) ? dishesRaw : Object.entries(dishesRaw).map(([id, amount]) => ({ id, amount })))
    .filter((d) => (d.amount ?? d.count ?? 0) > 0)
    .map((d) => ({ icon: 'dish', name: d.name || d.id, amount: d.amount ?? d.count }));
  const ingRaw = cooking.getIngredientInventory();
  const ings = (Array.isArray(ingRaw) ? ingRaw : Object.entries(ingRaw).map(([id, amount]) => ({ id, amount })))
    .filter((d) => (d.amount ?? d.count ?? 0) > 0)
    .map((d) => ({ icon: d.itemId || d.id, name: d.name || d.itemId || d.id, amount: d.amount ?? d.count }));
  document.getElementById('bagPanel').innerHTML =
    `<h2>🎒 持ち物</h2><div class="bagEmpty">タップで閉じる</div>` +
    bagSection('種', seeds) + bagSection('収穫物', produce) + bagSection('材料', ings) + bagSection('料理・加工品', dishes);
}
document.getElementById('bagBtn').addEventListener('click', () => { renderBag(); document.getElementById('bag').classList.add('open'); });
document.getElementById('bag').addEventListener('click', () => document.getElementById('bag').classList.remove('open'));
