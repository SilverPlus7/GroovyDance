// GroovyDance：在后台线程里跑动作识别，让画面不被识别卡住。
// 这是一个普通（非模块）Worker：MediaPipe 的加载器要用 importScripts，模块 Worker 里不能用。
let lmk = null;
self.onmessage = async e => {
  const m = e.data;
  if (m.type === 'init') {
    try {
      const v = await import(m.bundle);
      const fs = await v.FilesetResolver.forVisionTasks(m.wasm);
      const mk = d => v.PoseLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: m.model, delegate: d }, runningMode: 'VIDEO', numPoses: 1 });
      let delegate = 'GPU';
      try { lmk = await mk('GPU'); } catch (err) { delegate = 'CPU'; lmk = await mk('CPU'); }
      self.postMessage({ type: 'ready', delegate });
    } catch (err) { self.postMessage({ type: 'error', msg: String(err && err.message || err) }); }
  } else if (m.type === 'frame') {
    let lm = null, ms = 0, err = null;
    try {
      const a = performance.now(); const r = lmk.detectForVideo(m.bitmap, m.ts); ms = performance.now() - a;
      const l = r.landmarks && r.landmarks[0];
      if (l) lm = l.map(q => ({ x: q.x, y: q.y, z: q.z, visibility: q.visibility }));
    } catch (ex) { err = String(ex && ex.message || ex); }
    try { m.bitmap.close(); } catch (ex) {}
    self.postMessage({ type: 'res', id: m.id, lm, ms, err });
  }
};
