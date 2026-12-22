// 面捕对比演示：左边是"你"（真实人脸关键点重建的面部 + 3D 骨架身体，按自拍镜像显示），右边是 Live2D 角色。
// 动作脚本驱动假人脸 + 假身体 → 真实的换算代码（FaceMapping）→ 角色参数。
//   实时播放：demo/index.html            点击画面从头播放；?t=秒 从某个时间点开始
//   逐帧录制：demo/index.html?record=1    每帧 POST 给 dev-server，再用 ffmpeg 合成视频
import { FaceLandmarker } from '../node_modules/@mediapipe/tasks-vision/vision_bundle.mjs';

const QS = new URLSearchParams(location.search);
const RECORD = QS.has('record');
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
// 每个动作返回 { head: FaceRig.pose 参数, body: BodyRig.pose 参数 }；cam 决定两边的取景：body 全身 / wide 头肩 / close 脸部特写
const ease = (x) => x * x * (3 - 2 * x);
const env = (t, d, k = 0.45) => ease(Math.min(1, Math.max(0, Math.min(t / k, (d - t) / k))));
const pulse = (t, at, w) => Math.max(0, 1 - Math.abs(t - at) / w); // 三角脉冲
const talk = (t) => Math.abs(Math.sin(t * 9.5)) * (0.55 + 0.45 * Math.sin(t * 2.3) ** 2);
const swing = (t, d) => Math.sin((t / d) * Math.PI * 2) * env(t, d); // 先往一边、再往另一边

