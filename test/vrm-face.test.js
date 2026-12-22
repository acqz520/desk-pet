const test = require('node:test');
const assert = require('node:assert');
const mod = import('../renderer/vrm-face.mjs');

const P = { ParamMouthForm: 0, ParamMouthOpenY: 0, ParamEyeLOpen: 1, ParamEyeROpen: 1, ParamEyeBallX: 0, ParamEyeBallY: 0, ParamBrowLY: 0, ParamBrowRY: 0 };
const range = (max, scale) => ({ max, scale });
// 数值取自两个真实模型的 VRMC_vrm 声明
const PIXIV = { look: { type: 'bone', h: range(90, 10), v: range(90, 10) }, relaxedIsSmile: true, happyOpensMouth: true, surprisedBinary: false };
const SEED = { look: { type: 'expression', h: range(90, 1), v: range(90, 1) }, relaxedIsSmile: false, happyOpensMouth: false, surprisedBinary: true };
const out = (deg, r) => r.scale * Math.min(1, Math.abs(deg) / r.max);

test('眼睛看到头时，眼球骨骼至少转 8°，表情式视线至少到 0.8', async () => {
  const { gaze } = await mod;
  assert.ok(out(gaze(1, 0, PIXIV).yaw, PIXIV.look.h) >= 8);
  assert.ok(out(gaze(0, 1, PIXIV).pitch, PIXIV.look.v) >= 8);
  assert.ok(out(gaze(1, 0, SEED).yaw, SEED.look.h) >= 0.8);
});
test('输出范围很大的模型不会把眼球转过头', async () => {
  const { gaze } = await mod;
  const t = { ...PIXIV, look: { type: 'bone', h: range(90, 90), v: range(90, 90) } };
  assert.ok(out(gaze(1, 0, t).yaw, t.look.h) <= 15);
});
test('往上看是负 pitch（three-vrm 里 pitch 为负时触发 lookUp），看屏幕右是正 yaw', async () => {
  const { gaze } = await mod;
  assert.ok(gaze(0, 1, PIXIV).pitch < 0 && gaze(0, -1, PIXIV).pitch > 0);
  assert.ok(gaze(1, 0, SEED).yaw > 0);
});
test('relaxed 不是微笑的模型（开关式的 >_<）：微笑改用 happy', async () => {
  const { faceTargets } = await mod;
  const smile = { ...P, ParamMouthForm: 1, ParamEyeLOpen: 0.6, ParamEyeROpen: 0.6 };
  const s = faceTargets(smile, SEED);
  assert.equal(s.relaxed, 0); assert.ok(s.happy > 0.5);
  const x = faceTargets(smile, PIXIV);
  assert.equal(x.relaxed, 1); assert.equal(x.happy, 0);
});
test('happy 不带张嘴的模型：大笑时嘴照样张开；带张嘴的不重复叠加', async () => {
  const { faceTargets } = await mod;
  const laugh = { ...P, ParamMouthForm: 1, ParamMouthOpenY: 1 };
  assert.ok(faceTargets(laugh, SEED).aa > 0.8);
  assert.ok(faceTargets(laugh, PIXIV).aa < 0.3);
});
test('没表情时全是 0', async () => {
  const { faceTargets } = await mod;
  for (const v of Object.values(faceTargets(P, SEED))) assert.ok(Math.abs(v) < 1e-9);
});
