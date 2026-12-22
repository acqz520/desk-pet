// 把 MakeHuman / MPFB 导出的写实人物（glb，Mixamo 骨骼名 + ARKit 表情名）转成桌宠能用的 VRM 1.0。
//   node scripts/make-human.mjs <输入.glb> <输出.vrm>
// 只改 glb 里的说明部分：骨架摆成 T 字姿势，写上骨骼对应、表情、视线和马尾的物理；网格和贴图原样保留。
import fs from 'node:fs';
import * as T from 'three';

const [input, output] = process.argv.slice(2);
if (!input || !output) { console.error('用法：node scripts/make-human.mjs <输入.glb> <输出.vrm>'); process.exit(2); }
const file = fs.readFileSync(input);
if (file.toString('latin1', 0, 4) !== 'glTF') { console.error(`${input} 不是 glb 文件`); process.exit(1); }
const len = file.readUInt32LE(12), gltf = JSON.parse(file.toString('utf8', 20, 20 + len)), rest = file.subarray(20 + len);
const id = (n) => { const i = gltf.nodes.findIndex((x) => x.name === n); if (i < 0) throw new Error(`模型里没有骨骼 ${n}`); return i; };

// ---- 摆成 T 字姿势 ----
const N = gltf.nodes.map((x) => { const o = new T.Object3D(); if (x.translation) o.position.fromArray(x.translation); if (x.rotation) o.quaternion.fromArray(x.rotation); if (x.scale) o.scale.fromArray(x.scale); return o; });
gltf.nodes.forEach((x, i) => (x.children || []).forEach((c) => N[i].add(N[c])));
const root = new T.Group(); gltf.scenes[gltf.scene || 0].nodes.forEach((i) => root.add(N[i]));
const refresh = () => root.updateMatrixWorld(true);
const pos = (n) => N[id(n)].getWorldPosition(new T.Vector3()), rot = (n) => N[id(n)].getWorldQuaternion(new T.Quaternion());
const setRot = (n, q) => { const o = N[id(n)]; o.quaternion.copy(o.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(q)); refresh(); };
/** 转 n，让它指向 child 的方向变成 dir */
const aim = (n, child, dir) => setRot(n, new T.Quaternion().setFromUnitVectors(pos(child).sub(pos(n)).normalize(), dir.clone().normalize()).multiply(rot(n)));
refresh();
const footY = pos('LeftFoot').y;
for (const [side, s] of [['Left', 1], ['Right', -1]]) {
  const X = new T.Vector3(s, 0, 0), b = (n) => side + n;
  aim(b('Arm'), b('ForeArm'), X); aim(b('ForeArm'), b('Hand'), X); aim(b('Hand'), b('HandMiddle1'), X);
  // 掌心朝下：食指在前、小指在后。扭转分一半给前臂，手腕才不会拧成麻花
  const twist = () => { const k = pos(b('HandIndex1')).sub(pos(b('HandPinky1'))); return Math.atan2(k.y, k.z); };
  const spin = (n, a) => setRot(n, new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), a).multiply(rot(n)));
  spin(b('ForeArm'), twist() / 2); spin(b('Hand'), twist());
  for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) { aim(b(`Hand${f}1`), b(`Hand${f}2`), X); aim(b(`Hand${f}2`), b(`Hand${f}3`), X); N[id(b(`Hand${f}3`))].quaternion.copy(N[id(b(`Hand${f}2`))].quaternion); refresh(); }
  const foot = rot(b('Foot')), down = new T.Vector3(0, -1, 0);
  aim(b('UpLeg'), b('Leg'), down); aim(b('Leg'), b('Foot'), down); setRot(b('Foot'), foot);
}
N[id('Hips')].position.y += (footY - pos('LeftFoot').y) / N[id('Hips')].parent.getWorldScale(new T.Vector3()).y; refresh();
gltf.nodes.forEach((x, i) => { if (x.mesh !== undefined) return; x.translation = N[i].position.toArray(); x.rotation = N[i].quaternion.toArray(); });

// ---- 骨骼对应 ----
const bones = { hips: 'Hips', spine: 'Spine', chest: 'Spine1', upperChest: 'Spine2', neck: 'Neck', head: 'Head' };
for (const S of ['Left', 'Right']) {
  const l = S.toLowerCase();
  Object.assign(bones, { [l + 'Shoulder']: S + 'Shoulder', [l + 'UpperArm']: S + 'Arm', [l + 'LowerArm']: S + 'ForeArm', [l + 'Hand']: S + 'Hand', [l + 'UpperLeg']: S + 'UpLeg', [l + 'LowerLeg']: S + 'Leg', [l + 'Foot']: S + 'Foot', [l + 'Toes']: S + 'ToeBase' });
  for (const [v, m] of [['Index', 'Index'], ['Middle', 'Middle'], ['Ring', 'Ring'], ['Little', 'Pinky']]) ['Proximal', 'Intermediate', 'Distal'].forEach((k, i) => { bones[l + v + k] = `${S}Hand${m}${i + 1}`; });
  ['Metacarpal', 'Proximal', 'Distal'].forEach((k, i) => { bones[`${l}Thumb${k}`] = `${S}HandThumb${i + 1}`; });
}

