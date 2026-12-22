// 面捕：从摄像头（或任意画布/视频/图片源）逐帧检测人脸关键点，经 FaceMapping 换算成 Live2D 参数。
// 依赖页面先加载 face-mapping.js（全局 FaceMapping）；识别手指时还要 body-solver.js（全局 BodySolver）。
import { FilesetResolver, FaceLandmarker, PoseLandmarker, HandLandmarker } from '../../node_modules/@mediapipe/tasks-vision/vision_bundle.mjs';

const WASM_DIR = new URL('../../node_modules/@mediapipe/tasks-vision/wasm', import.meta.url).href;
const MODEL_URL = new URL('../../vendor/face_landmarker.task', import.meta.url).href;
// 2D 角色只用两肩和手臂，lite 够用；3D 全身用 full，遮挡时准得多
const POSE_MODEL_URL = (kind) => new URL(`../../vendor/pose_landmarker_${kind}.task`, import.meta.url).href;

const HAND_MODEL_URL = new URL('../../vendor/hand_landmarker.task', import.meta.url).href;

let landmarkerPromise = null;
let handPromise = null;
const posePromise = {};
// 人体姿态（肩、肘、腕）：加载失败也不影响面捕，只是身体和手臂不跟。
function getPoseLandmarker(kind) {
  if (!posePromise[kind]) {
    posePromise[kind] = (async () => {
      const fileset = await FilesetResolver.forVisionTasks(WASM_DIR);
      const opts = (delegate) => ({ baseOptions: { modelAssetPath: POSE_MODEL_URL(kind), delegate }, runningMode: 'VIDEO', numPoses: 1 });
      try { return await PoseLandmarker.createFromOptions(fileset, opts('GPU')); } catch { return PoseLandmarker.createFromOptions(fileset, opts('CPU')); }
    })().catch((err) => { console.warn('[tracker] 人体姿态模型加载失败，只跟踪脸', err); return null; });
  }
  return posePromise[kind];
}
function getHandLandmarker() {
  if (!handPromise) {
    handPromise = (async () => {
      const fileset = await FilesetResolver.forVisionTasks(WASM_DIR);
      const opts = (delegate) => ({ baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate }, runningMode: 'VIDEO', numHands: 2 });
      try { return await HandLandmarker.createFromOptions(fileset, opts('GPU')); } catch { return HandLandmarker.createFromOptions(fileset, opts('CPU')); }
    })().catch((err) => { console.warn('[tracker] 手部模型加载失败，手指不跟踪', err); return null; });
  }
  return handPromise;
}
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
 * fullBody：3D 角色用。额外识别手指，并且拍不到脸时身体照样跟；每帧回调 onFrame({ params, pose, hands, calibrating })，都没找到时给 null。
 */
