// 把一段跳舞画面逐帧细看一遍，不赶实时：先认人体，再把脸和两只手单独放大认（全身入镜时它们只有几十个像素）。
// 输出每帧的原始识别结果，交给 dance-clean.js 前后对照着纠错。
// 依赖页面先加载 face-mapping.js（FaceMapping）和 body-solver.js（BodySolver）。
import { FilesetResolver, FaceLandmarker, PoseLandmarker, HandLandmarker } from '../../node_modules/@mediapipe/tasks-vision/vision_bundle.mjs';
import { createEnhancer } from './enhance.mjs';
import { panBetween } from './camera-pan.mjs';

const at = (p) => new URL(p, import.meta.url).href;

async function models() {
  const files = await FilesetResolver.forVisionTasks(at('../../node_modules/@mediapipe/tasks-vision/wasm'));
  const make = async (Kind, file, more) => {
    const opts = (delegate) => ({ baseOptions: { modelAssetPath: at(`../../vendor/${file}`), delegate }, runningMode: 'VIDEO', ...more });
    try { return await Kind.createFromOptions(files, opts('GPU')); } catch { return Kind.createFromOptions(files, opts('CPU')); }
  };
  // 脸每帧重新找：连着跟踪时一旦锁歪，后面几十帧都是歪的
  // 自己开一套，不和实时面捕共用：识别器会记住上一帧，时间戳也必须一直往前走
  const [pose, face, left, right] = await Promise.all([
    make(PoseLandmarker, 'pose_landmarker_full.task', { numPoses: 1 }),
    make(FaceLandmarker, 'face_landmarker.task', { numFaces: 1, outputFacialTransformationMatrixes: true, runningMode: 'IMAGE' }),
    make(HandLandmarker, 'hand_landmarker.task', { numHands: 1 }), make(HandLandmarker, 'hand_landmarker.task', { numHands: 1 }),
  ]);
  return { pose, face, left, right, close() { for (const m of [pose, face, left, right]) m.close(); } };
}

/** 脸和身体是两个模型各认各的：两眼的位置、歪头的角度对得上才算数。body(k)：身体第 k 点在脸部小画布里的位置 */
export function facesAgree(face, body) {
  const eye = (a, b) => [(face[a].x + face[b].x) / 2, (face[a].y + face[b].y) / 2], [r, l] = [eye(33, 133), eye(362, 263)], [R, L] = [body(5), body(2)];
  const size = Math.hypot(face[10].x - face[152].x, face[10].y - face[152].y), off = Math.hypot((r[0] + l[0] - R[0] - L[0]) / 2, (r[1] + l[1] - R[1] - L[1]) / 2), wide = Math.hypot(L[0] - R[0], L[1] - R[1]);
  if (off > 0.3 * size) return false;
  const tilt = Math.atan2(l[1] - r[1], l[0] - r[0]) - Math.atan2(L[1] - R[1], L[0] - R[0]); return wide < 0.15 * size || Math.abs(Math.atan2(Math.sin(tilt), Math.cos(tilt))) < 0.35; // 侧脸时两眼挨着，角度不准，不比
}

/** 逐帧看背景漂了多少（占画面宽、高的比例），人所在的方框不看 */
function createPan(aspect) {
  const W = 240, H = Math.round(W / aspect), c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true }); c.width = W; c.height = H; g.imageSmoothingQuality = 'high'; let last = null;
  return (img, lm) => {
    g.drawImage(img, 0, 0, W, H); const d = g.getImageData(0, 0, W, H).data, now = new Float32Array(W * H), was = last; for (let i = 0; i < now.length; i++) now[i] = 0.3 * d[4 * i] + 0.59 * d[4 * i + 1] + 0.11 * d[4 * i + 2]; last = now;
    if (!was || !lm) return [0, 0]; const xs = lm.map((p) => p.x), ys = lm.map((p) => p.y), [x, y] = panBetween(was, now, W, H, [(Math.min(...xs) - 0.04) * W, (Math.min(...ys) - 0.06) * H, (Math.max(...xs) + 0.04) * W, (Math.max(...ys) + 0.04) * H]); return [x / W, y / H];
  };
}

/** 以 (cx, cy) 为中心、边长 side 的方块（画面像素）放大成小画布 */
function createCrop(px) {
  const c = document.createElement('canvas'); c.width = c.height = px; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  return (img, cx, cy, side) => { g.fillStyle = '#777'; g.fillRect(0, 0, px, px); const k = px / side; g.setTransform(k, 0, 0, k, -(cx - side / 2) * k, -(cy - side / 2) * k); g.drawImage(img, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0); return c; };
}

/**
 * source：{ width, height, duration（秒）, frameAt(秒) → 能画到画布上的东西 }
 * mirror：角色像照镜子一样跳（自己对着摄像头录的）还是和画面同侧（现成的视频）
 * 返回 { fps, aspect, mirror, frames: [{ lm, world, params, hands: { left, right }, pan }] }，没认出来的是 null；pan：镜头让背景比上一帧漂了多少
 */
