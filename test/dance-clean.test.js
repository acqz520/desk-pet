// 跟着视频跳：逐帧识别会认反左右、猜错前后、漏几帧、抖。这里用假人跳一段（知道标准答案），故意弄坏再看修不修得回来。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createRig } = require('../demo/face-rig.js');
const { createBodyRig } = require('../demo/body-rig.js');
const { cleanDance } = require('../renderer/tracking/dance-clean.js');

const base = JSON.parse(fs.readFileSync(path.join(__dirname, '../demo/base-face.json'), 'utf8')), face = createRig(base.landmarks, base.width, base.height), human = createBodyRig(face);
const ASPECT = (face.width / 0.33) / (face.height / 0.5), PER_M = 0.5 * face.iod / face.height / 0.063, FPS = 30, S = Math.sin; // PER_M：一米占画面高度多少
const PAIR = Array.from({ length: 33 }, (_, i) => (i === 0 ? 0 : i <= 3 ? i + 3 : i <= 6 ? i - 3 : i % 2 ? i + 1 : i - 1));
const swap = (f) => ({ ...f, lm: PAIR.map((i) => f.lm[i]), world: PAIR.map((i) => f.world[i]), hands: { left: f.hands.right, right: f.hands.left } });
const film = (n, move) => Array.from({ length: n }, (_, i) => { const m = move(i / FPS), r = human.pose(m), dy = m.lift || 0; return { lm: r.wide.pose.map((p) => ({ ...p, x: p.x + (m.dx || 0), y: p.y - dy })), world: r.world, params: null, hands: r.hands }; });
const dir = (w, a, b) => { const v = ['x', 'y', 'z'].map((q) => w[b][q] - w[a][q]), l = Math.hypot(...v); return v.map((x) => x / l); };
const off = (w, t, a, b) => { const p = dir(w, a, b), q = dir(t, a, b); return Math.acos(Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])) * 57.3; };
const worst = (out, truth, bones, from = 0) => Math.max(...out.frames.slice(from).flatMap((f, i) => bones.map(([a, b]) => off(f.pose.world, truth[i + from].world, a, b))));
const clean = (frames) => cleanDance({ fps: FPS, aspect: ASPECT, frames });
const ARMS = [[11, 13], [12, 14], [13, 15], [14, 16]], wave = (t) => ({ armL: { abd: 80 + 40 * S(t * 3), bend: 10 }, armR: { abd: 80 - 40 * S(t * 3), bend: 10 } });

test('连着十几帧左右认反，全部换得回来', () => {
  const truth = film(60, (t) => ({ ...wave(t), legL: { abd: 15 } })), bad = truth.map((f, i) => (i >= 20 && i < 36 ? swap(f) : f));
  assert.ok(worst(clean(bad), truth, ARMS) < 12);
});

test('伸直的胳膊被猜成朝前歪，按画面里的长度摆正', () => {
  const truth = film(60, wave), bad = truth.map((f) => ({ ...f, world: f.world.map((p, i) => ([15, 16].includes(i) ? { ...p, z: p.z - 0.15 } : p)) }));
  assert.ok(off(bad[0].world, truth[0].world, 13, 15) > 35, '样本本身要够歪');
  assert.ok(worst(clean(bad), truth, [[13, 15], [14, 16]]) < 22);
});

test('下蹲蹲得下去：模型把大腿猜浅了，按画面里变短的程度补回来', () => {
  const truth = film(90, (t) => { const q = (1 - Math.cos(t * 4)) / 2, l = { abd: 10, fwd: 60 * q, knee: 110 * q }; return { legL: l, legR: l }; });
  const bad = truth.map((f) => ({ ...f, world: f.world.map((p, i) => ([25, 26].includes(i) ? { ...p, z: p.z * 0.3 } : p)) })), i = 23; // 蹲到最低的那一刻
  assert.ok(off(bad[i].world, truth[i].world, 23, 25) > 25, '样本本身要够浅');
  assert.ok(off(clean(bad).frames[i].pose.world, truth[i].world, 23, 25) < 12);
});

test('漏掉几帧从两头补上，漏太久才留空', () => {
  const truth = film(90, wave), out = clean(truth.map((f, i) => ((i >= 10 && i < 16) || (i >= 40 && i < 70) ? { lm: null, world: null, params: null, hands: { left: null, right: null } } : f)));
  assert.ok(out.frames.slice(0, 40).every(Boolean)); assert.ok(worst({ frames: out.frames.slice(0, 40) }, truth, ARMS) < 15);
  assert.equal(out.frames[55], null); assert.ok(out.frames[75]);
});

test('去抖不拖后：抖动变小，快速挥手时最高点还在同一帧', () => {
  let s = 1; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.03, truth = film(60, (t) => ({ armL: { abd: 90 + 60 * S(t * 8), bend: 5 } }));
  const bad = truth.map((f) => ({ ...f, lm: f.lm.map((p) => ({ ...p, x: p.x + rnd() * 0.3, y: p.y + rnd() * 0.3 })), world: f.world.map((p) => ({ ...p, x: p.x + rnd(), y: p.y + rnd() })) })), out = clean(bad);
  const err = (get) => Math.sqrt(truth.reduce((q, f, i) => q + (get(i) - f.lm[15].y) ** 2, 0) / truth.length);
  const [now, was] = [err((i) => out.frames[i].pose.lm[15].y), err((i) => bad[i].lm[15].y)]; assert.ok(now < 0.8 * was, `抖动 ${now} / ${was}`);
  const top = (get) => { let b = 0; for (let i = 1; i < 12; i++) if (get(i) < get(b)) b = i; return b; };
  assert.ok(Math.abs(top((i) => out.frames[i].pose.world[15].y) - top((i) => truth[i].world[15].y)) <= 1);
});