const ACTIONS = [
  { name: '校准', short: '校准', cam: 'body', hint: '先保持正脸、坐正约 1 秒，把这个姿势记为零点', dur: 2.2, pose: () => ({}) },
  { name: '只转头', short: '只转头', cam: 'body', hint: '肩膀没动 → 角色只转头，身体不跟', dur: 3.6, pose: (t, d) => ({ head: { yaw: 28 * swing(t, d) } }) },
  { name: '转身（头和身体一起）', short: '转身', cam: 'body', hint: '肩膀也转了 → 身体才跟着转；头相对身体基本不动', dur: 3.8, pose: (t, d) => ({ body: { bodyYaw: 26 * swing(t, d) } }) },
  { name: '抬头', short: '抬头', cam: 'wide', hint: '鼻尖相对两眼和额头的位置变化 → ParamAngleY', dur: 2.2, pose: (t, d) => ({ head: { pitch: 16 * env(t, d) } }) },
  { name: '低头', short: '低头', cam: 'wide', hint: '低头时 AngleY 变负，头发物理跟着晃', dur: 2.2, pose: (t, d) => ({ head: { pitch: -16 * env(t, d) } }) },
  { name: '只歪头', short: '歪头', cam: 'body', hint: '两眼连线的倾角 → ParamAngleZ，身体不动', dur: 3.2, pose: (t, d) => ({ head: { roll: 16 * swing(t, d) } }) },
  { name: '身体侧倾', short: '侧倾', cam: 'body', hint: '两肩连线的倾角 → ParamBodyAngleZ，头跟着身体走', dur: 3.4, pose: (t, d) => ({ body: { bodyRoll: 14 * swing(t, d) } }) },
  { name: '眨眼', short: '眨眼', cam: 'close', hint: '上下眼睑距离 ÷ 眼宽，低于阈值就是闭眼', dur: 2.4, pose: (t) => { const b = Math.max(pulse(t, 0.7, 0.16), pulse(t, 1.6, 0.16)); return { head: { blinkA: b, blinkB: b } }; } },
  { name: '眨单眼', short: '单眼眨', cam: 'close', hint: '两眼分开算，差得多就不取平均 → 角色 wink', dur: 2.4, pose: (t, d) => ({ head: { blinkA: env(t - 0.4, d - 0.9, 0.18) } }) },
  { name: '眼珠左右看', short: '看左右', cam: 'close', hint: '虹膜在眼眶里的相对位置 → ParamEyeBallX', dur: 3.2, pose: (t, d) => ({ head: { gazeX: Math.sin((t / 2.4) * Math.PI * 2) * env(t, d) } }) },
  { name: '张嘴说话', short: '说话', cam: 'close', hint: '先张大「啊」，再说话：唇缝高度 ÷ 嘴宽 → ParamMouthOpenY', dur: 4.2,
    pose: (t, d) => ({ head: { jaw: t < 1.6 ? env(t, 1.6, 0.3) : talk(t) * env(t - 1.6, d - 1.6, 0.3) } }) },
  { name: '微笑', short: '微笑', cam: 'close', hint: '嘴角上扬 → 嘴型 + 眯眼 + 脸红一起动', dur: 2.6, pose: (t, d) => ({ head: { smile: env(t, d) } }) },
  { name: '开口大笑', short: '大笑', cam: 'close', hint: '笑 + 张嘴：嘴型变成大大的笑口', dur: 2.6, pose: (t, d) => ({ head: { smile: env(t, d), jaw: 0.75 * env(t, d) } }) },
  { name: '挑眉', short: '挑眉', cam: 'close', hint: '眉毛到眼睛的距离 → ParamBrowLY / BrowRY', dur: 2.4, pose: (t, d) => ({ head: { brow: env(t, d) } }) },
  { name: '举手', short: '举手', cam: 'body', hint: '上臂张开、前臂朝上 → 角色先张开手臂，前臂举过 130° 换成举手的那套手臂', dur: 3.0,
    pose: (t, d) => { const e = env(t, d); return { body: { armL: { abd: 8 + 80 * e, bend: 4 + 70 * e } } }; } },
  { name: '挥手', short: '挥手', cam: 'body', hint: '举着手左右摆前臂 → 角色举着法杖跟着挥，配合笑', dur: 3.4,
    pose: (t, d) => { const e = env(t, d); return { head: { smile: 0.7 * e }, body: { armL: { abd: 8 + 82 * e, bend: 4 + (76 + 26 * Math.sin(t * 9)) * e } } }; } },
  { name: '组合：边转身边说话', short: '组合', cam: 'body', hint: '头、身体、手臂、表情同时工作，One Euro 滤波去抖', dur: 5,
    pose: (t, d) => {
      const e = env(t, d);
      const b = Math.max(pulse(t, 1.3, 0.14), pulse(t, 3.4, 0.14));
      return {
        head: { yaw: 14 * Math.sin(t * 1.9) * e, pitch: 5 * Math.sin(t * 2.1) * e, jaw: talk(t) * 0.8 * e, smile: 0.4 * e, blinkA: b, blinkB: b },
        body: { bodyYaw: 18 * Math.sin(t * 1.1) * e, bodyRoll: 5 * Math.sin(t * 0.9) * e, armR: { abd: 8 + 30 * (0.5 + 0.5 * Math.sin(t * 2.2)) * e, bend: 20 * e } },
      };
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
  { id: 'ParamBodyAngleX', label: '身体转向', range: [-10, 10], color: C.purple, deg: true },
  { id: 'ParamBodyAngleZ', label: '身体侧倾', range: [-10, 10], color: C.purple, deg: true },
  { id: '_armSL_abd', label: '上臂（屏幕左）', range: [0, 180], color: C.purple, deg: true },
  { id: '_armSL_fore', label: '前臂（屏幕左）', range: [0, 200], color: C.purple, deg: true },
  { id: 'ParamEyeROpen', label: '左眼睁开', range: [0, 1], color: C.green },
  { id: 'ParamEyeLOpen', label: '右眼睁开', range: [0, 1], color: C.green },
  { id: 'ParamEyeBallX', label: '眼珠', range: [-1, 1], color: C.green },
  { id: 'ParamMouthOpenY', label: '张嘴', range: [0, 1], color: C.orange },
  { id: 'ParamMouthForm', label: '嘴型（笑）', range: [-1, 1], color: C.orange },
  { id: 'ParamEyeLSmile', label: '眯眼（笑）', range: [0, 1], color: C.orange },
  { id: 'ParamBrowLY', label: '眉毛', range: [-1, 1], color: C.coral },
];

// ---------- 准备：底模、换算器、角色 ----------
const base = await (await fetch('base-face.json')).json();
const rig = FaceRig.createRig(base.landmarks, base.width, base.height);
const bodyRig = BodyRig.createBodyRig(rig);
const TESS = FaceLandmarker.FACE_LANDMARKS_TESSELATION;
const newMapper = () => FaceMapping.createFaceMapper({ mirror: true, calibrationFrames: 20 });
let mapper = newMapper();

const L2D_W = 380, L2D_H = 470;
// 角色镜头：s = 相对"宽度撑满"的放大倍数，y = 上边裁掉模型高度的比例
// ?model=Hiyori 换回 Hiyori。各模型头的位置不同，镜头分开调。
const MODEL = QS.get('model') || 'Mao';
const CAMS = {
  Hiyori: { body: { s: 1.3, y: 0.0 }, wide: { s: 2.6, y: 0.06 }, close: { s: 5.2, y: 0.13 } },
  Mao: { body: { s: 1.2, y: 0.0 }, wide: { s: 2.0, y: 0.08 }, close: { s: 3.4, y: 0.135 } },
};
const CAM = CAMS[MODEL] || CAMS.Hiyori;
{ const z = QS.get('cam'); if (z) { const [k, zs, zy] = z.split(','); CAM[k] = { s: +zs, y: +zy }; } } // ?cam=close,4.2,0.17 调镜头
const cam = { ...CAM.body };
const app = new PIXI.Application({
  view: document.getElementById('l2d'), width: L2D_W, height: L2D_H, resolution: 2.4,
  backgroundAlpha: 0, antialias: true, preserveDrawingBuffer: true, autoStart: false,
});
app.ticker.stop();
const model = await PIXI.live2d.Live2DModel.from(`../models/${MODEL}/${MODEL}.model3.json`, { autoInteract: false, autoUpdate: false });
app.stage.addChild(model);
function applyCam() {
  const s = (L2D_W / model.internalModel.width) * cam.s;
  model.scale.set(s);
  model.x = (L2D_W - model.internalModel.width * s) / 2;
  model.y = -model.internalModel.height * s * cam.y;
}
applyCam();
let faceParams = null;
const core = model.internalModel.coreModel;
// 通用参数 → 模型自己的参数（和桌宠同一份 renderer/rigs.js）
const newRig = () => PetRigs.detectRig(PetRigs.paramIds(core));
let modelRig = newRig();
model.internalModel.on('beforeModelUpdate', () => {
  if (!faceParams) return;
  const { params, parts } = modelRig.apply(faceParams);
  for (const [id, v] of Object.entries(params)) core.setParameterValueById(id, v);
  for (const [id, v] of Object.entries(parts)) core.setPartOpacityById(id, v);
});

// ---------- 画面 ----------
const view = document.getElementById('view');
const ctx = view.getContext('2d');

// 左边面板的取景：脸部特写（按脸框）和全身（从额头到两髋）两档，随动作平滑切换
const neutral = bodyRig.pose({ face: rig.pose({}) });
const PX = (p) => ({ x: p.x * base.width, y: p.y * base.height });
const ovalPts = rig.sets.oval.map((i) => PX(neutral.face[i]));
const faceTop = Math.min(...ovalPts.map((p) => p.y)), faceBot = Math.max(...ovalPts.map((p) => p.y));
const faceCx = (Math.min(...ovalPts.map((p) => p.x)) + Math.max(...ovalPts.map((p) => p.x))) / 2;
const hipY = PX(neutral.pose[23]).y;
const PANEL = { x: 40, y: 168, w: 480, h: 452 };
const LEFT_CAM = {
  close: { scale: (PANEL.h * 0.72) / (faceBot - faceTop), cy: (faceTop + faceBot) / 2 - 10 / ((PANEL.h * 0.72) / (faceBot - faceTop)) },
  wide: { scale: (PANEL.h * 0.5) / (faceBot - faceTop), cy: (faceTop + faceBot) / 2 + (faceBot - faceTop) * 0.35 },
  body: null,
};
{
  // 全身：从头顶到髋部都在标签下面的区域里，左右要放得下平举的手臂（肩宽一半 + 上臂 + 前臂约 7 个眼距）
  const top = 56, bottom = 36, U = bodyRig.unit;
  const h = hipY + U * 0.4 - faceTop;
  const scale = Math.min((PANEL.h - top - bottom) / h, (PANEL.w / 2 - 14) / (U * 7.2));
  const y0 = top + (PANEL.h - top - bottom - h * scale) / 2; // 竖直方向居中
  LEFT_CAM.body = { scale, cy: faceTop + (PANEL.h / 2 - y0) / scale };
}
const lcam = { ...LEFT_CAM.body };
// 镜像：x 取反，和自拍画面一致
const toPanel = (p) => {
  const q = PX(p);
  return { x: PANEL.x + PANEL.w / 2 - (q.x - faceCx) * lcam.scale, y: PANEL.y + PANEL.h / 2 + (q.y - lcam.cy) * lcam.scale };
};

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

const SKIN = '#e8b896', SHIRT = '#3e5c9a', SHIRT_DARK = '#2f4a80';

function drawBody(B, F) {
  const I = bodyRig.IDS;
  const u = bodyRig.unit * lcam.scale; // 两眼间距在面板上的长度
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // 脖子：从下巴连到两肩中点
  const neck = { x: (B[I.lS].x + B[I.rS].x) / 2, y: (B[I.lS].y + B[I.rS].y) / 2 };
  ctx.strokeStyle = '#d9a888'; ctx.lineWidth = u * 1.5;
  ctx.beginPath(); ctx.moveTo(F[152].x, F[152].y - u * 0.6); ctx.lineTo(neck.x, neck.y); ctx.stroke();
  // 躯干
  ctx.fillStyle = SHIRT;
  ctx.beginPath();
  const lS = B[I.lS], rS = B[I.rS], lH = B[I.lH], rH = B[I.rH];
  ctx.moveTo(lS.x, lS.y); ctx.lineTo(rS.x, rS.y); ctx.lineTo(rH.x, rH.y + u); ctx.lineTo(lH.x, lH.y + u); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = SHIRT; ctx.lineWidth = u * 1.1; ctx.beginPath(); ctx.moveTo(lS.x, lS.y); ctx.lineTo(rS.x, rS.y); ctx.stroke();
  // 领口
  ctx.fillStyle = '#d9a888';
  ctx.beginPath(); ctx.moveTo(neck.x - u * 0.75, neck.y - u * 0.3); ctx.lineTo(neck.x + u * 0.75, neck.y - u * 0.3); ctx.lineTo(neck.x, neck.y + u * 0.9); ctx.closePath(); ctx.fill();
  // 手臂和手
  for (const [S, E, Wr, Pk, Ix, Th] of [[I.lS, I.lE, I.lW, I.lP, I.lI, I.lT], [I.rS, I.rE, I.rW, I.rP, I.rI, I.rT]]) {
    ctx.strokeStyle = SHIRT_DARK; ctx.lineWidth = u * 0.95;
    ctx.beginPath(); ctx.moveTo(B[S].x, B[S].y); ctx.lineTo(B[E].x, B[E].y); ctx.lineTo(B[Wr].x, B[Wr].y); ctx.stroke();
    // 手掌 + 四指 + 拇指
    ctx.strokeStyle = SKIN; ctx.fillStyle = SKIN;
    const palm = { x: (B[Wr].x + B[Ix].x + B[Pk].x) / 3, y: (B[Wr].y + B[Ix].y + B[Pk].y) / 3 };
    ctx.beginPath(); ctx.arc(palm.x, palm.y, u * 0.42, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = u * 0.2;
    for (const k of [Ix, Pk]) { ctx.beginPath(); ctx.moveTo(palm.x, palm.y); ctx.lineTo(B[k].x, B[k].y); ctx.stroke(); }
    const mid = { x: (B[Ix].x + B[Pk].x) / 2, y: (B[Ix].y + B[Pk].y) / 2 };
    ctx.beginPath(); ctx.moveTo(palm.x, palm.y); ctx.lineTo(mid.x + (mid.x - palm.x) * 0.15, mid.y + (mid.y - palm.y) * 0.15); ctx.stroke();
    ctx.lineWidth = u * 0.24; ctx.beginPath(); ctx.moveTo(palm.x, palm.y); ctx.lineTo(B[Th].x, B[Th].y); ctx.stroke();
  }
  // 人体关键点
  ctx.fillStyle = 'rgba(184, 132, 245, 0.95)';
  for (const k of [I.lS, I.rS, I.lE, I.rE, I.lW, I.rW, I.lH, I.rH]) { ctx.beginPath(); ctx.arc(B[k].x, B[k].y, 3.2, 0, Math.PI * 2); ctx.fill(); }
  ctx.strokeStyle = 'rgba(184, 132, 245, 0.6)'; ctx.lineWidth = 1.5;
  for (const [a, b] of [[I.lS, I.rS], [I.lS, I.lE], [I.lE, I.lW], [I.rS, I.rE], [I.rE, I.rW], [I.lS, I.lH], [I.rS, I.rH], [I.lH, I.rH]]) {
    ctx.beginPath(); ctx.moveTo(B[a].x, B[a].y); ctx.lineTo(B[b].x, B[b].y); ctx.stroke();
  }
}

function drawFace(P) {
  const s = rig.sets;
  // 皮肤
  const g = ctx.createRadialGradient(P[1].x, P[1].y - 30, 20, P[1].x, P[1].y, 260 * (lcam.scale / LEFT_CAM.close.scale));
  g.addColorStop(0, '#f2d2b6'); g.addColorStop(1, '#d9a888');
  const H_ = hull(P.slice(0, 468));
  ctx.fillStyle = g; ctx.beginPath(); H_.forEach((q, k) => (k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath(); ctx.fill();
  const z = lcam.scale / LEFT_CAM.close.scale; // 线宽随取景缩放
  // 网格
  ctx.strokeStyle = 'rgba(120, 70, 50, 0.16)'; ctx.lineWidth = 0.7 * z; ctx.beginPath();
  for (const { start, end } of TESS) { ctx.moveTo(P[start].x, P[start].y); ctx.lineTo(P[end].x, P[end].y); }
  ctx.stroke();
  // 眉毛
  ctx.strokeStyle = '#4a2c1e'; ctx.lineWidth = 7 * z; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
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
    ctx.strokeStyle = '#2b1a12'; ctx.lineWidth = 3 * z;
    line(P, [eye.lower[0], ...eye.upper, eye.lower[eye.lower.length - 1]]); ctx.stroke();
  }
  // 鼻梁
  ctx.strokeStyle = 'rgba(120, 70, 50, 0.45)'; ctx.lineWidth = 2.5 * z; line(P, s.noseLine.slice(3)); ctx.stroke();
  // 嘴
  ctx.fillStyle = '#c2584f'; poly(P, s.lipsOuter); ctx.fill();
  ctx.fillStyle = '#3a1010'; poly(P, s.lipsInner); ctx.fill();
  // 关键点
  ctx.fillStyle = 'rgba(126, 240, 196, 0.75)';
  const r = Math.max(0.8, 1.3 * z);
  for (let i = 0; i < 468; i += 2) { ctx.beginPath(); ctx.arc(P[i].x, P[i].y, r, 0, Math.PI * 2); ctx.fill(); }
}

function drawPerson(faceLm, poseLm) {
  const { x, y, w, h } = PANEL;
  ctx.save();
  ctx.fillStyle = C.ink; roundRect(x, y, w, h, 24); ctx.fill();
  ctx.clip();
  ctx.fillStyle = '#2a2a2a';
  for (let gx = x + 14; gx < x + w; gx += 22) for (let gy = y + 14; gy < y + h; gy += 22) { ctx.beginPath(); ctx.arc(gx, gy, 1.2, 0, Math.PI * 2); ctx.fill(); }
  const F = faceLm.map(toPanel);
  const B = poseLm.map(toPanel);
  drawBody(B, F);
  drawFace(F);
  ctx.restore();
  chip(x + 16, y + 16, '你（模拟摄像头 · 镜像）', C.mint, C.green);
  ctx.font = `600 13px ${FONT}`; ctx.fillStyle = '#8d8a94';
  ctx.fillText('人脸 478 点 + 人体 33 点 · MediaPipe 格式', x + 18, y + h - 18);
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
    const y = y0 + 32 + k * 30;
    const has = params && params[b.id] !== undefined;
    const v = has ? params[b.id] : 0;
    const [lo, hi] = b.range;
    ctx.font = `700 13px ${FONT}`; ctx.fillStyle = has ? C.ink : '#b5b1aa'; ctx.fillText(b.label, x, y);
    ctx.font = `800 13px ${FONT}`; ctx.textAlign = 'right';
    const txt = !has ? '—' : hi > 1 && (b.deg || hi >= 30) ? `${v >= 0 ? '+' : ''}${v.toFixed(0)}°` : hi > 1 ? v.toFixed(1) : v.toFixed(2);
    ctx.fillText(txt, x + w, y); ctx.textAlign = 'left';
    const ty = y + 6, th = 7;
    ctx.fillStyle = C.track; roundRect(x, ty, w, th, 3.5); ctx.fill();
    if (!has) return;
    const toX = (val) => x + ((Math.min(hi, Math.max(lo, val)) - lo) / (hi - lo)) * w;
    const zero = lo < 0 ? toX(0) : x;
    const vx = toX(v);
    ctx.fillStyle = b.color;
    roundRect(Math.min(zero, vx), ty, Math.max(3, Math.abs(vx - zero)), th, 3.5); ctx.fill();
    if (lo < 0) { ctx.fillStyle = C.ink; ctx.fillRect(zero - 1, ty - 2, 2, th + 4); }
  });
}

function drawStrip(t, cur) {
  const x = 40, y = 640, w = 1200, h = 52;
  ctx.fillStyle = C.ink; roundRect(x, y, w, h, 12); ctx.fill();
  ctx.font = `700 13px ${FONT}`;
  const pads = ACTIONS.map((a) => ctx.measureText(a.short).width + 20);
  const gap = (w - 24 - pads.reduce((s, p) => s + p, 0)) / (ACTIONS.length - 1);
  let cx = x + 12;
  ACTIONS.forEach((a, k) => {
    const active = a === cur, done = t >= a.start + a.dur;
    ctx.fillStyle = active ? C.cream : done ? '#3a3a3a' : '#262626';
    roundRect(cx, y + 11, pads[k], 30, 15); ctx.fill();
    ctx.fillStyle = active ? C.ink : done ? '#bdbab4' : '#77746f';
    ctx.textBaseline = 'middle'; ctx.fillText(a.short, cx + 10, y + 26.5); ctx.textBaseline = 'alphabetic';
    cx += pads[k] + gap;
  });
  // 总进度
  ctx.fillStyle = C.track; roundRect(x, y + h + 10, w, 4, 2); ctx.fill();
  ctx.fillStyle = C.orange; roundRect(x, y + h + 10, Math.max(4, (w * t) / TOTAL), 4, 2); ctx.fill();
}

function drawHeader(t, cur, calibrating) {
  const idx = ACTIONS.indexOf(cur) + 1;
  ctx.font = `800 13px ${FONT}`; ctx.fillStyle = C.ink;
  ctx.fillText('FACE + BODY TRACKING → LIVE2D', 40, 46);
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

function render(t, params, faceLm, poseLm, calibrating) {
  const cur = actionAt(t);
  ctx.setTransform(SS, 0, 0, SS, 0, 0);
  const bg = ctx.createRadialGradient(W * 0.5, H * 0.35, 50, W * 0.5, H * 0.4, W * 0.75);
  bg.addColorStop(0, '#ffffff'); bg.addColorStop(1, C.paper);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  drawHeader(t, cur, calibrating);
  drawPerson(faceLm, poseLm);
  drawCharacter();
  drawBars(params);
  drawStrip(t, cur);
}

// ---------- 一帧 ----------
function frameAt(t) {
  const cur = actionAt(t);
  const a = cur.pose(t - cur.start, cur.dur);
  return bodyRig.pose({ ...(a.body || {}), face: rig.pose(a.head || {}) });
}

function step(t, dtMs) {
  const cur = actionAt(t);
  const r = frameAt(t);
  const out = mapper.update(r.face, t * 1000, rig.aspect, r.pose, rig.aspect, r.world);
  // 校准完成前不驱动角色，保持待机动作
  faceParams = mapper.calibrating ? null : out.params;
  // 两边镜头平滑推拉（按时间常数，录制和实时一致）
  const k = 1 - Math.exp((-dtMs / 1000) * 4);
  const tc = CAM[cur.cam], tl = LEFT_CAM[cur.cam];
  cam.s += (tc.s - cam.s) * k; cam.y += (tc.y - cam.y) * k;
  lcam.scale += (tl.scale - lcam.scale) * k; lcam.cy += (tl.cy - lcam.cy) * k;
  applyCam();
  model.update(dtMs);
  app.renderer.render(app.stage);
  render(t, faceParams, r.face, r.pose, mapper.calibrating);
}

function restart() {
  mapper = newMapper();
  modelRig = newRig();
  faceParams = null;
}

if (!RECORD && !QS.has('snap')) {
  // ?t=秒：从这个时间点开始播（调镜头、看某个动作用）。先用自然姿势喂满校准，否则会把中途的动作当零点。
  const startAt = Number(QS.get('t') || 0);
  if (startAt > 0) { const n = bodyRig.pose({ face: rig.pose({}) }); for (let i = 0; i < 40; i++) mapper.update(n.face, i * 33 - 2000, rig.aspect, n.pose, rig.aspect, n.world); }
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
} else if (QS.has('snap')) {
  // ?record=1&snap=3.4,12 抽帧：和录制完全相同的逐帧计算，只把指定时刻存成 demo/out/snap-<秒>.jpg（960 宽）
  const want = QS.get('snap').split(',').map(Number).map((x) => Math.round(x * FPS));
  const last = Math.max(...want);
  window.__rec = { total: last + 1, done: 0, finished: false };
  const small = document.createElement('canvas'); small.width = 960; small.height = 540;
  for (let i = 0; i <= last; i++) {
    step(i / FPS, 1000 / FPS);
    if (want.includes(i)) {
      small.getContext('2d').drawImage(view, 0, 0, 960, 540);
      const blob = await new Promise((r) => small.toBlob(r, 'image/jpeg', 0.88));
      await fetch(`/__save?path=demo/out/snap-${(i / FPS).toFixed(1)}.jpg`, { method: 'POST', body: blob });
    }
    window.__rec.done = i + 1;
  }
  window.__rec.finished = true;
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
