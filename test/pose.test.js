const test = require('node:test');
const assert = require('node:assert/strict');
const load = async () => ({ ...(await import('../renderer/pose.mjs')), THREE: await import('three') });
// 体型：原样；或者 Q 版那样头 1.36 倍、手臂 0.52 倍、腿 0.42 倍、躯干矮一半
const PARENT = { spine: 'hips', chest: 'spine', upperChest: 'chest', neck: 'upperChest', head: 'neck' };
for (const s of ['left', 'right']) Object.assign(PARENT, { [s + 'Shoulder']: 'upperChest', [s + 'UpperArm']: s + 'Shoulder', [s + 'LowerArm']: s + 'UpperArm', [s + 'Hand']: s + 'LowerArm', [s + 'UpperLeg']: 'hips', [s + 'LowerLeg']: s + 'UpperLeg', [s + 'Foot']: s + 'LowerLeg', [s + 'Toes']: s + 'Foot' });
const bodyOf = (REST, S = {}) => {
  const k = (n) => S[n.replace(/^(left|right)/, '')] || [1, 1, 1], rest = { hips: [...REST.hips] };
  for (const n of Object.keys(REST)) if (n !== 'hips') { const p = PARENT[n]; rest[n] = REST[n].map((v, i) => rest[p][i] + k(p)[i] * (v - REST[p][i])); }
  const lift = k('Foot')[1] * REST.leftFoot[1] - rest.leftFoot[1]; for (const v of Object.values(rest)) v[1] += lift;
  return { rest, place: (n, p) => p.map((v, i) => rest[n][i] + k(n)[i] * (v - REST[n][i])) };
};
const CHIBI = { hips: [0.72, 0.5, 0.82], spine: [0.72, 0.5, 0.82], chest: [0.72, 0.5, 0.82], upperChest: [0.72, 0.5, 0.82], neck: [0.7, 0.42, 0.7], head: [1.36, 1.36, 1.36], Shoulder: [0.66, 1, 0.8], UpperArm: [0.52, 0.84, 0.84], LowerArm: [0.52, 0.84, 0.84], Hand: [0.86, 0.86, 0.86], UpperLeg: [0.78, 0.42, 0.8], LowerLeg: [0.78, 0.42, 0.8], Foot: [0.95, 0.9, 0.86] };
/** 按算出来的旋转把骨架走一遍，得到每根骨头的世界位置和朝向 */
function walk(THREE, rest, r) {
  const P = { hips: r.hips.clone() }, Q = { hips: r.bones.hips.clone() };
  for (const n of Object.keys(rest)) { if (n === 'hips') continue; const go = (m) => { if (P[m]) return; const p = PARENT[m]; go(p); P[m] = new THREE.Vector3(...rest[m]).sub(new THREE.Vector3(...rest[p])).applyQuaternion(Q[p]).add(P[p]); Q[m] = Q[p].clone().multiply(r.bones[m] || new THREE.Quaternion()); }; go(n); }
  return { P, Q };
}

