// 踩地：把脚踝挪到指定的地方，膝盖跟着弯，大小腿不变长，脚掌朝向不变
const test = require('node:test');
const assert = require('node:assert/strict');

test('脚踝到位、骨头不变长、膝盖还往原来那边弯、脚掌朝向不变', async () => {
  const THREE = await import('three'), { reachFoot } = await import('../renderer/leg-ik.mjs');
  for (const [thigh, knee, to] of [[[-0.5, 0.2, 0.1], 0.9, [0.05, 0.08, 0.02]], [[0.3, -0.4, 0], 0.6, [-0.1, 0.07, -0.05]], [[0, 0, 0], 0, [0.03, 0.12, 0]]]) {
    const root = new THREE.Object3D(), up = new THREE.Object3D(), low = new THREE.Object3D(), foot = new THREE.Object3D(); root.add(up); up.add(low); low.add(foot);
    root.position.set(0.1, 0.85, 0); root.rotation.y = 0.7; up.position.set(0.09, -0.05, 0); low.position.set(0, -0.4, 0); foot.position.set(0, -0.4, 0); up.rotation.set(...thigh); low.rotation.x = knee; root.updateMatrixWorld(true);
    const at = (o) => o.getWorldPosition(new THREE.Vector3()), q0 = foot.getWorldQuaternion(new THREE.Quaternion()), target = at(root).add(new THREE.Vector3(...to)).setY(to[1]);
    reachFoot(up, low, foot, target, new THREE.Vector3(1, 0, 0).applyQuaternion(root.quaternion)); root.updateMatrixWorld(true);
    assert.ok(at(foot).distanceTo(target) < 1e-3, `差 ${at(foot).distanceTo(target)}`);
    assert.ok(Math.abs(at(up).distanceTo(at(low)) - 0.4) < 1e-6 && Math.abs(at(low).distanceTo(at(foot)) - 0.4) < 1e-6);
    assert.ok(foot.getWorldQuaternion(new THREE.Quaternion()).angleTo(q0) < 1e-3);
    const bend = at(low).sub(at(up)).cross(at(foot).sub(at(low))).dot(new THREE.Vector3(1, 0, 0).applyQuaternion(root.quaternion)); assert.ok(bend > 0, '膝盖朝前弯');
  }
});

test('够不着时伸直腿指向那里，不会算出乱七八糟的角度', async () => {
  const THREE = await import('three'), { reachFoot } = await import('../renderer/leg-ik.mjs');
  const up = new THREE.Object3D(), low = new THREE.Object3D(), foot = new THREE.Object3D(); up.add(low); low.add(foot); up.position.y = 1; low.position.y = foot.position.y = -0.4; low.rotation.x = 0.5; up.updateMatrixWorld(true);
  reachFoot(up, low, foot, new THREE.Vector3(0.3, -0.5, 0), new THREE.Vector3(1, 0, 0)); up.updateMatrixWorld(true);
  const p = foot.getWorldPosition(new THREE.Vector3()), d = p.clone().sub(up.position); assert.ok(d.length() > 0.79 && d.length() <= 0.8); assert.ok(d.normalize().dot(new THREE.Vector3(0.3, -1.5, 0).normalize()) > 0.999);
});
