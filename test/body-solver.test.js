// 全身换算：假人（MediaPipe 格式的 33 点 + 每手 21 点）→ 骨骼旋转 → 用骨骼正向算回肢体朝向，和假人的动作对比。
// 期望值都用画面里的事实表述（手比肩高、膝盖在胯前面、哪侧手指弯了），不从被测代码推。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createBodySolver, assignHands, defaultRest, math } = require('../renderer/tracking/body-solver.js');
const { createRig } = require('../demo/face-rig.js');
const { createBodyRig } = require('../demo/body-rig.js');
const { qmul, qrot, qangle, ID } = math;

const b = JSON.parse(fs.readFileSync(path.join(__dirname, '../demo/base-face.json'), 'utf8'));
const faceRig = createRig(b.landmarks, b.width, b.height);
const human = createBodyRig(faceRig);
const rest = defaultRest();
const make = (o) => human.pose({ ...o, face: faceRig.pose({}) });
const input = (r) => ({ pose: { lm: r.wide.pose, world: r.world }, hands: r.hands });
const solve = (o, mirror = true) => createBodySolver({ mirror }).solve(input(make(o)));

const { handReach, createFlipGuard, createDepthFix, createPointSmoother, createRootTracker } = require('../renderer/tracking/body-solver.js');

const WIDE = (faceRig.width / 0.33) / (faceRig.height / 0.5); // wide 机位横竖缩放不同，换算成对应的画面宽高比

test('只看得见手（手肘在画面外）：从手反推，手腕的高低左右和真的一致', () => {
  for (const [arm, high] of [[{ abd: 30, bend: 130, foreFwd: 20 }, true], [{ abd: 15, bend: 50, foreFwd: 50 }, false]]) {
    const r = make({ armR: arm }), S = r.world[12], W = r.world[16], reach = { left: null, right: { rel: { x: W.x - S.x, y: W.y - S.y, z: W.z - S.z }, len: 0.35 } };
    const out = createBodySolver({ mirror: true }).solve({ pose: null, hands: { left: null, right: r.hands.right }, reach });
    assert.ok(out.leftUpperArm && out.leftLowerArm && out.leftHand, '镜像后驱动角色左臂');
    assert.ok(!out.rightUpperArm, '没看见的那只手不动');
    const L = (n) => rest[n], v = (a, b) => L(b).map((q, i) => q - L(a)[i]);
    const e = qrot(out.leftUpperArm, v('leftUpperArm', 'leftLowerArm')), w = qrot(qmul(out.leftUpperArm, out.leftLowerArm), v('leftLowerArm', 'leftHand'));
    assert.equal(e[1] + w[1] > 0, high && -(W.y - S.y) > 0);
  }
});

test('没有脸也没有肩膀时，不凭一只手猜手臂', () => {
  const r = make({});
  assert.equal(handReach({ hand: r.handsLm.left, world: r.hands.left, side: 'left', face: null, pose: null }), null);
});

test('露出手腕但在画面外、可信度不高时，手臂不跟', () => {
  const r = make({}), lm = r.pose.map((p) => ({ ...p, visibility: 0.9 }));
  [13, 14].forEach((i) => { lm[i] = { ...lm[i], visibility: 0.44, y: 1.07 }; }); [15, 16].forEach((i) => { lm[i] = { ...lm[i], visibility: 0.57, y: 1.03 }; });
  const out = createBodySolver({ mirror: true }).solve({ pose: { lm, world: r.world }, hands: {} });
  assert.ok(!out.leftLowerArm && !out.rightLowerArm);
});

test('只露手时按识别模型的左右标签分，两只手标成同一边时另一只给对侧', () => {
  const r = make({}), H = [r.handsLm.left, r.handsLm.right];
  assert.deepEqual(assignHands(H, ['a', 'b'], null, 1, ['left', 'right']), { left: 'a', right: 'b' });
  assert.deepEqual(assignHands(H, ['a', 'b'], null, 1, ['left', 'left']), { left: 'a', right: 'b' });
});

