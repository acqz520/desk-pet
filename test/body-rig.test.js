// 演示用假身体 → 换算 → 参数：头身分离、转身、侧倾、举手的方向和幅度。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createFaceMapper } = require('../renderer/tracking/face-mapping.js');
const { createRig } = require('../demo/face-rig.js');
const { createBodyRig } = require('../demo/body-rig.js');

const file = path.join(__dirname, '../demo/base-face.json');
const skip = !fs.existsSync(file) && '缺 demo/base-face.json';
const base = !skip && JSON.parse(fs.readFileSync(file, 'utf8'));
const face = base && createRig(base.landmarks, base.width, base.height);
const body = base && createBodyRig(face);

// 先用自然姿势校准，再保持某个姿势 3 秒，取最后一帧（滤波收敛后）的参数
function run({ head = {}, ...b } = {}) {
  const m = createFaceMapper({ calibrationFrames: 10 });
  let t = 0, out;
  const frame = (h, bb) => { const r = body.pose({ ...bb, face: face.pose(h) }); return m.update(r.face, (t += 33), face.aspect, r.pose, face.aspect, r.world); };
  for (let i = 0; i < 30; i++) frame({}, {});
  for (let i = 0; i < 90; i++) out = frame(head, b);
  return out.params;
}

test('只转头 25°、身体不动：头转，身体参数为 0', { skip }, () => {
  const p = run({ head: { yaw: 25 } });
  assert.ok(p.ParamAngleX < -20, `AngleX=${p.ParamAngleX}`);
  assert.equal(Math.round(p.ParamBodyAngleX * 100) / 100, 0, `BodyAngleX=${p.ParamBodyAngleX}`);
});

test('整个上半身向自己左边转 25°（头跟着身体）：身体转向屏幕左边，头相对身体只剩死区那点', { skip }, () => {
  const p = run({ bodyYaw: 25 });
  assert.ok(p.ParamBodyAngleX < -8, `BodyAngleX=${p.ParamBodyAngleX}`);
  assert.ok(Math.abs(p.ParamAngleX) <= 7, `AngleX=${p.ParamAngleX}`);
});

test('身体侧倾 12°（头跟着身体）：BodyAngleZ 为负，头相对身体只剩死区那点', { skip }, () => {
  const p = run({ bodyRoll: 12 });
  assert.ok(p.ParamBodyAngleZ < -4, `BodyAngleZ=${p.ParamBodyAngleZ}`);
  assert.ok(Math.abs(p.ParamAngleZ) <= 2.5, `AngleZ=${p.ParamAngleZ}`);
});

test('举起被拍者的左臂：镜像后屏幕左侧手臂（ArmRA）张满，另一只不动', { skip }, () => {
  const p = run({ armL: { abd: 80, bend: 60 } });
  assert.ok(p.ParamArmRA > 9, `ArmRA=${p.ParamArmRA}`);
  assert.ok(Math.abs(p.ParamArmLA) < 0.5, `ArmLA=${p.ParamArmLA}`);
});
