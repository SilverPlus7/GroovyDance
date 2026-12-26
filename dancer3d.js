// GroovyDance 角色原型 2：舞台、角色、镜头，以及从角色动画生成评分用的参考动作。
// 页面主脚本通过 window.G3D 调用。extract / ghostPts / resample / activity / N 来自页面里的评分核心脚本，tr 来自页面里的语言脚本。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const canvas = document.getElementById('c3d');
const msg = t => { const el = document.getElementById('msg3d'); if (el) el.textContent = t; };
const HEIGHT = 4.5; // 角色在场景里的身高（场景单位）

// 可以跟跳的动作：每个是角色动画里的一小节
const MOVE_DEFS = [
  { clip: 'ymcaA', label: 'Y-M' }, { clip: 'ymcaB', label: 'C-A' },
  { clip: 'armsA', label: tr('mv_arms', 1) }, { clip: 'armsB', label: tr('mv_arms', 2) }, { clip: 'armsC', label: tr('mv_arms', 3) },
];
// MediaPipe 关键点编号 → 角色骨骼。玩家像照镜子一样跟跳，所以玩家的左侧对应角色的右侧，横坐标取反。
const BONE = { 0: ['Head', 'HeadTop_End'], 11: ['RightArm'], 12: ['LeftArm'], 13: ['RightForeArm'], 14: ['LeftForeArm'], 15: ['RightHand'], 16: ['LeftHand'],
  23: ['RightUpLeg'], 24: ['LeftUpLeg'], 25: ['RightLeg'], 26: ['LeftLeg'], 27: ['RightFoot'], 28: ['LeftFoot'] };

const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0a12);
scene.fog = new THREE.Fog(0x0b0a12, 18, 42);
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
camera.position.set(0, 3, 16);
scene.add(new THREE.HemisphereLight(0xffffff, 0x332244, 2.2));
const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(4, 10, 8); scene.add(key);
const pulse = new THREE.PointLight(0x3fd0c9, 0, 30); pulse.position.set(0, 6, 4); scene.add(pulse);

// ---------- 地板 ----------
const PALETTES = [['#e63946', '#1d3557'], ['#2a9d8f', '#f1faee'], ['#ff4f8b', '#3a0f2a'], ['#ffc857', '#2b2d42'], ['#7b2cbf', '#e0aaff']];
const fc = document.createElement('canvas'); fc.width = fc.height = 64; const fctx = fc.getContext('2d');
const floorTex = new THREE.CanvasTexture(fc); floorTex.magFilter = THREE.NearestFilter; floorTex.colorSpace = THREE.SRGBColorSpace;
function paintFloor(i) { const [a, b] = PALETTES[i % PALETTES.length]; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { fctx.fillStyle = (x + y) % 2 ? a : b; fctx.fillRect(x * 8, y * 8, 8, 8); } floorTex.needsUpdate = true; }
paintFloor(0);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.6, metalness: 0.1 }));
floor.rotation.x = -Math.PI / 2; scene.add(floor);

// ---------- 星光 ----------
const NP = 90, ppos = new Float32Array(NP * 3), pvel = new Float32Array(NP * 3);
const pgeo = new THREE.BufferGeometry(); pgeo.setAttribute('position', new THREE.BufferAttribute(ppos, 3));
const pmat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.28, transparent: true, opacity: 0, depthWrite: false });
scene.add(new THREE.Points(pgeo, pmat)); let plife = 0;
function burst(color, power) {
  pmat.color.set(color); plife = 1;
  for (let i = 0; i < NP; i++) { const a = Math.random() * Math.PI * 2, r = (0.5 + Math.random()) * power, up = (0.6 + Math.random()) * power;
    ppos[i * 3] = Math.cos(a) * 0.8; ppos[i * 3 + 1] = 2.5 + Math.random(); ppos[i * 3 + 2] = Math.sin(a) * 0.8;
    pvel[i * 3] = Math.cos(a) * r; pvel[i * 3 + 1] = up; pvel[i * 3 + 2] = Math.sin(a) * r; }
}

// ---------- 角色 ----------
let model = null, mixer = null, actions = {}, clips = {}, cur = null, busy = false, barDur = 2.4;
const bones = {}, v3 = new THREE.Vector3();
function play(name, once, ts = 1, fade = 0.18) {
  const a = actions[name]; if (!a) return;
  a.reset(); a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity); a.clampWhenFinished = once; a.timeScale = ts;
  a.fadeIn(fade); if (cur && cur !== a) cur.fadeOut(fade); a.play(); cur = a;
}
const groove = () => { busy = false; play('step', false, 2.4 / barDur); };

function fakeLandmarks() { // 把角色当前姿势变成和摄像头识别结果同样格式的关键点
  const lm = []; for (let i = 0; i < 33; i++) lm.push({ x: 0, y: 0 });
  for (const i in BONE) { let x = 0, y = 0; for (const b of BONE[i]) { bones[b].getWorldPosition(v3); x += v3.x; y += v3.y; } const n = BONE[i].length; lm[i] = { x: -x / n / HEIGHT, y: -y / n / HEIGHT }; }
  return lm;
}
function buildMove(def) { // 从一段角色动画生成评分参考和示范人影
  const clip = clips[def.clip], a = mixer.clipAction(clip), M = 48, S = [];
  mixer.stopAllAction(); a.reset(); a.play();
  for (let i = 0; i < M; i++) { a.time = clip.duration * i / M; mixer.update(0); model.updateMatrixWorld(true); const lm = fakeLandmarks(); S.push({ p: i / M, f: extract(lm, 1), g: ghostPts(lm, 1) }); }
  a.stop(); const r = resample(S, N);
  return { name: def.label, clip: def.clip, dur: clip.duration, F: r.F, G: r.G, act: activity(r.F) };
}