test('一两帧左右认反会被换回来，连续半秒都是反的才当成真转身', () => {
  const r = make({}), g = createFlipGuard(), P = Array.from({ length: 33 }, (_, i) => (i === 0 ? 0 : i <= 3 ? i + 3 : i <= 6 ? i - 3 : i % 2 ? i + 1 : i - 1));
  const good = { lm: r.wide.pose, world: r.world }, bad = { lm: P.map((i) => good.lm[i]), world: P.map((i) => good.world[i]) };
  g.next(good, 0);
  assert.deepEqual(g.next(bad, 33).world[11], good.world[11]);
  assert.deepEqual(g.next(good, 66).world[11], good.world[11]);
  let last; for (let t = 100; t < 800; t += 33) last = g.next(bad, t);
  assert.deepEqual(last.world[11], bad.world[11]);
});

test('前后猜得太远的小臂，按画面里看到的长度收回来', () => {
  const r = make({ armL: { abd: 90, bend: 0 } }), fix = createDepthFix(), bent = r.world.map((p) => ({ ...p })); let out;
  for (let i = 0; i < 30; i++) out = fix.next(r.wide.pose, r.world, WIDE);
  bent[15] = { ...bent[15], x: bent[13].x + 0.05, z: bent[13].z - 0.15 };
  out = fix.next(r.wide.pose, bent, WIDE);
  assert.ok(Math.abs(out[15].z - out[13].z) < 0.08, `还歪着 ${(out[15].z - out[13].z).toFixed(2)}`);
});

test('去抖：站着不动时抖动减半以上，快速挥手时落后不到 40 毫秒', () => {
  let s = 1; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.02;
  const f = createPointSmoother({ cutoff: 1.5, gain: 5 }), ys = [], raw = [];
  for (let i = 0; i < 120; i++) { const x = rnd(); raw.push(x); ys.push(f.next([{ x, y: 0, z: 0 }], i * 33)[0].x); }
  const dev = (a) => Math.sqrt(a.slice(20).reduce((q, v) => q + v * v, 0) / (a.length - 20));
  assert.ok(dev(ys) < dev(raw) * 0.6, `${dev(ys)} / ${dev(raw)}`);
  const w = createPointSmoother({ cutoff: 1.5, gain: 5 }); let lag = 0;
  for (let i = 0; i < 30; i++) { const x = i * 0.033 * 2; lag = (x - w.next([{ x, y: 0, z: 0 }], i * 33)[0].x) / 2; } // 每秒 2 米
  assert.ok(lag < 0.04, `落后 ${(lag * 1000).toFixed(0)} 毫秒`);
});

test('走动、跳起量得出来；看不见脚时不算', () => {
  const r = make({}), k = createRootTracker(), a = WIDE, at = (dx, dy) => r.wide.pose.map((p) => ({ ...p, x: p.x + dx, y: p.y - dy }));
  for (let i = 0; i < 30; i++) k.update(at(0, 0), r.world, a, i * 33);
  assert.ok(k.update(at(0.05, 0), r.world, a, 1000).x > 0.05);
  assert.equal(k.update(at(0, 0.02), r.world, a, 1033).lift, 0, '踮一下脚、识别抖动不算跳');
  assert.ok(k.update(at(0, 0.12), r.world, a, 1066).lift > 0.1);
  assert.equal(k.update(at(0, 0).map((p) => ({ ...p, visibility: 0.2 })), r.world, a, 1100), null);
});

