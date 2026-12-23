// 镜头平移：看背景漂了多少
const test = require('node:test');
const assert = require('node:assert/strict');
const W = 160, H = 90, scene = (x, y) => 120 + 50 * Math.sin(x / 7) * Math.cos(y / 9) + 40 * Math.sin((x + 2 * y) / 17);
const shot = (dx, dy, man = 0) => Float32Array.from({ length: W * H }, (_, i) => { const x = i % W, y = Math.floor(i / W); return x > 60 + man && x < 90 + man && y > 20 && y < 80 ? 20 + ((x * 7 + y * 3) % 40) : scene(x - dx, y - dy); });

test('背景右移 1.3、下移 0.4 个像素，人往反方向走，量出来的是背景', async () => {
  const { panBetween } = await import('../renderer/tracking/camera-pan.mjs'), [x, y] = panBetween(shot(0, 0), shot(1.3, 0.4, -4), W, H, [54, 18, 92, 82]); assert.ok(Math.abs(x - 1.3) < 0.1 && Math.abs(y - 0.4) < 0.1, `${x} ${y}`);
});
test('镜头没动就是 0；纯色背景、突然切镜头时不瞎猜', async () => {
  const { panBetween } = await import('../renderer/tracking/camera-pan.mjs'), flat = new Float32Array(W * H).fill(90); assert.ok(Math.hypot(...panBetween(shot(0, 0), shot(0, 0, 3), W, H, [58, 18, 95, 82])) < 0.05);
  assert.deepEqual(panBetween(flat, flat, W, H), [0, 0]); const cut = panBetween(shot(0, 0), shot(71, 33), W, H); assert.ok(Math.hypot(...cut) < 0.1 * W * 1.01);
});
