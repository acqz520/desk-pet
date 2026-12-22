// 各模型的参数适配：通用参数（Hiyori 命名 + 屏幕左右手臂的绝对角度）→ 模型自己的参数和部件显示。
const test = require('node:test');
const assert = require('node:assert/strict');
const { detectRig } = require('../renderer/rigs.js');

const MAO_IDS = ['ParamAngleX', 'ParamA', 'ParamMouthUp', 'ParamMouthDown', 'ParamArmLA01', 'ParamArmLA02', 'ParamArmRA01', 'ParamArmRA02', 'ParamArmLB01', 'ParamArmLB02', 'ParamArmRB01', 'ParamArmRB02', 'ParamEyeLSmile'];
const HIYORI_IDS = ['ParamAngleX', 'ParamMouthOpenY', 'ParamMouthForm', 'ParamArmLA', 'ParamArmRA'];
const arms = (sl, sr) => ({ _armSL_abd: sl[0], _armSL_fore: sl[1], _armSR_abd: sr[0], _armSR_fore: sr[1] });

test('按参数自动识别模型：有 ParamArmLA01 的是 Mao，否则按 Hiyori 这类标准模型', () => {
  assert.equal(detectRig(MAO_IDS).name, 'mao');
  assert.equal(detectRig(HIYORI_IDS).name, 'standard');
});

test('标准模型：去掉内部手臂角度，识别到手臂时固定 A 套手臂', () => {
  const out = detectRig(HIYORI_IDS).apply({ ParamAngleX: 5, ParamArmLA: 3, ...arms([10, 12], [10, 12]) });
  assert.equal(out.params.ParamAngleX, 5);
  assert.equal(out.params.ParamArmLA, 3);
  assert.ok(!Object.keys(out.params).some((k) => k.startsWith('_')));
  assert.deepEqual(out.parts, { PartArmA: 1, PartArmB: 0 });
  assert.deepEqual(detectRig(HIYORI_IDS).apply({ ParamAngleX: 1 }).parts, {}, '没手臂数据时不动部件');
});

test('Mao：张嘴 → ParamA，笑保持嘴角上扬，撇嘴 → MouthDown，去掉她没有的参数', () => {
  const rig = detectRig(MAO_IDS);
  const o = rig.apply({ ParamMouthOpenY: 0.8, ParamMouthForm: 0.5 }).params;
  assert.equal(o.ParamA, 0.8);
  assert.equal(o.ParamMouthUp, 1);
  assert.equal(o.ParamMouthDown, 0);
  assert.ok(!('ParamMouthOpenY' in o) && !('ParamMouthForm' in o));
  const sad = rig.apply({ ParamMouthOpenY: 0, ParamMouthForm: -1 }).params;
  assert.equal(sad.ParamMouthUp, 0);
  assert.equal(sad.ParamMouthDown, 1);
});

test('Mao：手臂自然下垂 → A 套、肩不转；张开到 60° → 肩转到最大', () => {
  const rig = detectRig(MAO_IDS);
  const down = rig.apply(arms([12, 12], [12, 12]));
  assert.deepEqual(down.parts, { PartArmLA: 1, PartArmLB: 0, PartArmRA: 1, PartArmRB: 0 });
  assert.ok(Math.abs(down.params.ParamArmLA01) < 1 && Math.abs(down.params.ParamArmRA01) < 1);
  const out = rig.apply(arms([62, 62], [12, 12]));
  assert.equal(out.params.ParamArmRA01, 30, '屏幕左侧 = 角色右臂 RA');
  assert.ok(Math.abs(out.params.ParamArmLA01) < 1);
});

test('Mao：前臂举过头 → 切到 B 套（举手）；前臂左右摆 → B 套前臂跟着摆，往外为正', () => {
  const rig = detectRig(MAO_IDS);
  const up = rig.apply(arms([90, 170], [12, 12]));
  assert.equal(up.parts.PartArmRB, 1);
  assert.equal(up.parts.PartArmRA, 0);
  assert.equal(up.parts.PartArmLA, 1, '另一只手不受影响');
  // 角度从竖直向下往外量：90 = 平举，180 = 竖直朝上，所以 150 是往外倒，200 是往头这边收。
  // Mao 的 ParamArmRB02 / LB02 都是 +30 往外、-30 往里（渲染实测）。
  const outward = rig.apply(arms([90, 150], [12, 12])).params.ParamArmRB02;
  const inward = rig.apply(arms([90, 200], [12, 12])).params.ParamArmRB02;
  assert.ok(outward > inward + 20, `外 ${outward} 内 ${inward}`);
});

test('Mao：举手切换有回差，前臂在阈值附近抖动时不会来回闪', () => {
  const rig = detectRig(MAO_IDS);
  assert.equal(rig.apply(arms([90, 150], [12, 12])).parts.PartArmRB, 1, '超过 130° 进入举手');
  assert.equal(rig.apply(arms([90, 120], [12, 12])).parts.PartArmRB, 1, '回到 120° 仍保持');
  assert.equal(rig.apply(arms([60, 90], [12, 12])).parts.PartArmRB, 0, '降到 100° 以下才放下');
});

test('Mao：手臂归面捕管时关掉待机动作里跟着手走的特效（光球、墨滴），否则会悬空', () => {
  const rig = detectRig(MAO_IDS);
  const on = rig.apply(arms([12, 12], [12, 12])).params;
  assert.equal(on.ParamSphereOn, 0);
  assert.equal(on.ParamInkDropOn, 0);
  assert.ok(!('ParamSphereOn' in rig.apply({ ParamAngleX: 1 }).params), '只有脸时手臂仍由待机动作控制，特效保留');
});