const PARENT = { spine: 'hips', chest: 'spine' };
for (const s of ['left', 'right']) {
  Object.assign(PARENT, { [s + 'UpperArm']: 'chest', [s + 'LowerArm']: s + 'UpperArm', [s + 'Hand']: s + 'LowerArm', [s + 'UpperLeg']: 'hips', [s + 'LowerLeg']: s + 'UpperLeg', [s + 'Foot']: s + 'LowerLeg', [s + 'ThumbMetacarpal']: s + 'Hand', [s + 'ThumbProximal']: s + 'ThumbMetacarpal', [s + 'ThumbDistal']: s + 'ThumbProximal' });
  for (const f of ['Index', 'Middle', 'Ring', 'Little']) Object.assign(PARENT, { [s + f + 'Proximal']: s + 'Hand', [s + f + 'Intermediate']: s + f + 'Proximal', [s + f + 'Distal']: s + f + 'Intermediate' });
}
const worldQ = (out, n) => (n ? qmul(worldQ(out, PARENT[n]), out[n] || ID) : ID);
// 骨骼 a（指向 b）转完之后在世界里的方向：x 向屏幕右（角色左手边），y 向上，z 朝镜头
const dir = (out, a, c) => qrot(worldQ(out, a), math.norm(math.sub(rest[c], rest[a])));
const deg = (q) => (qangle(q || ID) * 180) / Math.PI;
const FING = ['Index', 'Middle', 'Ring', 'Little'];
const curlOf = (out, s, f) => ['Proximal', 'Intermediate', 'Distal'].reduce((n, k) => n + deg(out[s + f + k]), 0);

test('自然站立：两臂朝下，两腿朝下，躯干不转', () => {
  const o = solve({});
  for (const s of ['left', 'right']) {
    assert.ok(dir(o, s + 'UpperArm', s + 'LowerArm')[1] < -0.95);
    assert.ok(dir(o, s + 'UpperLeg', s + 'LowerLeg')[1] < -0.95);
    assert.ok(dir(o, s + 'LowerLeg', s + 'Foot')[1] < -0.95);
    assert.ok(deg(o[s + 'Foot']) < 12, `脚应放平 ${deg(o[s + 'Foot'])}`);
  }
  assert.ok(deg(o.hips) < 1 && deg(o.spine) < 1 && deg(o.chest) < 1);
});

test('镜像：抬被拍者的左臂 → 屏幕左侧那条（角色右臂）抬起，另一条不动；不镜像时反过来', () => {
  const pose = { armL: { abd: 90, bend: 80 } };
  const m = solve(pose);
  const up = dir(m, 'rightUpperArm', 'rightLowerArm');
  assert.ok(up[0] < -0.95, `上臂平举指向屏幕左 ${up}`);
  assert.ok(dir(m, 'rightLowerArm', 'rightHand')[1] > 0.95, '前臂朝上');
  assert.ok(dir(m, 'leftUpperArm', 'leftLowerArm')[1] < -0.95);
  const n = solve(pose, false);
  assert.ok(dir(n, 'leftUpperArm', 'leftLowerArm')[0] > 0.95);
  assert.ok(dir(n, 'rightUpperArm', 'rightLowerArm')[1] < -0.95);
});

test('手往镜头前伸：角色的手臂也朝前（+z）', () => {
  const o = solve({ armL: { abd: 10, bend: 0, fwd: 80, foreFwd: 80 } });
  assert.ok(dir(o, 'rightUpperArm', 'rightLowerArm')[2] > 0.95);
  assert.ok(dir(o, 'rightLowerArm', 'rightHand')[2] > 0.95);
});

test('抬腿、屈膝：大腿朝前、小腿仍朝下，只动对应的那条腿', () => {
  const o = solve({ legL: { fwd: 80, knee: 80 } });
  assert.ok(dir(o, 'rightUpperLeg', 'rightLowerLeg')[2] > 0.95, '大腿朝镜头');
  assert.ok(dir(o, 'rightLowerLeg', 'rightFoot')[1] < -0.95, '小腿朝下');
  assert.ok(dir(o, 'leftUpperLeg', 'leftLowerLeg')[1] < -0.95);
});

test('侧踢：腿往屏幕对应一侧抬', () => {
  const o = solve({ legL: { abd: 50 } });
  assert.ok(dir(o, 'rightUpperLeg', 'rightLowerLeg')[0] < -0.7);
  assert.ok(solve({ legR: { abd: 50 } }).leftUpperLeg && dir(solve({ legR: { abd: 50 } }), 'leftUpperLeg', 'leftLowerLeg')[0] > 0.7);
});

