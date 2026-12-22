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
  assert.equal(p.ParamBodyAngleX, 0, '只转头时身体不动（2026-12-21 起头身分离）');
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

// ---------- 身体（MediaPipe Pose 33 点）----------
const { bodyFeatures } = require('../renderer/tracking/face-mapping.js');
// 人体模板：11/12 = 被拍者左 / 右肩（左肩在图像右侧），13/14 肘，15/16 腕，23/24 髋。
const POSE = {
  11: [0.65, 0.80, 0], 12: [0.35, 0.80, 0],
  13: [0.68, 1.00, 0], 14: [0.32, 1.00, 0],
  15: [0.69, 1.18, 0], 16: [0.31, 1.18, 0],
  23: [0.60, 1.25, 0], 24: [0.40, 1.25, 0],
};
function pose(overrides = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.99 }));
  for (const [i, [x, y, z]] of Object.entries({ ...POSE, ...overrides })) lm[i] = { x, y, z, visibility: 0.99 };
  return lm;
}
const BODY_BASE = { ...BASE, ...bodyFeatures(pose()) };
const bparams = (faceLm, poseLm, mirror = true) => toParams(features(faceLm), BODY_BASE, mirror, poseLm ? bodyFeatures(poseLm) : null);

test('只转头、身体不动：头转，身体参数为 0', () => {
  const p = bparams(face({ [IDX.nose]: [0.54, 0.46] }), pose());
  assert.ok(p.ParamAngleX < -10, `AngleX=${p.ParamAngleX}`);
  near(p.ParamBodyAngleX, 0, 1e-6, '身体不应跟着转');
});

test('没识别到身体时：身体固定为 0，不再跟着头转', () => {
  const p = bparams(face({ [IDX.nose]: [0.54, 0.46] }), null);
  assert.ok(p.ParamAngleX < -10);
  assert.equal(p.ParamBodyAngleX, 0);
  assert.equal(p.ParamBodyAngleZ, 0);
  assert.equal(p.ParamArmLA, undefined, '没识别到身体时不接管手臂');
});

test('整个上半身向自己左边转（左肩往后）：身体转向屏幕左边，头相对身体基本不转', () => {
  // 左肩（图像右侧）离镜头更远 z 变大、右肩更近；转了约 25°
  const t = (25 * Math.PI) / 180, half = 0.15;
  const turned = pose({ 11: [0.5 + half * Math.cos(t), 0.80, half * Math.sin(t)], 12: [0.5 - half * Math.cos(t), 0.80, -half * Math.sin(t)] });
  const bf = bodyFeatures(turned);
  near(bf.bodyYaw, 25, 1, 'bodyYaw');
  // 头和身体一起转：鼻尖偏移对应的头部 yaw 约等于身体
  const noseX = 0.5 + 0.2 * 0.9 * Math.sin(t); // features 里 yaw = asin(nose.x / 0.9)，模板两眼间距 0.2
  const p = bparams(face({ [IDX.nose]: [noseX, 0.46] }), turned);
  assert.ok(p.ParamBodyAngleX < -5, `BodyAngleX=${p.ParamBodyAngleX}`);
  // 头和身体一起转时，头只剩身体死区（5°）那一点相对转角，远小于只转头时的 30
  assert.ok(Math.abs(p.ParamAngleX) <= 6.5, `头相对身体应只剩死区那点，实际 ${p.ParamAngleX}`);
});

test('身体侧倾（画面里右肩更低）：BodyAngleZ 为负（镜像后逆时针），头跟着身体歪时头的相对角度接近 0', () => {
  const lean = (deg) => { const a = (deg * Math.PI) / 180; return pose({ 11: [0.5 + 0.15 * Math.cos(a), 0.80 + 0.15 * Math.sin(a), 0], 12: [0.5 - 0.15 * Math.cos(a), 0.80 - 0.15 * Math.sin(a), 0] }); };
  const p = bparams(rotate(face(), 10), lean(10));
  assert.ok(p.ParamBodyAngleZ < -3.5, `BodyAngleZ=${p.ParamBodyAngleZ}`);
  assert.ok(Math.abs(p.ParamAngleZ) <= 2.5, `头相对身体只剩侧倾死区（2°）那点，AngleZ=${p.ParamAngleZ}`);
});

