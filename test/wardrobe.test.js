// 衣服的层次：用几根管子搭一个假人和假 T 恤，不用真模型
const test = require('node:test');
const assert = require('node:assert');

const tube = (from, to, r, axis, cx = 0, cy = 0, cz = 0, rows = 30, segs = 20) => {
  const v = [], f = [];
  for (let i = 0; i <= rows; i++) for (let s = 0; s < segs; s++) {
    const a = (s / segs) * Math.PI * 2, l = from + ((to - from) * i) / rows, c = Math.cos(a), d = Math.sin(a);
    v.push(axis === 'y' ? { x: cx + d * r, y: l, z: cz + c * r, nx: d, ny: 0, nz: c, u: 0, t: 0, w: [[0, 1]] } : { x: l, y: cy + d * r, z: cz + c * r, nx: 0, ny: d, nz: c, u: 0, t: 0, w: [[0, 1]] });
  }
  for (let i = 0; i < rows; i++) for (let s = 0; s < segs; s++) { const a = i * segs + s, b = i * segs + ((s + 1) % segs); f.push(a, a + segs, b, b, a + segs, b + segs); }
  return { v, f };
};
const merge = (...ms) => { const v = [], f = []; for (const m of ms) { const o = v.length; v.push(...m.v); f.push(...m.f.map((i) => i + o)); } return { v, f }; };
const load = async () => {
  const { createWardrobe } = await import('../renderer/wardrobe.mjs'), { defaultLook } = await import('../renderer/look.mjs');
  const arms = (to, r) => merge(tube(0.09, to, r, 'x', 0, 1.274, -0.026), tube(-to, -0.09, r, 'x', 0, 1.274, -0.026)), legs = merge(tube(0.05, 0.9, 0.05, 'y', 0.08), tube(0.05, 0.9, 0.05, 'y', -0.08));
  const src = { body: merge(tube(0.85, 1.33, 0.1, 'y'), arms(0.6, 0.03), legs), top: merge(tube(0.85, 1.32, 0.12, 'y'), arms(0.28, 0.06)), bottom: tube(0.7, 1.0, 0.13, 'y'), shoes: tube(0, 0.05, 0.06, 'y', 0.08) };
  const w = createWardrobe({ src: (k) => ({ v: src[k].v.map((p) => ({ ...p })), f: [...src[k].f] }), bone: () => 0, seg: () => 'chest' });
  /** 某个部位的里衬还剩多少个用到的点 */
  return (picks, where) => { const l = defaultLook(); Object.assign(l.picks, { socks: 'none' }, picks); let n = 0; for (const g of w.outfit(l).filter((x) => x.slot === 'top')) { const used = new Set(g.m.f); for (const i of used) if (where(g.m.v[i])) n++; } return n; };
};
const SLEEVE = (p) => Math.abs(p.x) > 0.17 && Math.abs(p.x) < 0.4, BACK = (p) => p.z < -0.05 && Math.abs(p.x) < 0.1 && p.y > 1.0 && p.y < 1.2;

test('穿外套时，被盖住的里衬要裁掉，不然一抬手就从袖子里戳出来', async () => {
  const count = await load();
  for (const top of ['tee', 'long', 'turtle', 'hoodie', 'sailor']) for (const bottom of ['shorts', 'skirt']) {
    assert.ok(count({ top, bottom, outer: 'none' }, SLEEVE) > 20, `${top} 不穿外套时袖子应该在`);
    assert.strictEqual(count({ top, bottom, outer: 'jacket' }, SLEEVE), 0, `${top} + ${bottom} 外套里的袖子`);
    assert.strictEqual(count({ top, bottom, outer: 'jacket' }, BACK), 0, `${top} + ${bottom} 外套里的后背`);
  }
});
test('穿外套时，看得见的里衬还在：前襟、领口、袖口', async () => {
  const count = await load();
  for (const top of ['long', 'turtle', 'hoodie']) {
    const on = (w) => count({ top, bottom: 'shorts', outer: 'jacket' }, w);
    assert.ok(on((p) => p.z > 0.05 && Math.abs(p.x) < 0.05 && p.y > 1.0 && p.y < 1.2) > 10, `${top} 前襟`); assert.ok(on((p) => p.y > 1.28 && Math.abs(p.x) < 0.09) > 10, `${top} 领口`); assert.ok(on((p) => Math.abs(p.x) > 0.5) > 10, `${top} 袖口`);
  }
});
test('里衬的袖口比外套的细，两层不会叠在一起闪', async () => {
  const count = await load();
  for (const top of ['long', 'turtle', 'hoodie']) assert.strictEqual(count({ top, bottom: 'shorts', outer: 'jacket' }, (p) => Math.abs(p.x) > 0.47 && Math.hypot(p.y - 1.274, p.z + 0.026) > 0.047), 0, `${top} 的袖口`); // 外套袖口半径 0.051
});
test('披肩和围裙盖不全，里面的衣服照旧', async () => {
  const count = await load();
  for (const outer of ['cape', 'apron']) assert.strictEqual(count({ top: 'long', bottom: 'shorts', outer }, SLEEVE), count({ top: 'long', bottom: 'shorts', outer: 'none' }, SLEEVE));
});
