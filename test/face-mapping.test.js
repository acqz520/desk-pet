// 关键点 → Live2D 参数的单测。用人工构造的"正脸"关键点，再施加歪头、转头、闭眼等变化，检查参数方向和大小。
const test = require('node:test');
const assert = require('node:assert/strict');
const { features, toParams, OneEuro, createFaceMapper, IDX } = require('../renderer/tracking/face-mapping.js');

// 正脸模板（归一化图像坐标，x 向右、y 向下）。A = 图像左侧 = 被拍者右边。
const TEMPLATE = {
  [IDX.eyeA.outer]: [0.35, 0.40], [IDX.eyeA.inner]: [0.45, 0.40], [IDX.eyeA.top]: [0.40, 0.385], [IDX.eyeA.bottom]: [0.40, 0.415],
  [IDX.eyeB.outer]: [0.65, 0.40], [IDX.eyeB.inner]: [0.55, 0.40], [IDX.eyeB.top]: [0.60, 0.385], [IDX.eyeB.bottom]: [0.60, 0.415],
  [IDX.nose]: [0.50, 0.46], [IDX.chin]: [0.50, 0.65], [IDX.forehead]: [0.50, 0.25],
  [IDX.browA]: [0.40, 0.35], [IDX.browB]: [0.60, 0.35],
  [IDX.lipTop]: [0.50, 0.55], [IDX.lipBottom]: [0.50, 0.56], [IDX.mouthA]: [0.45, 0.555], [IDX.mouthB]: [0.55, 0.555],
  [IDX.iris[0]]: [0.40, 0.40], [IDX.iris[1]]: [0.60, 0.40],
};

function face(overrides = {}) {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  for (const [i, [x, y]] of Object.entries({ ...TEMPLATE, ...overrides })) lm[i] = { x, y, z: 0 };
  return lm;
}

// 在图像里绕 (0.5, 0.5) 旋转 deg 度。y 向下，所以正角度在画面上是顺时针。
function rotate(lm, deg) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return lm.map(({ x, y, z }) => ({ x: 0.5 + (x - 0.5) * c - (y - 0.5) * s, y: 0.5 + (x - 0.5) * s + (y - 0.5) * c, z }));
}

const BASE = features(face());
const params = (lm, mirror = true) => toParams(features(lm), BASE, mirror);
const near = (actual, expected, tol, msg) => assert.ok(Math.abs(actual - expected) <= tol, `${msg}: 期望 ${expected}±${tol}，实际 ${actual}`);

