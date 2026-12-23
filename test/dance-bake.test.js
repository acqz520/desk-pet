// 整段换算成骨头的旋转以后还要连贯：手掌翻面、手时有时无、踩下抬起，都不能突然跳一下
const test = require('node:test');
const assert = require('node:assert/strict');
const { math: { axisAngle, qmul, qinv, qangle, qrot }, defaultRest } = require('../renderer/tracking/body-solver.js');
const { bakeDance, plantPlan, sampleDance, stayNear } = require('../renderer/tracking/dance-bake.js');

const FPS = 30, V = (p) => ({ x: p[0], y: -p[1], z: -p[2], visibility: 1 }), ang = (a, b) => qangle(qmul(qinv(a), b)) * 57.3;
/** 照着骨架的 T 字姿势摆一个人：33 点 + 左手 21 点，左手绕前臂转 roll 度 */
function person(roll, { hand = true, params = null } = {}) {
  const R = defaultRest(), P = Array.from({ length: 33 }, () => [0, 1.4, 0]), q = axisAngle([1, 0, 0], roll / 57.3), W = R.leftHand;
  for (const [s, o] of [['left', 0], ['right', 1]]) for (const [n, i] of [['UpperArm', 11], ['LowerArm', 13], ['Hand', 15], ['UpperLeg', 23], ['LowerLeg', 25], ['Foot', 27]]) P[i + o] = R[s + n];
  for (const [s, i] of [[1, 0], [-1, 1]]) { P[29 + i] = [s * 0.08, 0.02, -0.05]; P[31 + i] = [s * 0.08, 0.02, 0.15]; P[7 + i] = [s * 0.08, 1.45, 0]; } P[0] = [0, 1.43, 0.1];
  const H = Array.from({ length: 21 }, () => [0, 0, 0]), at = (n) => R['left' + n].map((v, k) => v - W[k]);
  for (const [k, n] of [[1, 'ThumbMetacarpal'], [2, 'ThumbProximal'], [3, 'ThumbDistal']]) H[k] = at(n); H[4] = [0.09, 0, 0.07];
  for (const [f, i] of [['Index', 5], ['Middle', 9], ['Ring', 13], ['Little', 17]]) { H[i] = at(f + 'Proximal'); H[i + 1] = at(f + 'Intermediate'); H[i + 2] = at(f + 'Distal'); H[i + 3] = H[i + 2].map((v, k) => v + (k ? 0 : 0.02)); }
  return { params, pose: { lm: P.map(() => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 })), world: P.map(V) }, hands: { left: hand ? H.map((p) => V(qrot(q, p))) : null, right: null }, root: { x: 0, lift: 0, planted: { left: true, right: true } } };
}
const bake = (frames) => bakeDance({ fps: FPS, frames }), palm = (f) => qmul(f.bones.leftLowerArm, f.bones.leftHand), jump = (d, get) => Math.max(...d.frames.slice(1).map((f, i) => ang(get(d.frames[i]), get(f))));

test('手掌一直往一个方向翻，翻过半圈时前臂不会突然倒转回来', () => {
  const roll = (i) => 100 + 2 * i, d = bake(Array.from({ length: 60 }, (_, i) => person(roll(i)))); // 100 → 218 度，中间越过 180
  assert.ok(jump(d, (f) => f.bones.leftLowerArm) < 4, `前臂一帧转了 ${jump(d, (f) => f.bones.leftLowerArm).toFixed(0)} 度`);
  assert.ok(ang(palm(d.frames[20]), axisAngle([1, 0, 0], roll(20) / 57.3)) < 5, '手掌还是朝着该朝的方向');
});

test('手有几帧没认到、有几帧认反了：接着原来的样子，不甩回去', () => {
  const d = bake(Array.from({ length: 60 }, (_, i) => person(i >= 38 && i < 43 ? -110 : 70, { hand: !(i >= 15 && i < 27) })));
  assert.ok(jump(d, palm) < 3, `手掌一帧转了 ${jump(d, palm).toFixed(0)} 度`); assert.ok(ang(palm(d.frames[41]), axisAngle([1, 0, 0], 70 / 57.3)) < 6);
});