test('走动、跳起、站定的脚都认得出', () => {
  const out = clean(film(90, (t) => ({ dx: t > 1 ? 0.06 * Math.min(1, t - 1) : 0, lift: t > 2.3 && t < 2.7 ? 0.05 : 0 }))).frames;
  const walk = 0.06 * ASPECT / PER_M, jump = 0.05 / PER_M, got = out[80].root.x - out[5].root.x;
  assert.ok(Math.abs(got - walk) < 0.15 * walk, `走了 ${got.toFixed(3)} 米，应为 ${walk.toFixed(3)}`);
  assert.ok(Math.abs(out[75].root.lift - jump) < 0.2 * jump, `跳了 ${out[75].root.lift.toFixed(3)} 米，应为 ${jump.toFixed(3)}`); assert.equal(out[20].root.lift, 0);
  assert.deepEqual(out[20].root.planted, { left: true, right: true }); assert.deepEqual(out[75].root.planted, { left: false, right: false });
});

test('侧脸时被挡住的那只眼不会被当成眨眼；正脸眨单眼照样算', () => {
  const P = (x) => ({ ParamAngleX: x, ParamAngleY: 5, ParamEyeLOpen: 0.1, ParamEyeROpen: 0.9 }), eyes = (x) => cleanDance({ fps: FPS, aspect: ASPECT, frames: film(20, () => ({})).map((f) => ({ ...f, params: P(x) })) }).frames[10].params;
  assert.ok(eyes(28).ParamEyeLOpen > 0.85); assert.equal(eyes(5).ParamEyeLOpen, 0.1); assert.equal(eyes(5).ParamAngleY, 0, '整段一直抬着头，是摄像头架得低');
});

test('脸和身体对不上时不采用：锁歪了的、认到别处去的都不要，侧脸时不比角度', async () => {
  const { facesAgree } = await import('../renderer/tracking/dance-scan.mjs'), F = [], at = (i, x, y) => { F[i] = { x, y }; };
  for (const [i, x, y] of [[33, 0.36, 0.45], [133, 0.44, 0.45], [362, 0.56, 0.45], [263, 0.64, 0.45], [10, 0.5, 0.25], [152, 0.5, 0.75]]) at(i, x, y);
  const body = (r, l) => (k) => (k === 5 ? r : l);
  assert.equal(facesAgree(F, body([0.41, 0.46], [0.6, 0.44])), true);
  assert.equal(facesAgree(F, body([0.41, 0.36], [0.59, 0.54])), false, '身体说歪着头，脸说没歪');
  assert.equal(facesAgree(F, body([0.41, 0.8], [0.6, 0.8])), false, '认到衣服上去了');
  assert.equal(facesAgree(F, body([0.49, 0.42], [0.5, 0.49])), true, '侧脸时两眼挨着，角度不算数');
});

test('命令行：视频、角色、选项写错都直接说清楚', () => {
  const run = (...a) => spawnSync(process.execPath, [path.join(__dirname, '../scripts/character.mjs'), 'dance', ...a], { encoding: 'utf8', timeout: 5000 });
  for (const [a, why] of [[['没有这个.mp4'], /✗ 找不到视频 没有这个\.mp4/], [[__filename, '没这个角色'], /✗ 没有 models\/vrm\/没这个角色\.vrm/], [[__filename, '--miror'], /✗ 看不懂 --miror/], [[__filename, '--speed=快'], /✗ 速度要在 0\.25 到 3 之间，现在是 快/]]) { const r = run(...a); assert.equal(r.status, 1, r.stdout + r.stderr); assert.match(r.stdout, why); }
});

test('脸拍得很小时，长时间半闭眼是看不清，当睁眼；一下就过去的眨眼留着；脸够大就照原样', () => {
  const eyes = (facePx) => { const f = film(120, wave).map((f, i) => { const v = i >= 30 && i < 33 ? 0 : i >= 60 ? 0.35 : 0.8; return { ...f, facePx, params: { ParamAngleX: 0, ParamAngleY: 0, ParamAngleZ: 0, ParamEyeLOpen: v, ParamEyeROpen: v } }; }); return clean(f).frames.map((x) => x.params.ParamEyeLOpen); };
  const small = eyes(40), big = eyes(200);
  assert.ok(small[90] > 0.9, `看不清时睁着 ${small[90]}`); assert.ok(small[10] > 0.9); assert.ok(small[31] < 0.4, `眨眼还在 ${small[31]}`);
  assert.ok(Math.abs(big[90] - 0.35) < 0.05, `拍得清楚，闭眼就是闭眼 ${big[90]}`);
});

test('镜头在平移：站着不动的脚照样算踩实，人也没有走动', () => {
  const v = 0.35 * PER_M / ASPECT / FPS, still = film(90, () => ({})), bad = still.map((f, i) => ({ ...f, pan: [i ? v : 0, 0], lm: f.lm.map((p) => ({ ...p, x: p.x + v * i })) })), out = clean(bad).frames; // 每秒漂 35 厘米
  assert.ok(out.slice(5, 85).every((f) => f.root.planted.left && f.root.planted.right)); assert.ok(Math.abs(out[80].root.x - out[10].root.x) < 0.02, `走了 ${out[80].root.x - out[10].root.x}`);
});

test('踮脚、脚尖没认准：只高出五厘米不算跳', () => {
  const out = clean(film(90, (t) => ({ lift: t > 1 && t < 1.3 ? 0.05 * PER_M : 0 }))).frames; assert.ok(out.every((f) => f.root.lift === 0));
});
