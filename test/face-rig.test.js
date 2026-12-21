// 演示用假人脸 → 换算 → 参数的方向检查：确保演示视频里角色的反应和左边的人脸一致（镜像）。
// 需要 demo/base-face.json（由 demo/tools/extract-base.html 生成），没有就跳过。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { features, toParams } = require('../renderer/tracking/face-mapping.js');
const { createRig } = require('../demo/face-rig.js');

const file = path.join(__dirname, '../demo/base-face.json');
const skip = !fs.existsSync(file) && '缺 demo/base-face.json';
const base = !skip && JSON.parse(fs.readFileSync(file, 'utf8'));
const rig = base && createRig(base.landmarks, base.width, base.height);
const feat = (opts) => features(rig.pose(opts), rig.aspect);
const BASE = base && feat({});
const P = (opts) => toParams(feat(opts), BASE, true);

test('自然表情：嘴是合上的，参数都在零点附近', { skip }, () => {
  const p = P({});
  assert.equal(p.ParamMouthOpenY, 0);
  assert.equal(p.ParamEyeLOpen, 1);
});

test('向自己左边转头 25°：镜像后角色转向屏幕左边，识别出的角度在 15–35° 之间', { skip }, () => {
  const p = P({ yaw: 25 });
  assert.ok(p.ParamAngleX < -15 && p.ParamAngleX > -35, `AngleX=${p.ParamAngleX}`);
  assert.ok(P({ yaw: -25 }).ParamAngleX > 15, '反方向');
  assert.ok(Math.abs(p.ParamAngleZ) < 3, `转头不应带出歪头 ${p.ParamAngleZ}`);
});

test('转头时眼睛盯着镜头：不应被算成眼珠看向一边，也不应被算成挑眉', { skip }, () => {
  for (const yaw of [28, -28]) {
    const p = P({ yaw });
    assert.ok(Math.abs(p.ParamEyeBallX) < 0.2, `yaw=${yaw} EyeBallX=${p.ParamEyeBallX}`);
    assert.ok(Math.abs(p.ParamBrowLY) < 0.15 && Math.abs(p.ParamBrowRY) < 0.15, `yaw=${yaw} Brow=${p.ParamBrowLY},${p.ParamBrowRY}`);
  }
});

test('张嘴、大笑时下巴下移：不应被算成抬头，也不应影响眉毛', { skip }, () => {
  for (const opts of [{ jaw: 1 }, { jaw: 0.75, smile: 1 }]) {
    const p = P(opts);
    assert.ok(Math.abs(p.ParamAngleY) < 3, `${JSON.stringify(opts)} AngleY=${p.ParamAngleY}`);
    assert.ok(Math.abs(p.ParamBrowLY) < 0.15, `${JSON.stringify(opts)} BrowLY=${p.ParamBrowLY}`);
  }
  // 单纯张嘴「啊」不是笑
  const ah = P({ jaw: 1 });
  assert.ok(Math.abs(ah.ParamMouthForm) < 0.2, `张嘴 MouthForm=${ah.ParamMouthForm}`);
  assert.ok(ah.ParamEyeLSmile < 0.15, `张嘴 EyeLSmile=${ah.ParamEyeLSmile}`);
});

test('笑的时候眼睛跟着眯一点（笑眼），不笑时全开', { skip }, () => {
  const p = P({ smile: 1 });
  assert.ok(p.ParamEyeLOpen < 0.85 && p.ParamEyeLOpen > 0.3, `笑 EyeLOpen=${p.ParamEyeLOpen}`);
  assert.equal(P({}).ParamEyeLOpen, 1);
});

test('抬头为正，低头为负', { skip }, () => {
  assert.ok(P({ pitch: 18 }).ParamAngleY > 8, `抬头 ${P({ pitch: 18 }).ParamAngleY}`);
  assert.ok(P({ pitch: -18 }).ParamAngleY < -8, `低头 ${P({ pitch: -18 }).ParamAngleY}`);
});

test('画面里顺时针歪头 15°：角色逆时针（AngleZ≈-15）', { skip }, () => {
  const z = P({ roll: 15 }).ParamAngleZ;
  assert.ok(Math.abs(z + 15) < 1.5, `AngleZ=${z}`);
});

test('闭眼和单眼眨：图像左侧那只眼 → 屏幕右侧 ParamEyeLOpen', { skip }, () => {
  const both = P({ blinkA: 1, blinkB: 1 });
  assert.ok(both.ParamEyeLOpen < 0.1 && both.ParamEyeROpen < 0.1, JSON.stringify(both));
  const wink = P({ blinkA: 1 });
  assert.ok(wink.ParamEyeLOpen < 0.1 && wink.ParamEyeROpen > 0.9, JSON.stringify(wink));
});

test('看向图像右侧：角色看屏幕左边', { skip }, () => {
  assert.ok(P({ gazeX: 1 }).ParamEyeBallX < -0.5, `${P({ gazeX: 1 }).ParamEyeBallX}`);
  assert.ok(P({ gazeX: -1 }).ParamEyeBallX > 0.5);
});

test('张嘴、笑、挑眉', { skip }, () => {
  assert.ok(P({ jaw: 1 }).ParamMouthOpenY > 0.8, `张嘴 ${P({ jaw: 1 }).ParamMouthOpenY}`);
  assert.ok(P({ jaw: 0.5 }).ParamMouthOpenY > 0.2, '半张');
  assert.ok(P({ smile: 1 }).ParamMouthForm > 0.6, `笑 ${P({ smile: 1 }).ParamMouthForm}`);
  const b = P({ brow: 1 });
  assert.ok(b.ParamBrowLY > 0.5 && b.ParamBrowRY > 0.5, `挑眉 ${b.ParamBrowLY} ${b.ParamBrowRY}`);
});

test('抬头、低头不应被算成笑或撇嘴（2026-12-21 演示里抬头时嘴型是 -0.69）', { skip }, () => {
  for (const pitch of [16, -16]) {
    const p = P({ pitch });
    assert.ok(Math.abs(p.ParamMouthForm) < 0.15, `pitch=${pitch} MouthForm=${p.ParamMouthForm}`);
  }
  assert.ok(P({ pitch: 16, smile: 1 }).ParamMouthForm > 0.6, '抬头时笑仍然认得出');
});
