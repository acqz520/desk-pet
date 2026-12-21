// 面捕对比演示：左边是"你"（真实人脸关键点重建的面部，按自拍镜像显示），右边是 Live2D 角色。
// 动作脚本驱动假人脸 → 真实的换算代码（FaceMapping）→ 角色参数。
//   实时播放：demo/index.html          点击画面从头播放
//   逐帧录制：demo/index.html?record=1  每帧 POST 给 dev-server，再用 ffmpeg 合成视频
import { FaceLandmarker } from '../node_modules/@mediapipe/tasks-vision/vision_bundle.mjs';

const RECORD = new URLSearchParams(location.search).has('record');
const FPS = 30;
const W = 1280, H = 720, SS = 1.5; // 逻辑尺寸 1280×720，画到 1920×1080

// ---------- 配色（海报风：纸色底、深墨、少量强调色） ----------
const C = {
  paper: '#f5f4f1', ink: '#161616', sub: '#77746f', track: '#e4e0d8',
  blue: '#4f6be0', orange: '#f55706', purple: '#b884f5', green: '#0c4a37', coral: '#ff6b57',
  cream: '#f6ebc6', mint: '#d4eadf', lilac: '#e4d4f8',
};
const FONT = '-apple-system, "PingFang SC", "Helvetica Neue", sans-serif';

// ---------- 动作脚本 ----------
const ease = (x) => x * x * (3 - 2 * x);
const env = (t, d, k = 0.45) => ease(Math.min(1, Math.max(0, Math.min(t / k, (d - t) / k))));
const pulse = (t, at, w) => Math.max(0, 1 - Math.abs(t - at) / w); // 三角脉冲
const talk = (t) => Math.abs(Math.sin(t * 9.5)) * (0.55 + 0.45 * Math.sin(t * 2.3) ** 2);

const ACTIONS = [
  { name: '校准', hint: '先保持正脸约 1 秒，把这个姿势记为零点', dur: 2.2, pose: () => ({}) },
  { name: '向左转头', hint: '你往自己的左边转 → 角色转向屏幕左边（像照镜子）', dur: 2.4, pose: (t, d) => ({ yaw: 28 * env(t, d) }) },
  { name: '向右转头', hint: '你往自己的右边转 → 角色转向屏幕右边', dur: 2.4, pose: (t, d) => ({ yaw: -28 * env(t, d) }) },
  { name: '抬头', hint: '鼻尖相对两眼和下巴的位置变化 → ParamAngleY', dur: 2.2, pose: (t, d) => ({ pitch: 16 * env(t, d) }) },
  { name: '低头', hint: '低头时 AngleY 变负，头发物理跟着晃', dur: 2.2, pose: (t, d) => ({ pitch: -16 * env(t, d) }) },
  { name: '左右歪头', hint: '两眼连线的倾角 → ParamAngleZ', dur: 3.2, pose: (t, d) => ({ roll: 16 * Math.sin((t / 2.6) * Math.PI * 2) * env(t, d) }) },
  { name: '眨眼', close: true, hint: '上下眼睑距离 ÷ 眼宽，低于阈值就是闭眼', dur: 2.4, pose: (t) => { const b = Math.max(pulse(t, 0.7, 0.16), pulse(t, 1.6, 0.16)); return { blinkA: b, blinkB: b }; } },
  { name: '眨单眼', close: true, hint: '两眼分开算，差得多就不取平均 → 角色 wink', dur: 2.4, pose: (t, d) => ({ blinkA: env(t - 0.4, d - 0.9, 0.18) }) },
  { name: '眼珠左右看', close: true, hint: '虹膜在眼眶里的相对位置 → ParamEyeBallX', dur: 3.2, pose: (t, d) => ({ gazeX: Math.sin((t / 2.4) * Math.PI * 2) * env(t, d) }) },
  { name: '张嘴说话', close: true, hint: '先张大「啊」，再说话：唇缝高度 ÷ 嘴宽 → ParamMouthOpenY', dur: 4.2,
    pose: (t, d) => ({ jaw: t < 1.6 ? env(t, 1.6, 0.3) : talk(t) * env(t - 1.6, d - 1.6, 0.3) }) },
  { name: '微笑', close: true, hint: '嘴角上扬 → 嘴型 + 眯眼 + 脸红一起动', dur: 2.6, pose: (t, d) => ({ smile: env(t, d) }) },
  { name: '开口大笑', close: true, hint: '笑 + 张嘴：嘴型变成大大的笑口', dur: 2.6, pose: (t, d) => ({ smile: env(t, d), jaw: 0.75 * env(t, d) }) },
  { name: '挑眉', close: true, hint: '眉毛到眼睛的距离 → ParamBrowLY / BrowRY', dur: 2.4, pose: (t, d) => ({ brow: env(t, d) }) },
  { name: '组合：边转头边说话', hint: '所有通道同时工作，One Euro 滤波去抖', dur: 4.6, pose: (t, d) => {
    const e = env(t, d);
    const b = Math.max(pulse(t, 1.3, 0.14), pulse(t, 3.4, 0.14));
    return { yaw: 22 * Math.sin(t * 1.4) * e, pitch: 6 * Math.sin(t * 2.1) * e, roll: 6 * Math.sin(t * 1.1) * e, jaw: talk(t) * 0.8 * e, smile: 0.4 * e, blinkA: b, blinkB: b, gazeX: 0.4 * Math.sin(t * 1.7) * e };
  } },
];
let acc = 0;
for (const a of ACTIONS) { a.start = acc; acc += a.dur; }
const TOTAL = acc;
const actionAt = (t) => ACTIONS.find((a) => t < a.start + a.dur) || ACTIONS[ACTIONS.length - 1];