const G3D = window.G3D = { moves: [], loaded: false, failed: false };
G3D.ready = (async () => {
  try {
    const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync('./dancer.glb');
    model = gltf.scene; scene.add(model); model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model); model.scale.multiplyScalar(HEIGHT / Math.max(0.001, box.max.y - box.min.y));
    model.traverse(o => { if (o.isBone) bones[o.name.replace(/^mixamorig:?/, '')] = o; if (o.isMesh) o.frustumCulled = false; });
    mixer = new THREE.AnimationMixer(model);
    for (const c of gltf.animations) { clips[c.name] = c; actions[c.name] = mixer.clipAction(c); }
    // 默认的踏步动作原地进行，不让角色越走越偏
    for (const t of (clips.step ? clips.step.tracks : [])) if (/Hips\.position$/.test(t.name)) for (let i = 0; i < t.values.length; i += 3) { t.values[i] = t.values[0]; t.values[i + 2] = t.values[2]; }
    mixer.addEventListener('finished', () => { if (busy) groove(); });
    G3D.moves = MOVE_DEFS.filter(d => clips[d.clip]).map(buildMove);
    mixer.stopAllAction(); cur = null; groove();
    G3D.loaded = true; msg(tr('m_3dready'));
  } catch (e) { G3D.failed = true; msg(tr('m_3dfail', e && e.message || e)); }
})();

// ---------- 镜头 ----------
const SHOTS = [
  { p: u => [Math.sin(u * 0.5) * 1.5, 3.2, 17], look: [0, 2.4, 0] },   // 正面全景
  { p: u => [-8 + u * 0.8, 0.8, 13], look: [0, 2.6, 0] },              // 左前低机位
  { p: u => [4 - u * 1.2, 4.0, 12], look: [0, 2.9, 0] },               // 近一点的正面
  { p: u => [12, 3.2 + u * 0.4, 12 - u * 1.2], look: [0, 2.4, 0] },    // 右前方
  { p: u => [Math.sin(u) * 2, 11, 12], look: [0, 1.8, 0] },            // 俯拍
  { p: u => [-11 + u, 2.4, 14], look: [0, 2.4, 0] },                   // 左前方
];
let shot = 0, shotStart = 0, lastBarPos = 0;
function cut(i, at) { shot = i % SHOTS.length; shotStart = at; }

const clock = new THREE.Clock(); let lastW = 0, lastH = 0, lastHi = null;
Object.assign(G3D, {
  setTempo(d) { barDur = d; },
  groove() { if (mixer) groove(); },
  // 角色做一遍某个动作，正好占一小节；grade 决定有没有额外的花样
  perform(i, grade) {
    const m = G3D.moves[i]; if (!mixer || !m) return;
    busy = true; play(m.clip, true, m.dur / barDur);
    if (grade === 'PERFECT') { burst(0x3fd0c9, 3.2); pulse.color.set(0x3fd0c9); cut(2, lastBarPos); }
    else if (grade === 'GREAT') { burst(0xffc857, 2); pulse.color.set(0xffc857); }
    else pulse.color.set(0xffffff);
  },
  // 错得离谱或连续没跟上：尴尬地耸肩
  awkward() { if (!mixer) return; busy = true; play('shrug', true, 1); pulse.color.set(0xff4f8b); },
  bar(k) { paintFloor(k); cut(k, lastBarPos); },
  render(on, hi, barPos) {
    canvas.style.visibility = on ? 'visible' : 'hidden';
    const dt = Math.min(clock.getDelta(), 0.1); if (!on) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w !== lastW || h !== lastH || hi !== lastHi) { lastW = w; lastH = h; lastHi = hi;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, hi ? 2 : 1.25)); renderer.setSize(w, h, false); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); }
    if (mixer) mixer.update(dt);
    if (barPos != null && barPos >= 0) { lastBarPos = barPos; pulse.intensity = 30 * Math.exp(-6 * ((barPos * 4) % 1)); }
    else { pulse.intensity = 0; if (barPos == null) { shot = 0; shotStart = 0; lastBarPos = performance.now() / 4000; } }
    if (plife > 0) { plife -= dt / 1.2; pmat.opacity = Math.max(0, plife);
      for (let i = 0; i < NP; i++) { pvel[i * 3 + 1] -= 6 * dt; ppos[i * 3] += pvel[i * 3] * dt; ppos[i * 3 + 1] += pvel[i * 3 + 1] * dt; ppos[i * 3 + 2] += pvel[i * 3 + 2] * dt; }
      pgeo.attributes.position.needsUpdate = true; }
    const s = SHOTS[shot], u = barPos == null ? Math.sin(lastBarPos) : Math.min(1.2, Math.max(0, lastBarPos - shotStart));
    const p = s.p(u); camera.position.set(p[0], p[1], p[2]); camera.lookAt(s.look[0], s.look[1], s.look[2]);
    renderer.render(scene, camera);
  },
});