export async function startFaceTracking({ source = 'camera', mirror = true, fps = 30, calibrationFrames = 20, body = true, fullBody = false, poseModel = fullBody ? 'full' : 'lite', onParams = () => {}, onFrame = () => {}, onEvent = () => {} } = {}) {
  const [landmarker, poser, hander] = await Promise.all([getLandmarker(), body ? getPoseLandmarker(poseModel) : null, fullBody ? getHandLandmarker() : null]);
  const src = source === 'camera' ? await openCamera() : { el: source, release: () => {} };
  const mapper = self.FaceMapping.createFaceMapper({ mirror, calibrationFrames });

  const stats = { frames: 0, detected: 0, bodyDetected: 0, fps: 0, lastFeatures: null, lastBody: null, lastParams: null, inferMs: 0, poseMs: 0, bodyRejected: 0, bodyEnabled: !!poser, handMs: 0, handsDetected: 0, handsEnabled: !!hander, lastFrame: null };
  let goodPose = null, goodAt = 0;
  let hands = { left: null, right: null };
  const handsAge = { left: 0, right: 0 };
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
    if (fullBody && poser) {
      detectBody(ts);
      const got = stats.lastPoseRaw;
      if (got.lm && self.BodySolver.plausible(got.lm, lm, w / h)) { goodPose = got; goodAt = now; } else {
        // 认错或漏了一下：先沿用上一次正常的姿势，超过半秒回到待机
        if (got.lm) stats.bodyRejected += 1;
        stats.lastPoseRaw = goodPose && now - goodAt < 500 ? goodPose : { lm: null, world: null };
      }
    }
    if (!lm && fullBody && stats.lastPoseRaw && stats.lastPoseRaw.lm) {
      // 站远了、转过身，脸认不出来但身体还在：身体继续跟
      stats.lastParams = null;
      detectHands(ts, w / h);
      emit(null);
      return;
    }
    if (!lm) {
      // 偶尔丢一两帧不算丢脸；连续 0.5 秒没脸才交还给待机动作。
      if (!faceLost) { if (!lostSince) lostSince = now; if (now - lostSince > 500) { faceLost = true; onParams(null); onFrame(null); onEvent('face-lost'); } }
      return;
    }
    lostSince = 0;
    if (faceLost) { faceLost = false; onEvent('face-found'); }
    stats.detected += 1;

    if (!fullBody && poser) detectBody(ts);
    const poseLm = (stats.lastPoseRaw && stats.lastPoseRaw.lm) || null;
    const out = mapper.update(lm, now, w / h, poseLm, w / h, stats.lastPoseRaw && stats.lastPoseRaw.world);
    stats.lastFaceRaw = lm;
    stats.lastFeatures = out.features;
    stats.lastBody = out.body;
    stats.lastParams = out.params;
    if (wasCalibrating && !mapper.calibrating) onEvent('calibrated', mapper.baseline);
    wasCalibrating = mapper.calibrating;
    onParams(out.params);
    if (fullBody) { detectHands(ts, w / h); emit(out.params); }
  }

  function detectBody(ts) {
    const p0 = performance.now();
    const pr = poser.detectForVideo(src.el, ts);
    stats.poseMs = performance.now() - p0;
    stats.lastPoseRaw = { lm: pr.landmarks && pr.landmarks[0], world: pr.worldLandmarks && pr.worldLandmarks[0] };
    if (stats.lastPoseRaw.lm) stats.bodyDetected += 1;
  }
  // 手隔一帧识别一次，省一半时间；偶尔漏一次时沿用上次结果，连续漏 5 次才放下
  function detectHands(ts, aspect) {
    if (!hander || stats.frames % 2) return;
    const p0 = performance.now();
    const r = hander.detectForVideo(src.el, ts);
    stats.handMs = performance.now() - p0;
    const got = self.BodySolver.assignHands(r.landmarks, r.worldLandmarks, stats.lastPoseRaw && stats.lastPoseRaw.lm, aspect);
    if (got.left || got.right) stats.handsDetected += 1;
    for (const k of ['left', 'right']) { if (got[k]) { hands[k] = got[k]; handsAge[k] = 0; } else if (++handsAge[k] > 5) hands[k] = null; }
  }
  function emit(params) {
    const pose = stats.lastPoseRaw && stats.lastPoseRaw.lm ? stats.lastPoseRaw : null;
    // 只有脸也在的时候才校准：只有身体时校准永远不会结束，零点会一直跟着人跑
    stats.lastFrame = { params: mapper.calibrating ? null : params, pose, hands: { ...hands }, calibrating: mapper.calibrating && !!params };
    onFrame(stats.lastFrame);
  }
  rafId = requestAnimationFrame(tick);

  return {
    stats,
    get calibrating() { return mapper.calibrating; },
    get baseline() { return mapper.baseline; },
    recalibrate() { mapper.recalibrate(); wasCalibrating = true; },
    setMirror(v) { mapper.mirror = v; },
    stop() { stopped = true; cancelAnimationFrame(rafId); src.release(); onParams(null); onFrame(null); },
  };
}

/**
 * 演示源：不开摄像头，用一张人像照片在画布上做歪头、左右平移的动画，当作"假摄像头"喂给面捕。
 */
export async function createPortraitDemoSource(imageUrl, { width = 640, height = 480, fit = 0.9 } = {}) {
  const img = new Image();
  img.src = imageUrl;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const scale = Math.min(width / img.naturalWidth, height / img.naturalHeight) * fit;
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
