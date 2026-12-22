const test = require('node:test');
const assert = require('node:assert');
const mod = import('../renderer/look.mjs');
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} ≈ ${b}`);

test('全是 0 时脸、头发、身体都不变', async () => {
  const L = await mod, s = L.defaultLook().sliders;
  for (const p of [[0.045, 1.445, 0.06], [-0.02, 1.39, 0.08], [0.1, 1.45, -0.05]]) L.warpFace(...p, s, '', []).forEach((v, i) => near(v, p[i], 1e-12));
  near(L.warpHairY(1.1, s), 1.1, 1e-12);
  for (const v of Object.values(L.bodyScales(s)).flat()) near(v, 1, 1e-12);
});
test('左右对称，中线上的点不会离开中线', async () => {
  const L = await mod;
  for (let i = 0; i < 20; i++) {
    const s = L.randomLook().sliders;
    const a = L.warpFace(0.05, 1.43, 0.06, s, '', []), b = L.warpFace(-0.05, 1.43, 0.06, s, '', []);
    near(a[0], -b[0], 1e-12); near(a[1], b[1], 1e-12);
    near(L.warpFace(0, 1.44, 0.07, s, '', [])[0], 0, 1e-12);
  }
});
test('任何极端组合下脸都不会翻折：横向、纵向的先后顺序保持不变', async () => {
  const L = await mod, ids = L.SLIDERS.filter((x) => x.group === 'face').map((x) => x.id);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const D = 0.001;
  let worst = 1, at = null;
  for (let n = 0; n < 300; n++) {
    const s = L.defaultLook().sliders;
    for (const id of ids) s[id] = rnd() < 0.5 ? -1 : 1;
    for (let x = 0; x < 0.1; x += 0.004) for (let y = 1.355; y < 1.55; y += 0.005) {
      const o = L.warpFace(x, y, 0.06, s, '', []), r = L.warpFace(x + D, y, 0.06, s, '', []), t = L.warpFace(x, y + D, 0.06, s, '', []);
      // 雅可比行列式 > 0 = 没翻面
      const j = ((r[0] - o[0]) * (t[1] - o[1]) - (r[1] - o[1]) * (t[0] - o[0])) / (D * D);
      if (j < worst) { worst = j; at = [x.toFixed(3), y.toFixed(3), JSON.stringify(s)]; }
    }
  }
  assert.ok(worst > 0.05, `最小 ${worst} 在 ${at}`);
});
test('方向：眼睛变大、上挑、下巴变长、头发变短', async () => {
  const L = await mod, z = L.defaultLook().sliders, w = (x, y, o, p = '') => L.warpFace(x, y, 0.06, { ...z, ...o }, p, []);
  assert.ok(w(0.066, 1.445, { eyeSize: 1 })[0] > 0.066);
  assert.ok(w(0.066, 1.445, { eyeTilt: 1 })[1] > 1.445 && w(0.028, 1.445, { eyeTilt: 1 })[1] < 1.445);
  assert.ok(w(0.066, 1.48, { browTilt: 1 }, 'brow')[1] > 1.48);
  assert.ok(w(0, 1.355, { chinLen: 1 })[1] < 1.355);
  assert.ok(L.warpHairY(1.03, { ...z, hairLen: -1 }) > 1.28);
});
test('外来数据：越界夹住、不认识的丢掉、坏颜色丢掉', async () => {
  const L = await mod;
  const s = L.sanitizeLook({ sliders: { eyeSize: 99, head: 'x', hack: 1, leg: NaN }, colors: { hair: '#FF0000', eye: 'url(x)', __proto__: 1 }, acc: ['halo', 'nope', 'halo'] });
  assert.equal(s.sliders.eyeSize, 1); assert.equal(s.sliders.head, 0); assert.equal(s.sliders.leg, 0); assert.ok(!('hack' in s.sliders));
  assert.deepEqual(s.colors, { hair: '#ff0000' }); assert.deepEqual(s.acc, ['halo']);
  const w = L.sanitizeLook({ picks: { top: 'hoodie', bottom: '<b>', x: 1 }, text: 'a\nb一二三四五六七八九', sliders: { blush: -1 } });
  assert.equal(w.picks.top, 'hoodie'); assert.equal(w.picks.bottom, 'shorts'); assert.ok(!('x' in w.picks)); assert.equal(w.text, 'ab一二三四五六'); assert.equal(w.sliders.blush, 0);
  for (const bad of [null, 1, 'x', []]) assert.deepEqual(L.sanitizeLook(bad), L.defaultLook());
});
test('分享码能还原；乱码给出能看懂的错误', async () => {
  const L = await mod, k = { ...L.randomLook(), text: '你好🐱' };
  assert.deepEqual(L.decodeLook(` ${L.encodeLook(k)}\n`), k);
  assert.throws(() => L.decodeLook('hello'), /不是捏脸分享码/); assert.throws(() => L.decodeLook('PET1.@@'), /不完整/);
});

test('老存档（没有衣服这些字段）照样能读，补成默认', async () => {
  const L = await mod, s = L.sanitizeLook({ v: 1, sliders: { eyeSize: 0.5 }, colors: { hair: '#112233' }, acc: ['tail'] });
  assert.equal(s.sliders.eyeSize, 0.5); assert.equal(s.picks.top, 'tee'); assert.deepEqual(s.acc, ['tail']);
});
test('一键风格里的每一项都是认识的', async () => {
  const L = await mod;
  for (const { id, look } of L.STYLES) {
    const s = L.sanitizeLook(look);
    for (const [k, v] of Object.entries(look.sliders)) assert.equal(s.sliders[k], v, `${id} ${k}`);
    for (const [k, v] of Object.entries(look.colors)) assert.equal(s.colors[k], v, `${id} ${k}`);
    for (const [k, v] of Object.entries(look.picks)) assert.equal(s.picks[k], v, `${id} ${k}`);
    assert.deepEqual([...s.acc].sort(), [...look.acc].sort(), id);
  }
});
test('只随机一页时别的不动；头顶大件只留一样', async () => {
  const L = await mod, base = L.sanitizeLook(L.STYLES[1].look);
  for (let i = 0; i < 40; i++) {
    const r = L.randomLook(Math.random, 'wear', base);
    assert.deepEqual(r.sliders, base.sliders); assert.deepEqual(r.acc, base.acc); assert.equal(r.colors.hair, base.colors.hair); assert.equal(r.picks.hairStyle, base.picks.hairStyle);
    assert.ok(L.randomLook().acc.filter((a) => L.HATS.includes(a)).length <= 1);
  }
  assert.deepEqual(L.toggleAcc(['catEars', 'tail'], 'witch'), ['tail', 'witch']); assert.deepEqual(L.toggleAcc(['tail'], 'tail'), []);
});