test('抬起被拍者的左臂（图像右侧）：镜像后屏幕左侧那只手臂（ArmRA）张开，另一只不动', () => {
  const p = bparams(face(), pose({ 13: [0.85, 0.85, 0], 15: [1.0, 0.85, 0] })); // 左臂平举
  assert.ok(p.ParamArmRA > 7, `ArmRA=${p.ParamArmRA}`);
  near(p.ParamArmLA, 0, 1, 'ArmLA');
  const q = bparams(face(), pose({ 13: [0.85, 0.85, 0], 15: [1.0, 0.85, 0] }), false);
  assert.ok(q.ParamArmLA > 7, '不镜像时反过来');
});

test('手臂识别不可信（visibility 低）时不接管手臂', () => {
  const lm = pose();
  lm[13].visibility = 0.1; lm[15].visibility = 0.1;
  const p = toParams(features(face()), BODY_BASE, true, bodyFeatures(lm));
  assert.equal(p.ParamArmRA, undefined);
  assert.ok(p.ParamArmLA !== undefined, '另一只手照常');
});

test('身体识别的小幅抖动（转身 3°、侧倾 1.5°）：身体不动，头也不被带偏', () => {
  const t = (3 * Math.PI) / 180, a = (1.5 * Math.PI) / 180, half = 0.15;
  const jitter = pose({
    11: [0.5 + half * Math.cos(t) * Math.cos(a), 0.80 + half * Math.sin(a), half * Math.sin(t)],
    12: [0.5 - half * Math.cos(t) * Math.cos(a), 0.80 - half * Math.sin(a), -half * Math.sin(t)],
  });
  const p = bparams(face(), jitter);
  assert.equal(p.ParamBodyAngleX, 0, `BodyAngleX=${p.ParamBodyAngleX}`);
  assert.equal(p.ParamBodyAngleZ, 0, `BodyAngleZ=${p.ParamBodyAngleZ}`);
  near(p.ParamAngleX, 0, 1e-6, '头不应被身体抖动带偏');
  near(p.ParamAngleZ, 0, 1e-6, '头不应被身体抖动带偏');
});

test('有 3D 世界坐标时，转身角度用世界坐标算（比图像深度稳）', () => {
  const lm = pose({ 11: [0.65, 0.80, 0.3], 12: [0.35, 0.80, -0.3] }); // 图像深度说转了很多
  const world = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }));
  world[11] = { x: 0.18, y: -0.4, z: 0 }; world[12] = { x: -0.18, y: -0.4, z: 0 }; // 世界坐标说正对镜头
  near(bodyFeatures(lm, 1, world).bodyYaw, 0, 1e-6, 'bodyYaw 用世界坐标');
});

test('眼睛：闭眼时只降到六成的人（戴眼镜、光线暗），眨过一次后也能闭实', () => {
  const { createEyeRange } = require('../renderer/tracking/face-mapping.js');
  const e = createEyeRange(); let t = 0, r; const run = (v, n) => { for (let i = 0; i < n; i++) r = e.update(v, 0.3, (t += 33), 0.033, true); };
  run(0.3, 30); run(0.17, 3); run(0.3, 20);
  assert.ok(r.shut > 0.48, `门槛 ${r.shut}`);
  run(0.19, 60); run(0.3, 5); // 慢慢眯着看两秒，不算眨眼
  assert.ok(r.shut < 0.62);
});

test('整脸矩阵换算成角度：不转为 0，朝图像右侧为正，抬头为正', () => {
  const { matrixAngles } = require('../renderer/tracking/face-mapping.js');
  assert.deepEqual(matrixAngles([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), { yaw: 0, pitch: 0 });
  const s = Math.sin(0.3), c = Math.cos(0.3);
  assert.ok(Math.abs(matrixAngles([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]).yaw - 17.19) < 0.1);
  assert.ok(matrixAngles([1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1]).pitch > 17);
  assert.equal(matrixAngles(null), null);
});
