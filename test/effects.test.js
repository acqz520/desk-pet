// 漫画符号：node 里没有画布，用假的顶一下，只看符号的增减
const test = require('node:test');
const assert = require('node:assert');
const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
global.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };

const load = async () => { const THREE = await import('three'), { createEffects } = await import('../renderer/effects.mjs'), scene = new THREE.Scene(); return { scene, fx: createEffects(scene, { rnd: () => 0.5 }), shown: () => scene.children.filter((o) => o.userData.fx && o.material.opacity > 0.02).length, all: () => scene.children.filter((o) => o.userData.fx).length }; };
const HEAD = { x: 0, y: 1.5, z: 0, k: 1, size: 1 };

test('换一种符号时，上一种很快收掉：生气的时候不能还飘着爱心', async () => {
  const { fx, shown, all } = await load(), run = (s) => { for (let i = 0; i < s * 30; i++) fx.update(1 / 30, HEAD, null); };
  fx.spawn('heart', HEAD); run(0.3); assert.ok(shown() >= 1); // 三颗爱心陆续冒，还有没冒出来的
  fx.spawn('angry', HEAD); run(0.45); assert.strictEqual(all(), 1, '只剩生气那一个'); assert.strictEqual(shown(), 1);
});
test('同一种符号可以接着冒；到时间自己收干净', async () => {
  const { fx, all } = await load(), run = (s) => { for (let i = 0; i < s * 30; i++) fx.update(1 / 30, HEAD, null); };
  fx.spawn('heart', HEAD); run(0.5); fx.spawn('heart', HEAD); assert.strictEqual(all(), 6); run(3); assert.strictEqual(all(), 0);
  fx.spawn('spark', HEAD); fx.clear(); assert.strictEqual(all(), 0);
});
