// 面捕：从摄像头（或任意画布/视频/图片源）逐帧检测人脸关键点，经 FaceMapping 换算成 Live2D 参数。
// 依赖页面先加载 face-mapping.js（全局 FaceMapping）。
import { FilesetResolver, FaceLandmarker } from '../../node_modules/@mediapipe/tasks-vision/vision_bundle.mjs';

const WASM_DIR = new URL('../../node_modules/@mediapipe/tasks-vision/wasm', import.meta.url).href;
const MODEL_URL = new URL('../../vendor/face_landmarker.task', import.meta.url).href;

let landmarkerPromise = null;
function getLandmarker() {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const fileset = await FilesetResolver.forVisionTasks(WASM_DIR);
      const opts = (delegate) => ({
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
      });
      try {
        return await FaceLandmarker.createFromOptions(fileset, opts('GPU'));
      } catch (err) {
        console.warn('[tracker] GPU 初始化失败，改用 CPU', err);
        return FaceLandmarker.createFromOptions(fileset, opts('CPU'));
      }
    })();
    landmarkerPromise.catch(() => { landmarkerPromise = null; });
  }
  return landmarkerPromise;
}

async function openCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();
  return { el: video, release: () => stream.getTracks().forEach((t) => t.stop()) };
}

const sizeOf = (el) => ({
  w: el.videoWidth || el.naturalWidth || el.width,
  h: el.videoHeight || el.naturalHeight || el.height,
});

/**
 * 启动面捕。
 * source: 'camera'（默认）或一个 HTMLVideoElement / HTMLCanvasElement / HTMLImageElement。
 * onParams(params | null)：每帧回调，没找到脸时给 null。
 * onEvent(type, detail)：'calibrated' | 'face-lost' | 'face-found'。
 */
export async function startFaceTracking({ source = 'camera', mirror = true, fps = 30, calibrationFrames = 20, onParams, onEvent = () => {} } = {}) {
  const landmarker = await getLandmarker();
  const src = source === 'camera' ? await openCamera() : { el: source, release: () => {} };
  const mapper = self.FaceMapping.createFaceMapper({ mirror, calibrationFrames });

  const stats = { frames: 0, detected: 0, fps: 0, lastFeatures: null, lastParams: null, inferMs: 0 };
  let stopped = false;
  let lastRun = 0;
  let lastTs = 0;
  let wasCalibrating = mapper.calibrating;
  let faceLost = false;
  let lostSince = 0;
  let fpsWindow = [];
  let rafId = 0;

  function tick(now) {
    if (stopped) return;
    rafId = requestAnimationFrame(tick);
    if (now - lastRun < 1000 / fps - 2) return;
    lastRun = now;
    const { w, h } = sizeOf(src.el);
    if (!w || !h) return;

    // detectForVideo 要求时间戳严格递增。
    const ts = Math.max(Math.round(performance.now()), lastTs + 1);
    lastTs = ts;
    const t0 = performance.now();
    const res = landmarker.detectForVideo(src.el, ts);
    stats.inferMs = performance.now() - t0;
    stats.frames += 1;
    fpsWindow.push(now);
    fpsWindow = fpsWindow.filter((t) => now - t < 1000);
    stats.fps = fpsWindow.length;

    const lm = res.faceLandmarks && res.faceLandmarks[0];
    if (!lm) {
      // 偶尔丢一两帧不算丢脸；连续 0.5 秒没脸才交还给待机动作。
      if (!faceLost) { if (!lostSince) lostSince = now; if (now - lostSince > 500) { faceLost = true; onParams(null); onEvent('face-lost'); } }
      return;
    }
    lostSince = 0;
    if (faceLost) { faceLost = false; onEvent('face-found'); }
    stats.detected += 1;

    const out = mapper.update(lm, now, w / h);
    stats.lastFeatures = out.features;
    stats.lastParams = out.params;
    if (wasCalibrating && !mapper.calibrating) onEvent('calibrated', mapper.baseline);
    wasCalibrating = mapper.calibrating;
    onParams(out.params);
  }
  rafId = requestAnimationFrame(tick);

  return {
    stats,
    get calibrating() { return mapper.calibrating; },
    get baseline() { return mapper.baseline; },
    recalibrate() { mapper.recalibrate(); wasCalibrating = true; },
    setMirror(v) { mapper.mirror = v; },
    stop() { stopped = true; cancelAnimationFrame(rafId); src.release(); onParams(null); },
  };
}

/**
 * 演示源：不开摄像头，用一张人像照片在画布上做歪头、左右平移的动画，当作"假摄像头"喂给面捕。
 */
export async function createPortraitDemoSource(imageUrl, { width = 640, height = 480 } = {}) {
  const img = new Image();
  img.src = imageUrl;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const scale = Math.min(width / img.naturalWidth, height / img.naturalHeight) * 0.9;
  const state = { rollDeg: 0, flip: false, auto: true, t0: performance.now() };
  let raf = 0;

  function draw() {
    raf = requestAnimationFrame(draw);
    if (state.auto) state.rollDeg = 15 * Math.sin(((performance.now() - state.t0) / 1000) * 1.2);
    ctx.save();
    ctx.fillStyle = '#888';
    ctx.fillRect(0, 0, width, height);
    ctx.translate(width / 2, height / 2);
    if (state.flip) ctx.scale(-1, 1);
    ctx.rotate((state.rollDeg * Math.PI) / 180);
    ctx.drawImage(img, (-img.naturalWidth * scale) / 2, (-img.naturalHeight * scale) / 2, img.naturalWidth * scale, img.naturalHeight * scale);
    ctx.restore();
  }
  draw();
  return { canvas, state, stop: () => cancelAnimationFrame(raf) };
}
