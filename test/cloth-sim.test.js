const test = require('node:test');
const assert = require('node:assert/strict');
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const rotX = (a) => { const c = Math.cos(a), s = Math.sin(a), y = 0.95; return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, y - y * c, -y * s, 1]; };
const R = 10, C = 36;
// 和短裙差不多的锥面：腰高 0.98，裙摆 0.66
const rest = () => { const a = new Float32Array(R * C * 3); for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) { const t = r / (R - 1), q = (c / C) * Math.PI * 2, w = 0.125 + 0.12 * t; a.set([Math.sin(q) * w, 0.98 - 0.32 * t, Math.cos(q) * w * 0.85], (r * C + c) * 3); } return a; };
const legs = (lift) => [1, -1].flatMap((s) => { const a = s > 0 ? lift : 0, hip = [s * 0.077, 0.87, 0], knee = [s * 0.077, 0.87 - 0.38 * Math.cos(a), 0.38 * Math.sin(a)]; return [{ a: hip, b: knee, ra: 0.075, rb: 0.055 }]; });
const inside = (pos, caps) => { let worst = 0; for (let i = 2 * C; i < R * C; i++) for (const c of caps) { const d = c.b.map((v, k) => v - c.a[k]), p = [0, 1, 2].map((k) => pos[i * 3 + k] - c.a[k]), t = Math.min(1, Math.max(0, d.reduce((s, v, k) => s + v * p[k], 0) / d.reduce((s, v) => s + v * v, 0))); worst = Math.max(worst, c.ra + (c.rb - c.ra) * t - Math.hypot(...p.map((v, k) => v - d[k] * t))); } return worst; };
const front = (pos) => pos[((R - 1) * C) * 3 + 1]; // 正前方裙摆的高度
const run = async (secs, fn) => { const { createCloth } = await import('../renderer/cloth-sim.mjs'); const cloth = createCloth({ rows: R, cols: C, closed: true, rest: rest() }); for (let i = 0; i < secs * 30; i++) { const [m, l] = fn(i / 30); cloth.step(1 / 30, m, l); } return cloth; };

test('站着不动时裙子保持原来的形状', async () => {
  const c = await run(4, () => [I, legs(0)]); const r = rest(); let worst = 0;
  for (let i = 0; i < r.length; i++) worst = Math.max(worst, Math.abs(c.pos[i] - r[i]));
  assert.ok(worst < 0.03, `最大偏移 ${worst.toFixed(3)} 米`);
});
test('抬腿时裙子盖在腿上，不穿过去，布也不会被扯长', async () => {
  const c = await run(3, (t) => [I, legs(Math.min(1.35, t * 2))]);
  assert.ok(inside(c.pos, legs(1.35)) < 0.004, `穿进腿里 ${inside(c.pos, legs(1.35)).toFixed(4)} 米`);
  assert.ok(front(c.pos) > 0.72, `前摆应被腿顶起来，实际高度 ${front(c.pos).toFixed(3)}`);
  const r = rest(); let stretch = 0;
  for (let i = 0; i + C < R * C; i++) { const L = (a) => Math.hypot(a[i * 3] - a[(i + C) * 3], a[i * 3 + 1] - a[(i + C) * 3 + 1], a[i * 3 + 2] - a[(i + C) * 3 + 2]); stretch = Math.max(stretch, L(c.pos) / L(r)); }
  assert.ok(stretch < 1.25, `竖向最多拉长到 ${stretch.toFixed(2)} 倍`);
});
test('胯突然转动时裙摆滞后，停下后会回来', async () => {
  const { createCloth } = await import('../renderer/cloth-sim.mjs');
  const c = createCloth({ rows: R, cols: C, closed: true, rest: rest() }), k = (R - 1) * C * 3 + 2;
  for (let i = 0; i < 60; i++) c.step(1 / 30, I, legs(0));
  c.step(1 / 30, rotX(0.35), legs(0));
  assert.ok(Math.abs(c.pos[k] - c.goal[k]) > 0.03, '刚转时应明显滞后');
  for (let i = 0; i < 120; i++) c.step(1 / 30, I, legs(0));
  assert.ok(Math.abs(c.pos[k] - c.goal[k]) < 0.03, '停下后应回到原位');
});
test('卡顿一大下也不会炸开', async () => {
  const { createCloth } = await import('../renderer/cloth-sim.mjs');
  const c = createCloth({ rows: R, cols: C, closed: true, rest: rest() });
  for (const dt of [1 / 30, 2, 1 / 30, 5]) for (const m of [I, rotX(1), rotX(-1)]) c.step(dt, m, legs(1.3));
  assert.ok([...c.pos].every((v) => Number.isFinite(v) && Math.abs(v) < 3));
});

test('跳起来、落地时裙摆不会掀上去；往后翘小腿也不会', async () => {
  const { createCloth } = await import('../renderer/cloth-sim.mjs');
  const c = createCloth({ rows: R, cols: C, closed: true, rest: rest() }), move = (y) => { const m = [...I]; m[13] = y; return m; }, shin = [1, -1].map((s) => ({ a: [s * 0.077, 0.49, 0], b: [s * 0.077, 0.49, -0.4], ra: 0.055, rb: 0.04, thigh: false }));
  const up = (m, y) => legs(0).map((k) => ({ ...k, a: [k.a[0], k.a[1] + y, k.a[2]], b: [k.b[0], k.b[1] + y, k.b[2]] }));
  let worst = 0;
  for (let i = 0; i < 60; i++) c.step(1 / 30, I, [...legs(0), ...shin]);
  // 半秒里蹲下、跳起 25 厘米、落地，来回两次
  for (let i = 0; i < 40; i++) { const t = (i % 20) / 20, y = t < 0.2 ? -0.08 * Math.sin((t / 0.2) * Math.PI) : 0.25 * Math.sin(((t - 0.2) / 0.8) * Math.PI); c.step(1 / 30, move(y), [...up(0, y), ...shin]); for (let k = (R - 1) * C; k < R * C; k++) worst = Math.max(worst, c.pos[k * 3 + 1] - c.goal[k * 3 + 1]); }
  assert.ok(worst < 0.32 * 0.2, `裙摆最多往上掀了 ${worst.toFixed(3)} 米`);
});