export async function scanDance(source, { fps = 30, mirror = false, onProgress = () => {}, cancelled = () => false } = {}) {
  const { width: w, height: h } = source, aspect = w / h, n = Math.max(1, Math.floor(source.duration * fps + 1e-6)), m = await models();
  const mapper = self.FaceMapping.createFaceMapper({ mirror, calibrationFrames: 0 }), enhancer = createEnhancer(), faceCrop = createCrop(256), handCrop = createCrop(224), pan = createPan(aspect), frames = [];
  let head = null, turn = performance.now();
  try {
    for (let i = 0; i < n; i++) {
      if (cancelled()) return null;
      const ts = Math.round((i * 1000) / fps) + 1, pic = await source.frameAt(i / fps), img = enhancer.process(pic, w, h, head);
      const r = m.pose.detectForVideo(img, ts), lm = r.landmarks[0], world = r.worldLandmarks[0], f = { lm: lm || null, world: world || null, params: null, hands: { left: null, right: null }, pan: pan(pic, lm) };
      if (lm) {
        const P = (k) => [lm[k].x * w, lm[k].y * h], d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), torso = Math.max(d(P(11), P(12)), 0.6 * d(P(11), P(23)), 0.6 * d(P(12), P(24)), 24); // 侧身时肩宽很小，看躯干长
        const [nx, ny] = [7, 8, 0].reduce((s, k) => [s[0] + P(k)[0] / 3, s[1] + P(k)[1] / 3], [0, 0]), side = torso * 1.15;
        const fr = m.face.detect(faceCrop(img, nx, ny, side)), fl = fr.faceLandmarks[0];
        if (fl && facesAgree(fl, (k) => [(P(k)[0] - nx) / side + 0.5, (P(k)[1] - ny) / side + 0.5])) {
          f.params = mapper.update(fl, ts, 1, null, aspect, null, fr.facialTransformationMatrixes?.[0]?.data).params;
          f.facePx = Math.hypot(fl[10].x - fl[152].x, fl[10].y - fl[152].y) * side; // 脸在原画面里有多高（像素），太小时眼睛看不清
          head = fl.map((p) => ({ x: (nx + (p.x - 0.5) * side) / w, y: (ny + (p.y - 0.5) * side) / h })); // 提亮时按脸的亮度算
        }
        for (const [k, wr, el, finger] of [['left', 15, 13, 19], ['right', 16, 14, 20]]) {
          if ((lm[wr].visibility ?? 1) < 0.3 || lm[wr].x < -0.02 || lm[wr].x > 1.02 || lm[wr].y < -0.02 || lm[wr].y > 1.02) continue;
          const [a, b, c] = [P(wr), P(finger), P(el)], s = torso * 1.2, cx = a[0] + (b[0] - a[0]) * 0.6 + (a[0] - c[0]) * 0.08, cy = a[1] + (b[1] - a[1]) * 0.6 + (a[1] - c[1]) * 0.08;
          const hr = m[k].detectForVideo(handCrop(img, cx, cy, s), ts), hl = hr.landmarks[0];
          if (hl && Math.hypot(cx + (hl[0].x - 0.5) * s - a[0], cy + (hl[0].y - 0.5) * s - a[1]) < s * 0.3) f.hands[k] = hr.worldLandmarks[0]; // 离这只手腕太远的是别处的手
        }
      }
      frames.push(f);
      if (performance.now() - turn > 100) { onProgress((i + 1) / n); await new Promise((ok) => setTimeout(ok)); turn = performance.now(); } // 让一让，进度条才画得出来
    }
  } finally { m.close(); }
  return { fps, aspect, mirror, frames };
}

/** 视频文件（<video> 能放的）→ 逐帧取画面。先整个读进来：不支持分段读取的网址没法跳到指定时间，画面会一直停在第一帧 */
export async function videoSource(from) {
  const file = from instanceof Blob ? from : await fetch(from).then((r) => { if (!r.ok) throw new Error('视频读不到'); return r.blob(); }), url = URL.createObjectURL(file);
  const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.playsInline = true; v.src = url;
  await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('这个视频放不出来，换成 mp4 试试')); });
  if (!v.videoWidth) throw new Error('这个文件里没有画面');
  if (!Number.isFinite(v.duration) || !v.seekable.length || v.seekable.end(0) < v.duration - 0.5) throw new Error('这个视频没法逐帧看，换成 mp4 试试');
  return { width: v.videoWidth, height: v.videoHeight, duration: v.duration, el: v, async frameAt(t) { const to = Math.min(t + 0.001, Math.max(0, v.duration - 0.001)); if (Math.abs(v.currentTime - to) > 1e-4) { const done = new Promise((ok) => { v.onseeked = ok; }); v.currentTime = to; await done; if (Math.abs(v.currentTime - to) > 0.1) throw new Error('视频跳不到指定的时间'); } return v; }, close() { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); } };
}
