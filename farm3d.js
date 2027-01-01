import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createFarmingSystem, FarmingError } from './farming-system.js';
import { createCookingSystem } from './cooking-system.js';
import { createAnimalSystem } from './animal-system.js';
import { createProcessingWorkshop } from './processing-workshop.js';
import { createGameDayCoordinator } from './game-day-coordinator.js';
import { createWorld } from './farm3d-world.js?v=52'; // 景色（地形・建物・作物の見た目・光・季節）

const statusEl = document.getElementById('status');
const app = document.getElementById('app');

// gzip+base64 のテキストで置いた GLB を元に戻して読み込む
async function loadPackedGltf(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('model fetch failed: ' + res.status);
  const bin = atob((await res.text()).replace(/\s+/g, ''));
  const gz = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
  const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new GLTFLoader().parseAsync(await new Response(stream).arrayBuffer(), '');
}

// --- 景色をつくる ---
const loadingEl = document.getElementById('loading');
// URLに ?q=low（軽い）か ?q=high（きれい）を付けると画質を固定できる
const heroLoad = loadPackedGltf('./assets/witch-doll-light.glb.gz.b64'); // 景色を作るあいだに先に読み込む
heroLoad.catch(() => {});
const world = await createWorld({
  container: app, quality: new URLSearchParams(location.search).get('q'),
  onProgress: (p) => { loadingEl.textContent = `牧場を準備しています… ${Math.round(p * 100)}%`; }
}).catch((e) => {
  loadingEl.textContent = 'この端末では3Dを表示できませんでした'; throw e;
});
const { renderer, scene, camera, plots, fieldGroup } = world;

// --- カメラ（指で回す・つまんで拡大。歩き出すと主人公を追う） ---
const camTarget = new THREE.Vector3(.5, 1, 1);
let azimuth = 0.5, polar = 1.1, distance = 46, camFollow = false;
function applyCamera() {
  polar = THREE.MathUtils.clamp(polar, 0.3, 1.5);
  distance = THREE.MathUtils.clamp(distance, 3.2, 90);
  camera.position.set(
    camTarget.x + distance * Math.sin(polar) * Math.sin(azimuth),
    camTarget.y + distance * Math.cos(polar),
    camTarget.z + distance * Math.sin(polar) * Math.cos(azimuth)
  );
  camera.lookAt(camTarget);
}
applyCamera();

