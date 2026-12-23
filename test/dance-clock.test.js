// 跳舞的表：跟着音乐，但自己匀速走
const test = require('node:test');
const assert = require('node:assert/strict');
const clockOf = async () => (await import('../renderer/dance.mjs')).createClock;

for (const speed of [1, 2]) test(`音乐的进度一格一格地跳，${speed} 倍速时动作照样匀速，也不会越差越远`, async () => {
  const createClock = await clockOf(); let ms = 0; const media = { paused: false, ended: false, get currentTime() { return Math.floor((ms / 1000) * speed / 0.05) * 0.05; } }, tick = createClock(() => ms, media), at = [];
  for (let i = 0; i < 600; i++) { at.push(tick(speed)); ms += 1000 / 60; }
  const step = at.slice(1).map((v, i) => v - at[i]), want = speed / 60; assert.ok(step.every((v) => Math.abs(v - want) < 0.15 * want), `最不匀 ${Math.min(...step)}～${Math.max(...step)}`); assert.ok(Math.abs(at[599] - media.currentTime) < 0.06);
});

test('音乐没响之前等着；卡住或被拖动后跟上；放完了自己把最后几帧走完', async () => {
  const createClock = await clockOf(); let ms = 0; const media = { paused: true, ended: false, currentTime: 0 }, tick = createClock(() => ms, media);
  tick(1); ms += 500; assert.equal(tick(1), 0); media.paused = false; media.currentTime = 3; ms += 16; assert.equal(tick(1), 3);
  media.ended = media.paused = true; ms += 100; assert.ok(Math.abs(tick(1) - 3.1) < 1e-6);
});