test('举手时手指朝上、手心朝镜头', () => {
  for (const [arm, s] of [['armL', 'right'], ['armR', 'left']]) {
    const o = solve({ [arm]: { abd: 90, bend: 90 } });
    const fingers = dir(o, s + 'Hand', s + 'MiddleProximal');
    const palm = qrot(worldQ(o, s + 'Hand'), [0, -1, 0]);
    assert.ok(fingers[1] > 0.9, `${s} 手指 ${fingers}`);
    assert.ok(palm[2] > 0.9, `${s} 手心 ${palm}`);
  }
});

test('张开手 / 握拳：每根手指总弯曲 <40° / >170°', () => {
  for (const [arm, h, s] of [['armL', 'handL', 'right'], ['armR', 'handR', 'left']]) {
    const open = solve({ [arm]: { abd: 90, bend: 90 }, [h]: { curl: [0, 0, 0, 0, 0] } });
    const fist = solve({ [arm]: { abd: 90, bend: 90 }, [h]: { curl: [1, 1, 1, 1, 1] } });
    for (const f of FING) {
      assert.ok(curlOf(open, s, f) < 40, `${s}${f} 张开 ${curlOf(open, s, f)}`);
      assert.ok(curlOf(fist, s, f) > 170, `${s}${f} 握拳 ${curlOf(fist, s, f)}`);
      // 握拳时指尖那节要转回手心方向（朝下），而不是往手背翻
      assert.ok(dir(fist, `${s}${f}Intermediate`, `${s}${f}Distal`)[1] < -0.5, `${s}${f} 中节应朝下`);
    }
  }
});

test('剪刀手：食指中指伸直，无名指小指弯；另一只手不受影响', () => {
  const o = solve({ armL: { abd: 60, bend: 110 }, handL: { curl: [1, 0, 0, 1, 1], spread: 1 } });
  assert.ok(curlOf(o, 'right', 'Index') < 45 && curlOf(o, 'right', 'Middle') < 40);
  assert.ok(curlOf(o, 'right', 'Ring') > 170 && curlOf(o, 'right', 'Little') > 170);
  assert.ok(curlOf(o, 'left', 'Ring') < 110);
});

test('转身 30°：胸口转过去（扣掉 5° 死区），方向镜像；小幅抖动不动', () => {
  const o = solve({ bodyYaw: 30 }); // 向自己左边转 → 镜像后转向屏幕左
  const f = qrot(worldQ(o, 'chest'), [0, 0, 1]);
  const yaw = (Math.atan2(f[0], f[2]) * 180) / Math.PI;
  assert.ok(yaw < -20 && yaw > -32, `yaw=${yaw}`);
  assert.ok(deg(solve({ bodyYaw: 3 }).chest) < 0.5);
});

test('转身时手臂仍指向画面里真实的方向（不会被身体转动带偏）', () => {
  const r = make({ bodyYaw: 30, armL: { abd: 90, bend: 0 } });
  const o = createBodySolver({}).solve(input(r));
  const real = math.norm([-(r.world[13].x - r.world[11].x), -(r.world[13].y - r.world[11].y), -(r.world[13].z - r.world[11].z)]);
  const got = dir(o, 'rightUpperArm', 'rightLowerArm');
  assert.ok(math.dot(real, got) > 0.999, `${real} vs ${got}`);
});

test('坐在桌前（髋和腿不可见）：不输出腿和胯，手臂照常', () => {
  const r = make({ armL: { abd: 90, bend: 80 } });
  for (let i = 23; i < 33; i++) r.wide.pose[i].visibility = 0.1;
  const o = createBodySolver({}).solve(input(r));
  assert.ok(!o.leftUpperLeg && !o.rightUpperLeg);
  assert.ok(deg(o.hips) < 1);
  assert.ok(dir(o, 'rightLowerArm', 'rightHand')[1] > 0.95);
});

test('腿出了画面（visibility 仍高但坐标越界）也不驱动', () => {
  const r = make({});
  for (let i = 25; i < 33; i++) r.wide.pose[i].y = 1.3;
  assert.ok(!createBodySolver({}).solve(input(r)).leftUpperLeg);
});

