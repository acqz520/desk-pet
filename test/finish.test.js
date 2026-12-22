const test = require('node:test');
const assert = require('node:assert/strict');
const load = async () => ({ ...(await import('../renderer/finish.mjs')), ...(await import('../renderer/vroid.mjs')), THREE: await import('three'), VRM: await import('@pixiv/three-vrm') });
const quad = (THREE, us, vs) => { const g = new THREE.PlaneGeometry(1, 1); g.setAttribute('uv', new THREE.Float32BufferAttribute([us[0], vs[0], us[1], vs[0], us[0], vs[1], us[1], vs[1]], 2)); return g; };

test('插画画法：刚加载完就换上，镂空的地方仍然是空的，不会变成黑块', async () => {
  const { createFinish, THREE, VRM } = await load(), root = new THREE.Group(), scene = new THREE.Scene();
  const m = new VRM.MToonMaterial({ alphaTest: 0.5 }); m.name = 'N00_007_01_Tops_01_CLOTH (Instance)';
  const o = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m); root.add(o); scene.add(root);
  const finish = createFinish({ renderer: { shadowMap: {}, info: { render: { frame: 0 } } }, scene, sun: new THREE.DirectionalLight(), ambient: new THREE.AmbientLight(), root });
  finish.apply(true);
  assert.notEqual(o.material, m, '换上了插画材质');
  assert.equal(o.material.uniforms.alphaTest.value, 0.5);
});

test('认得出 VRoid 做的模型（材质命名统一），别的模型不套插画画法', async () => {
  const { isVroid } = await load();
  assert.equal(isVroid(['N00_000_00_Face_00_SKIN (Instance)', 'N00_000_00_EyeIris_00_EYE (Instance)', 'N00_000_Hair_00_HAIR_01 (Instance)']), true);
  assert.equal(isVroid(['Face_00_SKIN', 'Hair_00_HAIR_01', 'Tops_01_CLOTH']), true);
  assert.equal(isVroid(['face', 'hair', 'body', 'skin']), false);
  assert.equal(isVroid([]), false);
});

test('贴图坐标没出界的方向不首尾相接：发梢、丝带边上不会冒出另一头颜色的小点；出界的方向照旧重复', async () => {
  const { clampEdges, THREE } = await load(), root = new THREE.Group(), tex = () => { const t = new THREE.Texture(); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  const hair = tex(), face = tex(), add = (map, us, vs) => root.add(new THREE.Mesh(quad(THREE, us, vs), new THREE.MeshBasicMaterial({ map })));
  add(hair, [0.1, 0.9], [0, 1]); add(hair, [0.5, 1.7], [0.01, 1]); // 两片头发共用一张贴图，其中一片横向重复了
  add(face, [0.02, 0.98], [0.02, 0.98]);
  clampEdges(root);
  assert.deepEqual([hair.wrapS, hair.wrapT], [THREE.RepeatWrapping, THREE.ClampToEdgeWrapping]);
  assert.deepEqual([face.wrapS, face.wrapT], [THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping]);
});

test('现成的角色头放大到动漫比例：长在头上的头发碰撞球一起变大，身上的不动', async () => {
  const { bigHead, THREE } = await load(), bone = (up) => { const b = new THREE.Bone(); if (up) up.add(b); return b; };
  const chest = bone(), head = bone(chest), hair = bone(head), ball = (parent) => ({ parent, shape: { radius: 0.1 } }), on = [ball(head), ball(hair), ball(chest), { parent: null, shape: {} }];
  bigHead({ humanoid: { getRawBoneNode: () => head }, springBoneManager: { colliders: new Set(on) } }, 1.2);
  assert.deepEqual(head.scale.toArray(), [1.2, 1.2, 1.2]);
  assert.deepEqual(on.map((c) => c.shape.radius && +c.shape.radius.toFixed(3)), [0.12, 0.12, 0.1, undefined]);
  bigHead({ humanoid: { getRawBoneNode: () => head } }, 1.1); // 没有飘动数据的模型也行
});