test('正脸：角度、视线、表情都在零点，眼睛全开，嘴闭着', () => {
  const p = params(face());
  for (const k of ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamEyeBallX', 'ParamEyeBallY', 'ParamMouthForm', 'ParamBrowLY', 'ParamBrowRY']) near(p[k], 0, 1e-9, k);
  near(p.ParamEyeLOpen, 1, 1e-9, 'ParamEyeLOpen');
  near(p.ParamEyeROpen, 1, 1e-9, 'ParamEyeROpen');
  near(p.ParamMouthOpenY, 0, 1e-9, 'ParamMouthOpenY');
});

test('画面里顺时针歪头 15°：镜像时角色逆时针歪（AngleZ 为负），其它参数不受影响', () => {
  const lm = rotate(face(), 15);
  near(features(lm).roll, 15, 0.01, 'roll');
  const p = params(lm, true);
  near(p.ParamAngleZ, -15, 0.01, '镜像 AngleZ');
  near(p.ParamAngleX, 0, 1e-6, '歪头不应带出转头');
  near(p.ParamAngleY, 0, 1e-6, '歪头不应带出点头');
  near(p.ParamEyeLOpen, 1, 1e-6, '歪头不应影响睁眼');
  near(params(lm, false).ParamAngleZ, 15, 0.01, '不镜像 AngleZ');
});

test('鼻尖偏向图像右侧（被拍者向自己左边转头）：镜像时角色转向屏幕左边', () => {
  const p = params(face({ [IDX.nose]: [0.54, 0.46] }));
  assert.ok(p.ParamAngleX < -10, `AngleX 应明显为负，实际 ${p.ParamAngleX}`);
  assert.ok(p.ParamBodyAngleX < 0, '身体跟着转');
  assert.ok(params(face({ [IDX.nose]: [0.54, 0.46] }), false).ParamAngleX > 10, '不镜像时反过来');
});

test('低头（鼻尖往下移）：AngleY 为负；抬头为正', () => {
  assert.ok(params(face({ [IDX.nose]: [0.50, 0.50] })).ParamAngleY < -10, '低头');
  assert.ok(params(face({ [IDX.nose]: [0.50, 0.43] })).ParamAngleY > 10, '抬头');
});

test('闭上图像左侧那只眼（被拍者右眼）：镜像时屏幕右侧的眼闭上，也就是 ParamEyeLOpen', () => {
  const lm = face({ [IDX.eyeA.top]: [0.40, 0.399], [IDX.eyeA.bottom]: [0.40, 0.401] });
  const p = params(lm, true);
  near(p.ParamEyeLOpen, 0, 1e-6, '镜像：屏幕右侧眼');
  near(p.ParamEyeROpen, 1, 1e-6, '镜像：屏幕左侧眼');
  const q = params(lm, false);
  near(q.ParamEyeROpen, 0, 1e-6, '不镜像：屏幕左侧眼');
});

test('两眼都半闭：取平均，同步眨眼', () => {
  const p = params(face({
    [IDX.eyeA.top]: [0.40, 0.392], [IDX.eyeA.bottom]: [0.40, 0.408],
    [IDX.eyeB.top]: [0.60, 0.391], [IDX.eyeB.bottom]: [0.60, 0.409],
  }));
  assert.ok(p.ParamEyeLOpen > 0 && p.ParamEyeLOpen < 1, `半闭，实际 ${p.ParamEyeLOpen}`);
  assert.equal(p.ParamEyeLOpen, p.ParamEyeROpen);
});

test('张嘴和笑', () => {
  near(params(face({ [IDX.lipBottom]: [0.50, 0.60] })).ParamMouthOpenY, 1, 1e-6, '张大嘴');
  assert.ok(params(face({ [IDX.mouthA]: [0.45, 0.545], [IDX.mouthB]: [0.55, 0.545] })).ParamMouthForm > 0.5, '嘴角上扬 = 笑');
  assert.ok(params(face({ [IDX.mouthA]: [0.45, 0.562], [IDX.mouthB]: [0.55, 0.562] })).ParamMouthForm < -0.3, '嘴角下垂');
});

test('笑：除了嘴角，还要带上眯眼和脸红；不笑、撇嘴时都为 0', () => {
  const smile = params(face({ [IDX.mouthA]: [0.45, 0.545], [IDX.mouthB]: [0.55, 0.545] }));
  assert.ok(smile.ParamEyeLSmile > 0.4 && smile.ParamEyeRSmile > 0.4, `眯眼 ${smile.ParamEyeLSmile}`);
  assert.ok(smile.ParamCheek > 0.4, `脸红 ${smile.ParamCheek}`);
  const neutral = params(face());
  assert.equal(neutral.ParamEyeLSmile, 0);
  assert.equal(neutral.ParamCheek, 0);
  const frown = params(face({ [IDX.mouthA]: [0.45, 0.562], [IDX.mouthB]: [0.55, 0.562] }));
  assert.equal(frown.ParamEyeLSmile, 0);
  assert.equal(frown.ParamCheek, 0);
});

test('张嘴灵敏度：唇缝到嘴宽的 35% 就算张到最大', () => {
  // 模板嘴宽 0.1，下唇移到 0.585 → 唇缝 0.035 = 35%
  near(params(face({ [IDX.lipBottom]: [0.50, 0.585] })).ParamMouthOpenY, 1, 1e-6, '35% 张满');
});

test('眼珠看向图像右侧：镜像时角色看屏幕左边', () => {
  const p = params(face({ [IDX.iris[0]]: [0.42, 0.40], [IDX.iris[1]]: [0.62, 0.40] }));
  assert.ok(p.ParamEyeBallX < -0.5, `EyeBallX 应为负，实际 ${p.ParamEyeBallX}`);
  assert.ok(params(face({ [IDX.iris[0]]: [0.40, 0.392], [IDX.iris[1]]: [0.60, 0.392] })).ParamEyeBallY > 0.3, '虹膜往上 = 看上');
});

test('挑起图像左侧的眉毛：镜像时屏幕右侧眉毛（BrowLY）上扬', () => {
  const p = params(face({ [IDX.browA]: [0.40, 0.33] }));
  assert.ok(p.ParamBrowLY > 0.3, `BrowLY 应上扬，实际 ${p.ParamBrowLY}`);
  near(p.ParamBrowRY, 0, 1e-6, '另一侧不动');
});

test('图像宽高比不同时，正脸结果不变', () => {
  const p = toParams(features(face(), 4 / 3), features(face(), 4 / 3));
  near(p.ParamAngleX, 0, 1e-9, 'AngleX');
  near(p.ParamAngleZ, 0, 1e-9, 'AngleZ');
});

test('One Euro：阶跃最终收敛，抖动被压小', () => {
  const f = new OneEuro({ minCutoff: 1.2, beta: 0.02 });
  let v = 0;
  for (let t = 0; t <= 3000; t += 33) v = f.filter(t === 0 ? 0 : 10, t);
  near(v, 10, 0.05, '阶跃收敛');
  const g = new OneEuro({ minCutoff: 1.2, beta: 0.02 });
  let maxDev = 0;
  for (let i = 0; i < 300; i++) {
    const out = g.filter(5 + (i % 2 ? 1 : -1), i * 33); // ±1 的抖动
    if (i > 30) maxDev = Math.max(maxDev, Math.abs(out - 5));
  }
  assert.ok(maxDev < 0.5, `抖动幅度应被压到 0.5 以下，实际 ${maxDev}`);
});

test('换算器：校准期间头还在动，不拿动着的帧当基线，等稳住了再定', () => {
  const m = createFaceMapper({ calibrationFrames: 5 });
  let t = 0;
  // 前 10 帧从歪 12° 摆回 0°，持续在动
  for (let i = 0; i < 10; i++) m.update(rotate(face(), 12 - i * 1.2), (t += 33));
  assert.equal(m.calibrating, true, '一直在动，不应结束校准');
  for (let i = 0; i < 5; i++) m.update(face(), (t += 33));
  assert.equal(m.calibrating, false, '稳住 5 帧后结束校准');
  // 允许 1° 以内的误差（头刚停下时最后一两帧的余动），要防的是把歪着 12° 的头当零点。
  near(m.baseline.roll, 0, 1, '基线取稳住后的姿势');
});

test('换算器：前几帧校准，之后以校准姿势为零点', () => {
  // 用户正常坐姿就有点歪头、低头，校准后应当视为零点。
  const tilted = rotate(face({ [IDX.nose]: [0.50, 0.47] }), 8);
  const m = createFaceMapper({ calibrationFrames: 5 });
  let out;
  for (let i = 0; i < 40; i++) out = m.update(tilted, i * 33);
  assert.equal(m.calibrating, false);
  near(out.params.ParamAngleZ, 0, 0.01, '校准后 AngleZ');
  near(out.params.ParamAngleY, 0, 0.01, '校准后 AngleY');
  assert.equal(m.update(null, 2000), null, '没检测到脸返回 null');
  m.recalibrate();
  assert.equal(m.calibrating, true);
});