// 右侧参数条
const BARS = [
  { id: 'ParamAngleX', label: '转头', range: [-30, 30], color: C.blue },
  { id: 'ParamAngleY', label: '点头', range: [-30, 30], color: C.blue },
  { id: 'ParamAngleZ', label: '歪头', range: [-30, 30], color: C.blue },
  { id: 'ParamEyeROpen', label: '左眼睁开', range: [0, 1], color: C.green },
  { id: 'ParamEyeLOpen', label: '右眼睁开', range: [0, 1], color: C.green },
  { id: 'ParamEyeBallX', label: '眼珠', range: [-1, 1], color: C.purple },
  { id: 'ParamMouthOpenY', label: '张嘴', range: [0, 1], color: C.orange },
  { id: 'ParamMouthForm', label: '嘴型（笑）', range: [-1, 1], color: C.orange },
  { id: 'ParamEyeLSmile', label: '眯眼（笑）', range: [0, 1], color: C.orange },
  { id: 'ParamBrowLY', label: '眉毛', range: [-1, 1], color: C.coral },
];

// ---------- 准备：底模、换算器、角色 ----------
const base = await (await fetch('base-face.json')).json();
const rig = FaceRig.createRig(base.landmarks, base.width, base.height);
const TESS = FaceLandmarker.FACE_LANDMARKS_TESSELATION;
let mapper = FaceMapping.createFaceMapper({ mirror: true, calibrationFrames: 20 });

