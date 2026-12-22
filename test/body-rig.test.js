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

test('前臂角度：举手（上臂平举、前臂朝上）时前臂接近 170°，自然下垂时接近 0', { skip }, () => {
  const { bodyFeatures } = require('../renderer/tracking/face-mapping.js');
  const up = body.pose({ face: face.pose({}), armL: { abd: 90, bend: 80 } });
  const f = bodyFeatures(up.pose, face.aspect, up.world);
  assert.ok(Math.abs(f.armL - 90) < 3, `armL=${f.armL}`);
  assert.ok(Math.abs(f.foreL - 170) < 3, `foreL=${f.foreL}`);
  const down = bodyFeatures(body.pose({ face: face.pose({}) }).pose, face.aspect);
  assert.ok(Math.abs(down.foreR - 12) < 3, `foreR=${down.foreR}`);
});

test('换算输出屏幕左右两侧手臂的绝对角度（给各模型的适配层用）', { skip }, () => {
  const p = run({ armL: { abd: 90, bend: 80 } });
  // 镜像：被拍者左臂显示在屏幕左侧
  assert.ok(Math.abs(p._armSL_abd - 90) < 4, `_armSL_abd=${p._armSL_abd}`);
  assert.ok(Math.abs(p._armSL_fore - 170) < 4, `_armSL_fore=${p._armSL_fore}`);
  assert.ok(p._armSR_abd < 15, `_armSR_abd=${p._armSR_abd}`);
});

test('挥手方向：手在画面里离身体更远时，Mao 举起的前臂也往外摆（两只手都一样）', { skip }, () => {
  const { detectRig } = require('../renderer/rigs.js');
  const ids = ['ParamA', 'ParamArmLA01', 'ParamArmLB01'];
  for (const [who, X, wrist, sign] of [['armL', 'R', 15, 1], ['armR', 'L', 16, -1]]) {
    const at = (bend) => {
      const arm = { [who]: { abd: 90, bend } };
      const wristOut = sign * body.pose({ ...arm, face: face.pose({}) }).pose[wrist].x; // 越大离身体越远
      return { wristOut, b02: detectRig(ids).apply(run(arm)).params[`ParamArm${X}B02`] };
    };
    const [a, b] = [at(60), at(110)];
    assert.ok(a.wristOut > b.wristOut, '前提：弯 60° 时手比弯 110° 时离身体远');
    assert.ok(a.b02 > b.b02 + 20, `${who}: 外 ${a.b02} 内 ${b.b02}`);
  }
});

test('双臂交叉在胸前（前臂 -80 ~ -115°）：不能算举手，也不在角度接缝处跳（2026-12-22 示例人像实测会误举手）', { skip }, () => {
  const { detectRig } = require('../renderer/rigs.js');
  for (const fore of [-80, -89, -91, -100, -115]) {
    const arm = { abd: 5, bend: fore - 5 };
    const p = run({ armL: arm, armR: arm });
    assert.ok(Math.abs(p._armSL_fore - fore) < 4, `前臂 ${fore}° 读成 ${p._armSL_fore}`);
    const { parts } = detectRig(['ParamA', 'ParamArmLA01', 'ParamArmLB01']).apply(p);
    assert.deepEqual(parts, { PartArmRA: 1, PartArmRB: 0, PartArmLA: 1, PartArmLB: 0 }, `前臂 ${fore}°`);
  }
});
