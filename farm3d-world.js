// ぽかぽか牧場ライフ：3Dの景色（地形・建物・植物・光・天気）を受け持つモジュール。
// 農業・料理・動物などの計算はここには無い。farm3d.js から createWorld() を呼んで使う。
// 素材の模様や形は、すべてこのファイルの中で作っている。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// ───────── 乱数と計算の小道具
let seed = 7;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const rr = (a, b) => a + (b - a) * rnd();
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { x = clamp((x - a) / (b - a)); return x * x * (3 - 2 * x); };
const lerp = (a, b, t) => a + (b - a) * t;
const C = h => new THREE.Color(h);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), V(sx, sy, sz));
const coarse = matchMedia('(pointer:coarse)').matches;
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;

// 画質：'high' か 'low'。指定がなければ、GPUの無い環境（自動テスト用ブラウザなど）だけ low にする
function pickQuality(renderer, want) {
  if (want === 'low' || want === 'high') return want;
  const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  return /swiftshader|llvmpipe|software|basic render|softpipe/i.test(name) ? 'low' : 'high';
}
// 景色は何段階かに分けて作り、合間に画面へ処理を返す（固まったように見せない）
export async function createWorld({ container, quality, onProgress = () => {} }) {
let stepNo = 0; const STEPS = 12, step = async () => { onProgress(Math.min(.95, stepNo++ / STEPS)); await new Promise(r => setTimeout(r, 0)); };
// ───────── 描画の土台
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
container.appendChild(renderer.domElement);
const low = pickQuality(renderer, quality) === 'low';
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = THREE.NeutralToneMapping;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xcfe6ee, 70, 420);
const camera = new THREE.PerspectiveCamera(46, 1, .5, 1500);

// ───────── 島の地形
const SEA = -.8, W = 90, CX = 0, CZ = 0;
function shore(x, z) {
  const a = Math.atan2(z - CZ, x - CX);
  return Math.hypot((x - CX) / 32, (z - CZ) / 25.5) * (1 + .045 * Math.sin(3 * a + 1) + .03 * Math.sin(5 * a + 2) + .016 * Math.sin(11 * a));
}
const hills = [[-10, -19.5, 5, 2], [-22, -13, 4, 1], [8.5, -20, 4.5, 1.6], [-20, 13, 4.5, 1], [27, 7, 4, .9]];
function height(x, z) {
  const r = shore(x, z);
  let h = 0;
  for (const [hx, hz, s, k] of hills) h += k * Math.exp(-((x - hx) ** 2 + (z - hz) ** 2) / (s * s));
  h *= 1 - smooth(.78, .95, r);
  h -= smooth(.9, 1.03, r) * 1.25;
  if (r > 1.0) h -= (r - 1.0) * 16;
  return Math.max(h, -7);
}

await step();
// ───────── 共通テクスチャ（ノイズ・石畳・葉）
function noiseTex(n = 256) {
  const ch = [0, 1, 2, 3].map(c => {
    const out = new Float32Array(n * n); let amp = 1, sum = 0;
    for (let f = [4, 8, 16, 5][c], o = 0; o < 5; o++, f *= 2, amp *= .5) {
      const g = Float32Array.from({ length: f * f }, rnd); sum += amp;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const u = x / n * f, v = y / n * f, i = u | 0, j = v | 0, a = u - i, b = v - j, s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b), i1 = (i + 1) % f, j1 = (j + 1) % f;
        out[y * n + x] += amp * lerp(lerp(g[j * f + i], g[j * f + i1], s), lerp(g[j1 * f + i], g[j1 * f + i1], s), t);
      }
    }
    let lo = 9, hi = -9; for (const v of out) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return out.map(v => (v - lo) / (hi - lo));
  });
  const d = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) for (let c = 0; c < 4; c++) d[i * 4 + c] = ch[c][i] * 255;
  return dataTex(d, n);
}
function dataTex(d, n, srgb) {
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
}
function cobbleTex(n = 512, k = 9) { // rgb=明るさと色味, a=石の高さ
  const p = []; for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) p.push([(i + .5 + (j % 2) * .5 + rr(-.27, .27)) / k, (j + .5 + rr(-.27, .27)) / k, rr(.7, 1.1), rnd()]);
  const d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n, v = y / n, cj = v * k | 0, ci = u * k | 0; let a = 9, b = 9, w;
    for (let dj = -2; dj < 3; dj++) for (let di = -2; di < 3; di++) {
      const q = p[((cj + dj + k) % k) * k + (ci + di + k) % k]; let ex = Math.abs(u - q[0]) % 1, ey = Math.abs(v - q[1]) % 1;
      ex = Math.min(ex, 1 - ex); ey = Math.min(ey, 1 - ey); const e = Math.hypot(ex, ey) * k;
      if (e < a) { b = a; a = e; w = q; } else if (e < b) b = e;
    }
    const h = smooth(.03, .3, b - a), i = (y * n + x) * 4, g = w[2] * 205;
    d[i] = Math.min(255, g * (1 + w[3] * .07)); d[i + 1] = g * .94; d[i + 2] = g * (.88 - w[3] * .1); d[i + 3] = h * 255;
  }
  return dataTex(d, n);
}
function leafTex(n = 256) {
  const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d');
  for (let i = 0; i < 70; i++) {
    const a = rr(0, 7), r = Math.sqrt(rnd()) * n * .37, l = rr(26, 40), s = 130 + i * 1.5 + rr(0, 20) | 0;
    g.save(); g.translate(n / 2 + Math.cos(a) * r, n / 2 + Math.sin(a) * r); g.rotate(a + rr(-.9, .9));
    g.fillStyle = `rgb(${s},${s},${s})`; g.beginPath(); g.moveTo(-l / 2, 0); g.quadraticCurveTo(0, -l * .42, l / 2, 0); g.quadraticCurveTo(0, l * .42, -l / 2, 0); g.fill();
    g.strokeStyle = `rgba(255,255,255,.25)`; g.lineWidth = 1.5; g.beginPath(); g.moveTo(-l / 2, 0); g.lineTo(l / 2, 0); g.stroke(); g.restore();
  }
  const d = new Uint8Array(g.getImageData(0, 0, n, n).data);
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 128) d[i] = d[i + 1] = d[i + 2] = 170;
  return dataTex(d, n, true);
}
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

// ───────── 配置（元の画面の並びに合わせる）
const PATHS = [[0, 22, 0, 3.2], [0, -9.8, 0, -10.6], [-9.5, 11.5, -9.5, -9.8], [9.5, 11.5, 9.5, -9.8], [-9.5, 3.2, 11.3, 3.2], [-9.5, 4.6, -11.6, 4.6], [-16, -9.8, 16.5, -9.8], [-9.5, 11.5, 9.5, 11.5], [9.5, -5, 10.8, -5], [-9.5, -5.4, -11.6, -5.4], [16.5, -9.8, 16.5, -5.4], [16.5, -5.4, 17.8, -5.4]];
const PLACES = [['自宅', 0, -14.3, 4.4, 7.7], ['畑', 0, -3.2, 7, 2.2], ['水田', 13, -5, 4.2, 2], ['魔法作物温室', 16, -13.8, 5, 4.7], ['クラフト作業場', 14.2, 5.2, 4.4, 5.2], ['井戸', 3.1, 7.4, 2.4, 3.9], ['出荷箱', 6.4, 7.4, 2, 2.5], ['種の注文箱', -4.8, 8, 2.9, 3.3], ['牛小屋 予定地', -16, -5.4, 5, 2.6], ['羊小屋 予定地', -16, 4.6, 5, 2.6], ['鶏小屋 予定地', 20.6, -5, 5, 2.6], ['桟橋', 0, 26, 4, 2.4]];
const LAMPS = [[-1.5, 12.8], [1.5, 12.8], [-1.5, 4.6], [8.2, 4.5], [-8.2, 4.5], [3.3, -11], [-10.8, -8.9], [8.3, -8.7], [1.5, 20.5]];
const solids = []; // [x,z,半幅x,半幅z]
const BEDS = []; for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) BEDS.push([-4.65 + i * 3.1, -6.9 + j * 3.1]);

const N = 1024, px = v => v / W * N, mx = x => px(x - CX) + N / 2, mz = z => px(z - CZ) + N / 2;
const mask = document.createElement('canvas'), glow = document.createElement('canvas'); mask.width = mask.height = N; glow.width = glow.height = 512;
const mg = mask.getContext('2d', { willReadFrequently: true }), gg = glow.getContext('2d');
mg.fillStyle = '#000'; mg.fillRect(0, 0, N, N); gg.fillStyle = '#000'; gg.fillRect(0, 0, 512, 512);
mg.globalCompositeOperation = gg.globalCompositeOperation = 'lighter';
mg.filter = 'blur(2px)'; mg.lineCap = 'round'; mg.lineWidth = px(1.75); mg.strokeStyle = '#f00'; mg.beginPath();
for (const [a, b, c, d] of PATHS) { mg.moveTo(mx(a), mz(b)); mg.lineTo(mx(c), mz(d)); } mg.stroke();
mg.fillStyle = '#0f0'; for (const [x, z] of BEDS) mg.fillRect(mx(x - 1.4), mz(z - 1.4), px(2.8), px(2.8));
mg.fillRect(mx(10.6), mz(-8.7), px(4.8), px(7.4));
mg.filter = 'none';
function ao(x, z, rx, rz = rx, k = .8) { // 物の足元の影
  mg.save(); mg.translate(mx(x), mz(z)); mg.scale(px(rx), px(rz)); const g = mg.createRadialGradient(0, 0, .3, 0, 0, 1);
  g.addColorStop(0, `rgba(0,0,255,${k})`); g.addColorStop(1, 'rgba(0,0,255,0)'); mg.fillStyle = g; mg.fillRect(-1, -1, 2, 2); mg.restore();
}
function pool(x, z, r, k = 1) { const s = 512 / W, X = (x - CX) * s + 256, Z = (z - CZ) * s + 256, g = gg.createRadialGradient(X, Z, 0, X, Z, r * s); g.addColorStop(0, `rgba(255,255,255,${k})`); g.addColorStop(.35, `rgba(255,255,255,${k * .38})`); g.addColorStop(1, 'rgba(255,255,255,0)'); gg.fillStyle = g; gg.fillRect(0, 0, 512, 512); }

const noise = low ? noiseTex(128) : noiseTex(), cobble = low ? cobbleTex(256) : cobbleTex(), leaves = leafTex();
const hd = new Uint8Array(256 * 256 * 4);
for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) { const h = height(CX + ((i + .5) / 256 - .5) * W, CZ + ((j + .5) / 256 - .5) * W); hd[(j * 256 + i) * 4] = clamp((h + 7) / 12) * 255; }
const hTex = dataTex(hd, 256); hTex.wrapS = hTex.wrapT = THREE.ClampToEdgeWrapping;
const maskT = new THREE.CanvasTexture(mask), glowT = new THREE.CanvasTexture(glow); maskT.flipY = glowT.flipY = false; maskT.anisotropy = 8;

await step();
// ───────── 共通シェーダー
const U = { uT: { value: 0 }, uN: { value: noise }, uMask: { value: maskT }, uGlow: { value: glowT }, uCob: { value: cobble }, uH: { value: hTex }, uLamp: { value: 0 }, uWet: { value: 0 }, uSunV: { value: V(0, 1, 0) }, uSunC: { value: C(0xffffff) }, uHero: { value: V(0, 0, 0) }, uWind: { value: calm ? .2 : 1 }, uTint: { value: C(0xffffff) }, uSnow: { value: 0 } };
const COMMON = `
uniform float uT,uLamp,uWet,uWind,uSnow; uniform vec3 uTint; uniform sampler2D uN,uMask,uGlow,uCob,uH; uniform vec3 uSunV,uSunC,uHero;
vec2 isl(vec2 p){return (p-vec2(${CX}.,${CZ}.))/${W}.+.5;}
vec3 grassC(vec2 p){ vec4 a=texture2D(uN,p*.011),b=texture2D(uN,p*.047);
 vec3 c=mix(vec3(.085,.205,.028),vec3(.235,.36,.055),smoothstep(.25,.75,a.r*.6+b.g*.4)); c=mix(c,vec3(.36,.37,.085),smoothstep(.6,.9,a.a)*.5)*uTint; return mix(c,vec3(.72,.79,.88),uSnow*smoothstep(.12,.5,b.g*.6+a.r*.5)); }
float snowUp(vec3 n,vec3 up,vec2 p){return uSnow*smoothstep(.25,.65,dot(n,up)+texture2D(uN,p*.4).g*.25);}
vec3 bump(vec3 p,vec3 n,float h){vec3 sx=dFdx(p),sy=dFdy(p),r1=cross(sy,n),r2=cross(n,sx);float d=dot(sx,r1);return normalize(abs(d)*n-sign(d)*(dFdx(h)*r1+dFdy(h)*r2));}
vec3 lampC(vec2 p){return texture2D(uGlow,isl(p)).r*uLamp*vec3(2.6,1.35,.5);}
`;
function patch(m, key, { v = '', vEnd = '', col = '', rough = '', nor = '', end = '', vars = '' }) {
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U);
    const head = '#include <common>\nvarying vec3 vW;' + vars + COMMON;
    s.vertexShader = s.vertexShader.replace('#include <common>', head.replace(/vec3 bump[^\n]+\n/, '')).replace('#include <begin_vertex>', '#include <begin_vertex>\nmat4 IM=modelMatrix;\n#ifdef USE_INSTANCING\nIM=modelMatrix*instanceMatrix;\n#endif\nvW=(IM*vec4(transformed,1.)).xyz;\n' + v)
      .replace('#include <project_vertex>', vEnd ? `vec4 mvPosition=viewMatrix*vec4(vW,1.);gl_Position=projectionMatrix*mvPosition;` : '#include <project_vertex>');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', head)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + col).replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + rough)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + nor).replace('#include <opaque_fragment>', end + '\n#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => key; return m;
}
const BACK = `outgoingLight+=diffuseColor.rgb*uSunC*(.05+.3*pow(max(dot(-normalize(vViewPosition),uSunV),0.),3.));`;
const std = (o = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .85, ...o });

const soilMat = () => patch(std({ roughness: 1 }), 'soil', { col: `vec4 sn=texture2D(uN,vW.xz*.55+vW.y*.2),s2=texture2D(uN,vW.xz*2.1); float sh=sn.b*.55+s2.g*.45; diffuseColor.rgb*=.5+sh*.95;`, nor: `normal=bump(-vViewPosition,normal,sh*.12);` });
// 木・石・漆喰など。模様は位置から計算するので、大きさが違っても引き伸ばされない
const MAT = {
  wood: patch(std(), 'wood', { col: `vec4 wn=texture2D(uN,vMapUv0*vec2(1.1,.07)),wf=texture2D(uN,vMapUv0*vec2(4.,.16)); float wh=wn.g*.6+wf.b*.5; diffuseColor.rgb*=.55+wh*.85;`, nor: `normal=bump(-vViewPosition,normal,wh*.035);`, vars: 'varying vec2 vMapUv0;', v: 'vMapUv0=uv;' }),
  stone: patch(std({ roughness: .9 }), 'stone', { col: `float sh=texture2D(uN,vW.xy*.35+vW.z*.3).g*.6+texture2D(uN,vW.zy*1.3+vW.x).b*.4; diffuseColor.rgb*=.6+sh*.75;`, nor: `normal=bump(-vViewPosition,normal,sh*.09);` }),
  plaster: patch(std({ roughness: .95 }), 'plaster', { col: `float sh=texture2D(uN,vW.xy*.2+vW.z*.17).r*.5+texture2D(uN,vW.xy*.9+vW.z).b*.5; diffuseColor.rgb*=.82+sh*.3; diffuseColor.rgb*=mix(vec3(.72,.68,.55),vec3(1.),smoothstep(.2,1.6,vW.y+sh*.5));`, nor: `normal=bump(-vViewPosition,normal,sh*.05);` }),
  tile: patch(std({ roughness: .62, side: THREE.DoubleSide }), 'tile', { col: `float sh=texture2D(uN,vW.xz*.5+vW.y*.3).g; diffuseColor.rgb*=.68+sh*.6; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.2,.2,.08),smoothstep(.72,.95,texture2D(uN,vW.xz*.13).r)*.3);`, nor: `diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.85,.9,.97),snowUp(normal,viewMatrix[1].xyz,vW.xz));` }),
  metal: std({ roughness: .38, metalness: .85 }),
  gloss: std({ roughness: .22 }),
  smoothM: std({ roughness: .55 }),
  cloth: std({ roughness: .9, side: THREE.DoubleSide }),
  soil: soilMat(),
  lamp: new THREE.MeshStandardMaterial({ color: 0xffe2a8, emissive: 0xffa63d, emissiveIntensity: .3, roughness: .4 }),
  fire: new THREE.MeshStandardMaterial({ color: 0xff7a20, emissive: 0xff5a10, emissiveIntensity: 3 }),
  magic: patch(std({ roughness: .5 }), 'magic', { end: 'outgoingLight+=diffuseColor.rgb*(.25+uLamp*1.6);' }),
  leaf: patch(std({ roughness: .7, side: THREE.DoubleSide }), 'leaf', { v: `float lw=sin(uT*1.9+vW.x*.8+vW.z*.6)*.05*uWind*max(transformed.y,0.);vW.xz+=lw;`, vEnd: '1', nor: 'normal=normalize(normalize(vNormal)*faceDirection+(viewMatrix*vec4(0.,1.,0.,0.)).xyz*.9);', end: BACK }),
};
const bag = {}; // 素材ごとに形をためて、最後に1つにまとめる（描画回数を減らす）
function put(mat, geo, mtx, color = 0xffffff, vary = 0) {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
  const c = C(color); if (vary) c.offsetHSL(rr(-.012, .012), rr(-.05, .05), rr(-vary, vary));
  const n = g.attributes.position.count, old = g.attributes.color, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r * (old ? old.getX(i) : 1); a[i * 3 + 1] = c.g * (old ? old.getY(i) : 1); a[i * 3 + 2] = c.b * (old ? old.getZ(i) : 1); }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.applyMatrix4(mtx); (bag[mat] ||= []).push(g);
}
function box(w, h, d, r = .03) { // 角を丸めた箱。木目は一番長い向きに流す
  const g = new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, o = rnd() * 9;
  const L = w >= h && w >= d ? 0 : h >= d ? 1 : 2;
  for (let i = 0; i < p.count; i++) { const q = [p.getX(i), p.getY(i), p.getZ(i)], m = [n.getX(i), n.getY(i), n.getZ(i)].map(Math.abs); const s = [0, 1, 2].filter(k => k !== L); const t = m[s[0]] > m[s[1]] ? s[1] : s[0]; u.setXY(i, q[t] + o, q[L] + o * 3); }
  return g;
}
const cyl = (a, b, h, s = 12) => new THREE.CylinderGeometry(a, b, h, s);
const ball = (r, a = 16, b = 12) => new THREE.SphereGeometry(r, a, b);
const WOOD = 0x9a6a3e, DARK = 0x5b3a22, PALE = 0xc99b64;

