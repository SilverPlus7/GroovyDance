// GroovyDance 3D 角色原型：舞台、角色、镜头。
// 页面主脚本通过 window.G3D 调用：setTempo / base / bar / react / render。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const canvas = document.getElementById('c3d');
const msg = t => { const el = document.getElementById('msg3d'); if (el) el.textContent = t; };
const MODEL_URLS = ['./robot.glb', 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r160/examples/models/gltf/RobotExpressive/RobotExpressive.glb'];
const DANCE_LEN = 3.33; // Dance 动画原始长度（秒），用来对齐到一小节

const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0a12);
scene.fog = new THREE.Fog(0x0b0a12, 18, 42);
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
camera.position.set(0, 3, 13);

scene.add(new THREE.HemisphereLight(0xffffff, 0x332244, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 1.8); key.position.set(4, 10, 8); scene.add(key);
const pulse = new THREE.PointLight(0x3fd0c9, 0, 30); pulse.position.set(0, 6, 4); scene.add(pulse);

// ---------- 地板：棋盘格，每小节换一组颜色 ----------
const PALETTES = [['#e63946', '#1d3557'], ['#2a9d8f', '#f1faee'], ['#ff4f8b', '#3a0f2a'], ['#ffc857', '#2b2d42'], ['#7b2cbf', '#e0aaff']];
const fc = document.createElement('canvas'); fc.width = fc.height = 64;
const fctx = fc.getContext('2d');
const floorTex = new THREE.CanvasTexture(fc); floorTex.magFilter = THREE.NearestFilter; floorTex.colorSpace = THREE.SRGBColorSpace;
function paintFloor(i) {
  const [a, b] = PALETTES[i % PALETTES.length];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { fctx.fillStyle = (x + y) % 2 ? a : b; fctx.fillRect(x * 8, y * 8, 8, 8); }
  floorTex.needsUpdate = true;
}
paintFloor(0);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.6, metalness: 0.1 }));
floor.rotation.x = -Math.PI / 2; scene.add(floor);

// ---------- 星光粒子 ----------
const NP = 90, ppos = new Float32Array(NP * 3), pvel = new Float32Array(NP * 3);
const pgeo = new THREE.BufferGeometry(); pgeo.setAttribute('position', new THREE.BufferAttribute(ppos, 3));
const pmat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.28, transparent: true, opacity: 0, depthWrite: false });
scene.add(new THREE.Points(pgeo, pmat));
let plife = 0;
function burst(color, power) {
  pmat.color.set(color); plife = 1;
  for (let i = 0; i < NP; i++) {
    const a = Math.random() * Math.PI * 2, r = (0.5 + Math.random()) * power, up = (0.6 + Math.random()) * power;
    ppos[i * 3] = Math.cos(a) * 0.8; ppos[i * 3 + 1] = 2.5 + Math.random(); ppos[i * 3 + 2] = Math.sin(a) * 0.8;
    pvel[i * 3] = Math.cos(a) * r; pvel[i * 3 + 1] = up; pvel[i * 3 + 2] = Math.sin(a) * r;
  }
}

// ---------- 角色 ----------
let mixer = null, actions = {}, cur = null, baseName = 'Idle', busy = false, queue = [], face = null, barDur = 2.4;
const expr = { Angry: 0, Surprised: 0, Sad: 0 };
const baseTS = n => n === 'Dance' ? DANCE_LEN / barDur : 1;
function play(name, once, ts = 1) {
  const a = actions[name]; if (!a) return;
  a.reset(); a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity); a.clampWhenFinished = once; a.timeScale = ts;
  a.fadeIn(0.15); if (cur && cur !== a) cur.fadeOut(0.15); a.play(); cur = a;
}
function oneShots(names) { busy = true; queue = names.slice(1); play(names[0], true); }

async function loadModel() {
  const loader = new GLTFLoader();
  for (const url of MODEL_URLS) {
    try {
      const gltf = await loader.loadAsync(url);
      const model = gltf.scene; scene.add(model);
      model.traverse(o => { if (o.isMesh && o.morphTargetDictionary && 'Sad' in o.morphTargetDictionary) face = o; });
      mixer = new THREE.AnimationMixer(model);
      for (const clip of gltf.animations) actions[clip.name] = mixer.clipAction(clip);
      mixer.addEventListener('finished', () => {
        if (queue.length) play(queue.shift(), true);
        else { busy = false; play(baseName, false, baseTS(baseName)); }
      });
      play('Idle', false); msg('3D 已就绪'); return;
    } catch (e) { /* 试下一个地址 */ }
  }
  msg('3D 角色加载失败（识别和打分不受影响）');
}
loadModel();

