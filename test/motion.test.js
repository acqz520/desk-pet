const test = require('node:test');
const assert = require('node:assert/strict');
const load = async () => ({ ...(await import('../renderer/motion.mjs')), ...(await import('../renderer/pose.mjs')), ...(await import('../renderer/look.mjs')) });
const body = (REST) => ({ rest: REST, place: (_, p) => [...p] });
let seed; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

test('每个小动作都能做完，中间没有坏数值、没有一帧跳很远，做完回到原来的站姿', async () => {
  const { ACTS, REST, createDirector, createMotion } = await load();
  for (const name of Object.keys(ACTS)) {
    seed = 11; const d = createDirector({ rnd }), m = createMotion(body(REST)); let t = 0, last = null, leap = 0;
    for (let i = 0; i < 30; i++) { const n = d.update(1 / 30); m.step(1 / 30, n.pose, n.speed); }
    assert.ok(d.play(name), name); assert.equal(d.acting, name);
    while (d.acting === name && t < 12) {
      const n = d.update(1 / 30), r = m.step(1 / 30, n.pose, n.speed); t += 1 / 30;
      for (const [b, q] of Object.entries(r.bones)) { assert.ok([q.x, q.y, q.z, q.w].every(Number.isFinite), `${name} ${b}`); if (last) leap = Math.max(leap, last[b].angleTo(q)); }
      last = Object.fromEntries(Object.entries(r.bones).map(([b, q]) => [b, q.clone()]));
    }
    assert.ok(t < 6, `${name} 做了 ${t.toFixed(1)} 秒还没完`); assert.ok(leap < 0.75, `${name} 一帧转了 ${leap.toFixed(2)} 弧度`);
  }
});
test('没人理时会自己做小动作、换姿势；同一个动作不连着做', async () => {
  const { createDirector } = await load(); seed = 5; const d = createDirector({ rnd }), done = []; let was = '';
  for (let i = 0; i < 30 * 180; i++) { d.update(1 / 30); if (d.acting !== was && d.acting) done.push(d.acting); was = d.acting; }
  assert.ok(done.length >= 12 && done.length <= 45, `三分钟做了 ${done.length} 个`); assert.ok(new Set(done).size >= 5); assert.ok(done.every((a, i) => a !== done[i - 1]));
});
test('拎起来是悬空的样子，这时点她没反应；放下先落地再站好', async () => {
  const { createDirector } = await load(); seed = 3; const d = createDirector({ rnd });
  d.hold(true); assert.equal(d.acting, 'held'); assert.equal(d.play('wave'), false); assert.equal(d.update(1 / 30).pose.legs.follow, 1);
  d.hold(false); assert.equal(d.acting, 'land'); for (let i = 0; i < 90; i++) d.update(1 / 30); assert.notEqual(d.acting, 'land'); assert.notEqual(d.acting, 'held');
});
test('按穿戴挑招牌姿势；自己选了姿势就只用那一个', async () => {
  const { posesFor, STYLES, sanitizeLook, POSES } = await load(), of = (id) => sanitizeLook(STYLES.find((s) => s.id === id).look);
  assert.equal(posesFor(of('neko'))[0], 'cat'); assert.equal(posesFor(of('witch'))[0], 'brim'); assert.equal(posesFor(of('angel'))[0], 'pray'); assert.equal(posesFor(of('school'))[0], 'peace');
  assert.ok(!posesFor(of('angel')).includes('lean'), '背着翅膀不背手');
  const l = of('neko'); l.picks.pose = 'hip'; assert.deepEqual(posesFor(l), ['hip']);
  for (const s of STYLES) for (const p of posesFor(sanitizeLook(s.look))) assert.ok(POSES[p], p);
});
test('捏脸页能选的姿势，姿势库里都有', async () => { const { PICKS, POSES } = await load(); for (const [id] of PICKS.find((p) => p.id === 'pose').options) assert.ok(id === 'auto' || POSES[id], id); });
test('手按穿戴换摆法：穿裙子时垂着的手让开裙摆；只有卫衣插兜，别的上衣叉腰；Q 版伸懒腰往两边举；自己定过位置的手不动', async () => {
  const { ARMS, createDirector, flipArm, sanitizeLook, swapArm } = await load(), wear = (picks) => { seed = 2; const d = createDirector({ rnd }); d.dress(sanitizeLook({ picks })); return d; };
  const at = (d, secs) => { let p; for (let i = 0; i < secs * 30; i++) p = d.update(1 / 30).pose; return p; };
  const skirt = wear({ bottom: 'skirt', ratio: 'chibi', pose: 'stand' }); skirt.play('stretch');
  assert.deepEqual(at(skirt, 1).right.to, flipArm(ARMS.banzai).to); assert.deepEqual(at(skirt, 1.7).left.to, ARMS.out.to);
  const shorts = wear({ pose: 'stand' }); shorts.play('stretch'); assert.deepEqual(at(shorts, 1).right.to, flipArm(ARMS.up).to); assert.deepEqual(at(shorts, 1.7).left.to, ARMS.side.to);
  assert.deepEqual(at(wear({ top: 'hoodie', pose: 'pocket' }), 0.1).left.to, ARMS.pocket.to); assert.deepEqual(at(wear({ top: 'tee', pose: 'pocket' }), 0.1).left.to, ARMS.hip.to);
  const moved = { ...ARMS.side, to: ['hips', 0.3, 1, 0] }; assert.equal(swapArm(moved, { side: 'out' }), moved);
});
test('换颜色、拖滑杆不打断她正在做的事；换了衣服才重新挑姿势', async () => {
  const { createDirector, sanitizeLook } = await load(); seed = 9; const d = createDirector({ rnd }), a = sanitizeLook({ picks: { top: 'hoodie' } });
  d.dress(a); d.play('wave'); d.dress(sanitizeLook({ ...a, colors: { hair: '#112233' }, sliders: { eyeSize: 0.4 } })); assert.equal(d.acting, 'wave');
  d.dress(sanitizeLook({ picks: { top: 'sailor' } })); assert.equal(d.acting, '');
});
test('固定姿势时不呼吸不乱动，也不会自己开始做小动作', async () => {
  const { createDirector } = await load(); seed = 4; const d = createDirector({ rnd }); d.still('plain'); const a = d.update(1 / 30).pose; for (let i = 0; i < 900; i++) d.update(1 / 30); assert.ok(same(a, d.update(1 / 30).pose)); assert.equal(d.acting, '');
});