test('手很久没认到：慢慢放回自然姿势，不是一下子弹回去', () => {
  const d = bake(Array.from({ length: 90 }, (_, i) => person(80, { hand: i < 30 }))); assert.ok(ang(palm(d.frames[80]), [0, 0, 0, 1]) < 3); assert.ok(jump(d, palm) < 7, `一帧转了 ${jump(d, palm).toFixed(0)} 度`);
});

test('脸一会儿认到一会儿认不到：头不跟着来回抖', () => {
  const face = { ParamAngleX: 0, ParamAngleY: 20, ParamAngleZ: 0 }, d = bake(Array.from({ length: 60 }, (_, i) => person(0, { params: i % 8 < 4 ? face : null }))), head = (f) => qmul(f.bones.neck, f.bones.head);
  assert.ok(ang(head(d.frames[30]), [0, 0, 0, 1]) > 3); assert.ok(jump(d, head) < 1.2, `一帧转了 ${jump(d, head).toFixed(1)} 度`);
});

test('踩实的脚钉住：照搬关节角度会滑 12 厘米，挪过以后不动，也不悬空；踩下抬起没有突变', () => {
  const n = 90, on = (i) => i >= 20 && i < 70, far = [0.1, 0, 0], L = [], Rr = [];
  for (let i = 0; i < n; i++) { L.push([0.1 + (on(i) ? 0.12 * (i - 20) / 50 : i < 20 ? 0 : 0.12), on(i) ? 0.03 : 0.1, 0]); Rr.push([-far[0], 0.2, 0]); }
  const p = plantPlan({ fps: FPS, feet: { left: L, right: Rr }, planted: { left: L.map((_, i) => on(i)), right: L.map(() => false) }, lift: L.map(() => 0), reach: 0.2 }), at = (i) => [0, 1, 2].map((k) => L[i][k] + p.hips[i][k] + p.left[i][k]);
  const mid = Array.from({ length: 40 }, (_, i) => at(i + 25)), span = (k) => Math.max(...mid.map((v) => v[k])) - Math.min(...mid.map((v) => v[k]));
  assert.ok(span(0) < 0.015, `还在滑 ${span(0)}`); assert.ok(mid.every((v) => Math.abs(v[1]) < 0.01), '贴着地');
  for (let i = 1; i < n; i++) assert.ok(Math.hypot(...at(i).map((v, k) => v - at(i - 1)[k] - (L[i][k] - L[i - 1][k]))) < 0.03, `第 ${i} 帧突然挪了一下`);
});

test('两只脚都踩实、照搬角度时却越分越开：弯腿把两只都钉住', () => {
  const n = 60, L = Array.from({ length: n }, (_, i) => [0.1 + 0.001 * i, 0.02, 0]), Rr = L.map(([x, y, z]) => [-x, y, z]), on = L.map(() => true), p = plantPlan({ fps: FPS, feet: { left: L, right: Rr }, planted: { left: on, right: on }, lift: L.map(() => 0), reach: 0.2 });
  const x = L.map((v, i) => v[0] + p.hips[i][0] + p.left[i][0]); assert.ok(Math.max(...x) - Math.min(...x) < 0.01, `滑了 ${Math.max(...x) - Math.min(...x)}`);
});

test('走得太远时拉回中间，小步照走', () => {
  const x = Array.from({ length: 300 }, (_, i) => i * 0.01 + 0.05 * Math.sin(i / 5)), y = stayNear(x, 0.3, FPS); assert.ok(y.every((v) => Math.abs(v) <= 0.3 + 1e-9));
  const wide = (v) => Math.max(...v) - Math.min(...v); assert.ok(wide(y.slice(130, 170).map((v, i) => v)) > 0.07, '小步还在'); const near = [0, 0.1, 0.2]; assert.deepEqual(stayNear(near, 0.3, FPS), near);
});

test('播放：每秒画 60 帧、放慢放快都落在同一条平滑的曲线上，跳完返回空', () => {
  const roll = (i) => 40 * Math.sin(i / 6), d = bake(Array.from({ length: 60 }, (_, i) => person(roll(i)))), p = (i) => palm(sampleDance(d, i / FPS));
  assert.ok(ang(p(20.5), axisAngle([1, 0, 0], roll(20.5) / 57.3)) < 3); for (let i = 5; i < 50; i += 0.25) assert.ok(ang(p(i), p(i + 0.25)) < 2.5);
  assert.equal(sampleDance(d, 2), null); assert.equal(sampleDance(d, -0.1), null);
});