const L2D_W = 380, L2D_H = 470;
// 镜头：s = 相对"宽度撑满"的放大倍数，y = 上边裁掉模型高度的比例。头肩景用于转头，脸部特写用于眼睛和嘴。
const CAM = { wide: { s: 2.6, y: 0.06 }, close: { s: 5.2, y: 0.13 } };
{ const z = new URLSearchParams(location.search).get('close'); if (z) { const [zs, zy] = z.split(',').map(Number); CAM.close = { s: zs, y: zy }; } }
const cam = { ...CAM.wide };
const app = new PIXI.Application({
  view: document.getElementById('l2d'), width: L2D_W, height: L2D_H, resolution: 2.4,
  backgroundAlpha: 0, antialias: true, preserveDrawingBuffer: true, autoStart: false,
});
app.ticker.stop();
const model = await PIXI.live2d.Live2DModel.from('../models/Hiyori/Hiyori.model3.json', { autoInteract: false, autoUpdate: false });
app.stage.addChild(model);
{
  // 镜头拉到头肩，表情看得清（?zoom=s,y 可调）
  applyCam();
}
function applyCam() {
  const s = (L2D_W / model.internalModel.width) * cam.s;
  model.scale.set(s);
  model.x = (L2D_W - model.internalModel.width * s) / 2;
  model.y = -model.internalModel.height * s * cam.y;
}
let faceParams = null;
const core = model.internalModel.coreModel;
model.internalModel.on('beforeModelUpdate', () => {
  if (faceParams) for (const [id, v] of Object.entries(faceParams)) core.setParameterValueById(id, v);
});

// ---------- 画面 ----------
const view = document.getElementById('view');
const ctx = view.getContext('2d');

// 人脸面板的取景：按自然表情时的脸框固定，转头时能看出脸在动
const neutral = rig.pose({});
const px = (p) => ({ x: p.x * base.width, y: p.y * base.height });
const ovalPts = rig.sets.oval.map((i) => px(neutral[i]));
const fb = {
  x0: Math.min(...ovalPts.map((p) => p.x)), x1: Math.max(...ovalPts.map((p) => p.x)),
  y0: Math.min(...ovalPts.map((p) => p.y)), y1: Math.max(...ovalPts.map((p) => p.y)),
};
const FACE_PANEL = { x: 40, y: 168, w: 480, h: 452 };
const faceScale = (FACE_PANEL.h * 0.72) / (fb.y1 - fb.y0);
const faceCx = (fb.x0 + fb.x1) / 2, faceCy = (fb.y0 + fb.y1) / 2;
// 镜像：x 取反，和自拍画面一致
const toPanel = (p) => ({
  x: FACE_PANEL.x + FACE_PANEL.w / 2 - (p.x * base.width - faceCx) * faceScale,
  y: FACE_PANEL.y + FACE_PANEL.h / 2 + 10 + (p.y * base.height - faceCy) * faceScale,
});

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function poly(pts, ids) {
  ctx.beginPath();
  ids.forEach((i, k) => (k ? ctx.lineTo(pts[i].x, pts[i].y) : ctx.moveTo(pts[i].x, pts[i].y)));
  ctx.closePath();
}
function line(pts, ids) {
  ctx.beginPath();
  ids.forEach((i, k) => (k ? ctx.lineTo(pts[i].x, pts[i].y) : ctx.moveTo(pts[i].x, pts[i].y)));
}
function chip(x, y, text, bg, fg) {
  ctx.font = `700 15px ${FONT}`;
  const w = ctx.measureText(text).width + 24;
  ctx.fillStyle = bg; roundRect(x, y, w, 30, 15); ctx.fill();
  ctx.fillStyle = fg; ctx.textBaseline = 'middle'; ctx.fillText(text, x + 12, y + 15.5);
  ctx.textBaseline = 'alphabetic';
}
function dottedRule(x, y, w) {
  ctx.fillStyle = '#c9c5bd';
  for (let i = 0; i < w; i += 6) { ctx.beginPath(); ctx.arc(x + i, y, 1.1, 0, Math.PI * 2); ctx.fill(); }
}