await step();
// ───────── 地面
{
  const g = new THREE.PlaneGeometry(W, W, 200, 200).rotateX(-Math.PI / 2).translate(CX, 0, CZ), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, height(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  const m = patch(new THREE.MeshStandardMaterial({ roughness: 1 }), 'ground', {
    col: `vec2 P=vW.xz; vec4 n1=texture2D(uN,P*.09),n2=texture2D(uN,P*.43); vec3 k=texture2D(uMask,isl(P)+(n1.gb-.5)*.006+(n2.rg-.5)*.0035).rgb;
     float pa=smoothstep(.3,.6,k.r+(n2.g-.5)*.3), so=smoothstep(.35,.6,k.g);
     vec4 cb=texture2D(uCob,P*.19+(n1.rg-.5)*.02);
     vec3 gr=grassC(P)*(.5+n2.b*.7), stone=cb.rgb*cb.rgb*vec3(.80,.64,.46)*(.75+n2.g*.5), gap=vec3(.16,.125,.06)*(.6+n2.b);
     gap=mix(gap,grassC(P)*.75,smoothstep(.45,.7,n1.b)); stone=mix(gap,stone,smoothstep(.12,.5,cb.a));
     vec3 dirt=vec3(.17,.088,.04)*(.55+n2.b*.9);
     float sd=smoothstep(-.12,-.42,vW.y+(n1.g-.5)*.35); vec3 sand=vec3(.76,.6,.37)*(.82+n2.b*.25); sand*=mix(.55,1.,smoothstep(${SEA}-.02,${SEA}+.16,vW.y));
     vec3 c=mix(gr,sand,sd); c=mix(c,dirt,so); c=mix(c,stone,pa); c=mix(c,vec3(.74,.8,.88),uSnow*pa*.55*smoothstep(.4,.7,n2.b)); c*=1.-.62*clamp(k.b,0.,1.); diffuseColor.rgb=c;
     float gh=mix(n2.b*.05,cb.a*.13,pa)+so*n2.g*.1;`,
    rough: `roughnessFactor=mix(1.,.72,pa*cb.a);`, nor: `normal=bump(-vViewPosition,normal,gh);`, end: `outgoingLight+=diffuseColor.rgb*lampC(vW.xz);`
  });
  const ground = new THREE.Mesh(g, m); ground.receiveShadow = true; ground.name = 'ground'; scene.add(ground);
}

// ───────── 海
const skyU = { top: { value: C(0) }, mid: { value: C(0) }, hor: { value: C(0) }, sunD: { value: V(0, 1, 0) }, sunC: { value: C(0) }, cloud: { value: C(0) }, shade: { value: C(0) }, star: { value: 0 }, uT: U.uT, uN: U.uN };
const sea = new THREE.Mesh(new THREE.CircleGeometry(900, 64).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
  transparent: true, uniforms: { ...skyU, uH: U.uH, deep: { value: C(0) }, shal: { value: C(0) }, lit: { value: 1 } },
  vertexShader: `varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`,
  fragmentShader: `varying vec3 w;uniform sampler2D uN,uH;uniform float uT,lit;uniform vec3 deep,shal,hor,mid,sunD,sunC;
  void main(){vec2 p=w.xz;vec3 v=normalize(cameraPosition-w);float dist=length(cameraPosition-w);
  vec2 i=(p-vec2(${CX}.,${CZ}.))/${W}.+.5;float e=max(abs(i.x-.5),abs(i.y-.5));float h=mix(texture2D(uH,i).r*12.-7.,-7.,smoothstep(.44,.5,e));float d=${SEA}-h;
  vec4 a=texture2D(uN,p*.035+uT*vec2(.006,.004)),b=texture2D(uN,p*.083-uT*vec2(.007,-.009)),c=texture2D(uN,p*.011+uT*.0015);
  float f=1./(1.+dist*.03);vec3 n=normalize(vec3((a.r+b.g-1.)*.36*f,1.,(a.g+b.r-1.)*.36*f));
  float fr=.03+.97*pow(1.-max(dot(n,v),0.),5.);vec3 body=mix(shal,deep,smoothstep(.15,4.2,d+(c.r-.5)*1.6));
  float ca=pow(1.-abs(texture2D(uN,p*.11+(a.rg-.5)*.13+uT*.008).g*2.-1.),7.);body+=shal*ca*.55*smoothstep(3.2,.3,d)*lit;
  vec3 r=reflect(-v,n);vec3 sky=mix(hor,mid,smoothstep(0.,.5,r.y));vec3 col=mix(body,sky,min(fr,.36));
  col+=sunC*pow(max(dot(r,sunD),0.),240.)*3.*lit;
  float wv=sin(d*5.2-uT*1.1+a.g*5.)*.5+.5;float foam=smoothstep(.34,.0,d-.06*wv)+smoothstep(.72,.96,wv)*smoothstep(1.15,.25,d)*.65;foam*=smoothstep(.3,.62,b.b+.28*smoothstep(.3,0.,d));
  col=mix(col,vec3(.95,1.,1.)*(.25+.75*lit),clamp(foam,0.,1.)*.85);
  col=mix(col,hor,smoothstep(120.,700.,dist));gl_FragColor=vec4(col,mix(.5,1.,smoothstep(-.05,1.1,d)));}` }));
sea.position.y = SEA; scene.add(sea);