// ---- 表情：每个表情由哪些 ARKit 形变混合 ----
const both = (n, w) => ({ [n + 'Left']: w, [n + 'Right']: w });
const FACES = {
  blinkLeft: { eyeBlinkLeft: 1 }, blinkRight: { eyeBlinkRight: 1 },
  aa: { jawOpen: 0.42, ...both('mouthLowerDown', 0.2), ...both('mouthUpperUp', 0.1) },
  happy: { ...both('mouthSmile', 0.85), ...both('cheekSquint', 0.7), ...both('eyeSquint', 0.4), ...both('mouthUpperUp', 0.15), browInnerUp: 0.15 },
  relaxed: { ...both('mouthSmile', 0.7), ...both('cheekSquint', 0.4), ...both('eyeSquint', 0.2), ...both('mouthDimple', 0.2) },
  surprised: { browInnerUp: 0.9, ...both('browOuterUp', 0.9), ...both('eyeWide', 0.5) },
  lookLeft: { eyeLookOutLeft: 0.8, eyeLookInRight: 0.8 }, lookRight: { eyeLookInLeft: 0.8, eyeLookOutRight: 0.8 },
  lookUp: both('eyeLookUp', 0.7), lookDown: both('eyeLookDown', 0.7),
};
const binds = (mix) => {
  const out = [];
  gltf.nodes.forEach((x, node) => { if (x.mesh === undefined) return; const names = (gltf.meshes[x.mesh].extras || {}).targetNames || []; for (const [n, weight] of Object.entries(mix)) { const index = names.indexOf(n); if (index >= 0) out.push({ node, index, weight }); } });
  if (!out.length) throw new Error(`模型里没有这些表情形变：${Object.keys(mix)}`);
  return out;
};
const preset = Object.fromEntries(Object.entries(FACES).map(([k, mix]) => [k, { morphTargetBinds: binds(mix), isBinary: false, overrideBlink: 'none', overrideLookAt: 'none', overrideMouth: 'none' }]));
const range = { inputMaxValue: 30, outputScale: 1 };

gltf.extensionsUsed = [...new Set([...(gltf.extensionsUsed || []), 'VRMC_vrm', 'VRMC_springBone'])];
gltf.extensions = {
  ...gltf.extensions,
  VRMC_vrm: {
    specVersion: '1.0',
    meta: { name: '写实女孩', version: '1', authors: ['MakeHuman Community / MPFB'], licenseUrl: 'https://vrm.dev/licenses/1.0/', otherLicenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', avatarPermission: 'everyone', commercialUsage: 'corporation', creditNotation: 'unnecessary', allowRedistribution: true, modification: 'allowModificationRedistribution' },
    humanoid: { humanBones: Object.fromEntries(Object.entries(bones).map(([k, n]) => [k, { node: id(n) }])) },
    expressions: { preset },
    lookAt: { offsetFromHeadBone: [0, 0.09, 0.1], type: 'expression', rangeMapHorizontalInner: range, rangeMapHorizontalOuter: range, rangeMapVerticalDown: range, rangeMapVerticalUp: range },
  },
  VRMC_springBone: {
    specVersion: '1.0',
    colliders: [{ node: id('Neck'), shape: { sphere: { offset: [0, 0.02, 0], radius: 0.06 } } }, { node: id('Spine2'), shape: { sphere: { offset: [0, 0.02, 0], radius: 0.12 } } }],
    colliderGroups: [{ name: 'back', colliders: [0, 1] }],
    springs: [{ name: '马尾', joints: ['Ponytail1', 'Ponytail2', 'Ponytail3'].map((n) => ({ node: id(n), hitRadius: 0.02, stiffness: 0.9, gravityPower: 0.25, gravityDir: [0, -1, 0], dragForce: 0.45 })), colliderGroups: [0] }],
  },
};

const text = Buffer.from(JSON.stringify(gltf)), pad = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]), head = Buffer.alloc(20);
head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + pad.length + rest.length, 8); head.writeUInt32LE(pad.length, 12); head.write('JSON', 16, 'latin1');
fs.writeFileSync(output, Buffer.concat([head, pad, rest]));
console.log(`写好了 ${output}：${Object.keys(bones).length} 根骨骼，${Object.keys(preset).length} 个表情`);