// 凸包（Andrew 单调链）：转头时脸的外轮廓要包含鼻尖等突出的点，固定的轮廓编号会被鼻子"穿出去"。
function hull(pts) {
  const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of p.reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function drawFace(lm) {
  const P = lm.map(toPanel);
  const { x, y, w, h } = FACE_PANEL;
  ctx.save();
  ctx.fillStyle = C.ink; roundRect(x, y, w, h, 24); ctx.fill();
  ctx.clip();
  // 背景点阵
  ctx.fillStyle = '#2a2a2a';
  for (let gx = x + 14; gx < x + w; gx += 22) for (let gy = y + 14; gy < y + h; gy += 22) { ctx.beginPath(); ctx.arc(gx, gy, 1.2, 0, Math.PI * 2); ctx.fill(); }

  // 皮肤
  const s = rig.sets;
  const g = ctx.createRadialGradient(P[1].x, P[1].y - 30, 20, P[1].x, P[1].y, 260);
  g.addColorStop(0, '#f2d2b6'); g.addColorStop(1, '#d9a888');
  const H_ = hull(P.slice(0, 468));
  ctx.fillStyle = g; ctx.beginPath(); H_.forEach((q, k) => (k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath(); ctx.fill();
  // 网格
  ctx.strokeStyle = 'rgba(120, 70, 50, 0.16)'; ctx.lineWidth = 0.7; ctx.beginPath();
  for (const { start, end } of TESS) { ctx.moveTo(P[start].x, P[start].y); ctx.lineTo(P[end].x, P[end].y); }
  ctx.stroke();
  // 眉毛
  ctx.strokeStyle = '#4a2c1e'; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  line(P, s.browALine); ctx.stroke(); line(P, s.browBLine); ctx.stroke();
  // 眼睛
  for (const [eye, iris] of [[s.eyeA, s.irisA], [s.eyeB, s.irisB]]) {
    ctx.save();
    poly(P, eye.contour); ctx.fillStyle = '#fbfbf8'; ctx.fill(); ctx.clip();
    const c = P[iris[0]];
    const r = Math.max(...iris.slice(1).map((i) => Math.hypot(P[i].x - c.x, P[i].y - c.y))) * 1.05;
    ctx.fillStyle = '#5a3a28'; ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1b100a'; ctx.beginPath(); ctx.arc(c.x, c.y, r * 0.45, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.beginPath(); ctx.arc(c.x - r * 0.35, c.y - r * 0.35, r * 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#2b1a12'; ctx.lineWidth = 3;
    line(P, [eye.lower[0], ...eye.upper, eye.lower[eye.lower.length - 1]]); ctx.stroke();
  }
  // 鼻梁
  ctx.strokeStyle = 'rgba(120, 70, 50, 0.45)'; ctx.lineWidth = 2.5; line(P, s.noseLine.slice(3)); ctx.stroke();
  // 嘴
  ctx.fillStyle = '#c2584f'; poly(P, s.lipsOuter); ctx.fill();
  ctx.fillStyle = '#3a1010'; poly(P, s.lipsInner); ctx.fill();
  // 关键点
  ctx.fillStyle = 'rgba(126, 240, 196, 0.75)';
  for (let i = 0; i < 468; i += 2) { ctx.beginPath(); ctx.arc(P[i].x, P[i].y, 1.3, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
  chip(x + 16, y + 16, '你（模拟摄像头 · 镜像）', C.mint, C.green);
  ctx.font = `600 13px ${FONT}`; ctx.fillStyle = '#8d8a94';
  ctx.fillText('478 个关键点 · MediaPipe Face Mesh 格式', x + 18, y + h - 18);
}

function drawCharacter() {
  const x = 540, y = 168, w = 380, h = 452;
  ctx.fillStyle = C.cream; roundRect(x, y, w, h, 24); ctx.fill();
  // 票券锯齿：左右两边挖半圆
  ctx.fillStyle = C.paper;
  for (const cy of [y + h * 0.35, y + h * 0.65]) {
    ctx.beginPath(); ctx.arc(x, cy, 12, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x + w, cy, 12, 0, Math.PI * 2); ctx.fill();
  }
  ctx.save(); roundRect(x, y, w, h, 24); ctx.clip();
  ctx.drawImage(app.view, x, y - 6, L2D_W, L2D_H);
  ctx.restore();
  chip(x + 16, y + 16, 'Live2D 角色（实时跟随）', '#2b0037', C.lilac);
  // 中间的箭头
  ctx.fillStyle = C.ink; ctx.beginPath();
  ctx.moveTo(520 + 4, 394 - 11); ctx.lineTo(540 - 2, 394); ctx.lineTo(520 + 4, 394 + 11); ctx.closePath(); ctx.fill();
}

function drawBars(params) {
  const x = 944, y0 = 176, w = 296;
  ctx.font = `800 12px ${FONT}`; ctx.fillStyle = C.ink;
  ctx.fillText('LIVE2D 参数', x, y0);
  ctx.font = `600 12px ${FONT}`; ctx.fillStyle = C.sub; ctx.textAlign = 'right';
  ctx.fillText('换算 + 滤波后', x + w, y0); ctx.textAlign = 'left';
  dottedRule(x, y0 + 10, w);
  BARS.forEach((b, k) => {
    const y = y0 + 38 + k * 43;
    const v = params ? params[b.id] ?? 0 : 0;
    const [lo, hi] = b.range;
    ctx.font = `700 15px ${FONT}`; ctx.fillStyle = C.ink; ctx.fillText(b.label, x, y);
    ctx.font = `800 15px ${FONT}`; ctx.textAlign = 'right';
    ctx.fillText(hi > 1 ? `${v >= 0 ? '+' : ''}${v.toFixed(0)}°` : v.toFixed(2), x + w, y); ctx.textAlign = 'left';
    ctx.font = `500 11px ${FONT}`; ctx.fillStyle = '#a8a49d'; ctx.fillText(b.id, x + 80, y);
    const ty = y + 10, th = 10;
    ctx.fillStyle = C.track; roundRect(x, ty, w, th, 5); ctx.fill();
    const toX = (val) => x + ((Math.min(hi, Math.max(lo, val)) - lo) / (hi - lo)) * w;
    const zero = lo < 0 ? toX(0) : x;
    const vx = toX(v);
    ctx.fillStyle = b.color;
    roundRect(Math.min(zero, vx), ty, Math.max(4, Math.abs(vx - zero)), th, 5); ctx.fill();
    if (lo < 0) { ctx.fillStyle = C.ink; ctx.fillRect(zero - 1, ty - 3, 2, th + 6); }
  });
}

function drawStrip(t, cur) {
  const x = 40, y = 640, w = 1200, h = 52;
  ctx.fillStyle = C.ink; roundRect(x, y, w, h, 12); ctx.fill();
  ctx.font = `700 13px ${FONT}`;
  const pads = ACTIONS.map((a) => ctx.measureText(a.name).width + 22);
  const gap = (w - 24 - pads.reduce((s, p) => s + p, 0)) / (ACTIONS.length - 1);
  let cx = x + 12;
  ACTIONS.forEach((a, k) => {
    const active = a === cur, done = t >= a.start + a.dur;
    ctx.fillStyle = active ? C.cream : done ? '#3a3a3a' : '#262626';
    roundRect(cx, y + 11, pads[k], 30, 15); ctx.fill();
    ctx.fillStyle = active ? C.ink : done ? '#bdbab4' : '#77746f';
    ctx.textBaseline = 'middle'; ctx.fillText(a.name, cx + 11, y + 26.5); ctx.textBaseline = 'alphabetic';
    cx += pads[k] + gap;
  });
  // 总进度
  ctx.fillStyle = C.track; roundRect(x, y + h + 10, w, 4, 2); ctx.fill();
  ctx.fillStyle = C.orange; roundRect(x, y + h + 10, Math.max(4, (w * t) / TOTAL), 4, 2); ctx.fill();
}

function drawHeader(t, cur, calibrating) {
  const idx = ACTIONS.indexOf(cur) + 1;
  ctx.font = `800 13px ${FONT}`; ctx.fillStyle = C.ink;
  ctx.fillText('FACE TRACKING → LIVE2D', 40, 46);
  ctx.font = `600 13px ${FONT}`; ctx.fillStyle = C.sub; ctx.textAlign = 'right';
  ctx.fillText('desk-pet · 面捕对比演示（关键点为模拟数据，换算代码与桌宠一致）', 1240, 46); ctx.textAlign = 'left';
  dottedRule(40, 58, 1200);

  ctx.font = `800 64px ${FONT}`; ctx.fillStyle = C.orange;
  ctx.fillText(String(idx).padStart(2, '0'), 40, 138);
  const nx = 40 + ctx.measureText('00').width + 18;
  ctx.font = `800 44px ${FONT}`; ctx.fillStyle = C.ink; ctx.fillText(cur.name, nx, 122);
  ctx.font = `600 17px ${FONT}`; ctx.fillStyle = C.sub;
  ctx.fillText(calibrating ? '校准中…保持不动' : cur.hint, nx + 2, 150);
}

function render(t, params, lm, calibrating) {
  const cur = actionAt(t);
  ctx.setTransform(SS, 0, 0, SS, 0, 0);
  const bg = ctx.createRadialGradient(W * 0.5, H * 0.35, 50, W * 0.5, H * 0.4, W * 0.75);
  bg.addColorStop(0, '#ffffff'); bg.addColorStop(1, C.paper);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  drawHeader(t, cur, calibrating);
  drawFace(lm);
  drawCharacter();
  drawBars(params);
  drawStrip(t, cur);
}

// ---------- 一帧 ----------
function step(t, dtMs) {
  const cur = actionAt(t);
  const lm = rig.pose(cur.pose(t - cur.start, cur.dur));
  const out = mapper.update(lm, t * 1000, rig.aspect);
  // 校准完成前不驱动角色，保持待机动作
  faceParams = mapper.calibrating ? null : out.params;
  // 镜头平滑推拉（按时间常数，录制和实时一致）
  const target = cur.close ? CAM.close : CAM.wide;
  const k = 1 - Math.exp(-dtMs / 1000 * 5);
  cam.s += (target.s - cam.s) * k;
  cam.y += (target.y - cam.y) * k;
  applyCam();
  model.update(dtMs);
  app.renderer.render(app.stage);
  render(t, faceParams, lm, mapper.calibrating);
}

function restart() {
  mapper = FaceMapping.createFaceMapper({ mirror: true, calibrationFrames: 20 });
  faceParams = null;
}

if (!RECORD) {
  // ?t=秒：从这个时间点开始播（调镜头、看某个动作用）。先用正脸喂满校准，否则会把中途的表情当零点。
  const startAt = Number(new URLSearchParams(location.search).get('t') || 0);
  if (startAt > 0) for (let i = 0; i < 40; i++) mapper.update(rig.pose({}), i * 33 - 2000, rig.aspect);
  let t0 = performance.now() - startAt * 1000, last = performance.now();
  view.addEventListener('click', () => { restart(); t0 = performance.now(); });
  const loop = (now) => {
    requestAnimationFrame(loop);
    let t = (now - t0) / 1000;
    if (t >= TOTAL + 1) { restart(); t0 = now; t = 0; }
    step(Math.min(t, TOTAL - 1e-3), Math.min(now - last, 100));
    last = now;
  };
  requestAnimationFrame(loop);
} else {
  // 逐帧确定性渲染：固定 1/30 秒步长，和浏览器是否节流无关
  window.__rec = { total: Math.ceil(TOTAL * FPS), done: 0, finished: false };
  await fetch('/__frames/reset', { method: 'POST' });
  for (let i = 0; i < window.__rec.total; i++) {
    step(i / FPS, 1000 / FPS);
    const blob = await new Promise((r) => view.toBlob(r, 'image/jpeg', 0.92));
    await fetch(`/__frame?i=${i}`, { method: 'POST', body: blob });
    window.__rec.done = i + 1;
  }
  window.__rec.finished = true;
}
window.__demo = { ACTIONS, TOTAL, get mapper() { return mapper; }, get faceParams() { return faceParams; } };