// ---------- 镜头 ----------
// 每个机位：位置随时间 u（单位：小节）缓慢漂移，看向 look
const SHOTS = [
  { p: u => [Math.sin(u * 0.5) * 1.5, 3.2, 16], look: [0, 2.5, 0] },        // 正面全景
  { p: u => [-7 + u * 0.8, 0.7, 9], look: [0, 3.0, 0] },                    // 左前低机位仰拍
  { p: u => [13, 3.2 + u * 0.4, 5 - u * 1.2], look: [0, 2.5, 0] },          // 右侧
  { p: u => [Math.sin(u) * 2, 12, 9], look: [0, 1.8, 0] },                  // 俯拍
  { p: u => [3 - u * 1.2, 4.2, 9.5], look: [0, 3.4, 0] },                   // 近景
  { p: u => [-12, 5, -9 + u * 1.5], look: [0, 2.5, 0] },                  // 左后方
];
let shot = 0, shotStart = 0, lastBarPos = 0;
function cut(i, at) { shot = i % SHOTS.length; shotStart = at; }

// ---------- 对外接口 ----------
const clock = new THREE.Clock();
let lastW = 0, lastH = 0, lastHi = null;
window.G3D = {
  setTempo(d) { barDur = d; },
  // 基础状态：'Idle' 或 'Dance'。一次性反应播完后回到基础状态
  base(name) { baseName = name; if (!busy) play(name, false, baseTS(name)); if (name === 'Idle' && !mixer) return; },
  // 进入新的一小节：k 是从开跳算起的小节序号
  bar(k, isDo) {
    this.base(isDo ? 'Dance' : 'Idle');
    paintFloor(k);
    const order = [0, 1, 4, 2, 3, 5]; cut(order[k % order.length], lastBarPos);
  },
  // 上一小节的评分结果，在下一拍体现
  react(grade, streak) {
    if (!mixer) return;
    if (grade === 'PERFECT') { oneShots(['Jump']); burst(0x3fd0c9, 3.2); pulse.color.set(0x3fd0c9); cut(4, lastBarPos); }
    else if (grade === 'GREAT') { oneShots(['ThumbsUp']); burst(0xffc857, 2); pulse.color.set(0xffc857); }
    else if (grade === 'OK') { pulse.color.set(0xffffff); }
    else { // MISS：连续失误逐级加重
      pulse.color.set(0xff4f8b);
      if (streak >= 3) { oneShots(['Death', 'Standing']); expr.Sad = 1; }
      else if (streak === 2) { oneShots(['No']); expr.Sad = 1; }
      else { oneShots(['No']); expr.Surprised = 1; }
    }
  },
  // 每帧调用。barPos：当前位置（单位小节），空闲时为 null
  render(on, hi, barPos) {
    canvas.style.visibility = on ? 'visible' : 'hidden';
    const dt = Math.min(clock.getDelta(), 0.1);
    if (!on) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w !== lastW || h !== lastH || hi !== lastHi) {
      lastW = w; lastH = h; lastHi = hi;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, hi ? 2 : 1.25));
      renderer.setSize(w, h, false); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix();
    }
    if (mixer) mixer.update(dt);
    if (face) for (const k in expr) { expr[k] = Math.max(0, expr[k] - dt / (barDur * 1.2)); face.morphTargetInfluences[face.morphTargetDictionary[k]] = Math.min(1, expr[k] * 1.5); }
    // 灯光随节拍跳动
    if (barPos != null && barPos >= 0) { lastBarPos = barPos; pulse.intensity = 30 * Math.exp(-6 * ((barPos * 4) % 1)); }
    else { pulse.intensity = 0; if (barPos == null) { shot = 0; shotStart = 0; lastBarPos = performance.now() / 4000; } }
    // 粒子
    if (plife > 0) {
      plife -= dt / 1.2; pmat.opacity = Math.max(0, plife);
      for (let i = 0; i < NP; i++) { pvel[i * 3 + 1] -= 6 * dt; ppos[i * 3] += pvel[i * 3] * dt; ppos[i * 3 + 1] += pvel[i * 3 + 1] * dt; ppos[i * 3 + 2] += pvel[i * 3 + 2] * dt; }
      pgeo.attributes.position.needsUpdate = true;
    }
    // 镜头
    const s = SHOTS[shot], u = barPos == null ? Math.sin(lastBarPos) : Math.min(1.2, Math.max(0, lastBarPos - shotStart));
    const p = s.p(u); camera.position.set(p[0], p[1], p[2]); camera.lookAt(s.look[0], s.look[1], s.look[2]);
    renderer.render(scene, camera);
  },
};
