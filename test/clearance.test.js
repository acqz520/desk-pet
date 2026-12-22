const test = require('node:test');
const assert = require('node:assert/strict');
const load = async () => ({ ...(await import('../renderer/clearance.mjs')), ...(await import('../renderer/pose.mjs')), THREE: await import('three') });
/** 一条伞裙：腰高 1.02 处半径 top，往下到 0.62 处半径 low，只有 12 个分段（真实模型的面就这么大） */
function skirt(top, low, z0 = 0.004) {
  const t = [], n = 12, p = (i, y, r) => [r * Math.sin((i / n) * Math.PI * 2), y, z0 + r * Math.cos((i / n) * Math.PI * 2)];
  for (let i = 0; i < n; i++) { const a = p(i, 1.02, top), b = p(i + 1, 1.02, top), c = p(i, 0.62, low), d = p(i + 1, 0.62, low); t.push([a, b, c], [b, d, c]); }
  return t;
}
const at = (top, low, y) => top + ((low - top) * (1.02 - y)) / 0.4, R = ([x, , z]) => Math.hypot(x, z - 0.004);

test('手的位置在裙子里就往外推，在外面就不动，最多推一个手掌宽', async () => {
  const { createClearance } = await load(), clear = createClearance(skirt(0.13, 0.4), { axis: [0, 0.004], span: [0.7, 1.1] });
  const inside = clear([0.02, 0.9, 0.15], [0, -1, 0]); assert.ok(R(inside) > at(0.13, 0.4, 0.9), `推到 ${R(inside).toFixed(3)}`); assert.equal(inside[1], 0.9);
  assert.ok(inside[2] > 0.15 && Math.abs(inside[0]) < 0.06, '往前推，不往旁边跑');
  assert.deepEqual(clear([0.5, 0.9, 0], [0.3, 0.2, 0]), [0.5, 0.9, 0]);
  assert.deepEqual(clear([0.02, 1.4, 0.05], [0, 1, 0]), [0.02, 1.4, 0.05], '量的范围以外不管');
  const huge = clear([0.02, 0.9, 0.05], [0, -1, 0]); assert.ok(R(huge) <= 0.05 + 0.13, '尾巴、翅膀这类大件不会把手顶飞');
});

test('大裙摆的模型：背手、叉腰、身前交握，手和指尖都在裙子外面；没有衣服数据时和原来一样', async () => {
  const { createClearance, solvePose, resolve, REST, THREE } = await load(), rest = structuredClone(REST), place = (n, p) => p, clear = createClearance(skirt(0.13, 0.36), { axis: [0, 0.004], span: [0.7, 1.1] });
  const PARENT = { spine: 'hips', chest: 'spine', upperChest: 'chest', leftShoulder: 'upperChest', leftUpperArm: 'leftShoulder', leftLowerArm: 'leftUpperArm', leftHand: 'leftLowerArm', rightShoulder: 'upperChest', rightUpperArm: 'rightShoulder', rightLowerArm: 'rightUpperArm', rightHand: 'rightLowerArm' };
  const worst = (body, id) => {
    const r = solvePose(resolve(id), body), P = { hips: r.hips.clone() }, Q = { hips: r.bones.hips.clone() }, V = (n) => new THREE.Vector3(...rest[n]); let gap = 9;
    for (const [n, up] of Object.entries(PARENT)) { P[n] = V(n).sub(V(up)).applyQuaternion(Q[up]).add(P[up]); Q[n] = Q[up].clone().multiply(r.bones[n]); }
    for (const s of ['left', 'right']) for (const t of [0, 0.08]) { // 换回胯的坐标，和裙子比
      const w = P[s + 'Hand'].clone().add(new THREE.Vector3(s === 'left' ? t : -t, 0, 0).applyQuaternion(Q[s + 'Hand'])).sub(P.hips).applyQuaternion(Q.hips.clone().invert()).add(V('hips'));
      if (w.y > 0.64 && w.y < 1.0) gap = Math.min(gap, R(w.toArray()) - at(0.13, 0.36, w.y));
    }
    return gap;
  };
  assert.ok(worst({ rest, place }, 'shy') < -0.02, '不处理时手确实插在裙子里');
  for (const id of ['stand', 'shy', 'hip', 'lean', 'greet']) { const g = worst({ rest, place, clear }, id); assert.ok(g > 0, `${id} 还差 ${g.toFixed(3)}`); }
});