test('没识别到手：只有手臂，手指不输出（由待机姿势接管）；没识别到人：空', () => {
  const r = make({ armL: { abd: 90, bend: 80 } });
  const s = createBodySolver({});
  const o = s.solve({ pose: { lm: r.wide.pose, world: r.world }, hands: {} });
  assert.ok(o.rightLowerArm && !o.rightHand && !o.rightIndexProximal);
  assert.deepEqual(s.solve({ pose: null }), {});
});

test('校准：坐姿本来就斜 12° 时，校准后这个姿势是零点', () => {
  const s = createBodySolver({}); const r = make({ bodyYaw: 12, bodyRoll: 6 });
  for (let i = 0; i < 20; i++) s.solve({ ...input(r), calibrating: true });
  const o = s.solve(input(r));
  assert.ok(deg(o.chest) + deg(o.spine) + deg(o.hips) < 3);
});

test('分配左右手：按离手腕远近，和识别顺序无关；离得太远的不认', () => {
  const r = make({ armL: { abd: 90, bend: 80 } });
  const a = assignHands([r.wide.hands.right, r.wide.hands.left], ['R', 'L'], r.wide.pose);
  assert.deepEqual(a, { left: 'L', right: 'R' });
  const far = r.wide.hands.left.map((p) => ({ ...p, x: p.x + 0.4 }));
  assert.deepEqual(assignHands([far], ['X'], r.wide.pose), { left: null, right: null });
});

test('输出都是有效的单位四元数', () => {
  const o = solve({ armL: { abd: 170, bend: 10 }, armR: { abd: 0, bend: -100 }, handL: { curl: [1, 1, 1, 1, 1] }, legL: { fwd: 100, knee: 120 }, bodyYaw: 60, bodyRoll: 20 });
  for (const [k, q] of Object.entries(o)) assert.ok(q.every(Number.isFinite) && Math.abs(Math.hypot(...q) - 1) < 1e-6, k);
});

test('脸和身体对不上时判为认错人体（2026-12-22 示例照 woman_hands 实测：可信度 1.0 但两肩颠倒、躯干横躺）', () => {
  const { plausible } = require('../renderer/tracking/body-solver.js');
  const body = (pts) => { const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0 })); for (const [i, [x, y]] of Object.entries(pts)) lm[i] = { x, y, visibility: 1 }; return lm; };
  const faceAt = (cx, cy, r = 0.05) => { const f = []; f[33] = { x: cx - r, y: cy }; f[263] = { x: cx + r, y: cy }; return f; };
  const face = faceAt(0.55, 0.47);
  assert.equal(plausible(body({ 11: [0.36, 0.55], 12: [0.47, 0.52], 23: [0.09, 0.58], 24: [0.14, 0.57] }), face, 0.67), false, 'full 模型的错误结果');
  assert.equal(plausible(body({ 11: [0.46, 0.58], 12: [0.38, 0.46], 23: [0.08, 0.6], 24: [0.02, 0.54] }), face, 0.67), false, 'lite 模型的错误结果');
  assert.equal(plausible(body({ 11: [0.73, 0.43], 12: [0.25, 0.45], 23: [0.64, 1.03], 24: [0.32, 1.03] }), faceAt(0.5, 0.25), 0.8), true, '示例人像（正常坐姿）');
  // 假人的正常动作不能被误杀
  for (const o of [{}, { bodyYaw: 40 }, { bodyRoll: 25 }, { armL: { abd: 170, bend: 5 } }]) {
    const r = make(o);
    assert.equal(plausible(r.pose, r.face, faceRig.aspect), true, JSON.stringify(o));
  }
  const lean = human.pose({ bodyRoll: -15, face: faceRig.pose({ roll: 25 }) });
  assert.equal(plausible(lean.pose, lean.face, faceRig.aspect), true, '身体和头往相反方向歪');
  assert.equal(plausible(make({}).pose, null, 1), true, '没有脸时无从核对，照常使用');
});