test('每个姿势在原样和 Q 版体型上都算得出来：数值有限，肘和膝往对的方向弯', async () => {
  const { POSES, REST, resolve, mirror, solvePose, THREE } = await load();
  for (const S of [{}, CHIBI]) for (const id of Object.keys(POSES)) for (const p of [resolve(id), mirror(resolve(id))]) {
    const body = bodyOf(REST, S), r = solvePose(p, body);
    for (const [n, q] of Object.entries(r.bones)) assert.ok([q.x, q.y, q.z, q.w].every(Number.isFinite) && Math.abs(q.length() - 1) < 1e-3, `${id} ${n}`);
    const { P } = walk(THREE, body.rest, r);
    for (const s of ['left', 'right']) { const line = P[s + 'UpperLeg'].clone().lerp(P[s + 'Foot'], 0.5); assert.ok(P[s + 'LowerLeg'].z - line.z > -0.02, `${id} ${s} 膝盖往后折了`); }
  }
});
test('站着的姿势，承重脚踩在地上，两只脚都不会陷进地里', async () => {
  const { POSES, REST, resolve, solvePose, THREE } = await load();
  for (const S of [{}, CHIBI]) for (const id of Object.keys(POSES)) {
    const p = resolve(id); if (p.legs.follow) continue; // 飘着的天使不算
    const body = bodyOf(REST, S), { P } = walk(THREE, body.rest, solvePose(p, body)), low = ['left', 'right'].map((s) => Math.min(P[s + 'Foot'].y - body.rest[s + 'Foot'][1], P[s + 'Toes'].y - body.rest[s + 'Toes'][1]));
    assert.ok(Math.min(...low) > -0.012 && Math.min(...low) < 0.012, `${id} 离地 ${low.map((v) => v.toFixed(3))}`);
  }
});
test('身子怎么歪，脸都朝着设定的方向', async () => {
  const { REST, resolve, euler3, solvePose, THREE } = await load(), body = bodyOf(REST);
  for (const id of ['stand', 'lean', 'cat', 'tease', 'peace']) { const p = resolve(id), { Q } = walk(THREE, body.rest, solvePose(p, body)); assert.ok(Q.head.angleTo(euler3(p.head)) < 0.02, id); }
});
test('手能碰到该碰的地方：头变大、手臂变短以后，掌心还是贴着脸颊', async () => {
  const { ARMS, REST, resolve, flipArm, solvePose, THREE } = await load();
  for (const S of [{}, CHIBI]) {
    const body = bodyOf(REST, S), r = solvePose(resolve('stand', { left: ARMS.cheek, right: flipArm(ARMS.cheek) }), body), { P, Q } = walk(THREE, body.rest, r), hs = (S.Hand || [1])[0];
    const palm = new THREE.Vector3(0.08 * hs, 0, 0).applyQuaternion(Q.leftHand).add(P.leftHand);
    const l = Math.hypot(...ARMS.cheek.point), want = body.place('head', ARMS.cheek.to.slice(1).map((v, i) => v + (0.08 * ARMS.cheek.point[i]) / l)), at = new THREE.Vector3(...want).sub(new THREE.Vector3(...body.rest.head)).applyQuaternion(Q.head).add(P.head);
    assert.ok(palm.distanceTo(at) < 0.03, `差了 ${palm.distanceTo(at).toFixed(3)} 米`);
  }
});
test('打哈欠捂的是嘴，不是捂脸：掌心在嘴的高度，指尖不到眼睛', async () => {
  const { ARMS, REST, resolve, solvePose, THREE } = await load();
  for (const S of [{}, CHIBI]) {
    const body = bodyOf(REST, S), { P, Q } = walk(THREE, body.rest, solvePose(resolve('stand', { left: ARMS.yawn }), body)), hs = (S.Hand || [1])[0], local = (d) => new THREE.Vector3(d * hs, 0, 0).applyQuaternion(Q.leftHand).add(P.leftHand).sub(P.head).applyQuaternion(Q.head.clone().invert()).y / (S.head || [1, 1])[1] + 1.386; // 换回原样体型上的高度
    assert.ok(Math.abs(local(0.08) - 1.375) < 0.025, `掌心高度 ${local(0.08).toFixed(3)}`); assert.ok(local(0.17) < 1.43, `指尖高度 ${local(0.17).toFixed(3)}`); // 嘴在 1.375，眼睛从 1.425 开始
  }
});
test('张开手时手指往外散开，不会交叉：食指朝拇指那边，小指朝另一边', async () => {
  const { ARMS, REST, resolve, flipArm, solvePose, THREE } = await load(), body = bodyOf(REST);
  const r = solvePose(resolve('stand', { left: ARMS.wave, right: flipArm(ARMS.wave) }), body);
  for (const [side, s] of [['left', 1], ['right', -1]]) {
    const z = (f) => new THREE.Vector3(s, 0, 0).applyQuaternion(r.bones[side + f + 'Proximal']).z; // T 字姿势里拇指在 +Z 一侧
    assert.ok(z('Index') > z('Middle') + 0.1 && z('Middle') > z('Ring') + 0.1 && z('Ring') > z('Little') + 0.1, `${side} ${['Index', 'Middle', 'Ring', 'Little'].map((f) => z(f).toFixed(2))}`);
  }
});
test('转头时比耶的手留在原处，不会跟着扫到脸前面', async () => {
  const { REST, resolve, solvePose, THREE } = await load(), body = bodyOf(REST), at = (yaw) => walk(THREE, body.rest, solvePose(resolve('peace', { head: [0, yaw, 0] }), body)).P.leftHand;
  assert.ok(at(30).distanceTo(at(-30)) < 0.03);
});
test('左右镜像两次等于没镜像', async () => {
  const { POSES, resolve, mirror } = await load();
  const flat = (p) => [...p.hips.at, ...p.hips.turn, ...p.head, ...p.left.to.slice(1), ...p.right.to.slice(1), ...p.legs.left.at, p.legs.right.out, p.face.wink || ''].map((v) => (typeof v === 'number' ? +v.toFixed(9) + 0 : v));
  for (const id of Object.keys(POSES)) { const p = resolve(id); assert.deepEqual(flat(mirror(mirror(p))), flat(p), id); if (p.face.wink) assert.notEqual(mirror(p).face.wink, p.face.wink); }
});