// ───────── 空
const sky = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 20), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, uniforms: skyU,
  vertexShader: `varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader: `varying vec3 d;uniform vec3 top,mid,hor,sunD,sunC,cloud,shade;uniform float uT,star;uniform sampler2D uN;
  float cl(vec2 p){return texture2D(uN,p).r*.62+texture2D(uN,p*2.7+.3).g*.27+texture2D(uN,p*7.).b*.11;}
  void main(){vec3 v=normalize(d);float y=max(v.y,0.);vec3 c=mix(hor,mid,smoothstep(0.,.22,y));c=mix(c,top,smoothstep(.15,.75,y));
  float s=max(dot(v,sunD),0.);c+=sunC*(pow(s,7.)*.16+pow(s,90.)*.45+smoothstep(.9994,.9998,s)*9.);
  if(star>0.){vec2 q=v.xz/(1.+v.y)*46.;vec2 g=fract(q)-.5;vec4 r=texture2D(uN,(floor(q)+.5)/256.*17.);c+=star*smoothstep(.09,.0,length(g-(r.rg-.5)*.7))*step(.62,r.b)*(.5+.5*sin(uT*2.+r.a*40.))*smoothstep(.02,.3,v.y)*1.6;}
  vec2 p=v.xz/(y+.13)*.045+uT*.0006;float k=cl(p),e=smoothstep(.47,.66,k)*smoothstep(.0,.09,v.y);float l=clamp((k-cl(p+sunD.xz*.016))*5.+.55,0.,1.);
  c=mix(c,mix(shade,cloud,l)+sunC*pow(s,10.)*.3,e*.92);gl_FragColor=vec4(c,1.);}` }));
sky.frustumCulled = false; scene.add(sky);
const skyScene = new THREE.Scene(); skyScene.add(new THREE.Mesh(sky.geometry, sky.material));
const gcol = new THREE.MeshBasicMaterial({ color: 0x5d7a3a }); skyScene.add(new THREE.Mesh(new THREE.CircleGeometry(900, 24).rotateX(-Math.PI / 2).translate(0, -30, 0), gcol));
const pmrem = new THREE.PMREMGenerator(renderer);

// 遠くの島影
{
  const g = [];
  for (let i = 0; i < 11; i++) {
    const a = rr(0, 6.28), r = rr(260, 400), s = rr(20, 52), q = new THREE.ConeGeometry(s, s * rr(.35, .8), 24, 8, true).toNonIndexed(), p = q.attributes.position, o = rnd() * 9;
    for (let j = 0; j < p.count; j++) { const x = p.getX(j), y = p.getY(j), z = p.getZ(j), t = Math.atan2(z, x), k = 1 + .2 * Math.sin(t * 3 + o) + .12 * Math.sin(t * 7 + o + y * .2); p.setXYZ(j, x * k, y, z * k); }
    q.translate(Math.cos(a) * r, s * .12, Math.sin(a) * r); q.computeVertexNormals(); g.push(q);
  }
  scene.add(new THREE.Mesh(mergeGeometries(g), new THREE.MeshStandardMaterial({ color: 0x3f6b3c, roughness: 1 })));
}

await step();
// ───────── 建物の部品
function roof(x, y, z, len, span, rise, color, ry = 0) { // 瓦を1枚ずつ並べた切妻屋根（棟は長さの向き）
  const B = M(x, y, z, 0, ry), half = span / 2, sl = Math.hypot(half, rise), an = Math.atan2(rise, half), tw = .36, th = .46;
  const t = new THREE.CylinderGeometry(tw * .56, tw * .64, th * 1.3, 7, 1, true, -1.25, 2.5);
  const nx = Math.round(len / tw), ny = Math.round(sl / th);
  for (const s of [1, -1]) {
    const S = B.clone().multiply(M(0, rise, 0, 0, s > 0 ? 0 : Math.PI)).multiply(M(0, 0, 0, an));
    put('wood', box(len, .1, sl), S.clone().multiply(M(0, -.08, sl / 2)), DARK);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
      put('tile', t, S.clone().multiply(M((i + .5) / nx * len - len / 2, -.13 + rr(0, .025), (j + .55) / ny * sl, -Math.PI / 2 + .1, 0, 0)).multiply(M(0, 0, 0, 0, Math.PI * 0)), color, .035);
    for (const e of [-1, 1]) put('wood', box(.12, .24, sl + .1), S.clone().multiply(M(e * len / 2, -.04, sl / 2)), PALE);
  }
  for (let i = 0; i < len / .5; i++) put('tile', new THREE.CylinderGeometry(.17, .19, .58, 8, 1, true), B.clone().multiply(M(-len / 2 + .25 + i * .5, rise + .02, 0, 0, 0, Math.PI / 2)), color, .03);
}
function stoneRow(x0, z0, x1, z1, y, n, s, col = 0x9c9385) { for (let i = 0; i < n; i++) { const t = (i + .5) / n; put('stone', box(s * rr(.9, 1.1), s * .62, s * rr(.7, .9), .09), M(lerp(x0, x1, t), y + rr(-.02, .02), lerp(z0, z1, t), 0, Math.atan2(x1 - x0, z1 - z0) + Math.PI / 2 + rr(-.08, .08)), col, .07); } }
function windowAt(B, w, h) {
  put('wood', box(w + .24, h + .24, .12), B, 0x7a4f2c); put('glassWarm', new THREE.PlaneGeometry(w, h), B.clone().multiply(M(0, 0, .065)));
  put('wood', box(.07, h, .05), B.clone().multiply(M(0, 0, .09)), PALE); put('wood', box(w, .07, .05), B.clone().multiply(M(0, .05, .09)), PALE);
  for (const s of [-1, 1]) put('wood', box(w * .46, h + .14, .07), B.clone().multiply(M(s * (w * .75 + .1), 0, .07)), 0x3f7f78, .03);
  put('wood', box(w + .5, .24, .32), B.clone().multiply(M(0, -h / 2 - .26, .2)), WOOD);
  for (let i = 0; i < 9; i++) { const X = lerp(-w / 2 - .1, w / 2 + .1, i / 8); flower(B.clone().multiply(M(X, -h / 2 - .16, .22 + rr(-.06, .06), 0, rr(0, 6), 0, .62)), [0xe8452f, 0xffd24a, 0xff8fb0][i % 3]); }
}
MAT.glassWarm = new THREE.MeshStandardMaterial({ color: 0x8fb6c4, emissive: 0xffa94a, emissiveIntensity: .15, roughness: .08, metalness: .1 });
function leafG(w, l, bend, segs = 4) { // 反った葉っぱ1枚
  const g = new THREE.PlaneGeometry(w, l, 2, segs).translate(0, l / 2, 0), p = g.attributes.position, c = [];
  for (let i = 0; i < p.count; i++) { const t = p.getY(i) / l, x = p.getX(i) * Math.sin(Math.PI * clamp(.12 + t * .88)) * 1.15, a = bend * t; p.setXYZ(i, x, l * (bend ? Math.sin(a) / bend : t), l * (bend ? (1 - Math.cos(a)) / bend : 0) + Math.abs(x) * .35); const k = .55 + .5 * t; c.push(k, k, k); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.computeVertexNormals(); return g;
}
const petal = leafG(.13, .17, 1.1, 2), stemG = cyl(.012, .016, .34, 4).translate(0, .17, 0), flLeaf = leafG(.07, .26, .9, 3);
function flower(B, col, mat = 'leaf') {
  put(mat, stemG, B, 0x4f8a2f); put(mat, flLeaf, B.clone().multiply(M(0, 0, 0, .3, 1)), 0x5a9a38); put(mat, flLeaf, B.clone().multiply(M(0, 0, 0, .3, 4)), 0x5a9a38);
  for (let i = 0; i < 6; i++) put(mat, petal, B.clone().multiply(M(0, .33, 0, 0, i / 6 * 6.283)).multiply(M(0, 0, 0, .55)), col, .04);
  put(mat, ball(.04, 6, 5), B.clone().multiply(M(0, .36, 0)), 0xffc93a);
}

await step();
// ───────── 作業場
{
  const x = 14.2, z = 5.2, w = 6.6, d = 4.3; ao(x, z, 5.6, 4.6, .8); pool(x + 1.6, z, 6, 1);
  for (const a of [-1, 1]) for (const b of [-1, 1]) { const X = x + a * (w / 2 - .3), Z = z + b * (d / 2 - .3); solids.push([X, Z, .25, .25]); put('wood', box(.28, 2.9, .28), M(X, 1.45, Z), WOOD, .03); put('stone', box(.55, .3, .55, .08), M(X, .12, Z), 0x9c9385); put('wood', box(.14, 1.1, .14), M(X - a * .38, 2.45, Z, 0, 0, a * .8), WOOD); }
  for (const b of [-1, 1]) put('wood', box(w + .3, .24, .24), M(x, 2.95, z + b * (d / 2 - .3)), DARK);
  for (let i = -1; i < 2; i++) put('wood', box(.18, .2, d), M(x + i * 2.9, 2.95, z), DARK);
  roof(x, 2.95, z, w + 1, d + 1.2, 1.75, 0xdb6a48);
  for (let i = 0; i < 22; i++) put('stone', box(rr(.7, 1.1), .1, rr(.7, 1.1), .05), M(x + rr(-2.9, 2.9), .01, z + rr(-1.7, 1.7), 0, rr(0, 3)), 0xa29888, .06);
  // 作業台と道具
  solids.push([x - 1.5, z - .6, 1.5, .6]); for (let i = 0; i < 4; i++) put('wood', box(2.7, .12, .27), M(x - 1.5, .98, z - 1 + i * .28), PALE, .04); for (const a of [-1, 1]) for (const b of [-1, 1]) put('wood', box(.15, .9, .15), M(x - 1.5 + a * 1.15, .45, z - .58 + b * .38), WOOD);
  put('wood', box(.5, .3, .4), M(x - 2.3, 1.2, z - .5, 0, .3), WOOD); put('tile', cyl(.13, .1, .3), M(x - 1.5, 1.2, z - .7), 0x4f86a8); put('wood', cyl(.03, .03, .6), M(x - .9, 1.08, z - .5, Math.PI / 2, .6), PALE); put('metal', box(.3, .12, .12), M(x - .76, 1.1, z - .3, 0, .6), 0x9aa0a8);
  put('wood', cyl(.36, .4, .6, 14), M(x + .8, .3, z + .7), DARK); put('metal', box(.75, .2, .3, .06), M(x + .8, .82, z + .7), 0x555b66); put('metal', box(.3, .25, .22), M(x + .8, .66, z + .7), 0x555b66);
  // 炉
  const fx = x + 2.3, fz = z - .8; solids.push([fx, fz, 1, .9]);
  for (let r = 0; r < 9; r++) { const R = .92 - r * .055; for (let i = 0; i < 12; i++) { const a = (i + r % 2 * .5) / 12 * 6.283; if (r < 4 && Math.cos(a - 1.57) > .75) continue; put('stone', box(.46, .26, .28, .05), M(fx + Math.cos(a) * R, .14 + r * .26, fz + Math.sin(a) * R, 0, -a + Math.PI / 2), 0x8d6f60, .07); } }
  put('stone', cyl(.6, .6, .1), M(fx, 2.42, fz), 0x5b4b43); put('fire', ball(.5, 14, 10), M(fx, .38, fz + .12, 0, 0, 0, 1, .7, 1));
  // 薪
  for (let r = 0; r < 4; r++) for (let i = 0; i < 6 - r; i++) put('wood', cyl(.15, .15, 1.1, 9), M(x + 3.95, .16 + r * .26, z - 1 + i * .31 + r * .155, 0, 0, Math.PI / 2), [WOOD, PALE, DARK][(i + r) % 3], .05);
  solids.push([x + 3.95, z - .2, .6, 1.1]);
}

await step();
// ───────── 温室（ガラス）と魔法作物
const MC = [];
{
  const x = 16, z = -13.8, w = 8.4, d = 4.4, h = 2.3, r = 1.7, fr = 0xe9f0e6; solids.push([x, z, w / 2, d / 2]); ao(x, z, 6.5, 4.4, .6); pool(x, z, 7, .5);
  stoneRow(x - w / 2, z + d / 2, x + w / 2, z + d / 2, .2, 15, .62); stoneRow(x - w / 2, z - d / 2, x + w / 2, z - d / 2, .2, 15, .62); stoneRow(x - w / 2, z - d / 2, x - w / 2, z + d / 2, .2, 8, .62); stoneRow(x + w / 2, z - d / 2, x + w / 2, z + d / 2, .2, 8, .62);
  const sl = Math.hypot(d / 2, r), an = Math.atan2(r, d / 2);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 8; i++) { const X = x - w / 2 + i / 7 * w; put('smoothM', box(.09, h, .09), M(X, h / 2 + .2, z + s * d / 2), fr); put('smoothM', box(.08, .08, sl), M(X, h + .2 + r / 2, z + s * d / 4, s * an), fr); }
    for (const Y of [.45, h + .2]) put('smoothM', box(w, .1, .1), M(x, Y, z + s * d / 2), fr); put('smoothM', box(w, .06, .06), M(x, h + .2 + r / 2, z + s * d / 4), fr);
    put('glass', new THREE.PlaneGeometry(w, h), M(x, h / 2 + .2, z + s * d / 2)); put('glass', new THREE.PlaneGeometry(w, sl), M(x, h + .2 + r / 2, z + s * d / 4, s * an + Math.PI / 2));
    put('glass', new THREE.PlaneGeometry(d, h), M(x + s * w / 2, h / 2 + .2, z, 0, Math.PI / 2)); const tri = new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-d / 2, 0), new THREE.Vector2(d / 2, 0), new THREE.Vector2(0, r)])); put('glass', tri, M(x + s * w / 2, h + .2, z, 0, Math.PI / 2));
    for (let i = 0; i < 4; i++) put('smoothM', box(.09, h + (i % 3 ? r * .6 : 0), .09), M(x + s * w / 2, h / 2 + .2 + (i % 3 ? r * .3 : 0), z - d / 2 + i / 3 * d), fr);
  }
  put('smoothM', box(w + .2, .14, .14), M(x, h + .22 + r, z), fr);
  for (const s of [-1, 1]) { put('wood', box(w - 1.2, .5, 1.2), M(x, .3, z + s * 1.15), WOOD); put('soil', box(w - 1.4, .1, 1), M(x, .57, z + s * 1.15), 0x5a3520);
    for (let i = 0; i < 9; i++) { const X = x - 3.3 + i * .82, Z = z + s * 1.15, col = [0x58d6ff, 0xc98bff, 0x7dffc4][i % 3]; for (let k = 0; k < 6; k++) put('leaf', leafG(.2, .6, 1, 3), M(X, .6, Z, 0, k * 1.05 + i).multiply(M(0, 0, 0, .25)), 0x3f8f86, .03); put('magic', cyl(.03, .04, .6, 6), M(X, .9, Z), 0x7ab8a8); for (let k = 0; k < 5; k++) put('magic', petal, M(X, 1.15, Z, 0, k * 1.257).multiply(M(0, 0, 0, .25, 0, 0, 1.7)), col); put('magic', ball(.1, 10, 8), M(X, 1.28, Z), 0xffffff); MC.push([X, 1.3, Z, col]); } }
}
MAT.glass = new THREE.MeshStandardMaterial({ color: 0xcfeef0, transparent: true, opacity: .2, roughness: .3, metalness: .2, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.6 });

// ───────── 井戸
{
  const x = 3.1, z = 7.4; solids.push([x, z, 1.15, 1.15]); ao(x, z, 2.1);
  for (let r = 0; r < 4; r++) for (let i = 0; i < 13; i++) { const a = (i + r % 2 * .5) / 13 * 6.283; put('stone', box(.5, .27, .34, .07), M(x + Math.cos(a) * .98, .13 + r * .25, z + Math.sin(a) * .98, 0, -a + Math.PI / 2 + rr(-.05, .05)), 0x9f978a, .08); }
  put('pond', new THREE.CircleGeometry(.85, 24).rotateX(-Math.PI / 2), M(x, .72, z));
  for (const s of [-1, 1]) put('wood', box(.18, 2.4, .18), M(x + s * .95, 1.5, z), WOOD); put('wood', cyl(.09, .09, 2.1), M(x, 2.05, z, 0, 0, Math.PI / 2), DARK); put('wood', cyl(.14, .14, .6), M(x, 2.05, z, 0, 0, Math.PI / 2), PALE);
  put('wood', cyl(.012, .012, .75, 5), M(x, 1.65, z), 0xe0c48a); put('wood', cyl(.19, .15, .3, 12), M(x, 1.2, z), WOOD); put('metal', new THREE.TorusGeometry(.19, .014, 5, 18).rotateX(Math.PI / 2), M(x, 1.28, z), 0x555555);
  roof(x, 2.55, z, 2.7, 2.3, .85, 0x5f7f4e);
}
MAT.pond = patch(new THREE.MeshStandardMaterial({ color: 0x1d4a4c, roughness: .04, metalness: .0, transparent: true, opacity: .8, envMapIntensity: 1.5 }), 'pond', { col: `float ph=texture2D(uN,vW.xz*.16+uT*.006).g+texture2D(uN,vW.xz*.31-uT*.008).r;`, nor: `normal=bump(-vViewPosition,normal,ph*.05);` });

// ───────── 出荷箱・種の注文箱・郵便受け
const veg = { pumpkin(B) { for (let i = 0; i < 9; i++) put('smoothM', ball(.2, 9, 8), B.clone().multiply(M(0, .2, 0, 0, i / 9 * 6.283)).multiply(M(0, 0, .12, 0, 0, 0, .62, .95, 1)), 0xe87a1c, .02); put('wood', cyl(.03, .05, .14, 6), B.clone().multiply(M(0, .44, 0, .2)), 0x6a7a30); },
  tomato(B) { put('smoothM', ball(.11, 12, 9), B.clone().multiply(M(0, 0, 0, 0, 0, 0, 1, .88, 1)), 0xd92a1c, .02); for (let i = 0; i < 5; i++) put('leaf', leafG(.04, .09, .6, 2), B.clone().multiply(M(0, .09, 0, 0, i * 1.257)).multiply(M(0, 0, 0, 1.2)), 0x4c8a2a); },
  cabbage(B) { put('leaf', ball(.2, 12, 9), B.clone().multiply(M(0, .2, 0)), 0xb9dc84); for (let i = 0; i < 13; i++) put('leaf', leafG(.38, .42, i < 6 ? -.9 : .75, 4), B.clone().multiply(M(0, .03, 0, 0, i * 2.4)).multiply(M(0, 0, i < 6 ? .17 : .06, i < 6 ? .25 : .75)), i < 6 ? 0x9fcf68 : 0x5d9f45, .03); },
  carrot(B) { put('smoothM', new THREE.ConeGeometry(.07, .2, 10).rotateX(Math.PI), B.clone().multiply(M(0, 0, 0)), 0xf07a1e); for (let i = 0; i < 9; i++) put('leaf', leafG(.08, rr(.35, .5), rr(.5, 1.2), 4), B.clone().multiply(M(0, .07, 0, 0, i * .7)).multiply(M(0, 0, 0, .12)), 0x57a03a, .05); },
  wheat(B) { for (let i = 0; i < 7; i++) { const Q = B.clone().multiply(M(rr(-.13, .13), 0, rr(-.13, .13), rr(-.12, .12), rr(0, 6), rr(-.12, .12))), h = rr(.65, .9); put('leaf', cyl(.009, .012, h, 4).translate(0, h / 2, 0), Q, 0xc9a040); put('leaf', ball(.04, 6, 6), Q.clone().multiply(M(0, h + .08, 0, .2, 0, 0, 1, 3.2, 1)), 0xe9bb4c, .04); put('leaf', leafG(.05, .5, 1.4, 4), Q.clone().multiply(M(0, .15, 0)), 0xb6a548); } },
  tomatoBush(B) { put('wood', cyl(.022, .022, 1.15, 5), B.clone().multiply(M(0, .55, 0)), PALE); for (let i = 0; i < 20; i++) put('leaf', leafG(.17, .3, 1.1, 3), B.clone().multiply(M(0, .15 + i * .045, 0, 0, i * 2.4)).multiply(M(0, 0, .02, .85)), 0x3f8a33, .05); for (let i = 0; i < 5; i++) { const a = i * 2.1, q = B.clone().multiply(M(Math.cos(a) * .2, .3 + i * .14, Math.sin(a) * .2, 0, 0, 0, .8)); veg.tomato(q); } },
  pumpkinBush(B) { veg.pumpkin(B); for (let i = 0; i < 7; i++) put('leaf', leafG(.36, .36, .7, 3), B.clone().multiply(M(0, .05, 0, 0, i * .9)).multiply(M(0, .05, .3, .9)), 0x4b8f3a, .04); },
  tulip(B) { const c = [0xe83a4a, 0xffc52e, 0xff86b4, 0xffffff][rnd() * 4 | 0]; put('leaf', cyl(.014, .018, .5, 5), B.clone().multiply(M(0, .25, 0)), 0x5c9c3c); for (let i = 0; i < 3; i++) put('leaf', leafG(.11, .42, .7, 4), B.clone().multiply(M(0, 0, 0, 0, i * 2.1)).multiply(M(0, 0, 0, .2)), 0x4c9040); for (let i = 0; i < 6; i++) put('leaf', leafG(.15, .2, -.7, 3), B.clone().multiply(M(0, .49, 0, 0, i * 1.047)).multiply(M(0, 0, .02, .55)), c, .03); },
  sprout(B) { for (let i = 0; i < 4; i++) put('leaf', leafG(.1, .2, 1, 3), B.clone().multiply(M(0, 0, 0, 0, i * 1.57)).multiply(M(0, 0, 0, .35)), 0x86c64e, .03); } };
function crate(x, y, z, w, h, d, ry = 0, c = WOOD) { const B = M(x, y, z, 0, ry), n = 3; for (let i = 0; i < n; i++) { const Y = (i + .5) / n * h; for (const s of [-1, 1]) { put('wood', box(w, h / n - .03, .06), B.clone().multiply(M(0, Y, s * d / 2)), c, .04); put('wood', box(.06, h / n - .03, d), B.clone().multiply(M(s * w / 2, Y, 0)), c, .04); } } for (const a of [-1, 1]) for (const b of [-1, 1]) put('wood', box(.11, h + .05, .11), B.clone().multiply(M(a * w / 2, h / 2, b * d / 2)), DARK); put('wood', box(w, .06, d), B.clone().multiply(M(0, h * .55, 0)), DARK); return B; }
{
  const x = 6.4, z = 7.4; solids.push([x, z, 1.1, .8]); ao(x, z, 1.9, 1.5); const B = crate(x, 0, z, 1.9, .85, 1.25, 0, 0xb0703c);
  for (let i = 0; i < 5; i++) put('wood', box(1.95, .07, .25), B.clone().multiply(M(0, 1.15 + i * .18, -.62 - i * .09 + .05, -1.1)), 0xb0703c, .04);
  for (let i = 0; i < 9; i++) [veg.tomato, veg.cabbage, veg.pumpkin][i % 3](B.clone().multiply(M(-.65 + (i % 5) * .32, i % 3 ? .55 : .75, -.25 + (i / 5 | 0) * .45, 0, i)));
}
{ // 露店ふうの種の注文箱
  const x = -4.8, z = 8; solids.push([x, z, 1.7, 1]); ao(x, z, 2.7, 2);
  for (const a of [-1, 1]) for (const b of [-1, 1]) put('wood', box(.13, b > 0 ? 2.2 : 2.7, .13), M(x + a * 1.5, b > 0 ? 1.1 : 1.35, z + b * .8), PALE);
  for (let i = 0; i < 5; i++) put('wood', box(3.1, .17, .08), M(x, .17 + i * .18, z + .68), WOOD, .04); put('wood', box(3.3, .1, .8), M(x, .98, z + .4), PALE);
  for (let i = 0; i < 10; i++) { const X = x - 1.62 + i * .36, c = i % 2 ? 0xe6d8ba : 0x3e8f7c; put('cloth', new THREE.BoxGeometry(.36, .035, 2.15), M(X, 2.5, z + .1, .28), c); put('cloth', new THREE.CylinderGeometry(.18, .18, .035, 12, 1, false, 0, Math.PI).rotateX(Math.PI / 2), M(X, 2.2, z + 1.13, 0, 0, -Math.PI / 2), c); }
  const cs = [0xe8b04a, 0xb5522e, 0x6f9a3a, 0xd9cfa8]; for (let i = 0; i < 4; i++) { const X = x - 1.15 + i * .76; put('wood', cyl(.27, .2, .22, 14), M(X, 1.13, z + .42), 0xc99b64); put('soil', ball(.25, 12, 8), M(X, 1.2, z + .42, 0, 0, 0, 1, .4, 1), C(cs[i]).multiplyScalar(1.6)); }
  for (let i = 0; i < 3; i++) put('cloth', ball(.3, 12, 10), M(x - 1 + i * .55, .32, z + 1.25, 0, i, 0, 1, 1.15, .9), 0xd8c49a, .03);
  const X = -3.8, Z = 5; put('wood', box(.13, 1.1, .13), M(X, .55, Z), PALE); put('smoothM', box(.42, .36, .58, .1), M(X, 1.25, Z), 0xd33a2c); put('smoothM', box(.03, .26, .06), M(X + .24, 1.42, Z), 0xffd75a); solids.push([X, Z, .25, .3]); ao(X, Z, .8);
}

await step();
// ───────── 自宅（設定画どおり：十字の切妻屋根・丸い厚瓦・木組み・アーチの玄関・石の煙突・青い玉のポスト）
// 屋根と正面は lid、床・壁・家具は base に分け、中に入ると lid が持ち上がって部屋が見える。
const collect = (parent, fn) => { const keep = { ...bag }; for (const k in bag) delete bag[k]; fn(); for (const k in bag) { const m = new THREE.Mesh(mergeGeometries(bag[k]), MAT[k]); m.castShadow = !['pane', 'lamp', 'orb'].includes(k); m.receiveShadow = true; parent.add(m); delete bag[k]; } Object.assign(bag, keep); };
MAT.pane = patch(std({ roughness: .18 }), 'pane', { vars: 'varying vec2 vMapUv0;', v: 'vMapUv0=uv;', col: `float py=clamp(vMapUv0.y,0.,1.);diffuseColor.rgb*=mix(vec3(1.,.8,.42),vec3(.5,.52,.48),smoothstep(.05,.95,py+(texture2D(uN,vW.xy*.5).r-.5)*.5));`, end: 'outgoingLight+=diffuseColor.rgb*vec3(1.,.8,.5)*(.42+uLamp*2.1);' });
MAT.timber = patch(std({ roughness: .68 }), 'timber', { vars: 'varying vec2 vMapUv0;', v: 'vMapUv0=uv;', col: `vec4 wn=texture2D(uN,vMapUv0*vec2(.55,.05)),wf=texture2D(uN,vMapUv0*vec2(1.7,.07)); float wh=wn.g*.6+wf.b*.4; diffuseColor.rgb*=.78+wh*.42;`, nor: `normal=bump(-vViewPosition,normal,wh*.014);`, end: 'outgoingLight+=diffuseColor.rgb*vec3(.05,.03,.01);' });
MAT.block = patch(std({ roughness: .82 }), 'block', { col: `float sh=texture2D(uN,vW.xy*.25+vW.z*.2).g*.6+texture2D(uN,vW.zy*.7+vW.x*.5).b*.4; diffuseColor.rgb*=.8+sh*.4;`, nor: `normal=bump(-vViewPosition,normal,sh*.03);` });
MAT.wall = patch(std({ roughness: .95 }), 'wall', { col: `float sh=texture2D(uN,vW.xy*.2+vW.z*.17).r*.6+texture2D(uN,vW.xy*.7+vW.z).b*.4; diffuseColor.rgb*=.88+sh*.2;`, nor: `normal=bump(-vViewPosition,normal,sh*.022);`, end: 'outgoingLight+=diffuseColor.rgb*vec3(.13,.075,.03)*(1.-uLamp*.6);' });
MAT.shingle = patch(std({ roughness: .5, side: THREE.DoubleSide }), 'shingle', { vars: 'varying vec2 vMapUv0;', v: 'vMapUv0=uv;', col: `float gr=texture2D(uN,vMapUv0*vec2(1.5,.16)+vW.xz*.31).b*.6+texture2D(uN,vMapUv0*vec2(5.,.3)+vW.zx*.17).g*.4; diffuseColor.rgb*=.66+gr*.55;`, nor: `normal=bump(-vViewPosition,normal,gr*.018);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.85,.9,.97),snowUp(normal,viewMatrix[1].xyz,vW.xz));` });
MAT.orb = patch(std({ roughness: .08 }), 'orb', { end: 'float fo=pow(1.-max(dot(normalize(vViewPosition),normal),0.),1.5);outgoingLight=outgoingLight*.35+mix(vec3(.75,1.25,1.4),vec3(.03,.42,1.1),fo)*(1.1+uLamp*1.2);' });
const HX = 0, HZ = -14.3, FL = .62, HOUSE = { lid: new THREE.Group(), base: new THREE.Group(), door: new THREE.Group(), open: 0, swing: 0 };
scene.add(HOUSE.lid, HOUSE.base); HOUSE.lid.add(HOUSE.door);
{
  const TIM = 0xcc8442, TIM2 = 0xb87034, RED = 0xe0401f, WALL = 0xf7efe0, ROCK = 0x77767d, IRON = 0x3a3b42;
  const at = (x, y, z, ...r) => M(HX + x, y, HZ + z, ...r), zb = -2, zf = 1.6, wb = -2.2, wf = 2.5, bw = 3.1, ww = 1.75, mid = (zb + zf) / 2;
  // 足元と当たり判定（壁ごと。玄関だけ通れる）
  ao(HX, HZ, 5, 4.4, 1); pool(HX, HZ + 3.6, 6.5, .95);
  for (const s of [-1, 1]) solids.push([HX + s * bw, HZ + mid, .1, 1.8], [HX + s * 2.42, HZ + zf, .68, .1], [HX + s * ww, HZ + 2.05, .1, .45], [HX + s * 1.19, HZ + wf, .56, .1]);
  solids.push([HX, HZ + zb, bw, .1], [HX - 2.55, HZ + 3.25, .3, .3]);
  // 丸い厚瓦
  const sh = new THREE.Shape(), a = .3, l = .74; sh.moveTo(-a, 0); sh.lineTo(-a, -l + .27); sh.bezierCurveTo(-a, -l + .07, -a + .13, -l, 0, -l); sh.bezierCurveTo(a - .13, -l, a, -l + .07, a, -l + .27); sh.lineTo(a, 0); sh.closePath();
  const tg = new THREE.ExtrudeGeometry(sh, { depth: .06, bevelEnabled: true, bevelThickness: .035, bevelSize: .022, bevelSegments: 2, curveSegments: 5 }).toNonIndexed(); { const p = tg.attributes.position, c = []; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i); p.setZ(i, p.getZ(i) - x * x * .5); const k = .5 + .56 * smooth(-.2, -.52, y) + .16 * smooth(.14, .02, Math.min(a - Math.abs(x), l + y - (x / a) ** 2 * .2)); c.push(k, k, k); } tg.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); tg.computeVertexNormals(); }
  const shingles = (B, len, half, rise) => { // B: 棟の中心。棟はローカルx
    const sl = Math.hypot(half, rise), an = Math.atan2(rise, half), tw = .635, n = Math.round(len / tw), m = Math.round(sl / .5);
    for (const s of [0, Math.PI]) { const S = B.clone().multiply(M(0, 0, 0, 0, s)).multiply(M(0, 0, 0, an));
      put('timber', box(len - .08, .12, sl - .06), S.clone().multiply(M(0, -.13, sl / 2)), TIM2);
      for (let j = m; j-- > 0;) { const odd = j % 2; for (let i = 0; i < n + odd; i++) { const edge = odd && (i === 0 || i === n), x = edge ? (i ? len / 2 - len / n / 4 : -len / 2 + len / n / 4) : (i + .5 - odd * .5) * len / n - len / 2; put('shingle', tg, S.clone().multiply(M(x, -.03 + rr(0, .018), j / m * sl - .05, -Math.PI / 2 + .19, 0, rr(-.025, .025), (edge ? .5 : 1) * len / n / tw, 1, 1)), RED, .016); } }
      for (const e of [-1, 1]) put('timber', box(.2, .3, sl + .12, .05), S.clone().multiply(M(e * (len / 2 - .04), -.07, sl / 2)), TIM, .02); }
    const k = Math.round(len / .62); for (let i = 0; i < k; i++) { const g = new THREE.CapsuleGeometry(.165, len / k - .2, 6, 14); put('shingle', g, B.clone().multiply(M((i + .5) / k * len - len / 2, .03, 0, 0, 0, Math.PI / 2)), RED, .03); }
  };
  const beam = (B, x1, y1, x2, y2, w, d = .16, z = 0, c = TIM) => put('timber', box(w, Math.hypot(x2 - x1, y2 - y1), d, .035), B.clone().multiply(M((x1 + x2) / 2, (y1 + y2) / 2, z, 0, 0, -Math.atan2(x2 - x1, y2 - y1))), c, .02);
  const win = (B, x, y, w, h, n = 2, inner = true) => { const Q = B.clone().multiply(M(x, y, 0)); // まぐさと窓台の厚い窓
    for (const [z, r] of inner ? [[.09, 0], [-.11, Math.PI]] : [[.09, 0]]) put('pane', new THREE.PlaneGeometry(w, h), Q.clone().multiply(M(0, 0, z, 0, r)));
    for (const s of [-1, 1]) put('timber', box(.13, h + .1, .34, .03), Q.clone().multiply(M(s * (w / 2 + .05), 0, 0)), TIM, .02); put('timber', box(w + .34, .17, .4, .04), Q.clone().multiply(M(0, h / 2 + .07, 0)), TIM2); put('timber', box(w + .42, .17, .5, .04), Q.clone().multiply(M(0, -h / 2 - .07, .03)), TIM2);
    for (let i = 1; i < n; i++) put('timber', box(.065, h, .27, .015), Q.clone().multiply(M(-w / 2 + i / n * w, 0, 0)), TIM); put('timber', box(w, .065, .27, .015), Q.clone().multiply(M(0, .02, 0)), TIM); };
  const bricks = (B, list) => list.forEach(([x, y]) => { for (let i = 0; i < 3; i++) put('wall', box(rr(.26, .36), .15, .03, .02), B.clone().multiply(M(x + (i % 2) * .2 + (i > 1 ? .3 : 0), y + (i >> 1) * .17, .085)), 0xe6d6bc, .02); });
  const slab = (B, x0, x1, y0, y1, t = .15) => put('wall', new THREE.BoxGeometry(x1 - x0, y1 - y0, t), B.clone().multiply(M((x0 + x1) / 2, (y0 + y1) / 2, 0)), WALL);
  const gable = (B, half, y0, y1, top) => { const s = new THREE.Shape(); s.moveTo(-half, y0); s.lineTo(half, y0); s.lineTo(half, y1); s.lineTo(0, top); s.lineTo(-half, y1); s.closePath(); put('wall', new THREE.ExtrudeGeometry(s, { depth: .15, bevelEnabled: false }), B.clone().multiply(M(0, 0, -.075)), WALL); };
  const vee = (B, y0, half, slope, top) => { beam(B, 0, y0, 0, top - .15, .22, .2, .05); for (const s of [-1, 1]) { const y = y0 + (top - y0) * .47; beam(B, s * .08, y0 + .12, s * (top - y) / slope, y, .17, .16, .05); } };
  const F = at(0, 0, wf), K = at(0, 0, wb, 0, Math.PI), FL_ = at(0, 0, zf), R = at(bw, 0, mid, 0, Math.PI / 2), L = at(-bw, 0, mid, 0, -Math.PI / 2);

  collect(HOUSE.base, () => {
    // 石の土台・階段・床
    const ring = [[-bw, zf, -ww, zf], [-ww, zf, -ww, wf], [-ww, wf, ww, wf], [ww, wf, ww, zf], [ww, zf, bw, zf], [bw, zf, bw, zb], [bw, zb, ww, zb], [ww, wb, -ww, wb], [-ww, zb, -bw, zb], [-bw, zb, -bw, zf]];
    for (const [x0, z0, x1, z1] of ring) { const d = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(d / .62)), r = Math.atan2(x1 - x0, z1 - z0) + Math.PI / 2; for (let j = 0; j < 2; j++) for (let i = -(j % 2); i < n; i++) { const t = clamp((i + .5 + (j % 2) * .5) / n, .12 / d, 1 - .12 / d); put('block', box(d / n * .97, .31, .42, .05), at(lerp(x0, x1, t), .15 + j * .3, lerp(z0, z1, t), 0, r), ROCK, .045); } }
    for (const [w, y, z] of [[2.5, .1, .98], [2.2, .3, .68], [1.9, .5, .38]]) for (let i = 0; i < 3; i++) put('block', box(w / 3 - .015, .2, .46, .045), at((i - 1) * w / 3, y, wf + z), 0x85848b, .03);
    for (let i = 0; i < 20; i++) put('timber', box(.305, .08, 3.55, .012), at(-2.95 + i * .31, FL - .05, mid), 0xb9793f, .05); for (let i = 0; i < 11; i++) put('timber', box(.305, .08, .95, .012), at(-1.55 + i * .31, FL - .05, 2.03), 0xb9793f, .05);
    // 奥と左右の壁
    slab(at(0, 0, zb), -bw, bw, .6, 3.35); for (const B of [R, L]) { slab(B, -1.8, 1.8, .6, 3.35); beam(B, -1.8, .74, 1.8, .74, .2, .24, .03); beam(B, -1.85, 3.05, 1.85, 3.05, .28, .3, .03); beam(B, -1.75, .6, -1.75, 3.1, .28, .3, .02); beam(B, 1.75, .6, 1.75, 3.1, .28, .3, .02); bricks(B, [[-1.3, 1.1], [1, 2.5]]); }
    for (const B of [R, L]) { win(B, 0, 1.95, .82, .9); for (const s of [-1, 1]) beam(B, s * .72, .7, s * .72, 3, .14, .2, .03); }
    for (const s of [-1, 1]) { const B = at(0, 0, zb, 0, Math.PI); beam(B, s * ww, .74, s * bw, .74, .2, .22, .04); beam(B, s * ww, 3.05, s * bw, 3.05, .26, .26, .04); slab(K, s > 0 ? ww - .02 : -ww, s > 0 ? ww : -ww + .02, .6, 3.3, .3); win(K, s * .82, 1.85, .66, .85); beam(K, s * ww, .6, s * ww, 3.1, .28, .36, 0); }
    slab(K, -ww, ww, .6, 3.3); beam(K, -ww, .74, ww, .74, .2, .22, .04); beam(K, -ww - .1, 3.1, ww + .1, 3.1, .32, .34, .04); bricks(K, [[-.2, .98], [1.2, 2.6]]);
    for (const s of [-1, 1]) { slab(FL_, s > 0 ? ww : -bw, s > 0 ? bw : -ww, .6, 1.2, .13); slab(at(s * ww, 0, 2.05, 0, Math.PI / 2), -.45, .45, .6, 1.2, .13); slab(F, s > 0 ? .84 : -ww, s > 0 ? ww : -.84, .6, 1.2, .13); } // 正面の腰壁
    for (const s of [-1, 1]) win(at(0, 0, zb), s * .82, 1.95, .66, .85, 2, false);
    // 家具：本棚、小さな棚、机、まるいテーブル、敷物
    const book = [0x8c3b3b, 0x3f6a8a, 0x4d7a4a, 0xc79a3c, 0x6b4a86, 0xd8cbb0];
    const sx = -2.72; solids.push([HX + sx, HZ - .55, .2, .55]); put('timber', box(.42, 1.75, .07), at(sx, FL + .87, -1.1), WOOD); put('timber', box(.42, 1.75, .07), at(sx, FL + .87, 0), WOOD); put('timber', box(.05, 1.75, 1.1), at(sx - .19, FL + .87, -.55), DARK); for (let j = 0; j < 4; j++) { put('timber', box(.44, .06, 1.14), at(sx, FL + .05 + j * .55, -.55), WOOD); if (j < 3) for (let i = 0; i < 9; i++) if (rnd() < .86) put('smoothM', box(.26, rr(.3, .42), .08, .012), at(sx + .02, FL + .28 + j * .55, -1 + i * .108, 0, 0, 0), book[rnd() * 6 | 0], .04); } put('tile', cyl(.1, .075, .16, 12), at(sx, FL + 1.8, -.3), 0xb8633c); for (let i = 0; i < 9; i++) put('leaf', leafG(.1, .32, 1.3, 3), at(sx, FL + 1.86, -.3, 0, i * .7).multiply(M(0, 0, 0, .3)), 0x4f9440, .05);
    solids.push([HX - 1.55, HZ - 1.62, .4, .25]); put('timber', box(.85, .75, .5), at(-1.55, FL + .38, -1.6), 0xb87b42); for (let j = 0; j < 2; j++) { put('timber', box(.74, .3, .05), at(-1.55, FL + .2 + j * .36, -1.34), TIM); put('metal', ball(.03, 8, 6), at(-1.55, FL + .2 + j * .36, -1.3), 0xc9a44a); } for (let i = 0; i < 3; i++) put('gloss', cyl(.05, .07, .18 + i * .05, 10), at(-1.78 + i * .22, FL + .85 + i * .025, -1.62), [0x5fb8d8, 0xb06ad0, 0x7fc06a][i]);
    solids.push([HX + .75, HZ - 1.55, .9, .35]); put('timber', box(1.9, .09, .72), at(.75, FL + .78, -1.5), 0xb87b42); for (const s of [-1, 1]) put('timber', box(.5, .72, .6), at(.75 + s * .66, FL + .38, -1.52), WOOD); for (const s of [-1, 1]) for (let j = 0; j < 2; j++) put('timber', box(.42, .28, .04), at(.75 + s * .66, FL + .22 + j * .33, -1.2), TIM);
    put('cloth', box(.42, .015, .3, .004), at(.65, FL + .84, -1.4, 0, .15), 0xf3e8cf); put('cloth', box(.36, .015, .26, .004), at(1, FL + .85, -1.45, 0, -.3), 0xfaf2e0); for (let i = 0; i < 3; i++) put('smoothM', box(.34, .07, .25, .012), at(.15, FL + .86 + i * .07, -1.6, 0, .2 * i), book[i]); put('metal', cyl(.1, .12, .04), at(1.5, FL + .84, -1.6), 0xb58a3c); put('metal', cyl(.018, .018, .3, 6), at(1.5, FL + .98, -1.6), 0xb58a3c); put('lamp', ball(.11, 14, 10), at(1.5, FL + 1.18, -1.6));
    put('timber', box(.44, .07, .42), at(.75, FL + .46, -.82), WOOD); for (const s of [-1, 1]) for (const t of [-1, 1]) put('timber', box(.06, .46, .06), at(.75 + s * .17, FL + .23, -.82 + t * .16), DARK); put('timber', box(.44, .5, .06), at(.75, FL + .75, -.62), WOOD);
    solids.push([HX + 1.55, HZ + .45, .5, .35]); put('timber', box(1.15, .08, .8, .04), at(1.55, FL + .62, .45), PALE); for (const s of [-1, 1]) for (const t of [-1, 1]) put('timber', box(.09, .6, .09), at(1.55 + s * .45, FL + .3, .45 + t * .28), WOOD); put('gloss', cyl(.07, .055, .12, 14), at(1.3, FL + .72, .5), 0xf4efe4); put('gloss', ball(.13, 14, 10), at(1.75, FL + .76, .38), 0x4f86a8); put('gloss', cyl(.025, .035, .14, 8), at(1.89, FL + .8, .38, 0, 0, -.9), 0x4f86a8); put('tile', cyl(.2, .14, .08, 16), at(1.5, FL + .7, .68), 0xc98a5a); for (let i = 0; i < 4; i++) put('gloss', ball(.065, 10, 8), at(1.44 + (i % 2) * .12, FL + .77, .63 + (i >> 1) * .1), [0xd8352a, 0xe8b13a][i % 2]);
    put('cloth', box(2.2, .02, 1.55, .006), at(-.5, FL, .35), 0x6d5c80); put('cloth', box(2.02, .02, 1.37, .006), at(-.5, FL + .006, .35), 0xcdb98e); put('cloth', box(1.9, .02, 1.25, .006), at(-.5, FL + .012, .35), 0x6d5c80); for (let i = 0; i < 8; i++) { const q = i / 8 * 6.283; put('cloth', box(.16, .02, .16, .005), at(-.5 + Math.cos(q) * .6, FL + .018, .35 + Math.sin(q) * .4, 0, q), 0xcdb98e); } put('cloth', new THREE.CylinderGeometry(.2, .2, .02, 20), at(-.5, FL + .02, .35), 0xd8c79e);
    put('smoothM', box(.6, .42, .04, .01), at(2.35, 2.2, zb + .12), 0xb58a3c); put('leaf', new THREE.PlaneGeometry(.5, .32), at(2.35, 2.2, zb + .15), 0x86b7c9);
    // ポスト（青い光の玉つき）
    const P0 = at(-2.55, 0, 3.25, 0, .25), pp = (...q) => P0.clone().multiply(M(...q)); ao(HX - 2.55, HZ + 3.25, .8); put('timber', box(.16, 1.15, .16), pp(0, .55, 0), TIM2); put('timber', box(.16, .3, .16), pp(.05, 1.6, -.12), TIM2); put('timber', box(.74, .42, .48, .04), pp(0, 1.17, 0), 0xcf9250); put('timber', box(.82, .09, .34, .03), pp(0, 1.45, .13, .5), 0xdda25f); put('timber', box(.82, .09, .34, .03), pp(0, 1.45, -.13, -.5), 0xdda25f); put('metal', box(.5, .07, .02, .008), pp(0, 1.24, .245), 0x2b2521); for (const s of [-1, 1]) for (const t of [-1, 1]) put('metal', ball(.022, 6, 5), pp(s * .31, 1.17 + t * .15, .245), 0x8a6a3a); put('metal', cyl(.035, .05, .3, 8), pp(-.3, 1.55, 0), 0x3f88b8); put('orb', ball(.23, 24, 18), pp(-.3, 1.86, 0));
    for (let i = 0; i < 46; i++) { const q = rr(-.5, 3.64), r = rr(1, 1.18), X = Math.cos(q) * 4.1 * r, Z = Math.sin(q) * 3.5 * r + .2; if (Math.abs(X) < 1.5 && Z > 2 || Z > 3.55) continue; flower(at(X, height(HX + X, HZ + Z), Z, rr(-.2, .2), rr(0, 6), 0, rr(.9, 1.3)), i % 7 ? 0xffffff : 0xffe27a); }
  });

  collect(HOUSE.lid, () => {
    const mB = at(0, 6.02, mid), wB = at(0, 6.86, .2, 0, Math.PI / 2);
    shingles(mB, 7.3, 2.35, 2.95); shingles(wB, 5.45, 2.3, 3.72);
    // 三角の壁と木組み
    gable(F, ww, 3.1, 3.85, 6.6); gable(K, ww, 3.2, 3.85, 6.6); for (const B of [R, L]) { gable(B, 1.8, 3.2, 3.55, 5.75); beam(B, -1.75, 3.36, 1.75, 3.36, .2, .2, .05); beam(B, 0, 3.4, 0, 5.55, .2, .2, .05); }
    beam(K, 0, 3.25, 0, 6.4, .2, .2, .05); win(F, 0, 4.15, .86, .78, 2, false); beam(F, 0, 4.7, 0, 6.4, .2, .2, .05); for (const s of [-1, 1]) { beam(F, s * .06, 4.72, s * .62, 5.45, .15, .16, .05); beam(F, s * .78, 3.25, s * .78, 4.9, .13, .15, .04); }
    beam(F, -ww - .2, 3.2, ww + .2, 3.2, .34, .42, .06, TIM2); beam(F, -.78, 3.52, .78, 3.52, .16, .44, .06, TIM2);
    // 正面の壁・柱・窓
    for (const s of [-1, 1]) {
      slab(F, s > 0 ? .62 : -ww, s > 0 ? ww : -.62, .6, 3.2); beam(F, s * (ww - .02), .6, s * (ww - .02), 3.15, .3, .34, 0); beam(F, s * .88, .74, s * ww, .74, .2, .24, .03);
      slab(at(s * ww, 0, 2.05, 0, Math.PI / 2), -.45, .45, .6, 3.9); beam(at(s * ww, 0, 2.05, 0, s * Math.PI / 2), -.45, 3.05, .45, 3.05, .26, .26, .03); beam(at(s * ww, 0, 2.05, 0, s * Math.PI / 2), -.45, .74, .45, .74, .2, .24, .03);
      slab(FL_, s > 0 ? ww : -bw, s > 0 ? bw : -ww, .6, 3.5); beam(FL_, s * bw, .6, s * bw, 3.1, .3, .34, 0); beam(FL_, s * ww, .74, s * bw, .74, .2, .24, .03); beam(FL_, s * ww, 3.02, s * bw, 3.02, .28, .28, .03); win(FL_, s * 2.4, 1.98, .62, .82, 2, false); beam(FL_, s * ww, 1.32, s * bw, 1.32, .13, .18, .03);
      // ランタン
      const Q = F.clone().multiply(M(s * 1.24, 2.38, .3)), q = (...v) => Q.clone().multiply(M(...v)); put('metal', box(.1, .36, .05), q(0, .1, -.19), IRON); put('metal', box(.05, .05, .24), q(0, .27, -.09), IRON); put('metal', new THREE.ConeGeometry(.23, .2, 4), q(0, .24, 0, 0, Math.PI / 4), IRON); put('metal', cyl(.17, .24, .05, 4), q(0, .13, 0, 0, Math.PI / 4), IRON); put('metal', ball(.045, 8, 6), q(0, .36, 0), IRON); put('lamp', cyl(.17, .115, .4, 4), q(0, -.1, 0, 0, Math.PI / 4)); for (let i = 0; i < 4; i++) { const r = i * 1.5708 + .785; put('metal', box(.03, .42, .03), q(Math.cos(r) * .145, -.1, Math.sin(r) * .145, 0, -r).multiply(M(0, 0, 0, 0, 0, -.13)), IRON); } put('metal', cyl(.13, .09, .06, 4), q(0, -.32, 0, 0, Math.PI / 4), IRON); put('metal', ball(.035, 8, 6), q(0, -.37, 0), IRON);
    }
    bricks(F, [[-1.5, 1], [1.05, 1.5]]); bricks(FL_, [[-2.9, .98], [2.3, .95]]);
    // アーチの枠（壁の穴の上をふさぐ）
    const ar = (r, y0) => { const s = new THREE.Shape(); s.moveTo(-r, y0); s.lineTo(-r, 2); s.absarc(0, 2, r, Math.PI, 0, true); s.lineTo(r, y0); s.closePath(); return s; };
    const fr = ar(.9, FL - .02); fr.holes.push(new THREE.Path(ar(.62, FL + .005).getPoints(18).reverse())); const fg = new THREE.ExtrudeGeometry(fr, { depth: .3, bevelEnabled: true, bevelSize: .025, bevelThickness: .03, bevelSegments: 2, curveSegments: 18 }); put('timber', fg, F.clone().multiply(M(0, 0, -.1)), TIM, 0);
    const top = new THREE.Shape(); top.moveTo(-.64, 2); top.lineTo(-.64, 3.2); top.lineTo(.64, 3.2); top.lineTo(.64, 2); top.absarc(0, 2, .64, 0, Math.PI, false); put('wall', new THREE.ExtrudeGeometry(top, { depth: .15, bevelEnabled: false, curveSegments: 18 }), F.clone().multiply(M(0, 0, -.075)), WALL);
    // 石の煙突
    const cx = 2.05, cz = .55; for (let r = 0; r < 8; r++) for (let i = 0; i < 4; i++) { const q = i * 1.5708, o = r % 2 ? .1 : -.1; for (const s of [-1, 1]) put('block', box(s * o > 0 ? .5 : .3, .29, .24, .045), at(cx, 4.55 + r * .29, cz, 0, q).multiply(M(s * .2 + o * .5 - s * 0, 0, .3)), ROCK, .05); }
    for (let i = 0; i < 4; i++) for (const s of [-1, 1]) put('block', box(.52, .26, .3, .05), at(cx, 6.84, cz, 0, i * 1.5708).multiply(M(s * .24, 0, .37)), 0x86858c, .03); put('metal', box(.55, .04, .55), at(cx, 6.93, cz), 0x1d1c20);
  });

  // 玄関ドア（右側が蝶番で、手前へ開く）
  HOUSE.door.position.set(HX + .6, 0, HZ + wf);
  collect(HOUSE.door, () => {
    const D = M(-.6, 0, 0), dS = new THREE.Shape(); dS.moveTo(-.6, FL); dS.lineTo(-.6, 2); dS.absarc(0, 2, .6, Math.PI, 0, true); dS.lineTo(.6, FL); dS.closePath(); const d = (...q) => D.clone().multiply(M(...q)), RD = 0xe2492d;
    put('timber', new THREE.ExtrudeGeometry(dS, { depth: .1, bevelEnabled: true, bevelSize: .0, bevelThickness: .015, bevelSegments: 1, curveSegments: 18 }), d(0, 0, -.04), RD);
    const rim = new THREE.Shape(); rim.moveTo(-.6, FL); rim.lineTo(-.6, 2); rim.absarc(0, 2, .6, Math.PI, 0, true); rim.lineTo(.6, FL); rim.closePath(); const ih = new THREE.Path(); ih.moveTo(-.46, FL + .14); ih.lineTo(.46, FL + .14); ih.lineTo(.46, 2); ih.absarc(0, 2, .46, 0, Math.PI, false); ih.closePath(); rim.holes.push(ih); put('timber', new THREE.ExtrudeGeometry(rim, { depth: .05, bevelEnabled: true, bevelSize: .01, bevelThickness: .012, bevelSegments: 1, curveSegments: 18 }), d(0, 0, .07), 0xd63f26);
    for (let i = 0; i < 4; i++) put('timber', box(.215, .76, .05, .015), d(-.33 + i * .22, FL + .55, .085), 0xe5502f, .015); put('timber', box(.94, .1, .09, .02), d(0, FL + .99, .1), 0xd63f26);
    for (const z of [.085, -.06]) { const g = new THREE.Shape(); g.moveTo(-.3, 1.72); g.lineTo(.3, 1.72); g.lineTo(.3, 2.02); g.absarc(0, 2.02, .3, 0, Math.PI, false); g.closePath(); const q = new THREE.ShapeGeometry(g, 18), u = q.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) + .5, (u.getY(i) - 1.72) / .6); put('pane', q, d(0, 0, z, 0, z < 0 ? Math.PI : 0)); }
    put('timber', new THREE.TorusGeometry(.32, .04, 8, 24, Math.PI), d(0, 2.02, .1), 0xd63f26); put('timber', box(.72, .08, .1, .02), d(0, 1.7, .1), 0xd63f26); for (const s of [-1, 1]) put('timber', box(.08, .34, .08, .02), d(s * .32, 1.86, .1), 0xd63f26); put('timber', box(.05, .6, .05, .012), d(0, 2, .11), 0xd63f26); put('timber', box(.6, .05, .05, .012), d(0, 1.99, .11), 0xd63f26);
    put('metal', cyl(.1, .1, .03, 18), d(-.42, FL + .88, .14, Math.PI / 2), 0xb98a3a); put('metal', ball(.075, 16, 12), d(-.42, FL + .88, .2), 0xd9a848);
  });
}
const hx = (x, z) => Math.abs(x - HX) < 3.1 && z < HZ + 1.6 && z > HZ - 2 || Math.abs(x - HX) < 1.75 && z < HZ + 2.45 && z > HZ - 2;
const insideHouse = p => hx(p.x, p.z), houseBox = new THREE.Box3(V(HX - 3.4, 0, HZ - 2.5), V(HX + 3.4, 6.8, HZ + 2.7)), houseHit = r => HOUSE.open < .5 && r.intersectsBox(houseBox) ? [HX - .5, HZ + .4] : null;
const houseFloor = (x, z) => hx(x, z) ? FL : Math.abs(x - HX) < 1.2 && z >= HZ + 2.45 && z < HZ + 3.75 ? lerp(FL, 0, (z - HZ - 2.45) / 1.3) : -9;

await step();
// ───────── 柵・看板・街灯・桟橋
const fences = [];
function fence(x0, z0, x1, z1) { const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(L / 1.5)), a = Math.atan2(x1 - x0, z1 - z0); fences.push([x0, z0, x1, z1]);
  for (let i = 0; i <= n; i++) { const X = lerp(x0, x1, i / n), Z = lerp(z0, z1, i / n), y = height(X, Z); put('wood', box(.17, 1.05, .17, .04), M(X, y + .48, Z, rr(-.04, .04), rr(0, .3), rr(-.04, .04)), 0xcfae80, .05); ao(X, Z, .45, .45, .5);
    if (i < n) for (const Y of [.42, .8]) put('wood', box(.08, .13, L / n + .12, .03), M(X + Math.sin(a) * L / n / 2, y + Y + rr(-.02, .02), Z + Math.cos(a) * L / n / 2, rr(-.02, .02), a), 0xd8b98a, .05); } }
function pen(x0, z0, x1, z1, gate) { // gate: 出入口の辺
  const g = 1.1, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2; const side = (a, b, c, d, k) => { if (k !== gate) return fence(a, b, c, d); const h = a === c; if (h) { fence(a, b, c, cz - g); fence(a, cz + g, c, d); } else { fence(a, b, cx - g, d); fence(cx + g, b, c, d); } };
  side(x0, z0, x1, z0, 'n'); side(x0, z1, x1, z1, 's'); side(x0, z0, x0, z1, 'w'); side(x1, z0, x1, z1, 'e');
}
pen(-7.2, -8.6, 7.2, 2.2, 's'); pen(-20.9, -8.3, -11.1, -2.5, 'e'); pen(-20.9, 1.6, -11.1, 7.6, 'e'); pen(17.3, -10, 23.9, 0, 'w'); pen(10.2, -9, 15.8, -1, 'w');
fence(-10.5, 13.5, -2.2, 13.5); fence(2.2, 13.5, 10.5, 13.5);
function sign(x, z, text, ry = .5) { ao(x, z, .8); solids.push([x, z, .2, .2]); const y = height(x, z); put('wood', box(.14, 1.5, .14), M(x, y + .7, z), DARK); put('wood', box(1.9, .62, .1), M(x, y + 1.35, z, 0, ry), PALE);
  const t = canvasTex(384, 120, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = '#4a2c16'; g.font = '700 50px "Zen Maru Gothic","Hiragino Maru Gothic ProN",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2, w - 20); });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1.8, .56), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: .9 })); m.position.set(x + Math.sin(ry) * .06, y + 1.35, z + Math.cos(ry) * .06); m.rotation.y = ry; scene.add(m); }
sign(-14, -4, '牛小屋 予定地'); sign(-14, 6.3, '羊小屋 予定地'); sign(19.5, -1.6, '鶏小屋 予定地');
for (const [x, z] of LAMPS) {
  solids.push([x, z, .2, .2]); ao(x, z, .8); pool(x, z, 5.5, .9);
  put('stone', box(.42, .26, .42, .08), M(x, .1, z), 0x9c9385); put('wood', box(.15, 1.9, .15), M(x, 1.05, z), DARK); put('wood', box(.4, .07, .4), M(x, 2.02, z), DARK);
  put('lamp', box(.25, .32, .25, .05), M(x, 2.22, z)); for (const a of [-1, 1]) for (const b of [-1, 1]) put('wood', box(.045, .36, .045), M(x + a * .15, 2.22, z + b * .15), DARK);
  put('tile', new THREE.ConeGeometry(.42, .3, 4), M(x, 2.54, z, 0, Math.PI / 4), 0x8a4a30);
}
for (let i = 0; i < 22; i++) put('wood', box(2.5, .11, .36), M(rr(-.05, .05), .02, 21.8 + i * .4, 0, rr(-.02, .02)), 0xb58a5c, .06);
for (let i = 0; i < 4; i++) for (const s of [-1, 1]) { put('wood', cyl(.13, .15, 3.4, 9), M(s * 1.25, -.95, 22.6 + i * 2.5), DARK, .03); }
{ // 小舟
  const g = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2); put('cloth', g, M(3, SEA + .42, 27.6, 0, .2, 0, .72, .62, 1.75), 0xb5523a); put('wood', new THREE.TorusGeometry(1, .07, 6, 32).rotateX(Math.PI / 2), M(3, SEA + .42, 27.6, 0, .2, 0, .72, .7, 1.75), 0x2f7f8c); put('wood', cyl(1, 1, .05, 28), M(3, SEA + .14, 27.6, 0, .2, 0, .69, 1, 1.68), PALE); for (const t of [-.6, .5]) put('wood', box(1.2, .07, .34), M(3 + Math.sin(.2) * t, SEA + .3, 27.6 + t, 0, .2), PALE);
}

// ───────── 畑と水田
// 区画の土と作物は、あとで farm3d.js の状態に合わせて作る
put('pond', new THREE.PlaneGeometry(4.5, 7.1).rotateX(-Math.PI / 2), M(13, .1, -5));
for (const s of [-1, 1]) { put('soil', box(5, .34, .42, .15), M(13, .08, -5 + s * 3.65), 0x7d5233); put('soil', box(.42, .34, 7.6, .15), M(13 + s * 2.35, .08, -5), 0x7d5233); }
for (let j = 0; j < 11; j++) for (let i = 0; i < 7; i++) for (let k = 0; k < 7; k++) put('leaf', leafG(.05, rr(.42, .68), rr(.3, .9), 3), M(11.1 + i * .63 + rr(-.04, .04), .05, -8.1 + j * .62 + rr(-.04, .04), 0, k * .9 + rr(0, .5)).multiply(M(0, 0, 0, .1)), 0x79bb45, .05);

await step();
// ───────── 木と茂み（葉の板を球状に集め、球の法線で丸く光らせる）
const leafy = []; let grassMesh;
function crown(blobs, per) {
  const P = [], Nn = [], UV = [], K = [];
  for (const [bx, by, bz, br] of blobs) for (let i = 0; i < per; i++) {
    const y = 1 - 2 * (i + .5) / per, a = i * 2.39996, q = Math.sqrt(1 - y * y), n = V(Math.cos(a) * q, y, Math.sin(a) * q), r = br * rr(.78, 1), c = V(bx, by, bz).addScaledVector(n, r), s = br * rr(.5, .68);
    const f = n.clone().add(V(rr(-.9, .9), rr(-.4, .9), rr(-.9, .9))).normalize(), u = V(0, 1, 0).cross(f).normalize(), w = f.clone().cross(u), t = rr(0, 6.28), U1 = u.clone().multiplyScalar(Math.cos(t)).addScaledVector(w, Math.sin(t)), W1 = u.clone().multiplyScalar(-Math.sin(t)).addScaledVector(w, Math.cos(t));
    const col = clamp(.62 + .38 * n.y + (c.y - by) * .06, .35, 1.1), nn = n.clone().add(V(0, .35, 0)).normalize();
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { const p = c.clone().addScaledVector(U1, x * s).addScaledVector(W1, z * s); P.push(p.x, p.y, p.z); Nn.push(nn.x, nn.y, nn.z); UV.push(x * .5 + .5, z * .5 + .5); K.push(col, col, col); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(K, 3)); return g;
}
const leafMat = patch(std({ map: leaves, alphaTest: .4, side: THREE.DoubleSide, roughness: .8 }), 'tree', { v: `float tw=uWind*(.025+.03*max(transformed.y,0.)); vW+=vec3(sin(uT*1.1+vW.z*.35+vW.y*.5),sin(uT*2.3+vW.x*2.)*.3,cos(uT*.9+vW.x*.4))*tw;`, vEnd: '1', nor: 'normal=normalize(vNormal);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.8,.87,.95),snowUp(normal,viewMatrix[1].xyz,vW.xz)*.85);', end: BACK });
function grove(geo, mat, list, tint) { const m = new THREE.InstancedMesh(geo, mat, list.length); list.forEach((t, i) => { m.setMatrixAt(i, t.m); if (tint) m.setColorAt(i, t.c); }); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; scene.add(m); return m; }
const crownA = crown([[0, 3.5, 0, 1.25], [1.05, 3, .3, .95], [-.95, 3.05, .45, 1], [.2, 2.9, -1, 1], [.15, 2.75, 1.05, .85], [-.3, 4.3, -.1, .8]], low ? 24 : 46);
const crownB = crown([[0, .55, 0, .75], [.65, .4, .2, .55], [-.55, .42, -.25, .6]], low ? 14 : 26);
const trunk = (() => { const g = [], cv = new THREE.CatmullRomCurve3([V(0, -.3, 0), V(.06, .8, 0), V(-.05, 1.8, .05), V(.05, 3, 0)]), t = new THREE.TubeGeometry(cv, 8, .2, 9), p = t.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i), c = cv.getPoint(clamp((y + .3) / 3.3)), k = 1.25 - y * .25 + Math.exp(-(y + .1) * 5) * .8; p.setX(i, c.x + (p.getX(i) - c.x) * k); p.setZ(i, c.z + (p.getZ(i) - c.z) * k); } t.computeVertexNormals(); g.push(t);
  for (const [a, y] of [[.3, 1.7], [2.4, 1.9], [4.3, 1.6]]) g.push(cyl(.05, .09, 1.5, 7).translate(0, .75, 0).applyMatrix4(M(0, y, 0, 0, a).multiply(M(0, 0, 0, .75)))); const m = mergeGeometries(g); m.setAttribute('color', new THREE.Float32BufferAttribute(new Array(m.attributes.position.count * 3).fill(1), 3)); return m; })();
{
  const trees = [], bushes = []; const near = (x, z, k) => PATHS.some(([a, b, c, d]) => x > Math.min(a, c) - k && x < Math.max(a, c) + k && z > Math.min(b, d) - k && z < Math.max(b, d) + k) || PLACES.some(p => p[0] !== '桟橋' && Math.hypot(x - p[1], z - p[2]) < p[3] + k * .6) || fences.some(([a, b, c, d]) => x > Math.min(a, c) - 1.3 && x < Math.max(a, c) + 1.3 && z > Math.min(b, d) - 1.3 && z < Math.max(b, d) + 1.3);
  const tree = (x, z, s, c) => { if (trees.some(t => Math.hypot(t.x - x, t.z - z) < 2.5)) return; trees.push({ x, z, m: M(x, height(x, z), z, 0, rr(0, 6), 0, s, s * rr(.9, 1.15), s), c }); ao(x, z, 2.1 * s, 2.1 * s, .75); solids.push([x, z, .4, .4]); };
  tree(-6.9, -13.4, 1.05, 'p'); tree(7.3, -13.8, 1.05, 'p'); tree(-7.4, 7, .72, 'p'); tree(13.5, 11.5, .9, 'p');
  for (let i = 0; i < 2600 && trees.length < 58; i++) { const x = rr(-32, 32), z = rr(-26, 26), r = shore(x, z); if (r > .87 || r < .5 || near(x, z, 2.4)) continue; if (z > 7 && x > -12 && x < 25) continue; tree(x, z, rr(.8, 1.3), 'g'); }
  for (let i = 0; i < 2600 && bushes.length < 90; i++) { const x = rr(-32, 32), z = rr(-26, 26), r = shore(x, z); if (r > .91 || near(x, z, 1.9)) continue; const s = rr(.55, 1.25); bushes.push({ m: M(x, height(x, z) - .05, z, 0, rr(0, 6), 0, s), c: rnd() < .12 ? 'p' : 'g' }); ao(x, z, 1.5 * s, 1.5 * s, .7); }
  for (const [x, z] of [[-4.5, -12.2], [4.6, -12.4], [-4.3, -17], [4.4, -17.2]]) { bushes.push({ m: M(x, 0, z, 0, rr(0, 6), 0, .7), c: 'g' }); ao(x, z, 1.2); }
  leafy.push([grove(crownA, leafMat, trees), trees], [grove(crownB, leafMat, bushes), bushes]); grove(trunk, patch(std({ color: 0x6b4a31, roughness: .95 }), 'bark', { col: `float bh=texture2D(uN,vec2((vW.x+vW.z)*1.3,vW.y*.22)).b;diffuseColor.rgb*=.5+bh;`, nor: 'normal=bump(-vViewPosition,normal,bh*.12);' }), trees);
}
// 岩
for (let i = 0; i < 46; i++) { const a = rr(0, 6.28), k = rr(.93, 1.04), x = CX + Math.cos(a) * 32 * k, z = CZ + Math.sin(a) * 25.5 * k; if (Math.abs(x) < 4 && z > 18) continue; const g = new THREE.IcosahedronGeometry(rr(.3, 1), 2), p = g.attributes.position, o = rnd() * 9; for (let j = 0; j < p.count; j++) { const v = V().fromBufferAttribute(p, j); v.multiplyScalar(1 + .18 * Math.sin(v.x * 4 + o) * Math.cos(v.z * 5 + o) + .1 * Math.sin(v.y * 7)); p.setXYZ(j, v.x, v.y * .75, v.z); } g.computeVertexNormals(); put('stone', g, M(x, height(x, z) + .1, z, 0, a * 3), 0x8f8a80, .05); }

await step();
// ───────── 草と野の花
const md = mg.getImageData(0, 0, N, N).data, maskAt = (x, z) => { const i = ((mz(z) | 0) * N + (mx(x) | 0)) * 4; return [md[i] / 255, md[i + 1] / 255]; };
const covered = (x, z) => hx(x, z) || (Math.abs(x) < 1.4 && z > -12 && z < -10.5); // 家の中と階段には草を生やさない
const inSolid = (x, z, k = 0) => solids.some(s => Math.abs(x - s[0]) < s[2] + k && Math.abs(z - s[1]) < s[3] + k);
{
  const P = [], K = [], Nn = []; for (let b = 0; b < 6; b++) { const a = b * 1.05 + rr(-.3, .3), h = rr(.2, .42), w = .035, r = rr(.02, .14), lx = Math.cos(a) * rr(.05, .17), lz = Math.sin(a) * rr(.05, .17), X = Math.cos(a) * r, Z = Math.sin(a) * r, px = -Math.sin(a) * w, pz = Math.cos(a) * w; const v = [[X - px, 0, Z - pz, .35], [X + px, 0, Z + pz, .35], [X + lx * .35 - px * .75, h * .55, Z + lz * .35 - pz * .75, .8], [X + lx * .35 + px * .75, h * .55, Z + lz * .35 + pz * .75, .8], [X + lx, h, Z + lz, 1.35]]; for (const i of [0, 1, 2, 2, 1, 3, 2, 3, 4]) { P.push(v[i][0], v[i][1], v[i][2]); K.push(v[i][3], v[i][3], v[i][3]); Nn.push(0, 1, 0); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(K, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
  const m = patch(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), 'grass', {
    v: `float gy=transformed.y; vec2 gp=vW.xz; float gw=texture2D(uN,gp*.02-uT*.03).r-.45; vW.xz+=(vec2(.55,.3)*gw+vec2(sin(uT*2.6+gp.x*1.7+gp.y),cos(uT*2.1+gp.y*1.9))*.05)*gy*uWind*1.4; vec2 hd=gp-uHero.xz; float hp=exp(-dot(hd,hd)*3.); vW.xz+=normalize(hd+.001)*hp*gy*.9; vW.y-=hp*gy*.5;`, vEnd: '1',
    col: `diffuseColor.rgb*=grassC(vW.xz)*1.35*(1.-.45*texture2D(uMask,isl(vW.xz)).b);`, nor: 'normal=normalize(vNormal);', end: `outgoingLight+=diffuseColor.rgb*lampC(vW.xz);` + BACK });
  const n = low ? 5000 : coarse ? 20000 : 32000, L = []; for (let i = 0; i < n * 4 && L.length < n; i++) { const x = rr(-33, 33), z = rr(-27, 27), h = height(x, z); if (h < -.16) continue; const k = maskAt(x, z); if (k[0] > .3 || k[1] > .2 || inSolid(x, z) || covered(x, z) || (Math.abs(x) < 1.5 && z > 21.4) || (Math.abs(x - 14.2) < 3.3 && Math.abs(z - 5.2) < 2.1)) continue; const s = rr(.65, 1.3) * (k[0] > .05 ? .7 : 1) * (Math.abs(x) < 7.2 && z > -8.6 && z < 2.2 ? .45 : 1); L.push({ m: M(x, h - .02, z, 0, rr(0, 6), 0, s * 1.25, s, s * 1.25) }); }
  const q = grassMesh = grove(g, m, L); q.castShadow = false;
  for (let i = 0, c = 0; i < 6000 && c < 420; i++) { const x = rr(-30, 30), z = rr(-25, 25); if (height(x, z) < -.08 || noiseAt(x, z) < .56) continue; const k = maskAt(x, z); if (k[0] > .1 || k[1] > .1 || inSolid(x, z, .2) || covered(x, z)) continue; c++; flower(M(x, height(x, z), z, rr(-.2, .2), rr(0, 6), 0, rr(.8, 1.25)), [0xffffff, 0xffd84a, 0xf58fc0, 0x8f9bff, 0xff7d5a][(noiseAt(x * .4 + 9, z * .4) * 14 | 0) % 5]); }
}
function noiseAt(x, z) { const d = noise.image.data, n = noise.image.width, f = v => ((v * 4.5 | 0) % n + n) % n; return d[(f(z) * n + f(x)) * 4 + 1] / 255; }
maskT.needsUpdate = glowT.needsUpdate = true;
for (const k in bag) { const m = new THREE.Mesh(mergeGeometries(bag[k]), MAT[k]); m.castShadow = !['glass', 'pond', 'fire', 'lamp', 'glassWarm'].includes(k); m.receiveShadow = true; if (k === 'glass') m.renderOrder = 3; scene.add(m); bag[k].length = 0; }

// ───────── 主人公の足元の影
const blob = new THREE.Mesh(new THREE.CircleGeometry(.5, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, map: canvasTex(64, 64, (g) => { const r = g.createRadialGradient(32, 32, 4, 32, 32, 32); r.addColorStop(0, 'rgba(10,15,10,.65)'); r.addColorStop(1, 'rgba(10,15,10,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }) })); scene.add(blob);

// ───────── 粒（煙・火の粉・蛍・魔法・雨・花びら）
const PN = 900, pool_ = [], pP = new Float32Array(PN * 3), pC = new Float32Array(PN * 4), pS = new Float32Array(PN);
const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pP, 3)); pGeo.setAttribute('col', new THREE.BufferAttribute(pC, 4)); pGeo.setAttribute('size', new THREE.BufferAttribute(pS, 1));
const pMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: { px: { value: 800 } }, vertexShader: `attribute vec4 col;attribute float size;varying vec4 c;uniform float px;void main(){c=col;vec4 m=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*m;gl_PointSize=size*px/-m.z;}`, fragmentShader: `varying vec4 c;void main(){float d=length(gl_PointCoord-.5)*2.;float a=smoothstep(1.,.0,d);a*=a;gl_FragColor=vec4(c.rgb*a,c.a*a);}` });
const pts = new THREE.Points(pGeo, pMat); pts.frustumCulled = false; pts.renderOrder = 5; scene.add(pts);
// add: 1=光る粒, 0=ふつうの粒
const spawn = (p, v, life, size, color, o = {}) => { if (pool_.length < PN) pool_.push({ p, v, life, t: 0, size, c: C(color), add: 1, grow: 0, g: 0, a: 1, ...o }); };
function particles(dt) {
  for (let i = pool_.length; i--;) { const q = pool_[i]; q.t += dt; if (q.t > q.life || (q.floor && q.p.y < .05)) { pool_[i] = pool_[pool_.length - 1]; pool_.pop(); continue; } q.v.y -= q.g * dt; if (q.sway) q.v.x += Math.sin(q.t * 3 + q.size * 99) * q.sway * dt; q.p.addScaledVector(q.v, dt); }
  pool_.forEach((q, i) => { const k = q.t / q.life, a = Math.min(1, k * 6) * (1 - k) * q.a * (q.blink ? .5 + .5 * Math.sin(q.t * 4 + q.life * 50) : 1); q.p.toArray(pP, i * 3); pS[i] = q.size * (1 + q.grow * k); const L = q.add ? 1 : sunLevel; pC[i * 4] = q.c.r * a * L; pC[i * 4 + 1] = q.c.g * a * L; pC[i * 4 + 2] = q.c.b * a * L; pC[i * 4 + 3] = q.add ? 0 : a; });
  pGeo.setDrawRange(0, pool_.length); for (const k in pGeo.attributes) pGeo.attributes[k].needsUpdate = true;
}

// 蝶
const flies = []; { const wg = new THREE.CircleGeometry(.13, 10).translate(.12, 0, 0).rotateX(-Math.PI / 2); for (let i = 0; i < 9; i++) { const g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: [0xffffff, 0xffd95a, 0x8fc9ff][i % 3], side: THREE.DoubleSide, roughness: .8 }), a = new THREE.Mesh(wg, m), b = new THREE.Mesh(wg, m), h = new THREE.Group(); h.rotation.y = Math.PI; h.add(b); g.add(a, h); g.userData = { a, h, o: rnd() * 99, x: rr(-8, 9), z: rr(-8, 13) }; scene.add(g); flies.push(g); } }

await step();
// ───────── 光と時間帯
const sun = new THREE.DirectionalLight(0xffffff, 3); sun.castShadow = true; sun.shadow.mapSize.setScalar(low ? 1024 : coarse ? 2048 : 4096); Object.assign(sun.shadow.camera, { left: -36, right: 36, top: 32, bottom: -32, near: 10, far: 190 }); sun.shadow.bias = -.0004; sun.shadow.normalBias = .06; sun.shadow.radius = 2; sun.target.position.set(CX, 0, CZ); scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xffffff, 0x556633, .6); scene.add(hemi);
const pl = [[16.5, 1.1, 5.1, 0xff7a2a, 9], [0, 2.7, -10, 0xffb060, 10], [16, 1.8, -13.8, 0xa6c8ff, 9], [-.2, 2.7, -14.2, 0xffc07a, 9]].map(([x, y, z, c, d]) => { const l = new THREE.PointLight(c, 0, d, 1.6); l.position.set(x, y, z); if (!low) scene.add(l); return l; });
const T = [ // 朝・昼・夕・夜
  { el: 27, az: 84, sun: 0xffdcae, si: 4.2, sky: 0xcfe6ff, gr: 0x9a9a62, hi: 1.5, top: 0x2f86d8, mid: 0x86c6ee, hor: 0xfff4e2, cl: 0xfff8ec, sh: 0xf0dce2, deep: 0x0878a6, shal: 0x56dccb, fog: 0xfbeedd, lamp: 0, star: 0, lit: 1, exp: 1, env: .75 },
  { el: 50, az: 50, sun: 0xfff1d8, si: 4.4, sky: 0xe6f0f8, gr: 0x9aa566, hi: 1.5, top: 0x1670d2, mid: 0x5cb6f0, hor: 0xd8f3fc, cl: 0xffffff, sh: 0xbcd0e2, deep: 0x046ea8, shal: 0x42ded4, fog: 0xd8f0fa, lamp: 0, star: 0, lit: 1, exp: 1, env: .75 },
  { el: 13, az: -58, sun: 0xffa052, si: 4.4, sky: 0xe0b0d8, gr: 0xa07850, hi: 1.5, top: 0x4a5cb0, mid: 0xe595a4, hor: 0xffbe74, cl: 0xffd0a4, sh: 0xb07aa0, deep: 0x28568c, shal: 0x70b8b0, fog: 0xffbc88, lamp: .5, star: 0, lit: .9, exp: 1, env: .7 },
  { el: 42, az: 60, sun: 0x8fb4ff, si: 1.3, sky: 0x5a7ad0, gr: 0x26364e, hi: 1.1, top: 0x060d2e, mid: 0x152a68, hor: 0x35589a, cl: 0x506aa8, sh: 0x1c2c58, deep: 0x071c44, shal: 0x1a5a7c, fog: 0x2a4880, lamp: 1, star: 1, lit: .3, exp: 1.1, env: .8 }];
const COLS = ['sun', 'sky', 'gr', 'top', 'mid', 'hor', 'cl', 'sh', 'deep', 'shal', 'fog'], NUM = ['si', 'hi', 'lamp', 'star', 'lit', 'exp', 'env'];
const dirOf = t => { const e = t.el * Math.PI / 180, a = t.az * Math.PI / 180; return V(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)); };
const snap = t => { const o = { d: dirOf(t) }; COLS.forEach(k => o[k] = C(t[k])); NUM.forEach(k => o[k] = t[k]); return o; };
let cur, from, to, mix = 1, sunLevel = 1, envRT;
function light(o) {
  sun.position.copy(o.d).multiplyScalar(90).add(sun.target.position); sun.color.copy(o.sun); sun.intensity = o.si; hemi.color.copy(o.sky); hemi.groundColor.copy(o.gr); hemi.intensity = o.hi;
  skyU.top.value.copy(o.top); skyU.mid.value.copy(o.mid); skyU.hor.value.copy(o.hor); skyU.sunD.value.copy(o.d); skyU.sunC.value.copy(o.sun).multiplyScalar(o.lit); skyU.cloud.value.copy(o.cl); skyU.shade.value.copy(o.sh); skyU.star.value = o.star;
  for (const k of ['top', 'mid', 'hor', 'cloud', 'shade']) skyU[k].value.multiplyScalar(1.22);
  sea.material.uniforms.deep.value.copy(o.deep); sea.material.uniforms.shal.value.copy(o.shal); sea.material.uniforms.lit.value = o.lit;
  scene.fog.color.copy(o.fog); U.uLamp.value = o.lamp; U.uSunC.value.copy(o.sun).multiplyScalar(o.si * .6); MAT.lamp.emissiveIntensity = .25 + o.lamp * 5; MAT.glassWarm.emissiveIntensity = .12 + o.lamp * 2.2;
  pl[0].intensity = 5 + o.lamp * 16; pl[1].intensity = o.lamp * 8; pl[2].intensity = o.lamp * 6; renderer.toneMappingExposure = o.exp; scene.environmentIntensity = o.env; sunLevel = .25 + .75 * o.lit;
}
function bakeEnv() { const r = pmrem.fromScene(skyScene, 0, 1, 2000); scene.environment = r.texture; envRT?.dispose(); envRT = r; }
let tod = 1;
function setTime(i, now) { tod = i; to = snap(T[i]); if (now) { cur = to; light(cur); bakeEnv(); renderer.shadowMap.needsUpdate = true; } else { from = cur; mix = 0; } }

// ───────── 仕上げ（にじむ光・色の調整）
const comp = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
comp.addPass(new RenderPass(scene, camera)); const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), .3, .6, 1.6); comp.addPass(bloom); comp.addPass(new OutputPass());
comp.addPass(new ShaderPass({ uniforms: { tDiffuse: { value: null } }, vertexShader: `varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`, fragmentShader: `varying vec2 v;uniform sampler2D tDiffuse;void main(){vec3 c=texture2D(tDiffuse,v).rgb;float l=dot(c,vec3(.3,.59,.11));c=mix(vec3(l),c,1.13);c=mix(c,c*c*(3.-2.*c),.22);c+=vec3(.012,.004,-.01)*(1.-l);vec2 q=v-.5;c*=1.-dot(q,q)*.3;gl_FragColor=vec4(c,1.);}` }));
let dpr = low ? .75 : Math.min(devicePixelRatio, coarse ? 1.75 : 1.5), fancy = !low; // fancy: にじむ光などの仕上げ処理を使うか
function resize() { const w = innerWidth, h = innerHeight; renderer.setPixelRatio(dpr); renderer.setSize(w, h, false); comp.setPixelRatio(dpr); comp.setSize(w, h); bloom.setSize(w * dpr / 2, h * dpr / 2); camera.aspect = w / h; camera.fov = w < h ? 50 : 38; camera.updateProjectionMatrix(); pMat.uniforms.px.value = h * dpr / (2 * Math.tan(camera.fov * Math.PI / 360)); }
addEventListener('resize', resize);

await step();
// ───────── 作物（育つ段階ごとの形。farming-system.js の cropId と stage に対応）
const P = (B, ...a) => B.clone().multiply(M(...a));
const crops = {
  sweet_potato(B, ripe) { for (let i = 0; i < 15; i++) { const a = i * 2.4, r = .06 + i * .027; put('leaf', leafG(.24, .26, .9, 3), P(B, Math.cos(a) * r, .05 + rr(0, .09), Math.sin(a) * r, 0, -a + 1.57).multiply(M(0, 0, 0, .95)), i % 4 ? 0x4f9440 : 0x7d6a4e, .05); }
    if (ripe) for (let i = 0; i < 3; i++) put('smoothM', ball(.085, 10, 8), P(B, rr(-.2, .2), .03, .26 + rr(-.04, .05), rr(-.4, .4), i * 1.3, 0, 1, .95, 2.1), 0xa8457c, .03); },
  eggplant(B, ripe) { put('leaf', cyl(.02, .03, .62, 6), P(B, 0, .3, 0), 0x5a3f66); for (let i = 0; i < 15; i++) put('leaf', leafG(.22, .34, 1, 3), P(B, 0, .16 + i * .032, 0, 0, i * 2.4).multiply(M(0, 0, .02, .8)), i % 3 ? 0x4a8a46 : 0x5f7a5a, .05); for (let i = 0; i < 2; i++) for (let k = 0; k < 4 && i === 0; k++) put('leaf', petal, P(B, .1, .66, .05, 0, k * 1.57).multiply(M(0, 0, 0, .6, 0, 0, .6)), 0xb48ae0);
    if (ripe) for (let i = 0; i < 4; i++) { const a = i * 1.7 + .5, q = P(B, Math.cos(a) * .22, .3 + (i % 2) * .12, Math.sin(a) * .22); put('gloss', ball(.082, 12, 10), P(q, 0, 0, 0, 0, 0, 0, 1, 1.75, 1), 0x3d1f5c, .02); put('leaf', new THREE.ConeGeometry(.06, .07, 6), P(q, 0, .15, 0), 0x4f7a3a); } },
  tomato(B, ripe) { put('wood', cyl(.022, .022, 1.1, 5), P(B, 0, .53, 0), PALE); for (let i = 0; i < 19; i++) put('leaf', leafG(.17, .3, 1.1, 3), P(B, 0, .15 + i * .043, 0, 0, i * 2.4).multiply(M(0, 0, .02, .85)), 0x3f8a33, .05); if (ripe) for (let i = 0; i < 6; i++) { const a = i * 2.1; veg.tomato(P(B, Math.cos(a) * .2, .26 + i * .12, Math.sin(a) * .2, 0, 0, 0, .82)); } },
  corn(B, ripe) { put('leaf', cyl(.025, .035, 1.35, 7), P(B, 0, .67, 0), 0x79a548); for (let i = 0; i < 9; i++) put('leaf', leafG(.12, .75, 1.7, 6), P(B, 0, .15 + i * .125, 0, 0, i * 2.7).multiply(M(0, 0, .02, .3)), 0x5fa03c, .04); for (let i = 0; i < 6; i++) put('leaf', leafG(.025, .28, .8, 3), P(B, 0, 1.32, 0, 0, i).multiply(M(0, 0, 0, .25)), 0xd9bd6a);
    if (ripe) for (const s of [0, 1]) { const q = P(B, 0, .6 + s * .2, 0, 0, s * 2.6).multiply(M(0, 0, .07, .35)); put('gloss', ball(.065, 10, 10), P(q, 0, .15, 0, 0, 0, 0, 1, 2.3, 1), 0xf7c83a, .02); for (let k = 0; k < 3; k++) put('leaf', leafG(.13, .24, -.5, 3), P(q, 0, 0, 0, 0, k * 2.1).multiply(M(0, 0, .05)), 0x8cbf55); } },
  cucumber(B, ripe) { for (const s of [-1, 1]) put('wood', cyl(.016, .016, 1.1, 5), P(B, s * .16, .5, 0, 0, 0, s * .22), PALE); for (let i = 0; i < 18; i++) put('leaf', leafG(.24, .25, .8, 3), P(B, Math.sin(i * 1.3) * .14, .1 + i * .05, 0, 0, i * 2.4).multiply(M(0, 0, .03, 1)), 0x4c9a3e, .05); for (let k = 0; k < 5; k++) put('leaf', petal, P(B, .1, .8, .12, 0, k * 1.257).multiply(M(0, 0, 0, .5, 0, 0, .7)), 0xffd93a);
    if (ripe) for (let i = 0; i < 4; i++) { const a = i * 1.6; put('gloss', new THREE.CapsuleGeometry(.04, .24, 4, 8), P(B, Math.cos(a) * .17, .3 + i * .1, Math.sin(a) * .17, .15), 0x2f7a35, .02); } },
  turnip(B, ripe) { if (ripe) put('gloss', ball(.19, 16, 12), P(B, 0, .07, 0, 0, 0, 0, 1, .85, 1), 0xfff8f0); for (let i = 0; i < 9; i++) put('leaf', leafG(.15, rr(.42, .55), rr(.5, 1), 4), P(B, 0, ripe ? .2 : .02, 0, 0, i * .7).multiply(M(0, 0, .02, .18)), 0x63ad45, .05); },
  cabbage(B, ripe) { ripe ? veg.cabbage(B) : [...Array(10)].forEach((_, i) => put('leaf', leafG(.3, .36, .8, 4), P(B, 0, .02, 0, 0, i * 2.4).multiply(M(0, 0, .03, .6)), 0x77b455, .04)); },
  spinach(B) { for (let i = 0; i < 16; i++) put('leaf', leafG(.17, rr(.3, .44), rr(.5, 1.1), 4), P(B, 0, 0, 0, 0, i * 2.4).multiply(M(0, 0, .02, .1 + i * .045)), 0x2f7d38, .05); },
  rice(B, ripe) { ripe ? veg.wheat(B) : [...Array(8)].forEach((_, i) => put('leaf', leafG(.05, rr(.45, .7), .6, 3), P(B, 0, 0, 0, 0, i * .8).multiply(M(0, 0, 0, .1)), 0x79bb45, .05)); },
};
const rowN = { sweet_potato: 4, eggplant: 4, tomato: 4, corn: 4, cucumber: 4, turnip: 5, cabbage: 4, spinach: 6, rice: 6 };
const take = () => { const r = []; for (const k in bag) if (bag[k].length) { r.push([k, mergeGeometries(bag[k])]); bag[k].length = 0; } return r; };
const cropCache = new Map();
function cropGeo(id, stage) {
  const key = id + ':' + stage; if (cropCache.has(key)) return cropCache.get(key);
  const keep = seed; seed = 11; const ripe = stage === 'mature', n = stage === 'seedling' ? 6 : rowN[id] || 5, size = { growing: .62, nearly_mature: .9, mature: 1.05 }[stage] || 1, f = crops[id] || crops.turnip;
  for (let r = -1; r < 2; r++) for (let i = 0; i < n; i++) { const B = M(-1.15 + (i + .5) / n * 2.3 + rr(-.04, .04), .21, r * .85 + rr(-.03, .03), 0, rr(0, 6), 0, size * rr(.9, 1.1)); if (stage === 'seedling') veg.sprout(B); else f(B, ripe || (stage === 'nearly_mature' && i % 2 === 0)); }
  const g = take(); seed = keep; cropCache.set(key, g); return g;
}
// 区画：耕した畝と、まだ耕していない平らな土
for (let r = -1; r < 2; r++) { const g = new THREE.CylinderGeometry(.35, .35, 2.6, 10, 16, false, -Math.PI / 2, Math.PI).rotateZ(Math.PI / 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const X = p.getX(i), k = 1 + .09 * Math.sin(X * 7 + r * 3) + .05 * Math.sin(X * 17); p.setXYZ(i, X, Math.abs(p.getY(i)) * .64 * k, p.getZ(i) * k); } g.computeVertexNormals(); put('soil', g, M(0, 0, r * .85)); }
const ridgeG = take()[0][1];
{ const g = new THREE.PlaneGeometry(2.7, 2.7, 24, 24).rotateX(-Math.PI / 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const X = p.getX(i), Z = p.getZ(i), e = 1 - Math.max(Math.abs(X), Math.abs(Z)) / 1.35; p.setX(i, X * (1 + .03 * Math.sin(Z * 5))); p.setZ(i, Z * (1 + .03 * Math.sin(X * 4 + 1))); p.setY(i, -.07 + smooth(0, .2, e) * (.14 + .03 * Math.sin(X * 6 + Z * 2) * Math.cos(Z * 7))); } g.computeVertexNormals(); put('soil', g, M());
  for (let i = 0; i < 9; i++) put('soil', new THREE.DodecahedronGeometry(rr(.04, .09), 0), M(rr(-1.1, 1.1), .09, rr(-1.1, 1.1), i), 0xe8dccb); for (let i = 0; i < 7; i++) { const B = M(rr(-1.1, 1.1), .06, rr(-1.1, 1.1), 0, rr(0, 6), 0, rr(.6, 1)); for (let k = 0; k < 5; k++) put('leaf', leafG(.05, .2, .9, 3), P(B, 0, 0, 0, 0, k * 1.25).multiply(M(0, 0, 0, .4)), 0x86a84a, .05); } }
const flatG = take(), fieldGroup = new THREE.Group(); scene.add(fieldGroup);
const hitG = new THREE.BoxGeometry(2.9, .7, 2.9).translate(0, .3, 0), hitM = new THREE.MeshBasicMaterial();
const plots = BEDS.map(([x, z], i) => {
  const group = new THREE.Group(); group.position.set(x, 0, z); const mesh = (g, m) => { const q = new THREE.Mesh(g, m); q.castShadow = q.receiveShadow = true; group.add(q); return q; };
  const soil = soilMat(), ridge = mesh(ridgeG, soil), flat = flatG.map(([k, g]) => mesh(g, k === 'soil' ? soil : MAT[k])), crop = new THREE.Group(), hit = new THREE.Mesh(hitG, hitM); hit.visible = false; group.add(crop, hit); fieldGroup.add(group);
  return { id: `plot_${i + 1}`, x, z, group, soil, ridge, flat, crop, key: '', goal: C(0x76482a), ready: false };
});
plots.forEach(p => p.group.traverse(o => { o.userData.plot = p; }));
function setPlot(p, v) { // v: farm.getPlotVisualState() の結果
  const bare = v.stage === 'empty_soil'; p.goal = C(bare ? 0xa5805a : v.wateredToday ? 0x4a2c1c : 0x80502f); p.rough = v.wateredToday ? .45 : 1; p.ready = v.stage === 'mature'; if (!p.key) p.soil.color.copy(p.goal);
  const key = `${v.cropId || ''}:${v.stage}`; if (key === p.key) return; p.key = key; p.ridge.visible = !bare; p.flat.forEach(m => m.visible = bare); p.crop.clear();
  if (v.cropId) for (const [k, g] of cropGeo(v.cropId, v.stage)) { const m = new THREE.Mesh(g, MAT[k]); m.castShadow = m.receiveShadow = true; m.userData.plot = p; p.crop.add(m); }
  renderer.shadowMap.needsUpdate = true;
}

// ───────── 季節
const hsl = (a, b, c, d, e, f) => C().setHSL((rr(a, b) + 1) % 1, rr(c, d), rr(e, f));
const SEASON = {
  spring: { tint: 0xfffbe6, snow: 0, g: () => hsl(.2, .28, .5, .62, .4, .5), p: () => hsl(.975, .998, .9, 1, .75, .82), fall: [0xffc4da, 0xffdbe8] },
  summer: { tint: 0xd9f5dc, snow: 0, g: () => hsl(.24, .32, .5, .66, .3, .42), p: () => hsl(.21, .25, .6, .7, .42, .5), fall: [] },
  autumn: { tint: 0xfff0bd, snow: 0, g: () => rnd() < .4 ? hsl(.16, .24, .45, .6, .36, .44) : hsl(.045, .125, .78, .92, .44, .54), p: () => hsl(-.01, .03, .75, .88, .42, .5), fall: [0xe8862a, 0xd2452a, 0xf0b83a] },
  winter: { tint: 0xc9d6cf, snow: .92, g: () => hsl(.28, .38, .28, .4, .26, .36), p: () => hsl(.55, .6, .25, .4, .74, .84), fall: [0xffffff] },
};
let season = '';
function setSeason(s) { if (s === season || !SEASON[s]) return; season = s; const q = SEASON[s], keep = seed; seed = 21; U.uTint.value.set(q.tint); U.uSnow.value = q.snow; for (const [m, list] of leafy) { list.forEach((t, i) => m.setColorAt(i, q[t.c]())); m.instanceColor.needsUpdate = true; } seed = keep; }

// ───────── 場所の名札（主人公が近づくと浮かぶ）
const tags = PLACES.map(([name, x, z, r, y]) => { const tw = 84 + [...name].length * 42, t = canvasTex(tw, 96, (g, w, h) => { g.fillStyle = 'rgba(255,246,227,.95)'; g.beginPath(); g.roundRect(4, 10, w - 8, h - 20, 38); g.fill(); g.fillStyle = '#4a2c16'; g.font = '700 42px "Zen Maru Gothic","Hiragino Maru Gothic ProN",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(name, w / 2, h / 2 + 2, w - 40); }); const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthTest: false, sizeAttenuation: false, toneMapped: false, fog: false })); s.scale.set(tw / 96 * .036, .036, 1); s.position.set(x, y, z); s.renderOrder = 8; s.visible = false; scene.add(s); return { s, x, z, r, name }; });

// ───────── 歩ける場所と道さがし
const groundY = (x, z) => Math.max(houseFloor(x, z), height(x, z), z > 20.8 && Math.abs(x) < 1.4 ? .08 : -9);
const GS = .5, GW = 140, GH = 130, GX = -35, GZ = -30, grid = new Uint8Array(GW * GH); // 1=通れない
for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) { const x = GX + i * GS, z = GZ + j * GS, dock = Math.abs(x) < 1 && z > 20 && z < 30; if (!dock && (height(x, z) < -.55 || inSolid(x, z, .27) || (x > 10.5 && x < 15.5 && z > -8.8 && z < -1.2))) grid[j * GW + i] = 1; }
for (const [a, b, c, d] of fences) { const n = Math.ceil(Math.hypot(c - a, d - b) / .25); for (let k = 0; k <= n; k++) grid[Math.round((lerp(b, d, k / n) - GZ) / GS) * GW + Math.round((lerp(a, c, k / n) - GX) / GS)] = 1; }
const cell = (x, z) => clamp(Math.round((z - GZ) / GS), 0, GH - 1) * GW + clamp(Math.round((x - GX) / GS), 0, GW - 1), clear = (a, b) => { const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / .2); for (let k = 0; k <= n; k++) if (grid[cell(lerp(a[0], b[0], k / n), lerp(a[1], b[1], k / n))]) return false; return true; };
function route(from, tx, tz) { // 幅優先で道を探し、まっすぐ行ける所は省く。[[x,z],...] を返す
  const s = cell(from.x, from.z), prev = new Int32Array(GW * GH).fill(-1), q = [s], gi = cell(tx, tz), gx = gi % GW, gz = gi / GW | 0; prev[s] = s; let best = s, bd = 1e9;
  for (let h = 0; h < q.length; h++) { const c = q[h], x = c % GW, z = c / GW | 0, d = Math.hypot(x - gx, z - gz); if (d < bd) { bd = d; best = c; if (!d) break; } for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) { const X = x + i, Z = z + j; if (X < 0 || Z < 0 || X >= GW || Z >= GH) continue; const n = Z * GW + X; if (prev[n] < 0 && !grid[n] && (!i || !j || (!grid[z * GW + X] && !grid[Z * GW + x]))) { prev[n] = c; q.push(n); } } }
  const r = []; for (let c = best; c !== s; c = prev[c]) r.push([GX + c % GW * GS, GZ + (c / GW | 0) * GS]); r.reverse(); const o = []; let a = [from.x, from.z]; while (r.length) { let k = r.length - 1; while (k > 0 && !clear(a, r[k])) k--; a = r[k]; o.push(a); r.splice(0, k + 1); }
  if (bd === 0 && o.length) o[o.length - 1] = [tx, tz]; return o;
}
const ring = new THREE.Mesh(new THREE.RingGeometry(.26, .37, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xfff2c0, transparent: true, opacity: 0, depthTest: false })); ring.renderOrder = 6; scene.add(ring);
const mark = (x, z) => { ring.position.set(x, groundY(x, z) + .08, z); ring.material.opacity = 1; };

// ───────── 粒の演出（farm3d.js から呼ぶ）
function burst(o, count, color, spread, up, life, size = .1, gravity = -2.2) { for (let i = 0; i < count; i++) spawn(V(o.x, o.y, o.z), V(rr(-.5, .5) * spread, up * rr(.6, 1.3), rr(-.5, .5) * spread), life * rr(.6, 1), size * 1.7, color, { g: -gravity, a: 1.8, floor: gravity < 0, blink: gravity > 0 }); }
const showers = []; const rainOn = list => list.forEach(p => showers.push({ x: p.x, z: p.z, t: 4 }));

// ───────── 毎フレームの更新
let frame = 0, clock = 0, slow = 0, cnt = 0;
function update(dt, hero, raw = dt) {
  clock += dt; const t = clock; U.uT.value = t; frame++;
  if (mix < 1) { mix = Math.min(1, mix + dt / 1.6); const k = smooth(0, 1, mix), o = { d: from.d.clone().lerp(to.d, k).normalize() }; COLS.forEach(c => o[c] = from[c].clone().lerp(to[c], k)); NUM.forEach(c => o[c] = lerp(from[c], to[c], k)); cur = o; light(o); if (frame % 5 === 0 || mix === 1) renderer.shadowMap.needsUpdate = true; if (mix === 1 || frame % 30 === 0) bakeEnv(); }
  for (const p of plots) { const k = Math.min(1, dt * 2.5); p.soil.color.lerp(p.goal, k); p.soil.roughness += ((p.rough ?? 1) - p.soil.roughness) * k; if (p.ready && frame % 26 === 0 && Math.random() < .6) spawn(V(p.x + rr(-1.2, 1.2), rr(.5, 1.2), p.z + rr(-1.2, 1.2)), V(0, .25, 0), 1.3, .22, 0xffe58a, { a: 2.4 }); }
  for (let i = showers.length; i--;) { const s = showers[i]; s.t -= dt; for (let k = 0; k < 2; k++) spawn(V(s.x + rr(-1.3, 1.3), rr(3, 3.8), s.z + rr(-1.3, 1.3)), V(0, -4, 0), 1.2, .11, 0xa8e4ff, { g: 5, floor: 1, a: 1.7 }); if (frame % 16 === 0) spawn(V(s.x + rr(-1, 1), 3.9, s.z + rr(-1, 1)), V(.08, 0, 0), 1.6, rr(1.5, 2.2), 0xeaf4fb, { add: 0, a: .5 }); if (s.t < 0) showers.splice(i, 1); }
  U.uHero.value.copy(hero); const gy = groundY(hero.x, hero.z); blob.position.set(hero.x, gy + .035, hero.z); blob.material.opacity = clamp(1 - (hero.y - gy) * 1.2, .2, 1); ring.material.opacity = Math.max(0, ring.material.opacity - dt * .8); ring.scale.setScalar(1 + .15 * Math.sin(t * 8));
  for (const g of tags) { const o = g.s.material, k = !insideHouse(hero) && Math.hypot(hero.x - g.x, hero.z - g.z) < g.r + 1 ? 1 : 0; o.opacity = clamp((g.s.visible ? o.opacity : 0) + (k ? dt : -dt) * 3); g.s.visible = o.opacity > 0; }
  // 景色の粒：煙、火の粉、魔法作物、蛍、花びら・落ち葉・雪
  if (frame % 7 === 0) spawn(V(2.05, 7.25, -13.75), V(rr(.15, .35), rr(.55, .8), rr(-.1, .1)), 5, .5, 0xe9e6e2, { add: 0, grow: 3.4, a: .42 }); if (frame % 9 === 0) spawn(V(16.5 + rr(-.3, .3), .5, 4.8), V(rr(-.2, .2), rr(.5, 1.2), rr(0, .5)), rr(.5, 1.1), .07, 0xffa040, { a: 3 }); if (frame % 12 === 0) { const q = MC[rnd() * MC.length | 0]; spawn(V(q[0], q[1], q[2]), V(0, rr(.15, .4), 0), 2.4, .16, q[3], { blink: 1, a: 1.4 }); }
  if (cur.lamp > .7 && season !== 'winter' && frame % 4 === 0) spawn(V(rr(-22, 24), rr(.3, 2), rr(-12, 19)), V(rr(-.3, .3), rr(-.05, .15), rr(-.3, .3)), rr(3, 6), .2, 0xd8ff70, { blink: 1, a: 2.2, sway: .6 });
  const fall = SEASON[season]?.fall || []; if (fall.length) { if (season === 'winter') { for (let k = 0; k < 2; k++) spawn(V(hero.x + rr(-16, 16), rr(6, 11), hero.z + rr(-16, 14)), V(rr(-.3, .3), -1.1, 0), 8, rr(.07, .13), 0xffffff, { add: 0, sway: 1, floor: 1, a: 2 }); } else if (frame % 9 === 0) { const L = leafy[0][1], q = L[rnd() * L.length | 0]; spawn(V(q.x + rr(-1.3, 1.3), 3.6, q.z + rr(-1.3, 1.3)), V(rr(.3, .9), -.55, rr(0, .5)), 8, rr(.11, .17), fall[rnd() * fall.length | 0], { add: 0, sway: 1.6, floor: 1, a: 1.7 }); } }
  // 家：近づくとドアが開き、中に入ると屋根が持ち上がる
  { const H = HOUSE, inn = insideHouse(hero), near = inn || Math.hypot(hero.x - HX, hero.z - HZ - 3.1) < 1.9, a = H.open; H.swing += ((near ? 1 : 0) - H.swing) * Math.min(1, dt * 5); H.door.rotation.y = H.swing * 1.75; H.open = clamp(a + (inn ? dt : -dt) * 1.1); const k = smooth(0, 1, H.open); H.lid.position.y = k * 9; H.lid.rotation.z = k * .12; H.lid.visible = H.open < .96; if (a !== H.open && (H.open === 0 || H.open === 1 || frame % 6 === 0)) { H.lid.traverse(o => { if (o.isMesh && o.userData.cs === undefined) o.userData.cs = o.castShadow; if (o.isMesh) o.castShadow = o.userData.cs && H.open < .5; }); renderer.shadowMap.needsUpdate = true; } pl[3].intensity = H.swing * (3 + k * 5 + cur.lamp * 9); }
  if (frame % 10 === 0) spawn(V(HX - 2.84 + rr(-.25, .25), 1.86 + rr(-.2, .2), HZ + 3.3 + rr(-.2, .2)), V(0, rr(.1, .35), 0), 1.8, .13, 0x8fe4ff, { blink: 1, a: 1.8 });
  pl[0].intensity = (5 + cur.lamp * 16) * (.85 + .15 * Math.sin(t * 13) * Math.sin(t * 7.3)); particles(dt);
  flies.forEach(f => { const u = f.userData, a = t * .45 + u.o; f.visible = cur.lamp < .7 && season !== 'winter'; f.position.set(u.x + Math.sin(a) * 2.4 + Math.sin(a * 2.7), 1 + Math.sin(a * 3.1) * .4, u.z + Math.cos(a * .8) * 2.4); f.rotation.y = a * 1.3; const k = Math.sin(t * 15 + u.o) * .95; u.a.rotation.z = k; u.h.rotation.z = k; });
  const cy = Math.max(height(camera.position.x, camera.position.z), SEA) + .6; if (camera.position.y < cy) camera.position.y = cy; sky.position.copy(camera.position); camera.updateMatrixWorld(); U.uSunV.value.copy(cur.d).transformDirection(camera.matrixWorldInverse);
  if (clock > 2 && raw < .5) { slow += raw; if (++cnt === 50) { if (slow / cnt > .03) { if (dpr > 1.05) { dpr = Math.max(1, dpr * .8); resize(); } else if (grassMesh.count > 9000) grassMesh.count = grassMesh.count * .6 | 0; else if (fancy) fancy = false; else if (dpr > .7) { dpr = .7; resize(); } } slow = cnt = 0; } } // 重い端末では、解像度→草の量→仕上げ処理の順に軽くする
}
resize(); setSeason('autumn'); setTime(1, true);
const render = () => { if (fancy) comp.render(); else { renderer.setRenderTarget(null); renderer.render(scene, camera); } };
if (fancy) renderer.setRenderTarget(comp.renderTarget1); await renderer.compileAsync(scene, camera); renderer.setRenderTarget(null); // シェーダーの準備を待ってから表示する
onProgress(1);
return { insideHouse, houseHit, renderer, scene, camera, plots, fieldGroup, setPlot, setSeason, setTime, getTime: () => tod, route, groundY, mark, burst, rainOn, update, render, low };
}