const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...opts });
function ball(r, color, x = 0, y = 0, z = 0, opts) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), mat(color, opts));
  m.position.set(x, y, z);
  return m;
}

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
  refreshInfo();
}
// 農業システムの状態を、畑の見た目・季節・画面上の数字に反映する
const SEASON_NAMES = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
function refreshPlotVisuals() {
  for (const p of plots) world.setPlot(p, farm.getPlotVisualState(p.id));
  refreshInfo();
}
function refreshInfo() {
  const o = farm.getFarmOverview();
  world.setSeason(o.season);
  document.getElementById('info').innerHTML = [`${SEASON_NAMES[o.season]} ${o.day}日目`, `体力 ${o.stamina}`, `${o.money}G`].map((t) => `<span>${t}</span>`).join('');
}
function farmHud(prefix) { // 日付・体力・お金は #info に常に出ている
  const n = farm.getFarmOverview().harvestReadyCount;
  statusEl.textContent = prefix + (n ? `（収穫できる畑 ${n}）` : '');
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
    statusEl.textContent = '今日はなにをしよう？';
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
  if (name === 'Magic') { playOnly('Idle'); setTimeout(() => { if (heroState === 'magic') { heroState = 'idle'; playOnly('Idle'); statusEl.textContent = '今日はなにをしよう？'; } }, 6100); }
  statusEl.textContent = { Wave: '挨拶しているよ', Bow: 'お礼しているよ', Magic: '魔法を使っているよ' }[name] || name;
  if (name === 'Magic') {
    playAdditive('MagicRaise'); spawnMagicSparkles(); setTimeout(() => { if (heroState === 'magic') spawnMagicSparkles(); }, 1600); setTimeout(() => { if (heroState === 'magic') spawnMagicSparkles(); }, 3200);
    const p = nearestPlot();
    const nearIds = plots.filter((q) => Math.hypot(q.x - hero.position.x, q.z - hero.position.z) < 7).map((q) => q.id);
    try {
      const res = farm.waterWithMagic(nearIds);
      if (p && farm.getPlotSummary(p.id).cropId) farm.applyMagicBlessing(p.id, { spellId: 'watering_magic', growthBonus: 1, qualityBonus: 1 });
      saveFarm(); refreshPlotVisuals();
      if (res.watered.length) world.rainOn(plots.filter((q) => res.watered.some((w) => (w.id ?? w.plotId ?? w) === q.id)));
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
// --- 時間帯（朝・昼・夕・夜）。「次の日」では夜をはさんで朝になる ---
const TIME_NAMES = ['朝', '昼', '夕', '夜'];
const timeBtn = document.getElementById('timeBtn');
let nightTimers = [];
function changeTime(i) { world.setTime(i); timeBtn.textContent = `🕒 ${TIME_NAMES[i]}`; }
timeBtn.addEventListener('click', () => { nightTimers.forEach(clearTimeout); changeTime((world.getTime() + 1) % 4); });
function passNight() {
  nightTimers.forEach(clearTimeout);
  changeTime(3);
  nightTimers = [setTimeout(() => changeTime(0), 2400), setTimeout(() => changeTime(1), 40000)];
}
document.querySelectorAll('#actions button').forEach(btn => {
  btn.addEventListener('click', () => {
    const name = btn.dataset.action;
    if (name === 'Sit') setSitting(!sitting);
    else if (name === 'NextDay') {
      passNight();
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

heroLoad.then(gltf => {
    const model = gltf.scene;
    // このGLBはY軸が上で、そのまま立っている（回転を足すと寝てしまう）
    model.updateMatrixWorld(true);
    const bbox = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3(); bbox.getSize(size);
    heroScale = size.y > 0 ? HERO_TARGET_HEIGHT / size.y : 1;
    model.scale.setScalar(heroScale);
    model.position.y = -bbox.min.y * heroScale;
    model.traverse(o => { if (o.isMesh) { o.receiveShadow = true; o.frustumCulled = false; } });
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
        if (!sitting) { heroState = 'idle'; playOnly('Idle'); statusEl.textContent = '今日はなにをしよう？'; }
      }
    });
    playOnly('Idle');
    statusEl.textContent = '今日はなにをしよう？';
  }).catch(() => {
    statusEl.textContent = '仮の主人公で移動を検証中（完成版ではありません）';
  });

// --- Tap-to-move + camera gestures ---
const raycaster = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const heroTarget = hero.position.clone();
let heroWay = []; // 柵や建物をよけて通る点の並び
let heroMoving = false;

function setHeroTargetFromScreen(clientX, clientY) {
  const ndc = new THREE.Vector2((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hit = new THREE.Vector3();
  const indoors = world.insideHouse(hero.position);
  groundPlane.constant = indoors ? -0.62 : 0; // 家の中では床の高さで指の位置をみる
  if (!raycaster.ray.intersectPlane(groundPlane, hit)) return;
  const houseGoal = world.houseHit(raycaster.ray); // 家をタップしたら中へ
  // 畑をタップしたら、そばまで歩いて水やり／収穫する
  const plotHits = raycaster.intersectObjects(fieldGroup.children, true);
  const rec = !houseGoal && plotHits.length ? plotHits[0].object.userData.plot : null;
  if (sitting) setSitting(false);
  stopOneShot();
  if (currentAdditive) { currentAdditive.stop(); currentAdditive = null; }
  if (rec) {
    heroTarget.set(rec.x, 0, rec.z + 1.55);
    const s = farm.getPlotSummary(rec.id);
    const type = s.status === 'ready' ? 'harvest' : s.cropId ? 'water' : s.soil === 'tilled' ? 'plant' : 'till';
    pendingPlotAction = { type, plot: rec };
    statusEl.textContent = { harvest: '収穫しに行くよ', water: '水やりしに行くよ', plant: '種をまきに行くよ', till: '耕しに行くよ' }[type];
  } else {
    heroTarget.set(houseGoal ? houseGoal[0] : hit.x, 0, houseGoal ? houseGoal[1] : hit.z);
    pendingPlotAction = null;
  }
  heroWay = world.route(hero.position, heroTarget.x, heroTarget.z);
  const goal = heroWay.at(-1);
  if (goal) world.mark(goal[0], goal[1]);
  let d = 0, from = [hero.position.x, hero.position.z];
  for (const w of heroWay) { d += Math.hypot(w[0] - from[0], w[1] - from[1]); from = w; }
  nextWaypoint();
  camFollow = true;
  heroSpeedNow = d > 7 ? RUN_SPEED : HERO_SPEED;
  heroState = heroSpeedNow > HERO_SPEED ? 'run' : 'walk';
  if (houseGoal) statusEl.textContent = 'おうちに入るよ';
  else if (!rec) statusEl.textContent = heroState === 'run' ? '走って行くよ' : '歩いて行くよ';
  heroMoving = true;
}

function nextWaypoint() {
  const w = heroWay.shift();
  if (w) heroTarget.set(w[0], 0, w[1]); else heroTarget.set(hero.position.x, 0, hero.position.z);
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
      camGoal = null;
      azimuth -= dx * 0.0055;
      polar -= dy * 0.004;
      applyCamera();
    }
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const pinch = Math.hypot(a.x - b.x, a.y - b.y);
    if (lastPinch > 0) { camGoal = null; distance *= lastPinch / pinch; applyCamera(); }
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
const clock = { last: performance.now(), getDelta() { const n = performance.now(), d = (n - this.last) / 1000; this.last = n; return d; } };
let elapsed = 0;
let wasIndoors = false, outdoorView = null, camGoal = null;
function animate() {
  const raw = clock.getDelta(), dt = Math.min(raw, 0.1);
  // とても遅い環境では描画の合間に休みを入れ、ほかの処理（画面の撮影など）が進むようにする
  if (world.low || raw > 0.25) setTimeout(() => requestAnimationFrame(animate), world.low ? 120 : 60);
  else requestAnimationFrame(animate);
  if (document.hidden) return;
  elapsed += dt;

  // hero movement
  const toTarget = heroTarget.clone().sub(hero.position); toTarget.y = 0;
  const distLeft = toTarget.length();
  const groundY = world.groundY(hero.position.x, hero.position.z);
  if (heroMoving && distLeft > 0.08) {
    const step = Math.min(distLeft, heroSpeedNow * dt);
    toTarget.normalize();
    hero.position.x += toTarget.x * step; hero.position.z += toTarget.z * step;
    const targetRot = Math.atan2(toTarget.x, toTarget.z);
    let diff = targetRot - hero.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    hero.rotation.y += diff * Math.min(1, dt * 10);
    if (heroIsPlaceholder) hero.position.y = groundY + Math.abs(Math.sin(elapsed * 9)) * 0.09;
    else hero.position.y = groundY;
    if (heroActions.Walk && currentActionName !== 'Walk') playOnly('Walk');
    if (heroActions.Walk) heroActions.Walk.timeScale = heroSpeedNow / (0.46 * heroScale);
  } else if (heroMoving && heroWay.length) {
    nextWaypoint();
  } else if (heroMoving) {
    heroMoving = false;
    hero.position.y = groundY;
    if (pendingPlotAction) {
      const pa = pendingPlotAction; pendingPlotAction = null;
      playFarmAction(pa.type, pa.plot);
    } else {
      heroState = 'idle';
      if (currentActionName === 'Walk' && !sitting && !oneShotAction) playOnly('Idle');
    }
  }
  if (mixer) mixer.update(dt);
  if (heroState === 'magic') hero.position.y = groundY + Math.sin(Math.min(actionT / 6, 1) * Math.PI) * 0.5;
  else if (!heroMoving) hero.position.y = groundY;
  // 農作業・魔法の骨上書き（クリップの上に重ねる）
  if (['magic', 'water', 'harvest', 'till', 'plant'].includes(heroState)) {
    actionT += dt;
    if (heroState !== 'magic' && actionT >= actionDur) finishFarmAction();
  }
  // 家に入ったら部屋全体が見える位置へ、出たら元の見え方へカメラを寄せる
  const indoors = world.insideHouse(hero.position);
  if (indoors !== wasIndoors) {
    wasIndoors = indoors;
    if (indoors) { outdoorView = { azimuth, polar, distance: Math.max(distance, 14) }; camGoal = { azimuth: 0.22, polar: 0.66, distance: innerWidth > innerHeight ? 11 : 14.5 }; statusEl.textContent = 'ただいま。おうちの中だよ'; }
    else { camGoal = outdoorView; statusEl.textContent = 'いってきます'; }
  }
  if (camGoal) {
    const k = 1 - Math.exp(-dt * 2.6);
    azimuth += Math.atan2(Math.sin(camGoal.azimuth - azimuth), Math.cos(camGoal.azimuth - azimuth)) * k; polar += (camGoal.polar - polar) * k; distance += (camGoal.distance - distance) * k;
    if (Math.abs(camGoal.distance - distance) < 0.05) camGoal = null;
  }
  if (indoors) {
    const k = 1 - Math.exp(-dt * 2.6);
    camTarget.x += (0 - camTarget.x) * k; camTarget.y += (1.1 - camTarget.y) * k; camTarget.z += (-14.2 - camTarget.z) * k;
  } else if (camFollow) { // 主人公をなめらかに追う
    const k = 1 - Math.exp(-dt * 2.2);
    camTarget.x += (hero.position.x - camTarget.x) * k; camTarget.z += (hero.position.z - camTarget.z) * k;
    camTarget.y += (hero.position.y + 1 - camTarget.y) * k;
  }
  applyCamera();
  world.update(dt, hero.position, raw);
  world.render();
}
loadingEl.classList.add('off');
animate();

// --- 魔法・水・収穫の粒 ---
const spawnParticles = world.burst;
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
