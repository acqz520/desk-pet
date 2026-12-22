// 把捏脸数据（look.mjs）用到加载好的 VRM 上：改网格和静止骨架、换颜色、挂配饰。
// 不在运行时缩放骨骼，而是按新比例重算 T 字姿势（顶点、绑定矩阵、骨骼位置），所以弯膝盖、抬手都不会歪斜，动作跟随照常用。
import * as THREE from 'three';
import { MToonMaterial } from '@pixiv/three-vrm';
import { bodyScales, sanitizeLook, warpFace, warpHairY } from './look.mjs';

const V = (a) => new THREE.Vector3(...a);
// 骨骼名 → 属于哪一段（辅助骨、袖口、头发按名字归到最近的一段）。顺序有讲究：先匹配更具体的。
const SEGMENTS = [
  [/Hair|Head|FaceEye/, 'head'], [/Index|Middle|Ring|Little|Thumb|Hand/, 'Hand'], [/LowerArm|Elbow/, 'LowerArm'],
  [/UpperArm|J_Aim_._Shoulder/, 'UpperArm'], [/Shoulder/, 'Shoulder'], [/UpperLeg/, 'UpperLeg'], [/LowerLeg/, 'LowerLeg'], [/Foot|Toe/, 'Foot'],
  [/Neck/, 'neck'], [/UpperChest|Bust/, 'upperChest'], [/Chest/, 'chest'], [/Spine/, 'spine'], [/Hips/, 'hips'],
];
const PARENT = {
  hips: null, spine: 'hips', chest: 'spine', upperChest: 'chest', neck: 'upperChest', head: 'neck',
  ...Object.fromEntries(['left', 'right'].flatMap((s) => [
    [s + 'Shoulder', 'upperChest'], [s + 'UpperArm', s + 'Shoulder'], [s + 'LowerArm', s + 'UpperArm'], [s + 'Hand', s + 'LowerArm'],
    [s + 'UpperLeg', 'hips'], [s + 'LowerLeg', s + 'UpperLeg'], [s + 'Foot', s + 'LowerLeg'],
  ])),
};
const scaleKey = (seg) => { const k = seg.replace(/^(left|right)/, ''); return k[0].toLowerCase() + k.slice(1); };
const MATS = { hair: /HAIR/, eye: /EyeIris/, skin: /SKIN/, top: /Tops/, bottom: /Bottoms/, shoes: /Shoes/, brow: /FaceBrow/ };
const REBASE = new Set(['bottom', 'shoes']); // 原贴图几乎全黑，乘颜色提不亮，先转成浅灰底

/** 这个模型能不能捏：目前只认 VRoid 命名、并且五官位置和 Pixiv 女孩一致的模型 */
export const canCustomize = (vrm) => {
  const names = new Set();
  vrm.scene.traverse((o) => { for (const m of [].concat(o.material || [])) names.add(m.name); });
  return ['EyeIris', 'Tops', 'Bottoms', 'FaceBrow'].every((k) => [...names].some((n) => n.includes(k))) && vrm.meta.name === 'VRM1_Constraint_Twist_Sample';
};

export function createCustomizer(vrm, normalized) {
  const scene = vrm.scene;
  // ---- 记下原始状态（调用时必须是 T 字姿势） ----
  scene.updateMatrixWorld(true);
  const bones = []; // 按父在前的顺序
  scene.traverse((o) => {
    if (o.isMesh || !/^(Root$|J_)/.test(o.name)) return;
    const p = new THREE.Vector3(), q = new THREE.Quaternion();
    o.matrixWorld.decompose(p, q, new THREE.Vector3());
    const base = (SEGMENTS.find(([re]) => re.test(o.name)) || [])[1];
    const side = /_L_/.test(o.name) ? 'left' : 'right';
    const seg = !base ? null : /^[A-Z]/.test(base) ? side + base : base;
    bones.push({ node: o, seg, hair: /Hair/.test(o.name), eye: /FaceEye/.test(o.name), P: p.toArray(), q, lp: o.position.clone(), lq: o.quaternion.clone(), N: [0, 0, 0], world: new THREE.Matrix4() });
  });
  const byNode = new Map(bones.map((b) => [b.node, b]));
  const segP = Object.fromEntries(Object.keys(PARENT).map((s) => [s, byNode.get(vrm.humanoid.getRawBoneNode(s)).P]));
  const humanOf = new Map(Object.keys(normalized).map((n) => [normalized[n], n]));

  const meshes = [];
  const seenSkeleton = new Map();
  scene.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const g = o.geometry, pos = g.attributes.position;
    const matName = [].concat(o.material)[0].name;
    const kind = /EyeIris|EyeHighlight/.test(matName) ? 'iris' : /FaceBrow/.test(matName) ? 'brow' : /_FACE|EyeWhite|Face_00_SKIN/.test(matName) ? 'face' : /^Hair_/.test(matName) ? 'hair' : 'body';
    const own = (a) => { const f = new Float32Array(a.count * 3); for (let i = 0; i < a.count; i++) { f[i * 3] = a.getX(i); f[i * 3 + 1] = a.getY(i); f[i * 3 + 2] = a.getZ(i); } return f; };
    const morphs = (g.morphAttributes.position || []).map((a) => {
      const src = own(a), idx = [];
      for (let i = 0; i < a.count; i++) if (src[i * 3] || src[i * 3 + 1] || src[i * 3 + 2]) idx.push(i);
      return { attr: a, src, idx };
    });
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight, sk = o.skeleton;
    const joints = new Uint16Array(pos.count * 4), weights = new Float32Array(pos.count * 4);
    const list = sk.bones.map((b) => byNode.get(b));
    for (let i = 0; i < pos.count; i++) for (let k = 0; k < 4; k++) { joints[i * 4 + k] = si.getComponent(i, k); weights[i * 4 + k] = sw.getComponent(i, k); }
    if (!seenSkeleton.has(sk)) seenSkeleton.set(sk, list.map((b, i) => new THREE.Matrix4().multiplyMatrices(b.node.matrixWorld, sk.boneInverses[i]))); // 绑定时与 T 字姿势的差，正常是单位阵
    meshes.push({ g, pos, kind, src: own(pos), morphs, joints, weights, list });
  });
  const springs = vrm.springBoneManager;
  const joints = springs ? [...springs.joints].map((j) => ({ j, r: j.settings.hitRadius })) : [];
  const colliders = springs ? springs.colliders.map((c) => ({ c, offset: c.shape.offset && c.shape.offset.clone(), tail: c.shape.tail && c.shape.tail.clone(), r: c.shape.radius, seg: (byNode.get(c.parent) || {}).seg })) : [];

  // ---- 颜色 ----
  const mats = {}; // id → [{ m, color, shade, avg }]
  scene.traverse((o) => {
    for (const m of [].concat(o.material || [])) for (const [id, re] of Object.entries(MATS)) {
      if (!re.test(m.name) || !m.color || (mats[id] || []).some((x) => x.m === m)) continue;
      (mats[id] = mats[id] || []).push({ m, color: m.color.clone(), shade: m.shadeColorFactor.clone(), map: m.map, shadeMap: m.shadeMultiplyTexture });
    }
  });
  const texInfo = new Map();
  function info(tex, rebase) { // 贴图的平均色（线性空间）；rebase 时另给一张浅灰底的
    if (texInfo.has(tex)) return texInfo.get(tex);
    const img = tex.image, c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height), a = d.data, sum = [0, 0, 0]; let n = 0;
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    for (let i = 0; i < a.length; i += 4 * 7) if (a[i] + a[i + 1] + a[i + 2] > 45) { sum[0] += lin(a[i]); sum[1] += lin(a[i + 1]); sum[2] += lin(a[i + 2]); n++; }
    const avg = sum.map((v) => Math.max(v / Math.max(1, n), 0.004));
    let light = null;
    if (rebase) {
      const L = (i) => 0.3 * a[i] + 0.59 * a[i + 1] + 0.11 * a[i + 2]; let s = 0; n = 0;
      for (let i = 0; i < a.length; i += 28) if (L(i) > 15) { s += L(i); n++; }
      const mid = s / Math.max(1, n);
      for (let i = 0; i < a.length; i += 4) a[i] = a[i + 1] = a[i + 2] = Math.min(255, 225 * (0.55 + 0.45 * Math.min(1.3, L(i) / mid)));
      x.putImageData(d, 0, 0);
      light = new THREE.CanvasTexture(c);
      for (const k of ['flipY', 'colorSpace', 'wrapS', 'wrapT', 'magFilter', 'minFilter', 'channel']) light[k] = tex[k];
    }
    const out = { avg, light }; texInfo.set(tex, out); return out;
  }
  function paint(id, hex, dim = 1) {
    for (const e of mats[id] || []) {
      if (!hex) { e.m.color.copy(e.color); e.m.shadeColorFactor.copy(e.shade); e.m.map = e.map; e.m.shadeMultiplyTexture = e.shadeMap; continue; }
      const t = new THREE.Color(hex), { avg, light } = info(e.map, REBASE.has(id));
      const f = light ? t.toArray().map((v) => v / 0.75) : t.toArray().map((v, i) => (v * dim) / avg[i]);
      if (light) { e.m.map = light; e.m.shadeMultiplyTexture = light; }
      e.m.color.setRGB(f[0], f[1], f[2]);
      const s = e.shade.toArray();
      e.m.shadeColorFactor.setRGB(f[0] * s[0], f[1] * s[1], f[2] * s[2]);
    }
  }
  /** 模型原来的颜色，给界面显示用 */
  const originalColor = (id) => { const e = (mats[id] || [])[0]; if (!e) return null; return `#${new THREE.Color(...info(e.map, REBASE.has(id)).avg).getHexString()}`; };

  // ---- 配饰 ----
  const accGroups = { head: new THREE.Group(), hips: new THREE.Group() };
  const headNode = vrm.humanoid.getRawBoneNode('head'), hipsNode = vrm.humanoid.getRawBoneNode('hips');
  headNode.add(accGroups.head); hipsNode.add(accGroups.hips);
  let tailBones = [];

  // ---- 应用 ----
  let last = { face: '', body: '', color: '', acc: '' };
  const tmp = [0, 0, 0], tmp2 = [0, 0, 0];
  let segN = segP, S = bodyScales(sanitizeLook(null).sliders);

  let skeletonKey = '';
  function rebuildShape(s, withMorphs) {
    S = bodyScales(s);
    // 只动了脸时不碰骨架和物理，否则每拖一下头发都会弹一次
    const key = JSON.stringify([S, s.hairLen]), whole = key !== skeletonKey;
    skeletonKey = key;
    segN = {};
    for (const [seg, parent] of Object.entries(PARENT)) {
      const P = segP[seg];
      segN[seg] = !parent ? [...P] : P.map((v, i) => segN[parent][i] + S[scaleKeyOf(parent)][i] * (v - segP[parent][i]));
    }
    // 腿变长变短后把整个人抬高或放低，脚底仍在地面
    const lift = -(segN.leftFoot[1] - S.foot[1] * segP.leftFoot[1]);
    for (const p of Object.values(segN)) p[1] += lift;
    const place = (seg, p, out) => { const k = S[scaleKey(seg)], a = segP[seg], n = segN[seg]; for (let i = 0; i < 3; i++) out[i] = n[i] + k[i] * (p[i] - a[i]); return out; };

    // 骨骼
    for (const b of bones) {
      if (!whole && !b.eye) continue;
      if (!b.seg) { b.N = [...b.P]; } else {
        const p = b.hair ? [b.P[0], warpHairY(b.P[1], s), b.P[2]] : b.eye ? warpFace(...b.P, s, 'face', [0, 0, 0]) : b.P;
        place(b.seg, p, b.N);
      }
      b.world.compose(V(b.N), b.q, new THREE.Vector3(1, 1, 1));
      const parent = byNode.get(b.node.parent);
      const inv = (parent ? parent.world.clone() : b.node.parent.matrixWorld.clone()).invert();
      b.node.position.copy(V(b.N).applyMatrix4(inv)); if (whole) b.node.quaternion.copy(b.lq);
      b.node.updateMatrix(); // 头发、衣摆的骨头关掉了自动更新，不手动更新就一直是旧位置
    }
    if (whole) scene.updateMatrixWorld(true);
    for (const [sk, diff] of seenSkeleton) sk.bones.forEach((n, i) => sk.boneInverses[i].copy(byNode.get(n).world).invert().multiply(diff[i]));
    // 动作用的标准骨架
    if (whole) for (const [name, node] of Object.entries(normalized)) {
      const at = byNode.get(vrm.humanoid.getRawBoneNode(name)).N, up = humanOf.get(node.parent);
      const from = up ? byNode.get(vrm.humanoid.getRawBoneNode(up)).N : [0, 0, 0];
      node.position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2]);
    }

    // 顶点
    for (const m of meshes) {
      const { src, joints: J, weights: W, list } = m, out = m.pos;
      const face = m.kind === 'face' || m.kind === 'iris' || m.kind === 'brow';
      if (!whole && !face) continue;
      const pre = (x, y, z, o) => { if (face) return warpFace(x, y, z, s, m.kind, o); o[0] = x; o[1] = m.kind === 'hair' ? warpHairY(y, s) : y; o[2] = z; return o; };
      const skin = (i, p, o) => {
        let a = 0, b = 0, c = 0, t = 0;
        for (let k = i * 4; k < i * 4 + 4; k++) {
          const w = W[k]; if (!w) continue;
          const bone = list[J[k]], seg = bone.seg;
          t += w;
          if (!seg) { a += w * p[0]; b += w * p[1]; c += w * p[2]; continue; }
          const q = S[scaleKeyOf(seg)], P = segP[seg], N = segN[seg];
          a += w * (N[0] + q[0] * (p[0] - P[0])); b += w * (N[1] + q[1] * (p[1] - P[1])); c += w * (N[2] + q[2] * (p[2] - P[2]));
        }
        t = t || 1; o[0] = a / t; o[1] = b / t; o[2] = c / t; return o;
      };
      for (let i = 0; i < out.count; i++) { skin(i, pre(src[i * 3], src[i * 3 + 1], src[i * 3 + 2], tmp), tmp); out.setXYZ(i, tmp[0], tmp[1], tmp[2]); }
      out.needsUpdate = true;
      if (withMorphs && m.morphs.length) {
        // 表情的位移也要跟着捏过的脸重算，否则大眼睛闭不严
        for (const t of m.morphs) {
          for (const i of t.idx) {
            skin(i, pre(src[i * 3] + t.src[i * 3], src[i * 3 + 1] + t.src[i * 3 + 1], src[i * 3 + 2] + t.src[i * 3 + 2], tmp2), tmp2);
            t.attr.setXYZ(i, tmp2[0] - out.getX(i), tmp2[1] - out.getY(i), tmp2[2] - out.getZ(i));
          }
          t.attr.needsUpdate = true;
        }
        m.g.dispose(); // three 把表情位移缓存成贴图，丢掉才会重传
      }
    }

    if (!whole) return;
    // 头发、衣摆的物理：重新记初始状态
    for (const { c, offset, tail, r, seg } of colliders) {
      const k = seg ? S[scaleKeyOf(seg)] : [1, 1, 1], u = (k[0] + k[2]) / 2;
      if (offset) c.shape.offset.copy(offset).multiplyScalar(u); if (tail) c.shape.tail.copy(tail).multiplyScalar(u);
      if (r !== undefined) c.shape.radius = r * u;
    }
    for (const { j, r } of joints) j.settings.hitRadius = r * S.head[0];
    if (vrm.nodeConstraintManager) vrm.nodeConstraintManager.setInitState();
    if (springs) springs.setInitState();
    for (const [k, b] of [['head', headNode], ['hips', hipsNode]]) {
      // 配饰按原模型的坐标建，这里换算到骨骼下
      const q = byNode.get(b).q.clone().invert();
      accGroups[k].quaternion.copy(q); accGroups[k].scale.set(...S[k]);
      accGroups[k].position.copy(V(segP[k].map((v, i) => -v * S[k][i])).applyQuaternion(q));
    }
  }
  const segKeyCache = {};
  function scaleKeyOf(seg) { return segKeyCache[seg] || (segKeyCache[seg] = scaleKey(seg)); }

  function rebuildAccessories(look) {
    for (const g of Object.values(accGroups)) { g.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); g.clear(); }
    tailBones = [];
    const mat = (hex, shade = 0.72) => { const c = new THREE.Color(hex); const m = new MToonMaterial({ color: c, shadingToonyFactor: 0.8 }); m.shadeColorFactor.copy(c).multiplyScalar(shade); m.side = THREE.DoubleSide; return m; };
    const add = (parent, geo, material, p, r = [0, 0, 0], k = [1, 1, 1]) => { const o = new THREE.Mesh(geo, material); o.position.set(...p); o.rotation.set(...r); o.scale.set(...k); o.frustumCulled = false; parent.add(o); return o; };
    const hair = look.colors.hair || originalColor('hair'), tint = look.colors.acc || '#f2728c';
    const H = accGroups.head, on = (id) => look.acc.includes(id);
    for (const s of [-1, 1]) {
      if (on('catEars')) {
        const ear = (w, h2, d) => { const t = new THREE.Shape(); t.moveTo(-w, 0); t.quadraticCurveTo(-w * 0.75, h2 * 0.65, 0, h2); t.quadraticCurveTo(w * 0.75, h2 * 0.65, w, 0); t.quadraticCurveTo(0, -h2 * 0.12, -w, 0); return new THREE.ExtrudeGeometry(t, { depth: d, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.004, bevelSegments: 3, curveSegments: 12 }); };
        const g = new THREE.Group(); g.position.set(s * 0.066, 1.575, -0.02); g.rotation.set(-0.12, s * 0.25, -s * 0.38); H.add(g);
        add(g, ear(0.034, 0.075, 0.008), mat(hair), [0, 0, -0.008]); add(g, ear(0.021, 0.052, 0.002), mat('#f7b9c4', 0.85), [0, 0.006, 0.003]);
      }
      if (on('bunnyEars')) {
        const g = new THREE.Group(); g.position.set(s * 0.038, 1.59, -0.02); g.rotation.set(-0.1, 0, -s * 0.16); H.add(g);
        add(g, new THREE.SphereGeometry(1, 24, 18), mat(tint), [0, 0.085, 0], [0, 0, 0], [0.023, 0.1, 0.012]);
        add(g, new THREE.SphereGeometry(1, 24, 18), mat('#ffe3e6', 0.88), [0, 0.085, 0.006], [0, 0, 0], [0.013, 0.078, 0.009]);
      }
      if (on('horns')) {
        const curve = new THREE.CatmullRomCurve3([V([s * 0.05, 1.575, 0.03]), V([s * 0.068, 1.61, 0.034]), V([s * 0.07, 1.64, 0.03]), V([s * 0.058, 1.668, 0.024])]);
        const geo = new THREE.TubeGeometry(curve, 24, 0.012, 12), p = geo.attributes.position; // 从根到尖收细
        for (let i = 0; i <= 24; i++) { const c = curve.getPointAt(i / 24), k = 1 - 0.96 * (i / 24) ** 1.3; for (let j = 0; j <= 12; j++) { const n = i * 13 + j; p.setXYZ(n, c.x + (p.getX(n) - c.x) * k, c.y + (p.getY(n) - c.y) * k, c.z + (p.getZ(n) - c.z) * k); } }
        geo.computeVertexNormals(); add(H, geo, mat(tint, 0.6), [0, 0, 0]);
      }
      if (on('glasses')) {
        const e = warpFace(s * 0.0445, 1.442, 0.06, look.sliders, 'face', []), r = 0.027 * (1 + 0.15 * look.sliders.eyeSize), z = 0.082;
        add(H, new THREE.TorusGeometry(r, 0.0016, 10, 40), mat(tint), [e[0], e[1], z], [0, s * 0.16, 0]);
        const x0 = Math.abs(e[0]) - r * 0.98, x1 = Math.abs(e[0]) + r * 0.96, m2 = mat(tint);
        if (s > 0) add(H, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V([-x0, e[1] + 0.003, z + 0.004]), V([0, e[1] + 0.008, z + 0.006]), V([x0, e[1] + 0.003, z + 0.004])]), 12, 0.0014, 8), m2, [0, 0, 0]);
        const ear = 0.108 * (1 + 0.07 * look.sliders.faceWidth);
        add(H, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V([s * x1, e[1] + 0.004, z - 0.004]), V([s * ear * 0.84, e[1] + 0.004, 0.05]), V([s * ear * 0.93, e[1] + 0.002, 0.02]), V([s * ear * 0.96, 1.442, -0.02])]), 16, 0.0014, 8), m2, [0, 0, 0]);
      }
    }
    if (on('halo')) add(H, new THREE.TorusGeometry(0.066, 0.006, 14, 48), new THREE.MeshBasicMaterial({ color: '#ffdf6b' }), [0, 1.685, -0.02], [Math.PI / 2 - 0.12, 0, 0]);
    if (on('bow')) {
      const g = new THREE.Group(); g.position.set(0.078, 1.575, 0.035); g.rotation.set(-0.1, 0.45, -0.55); H.add(g);
      const m = mat(tint), wing = new THREE.Shape(); wing.moveTo(0, 0); wing.bezierCurveTo(0.018, 0.03, 0.05, 0.034, 0.05, 0.018); wing.bezierCurveTo(0.053, 0, 0.053, 0, 0.05, -0.018); wing.bezierCurveTo(0.05, -0.034, 0.018, -0.03, 0, 0);
      const geo = () => new THREE.ExtrudeGeometry(wing, { depth: 0.008, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.004, bevelSegments: 4, curveSegments: 14 });
      add(g, geo(), m, [0.004, 0, 0]); add(g, geo(), m, [-0.004, 0, 0.008], [0, Math.PI, 0]); add(g, new THREE.SphereGeometry(0.011, 18, 14), mat(tint, 0.6), [0, 0, 0.006], [0, 0, 0], [1, 1.15, 0.9]);
    }
    if (on('tail')) { // 一节节的小骨头，avatar 每帧让它摆
      let parent = new THREE.Group(); parent.position.set(0, 0.87, -0.085); parent.rotation.x = -1.95; accGroups.hips.add(parent);
      const m = mat(hair), N = 14;
      for (let i = 0; i < N; i++) {
        const g = new THREE.Group(); g.position.y = i ? 0.034 : 0; parent.add(g); tailBones.push(g); parent = g;
        const r = 0.0125 * (i > N - 3 ? 1 - (i - N + 3) * 0.22 : 1);
        add(g, new THREE.CapsuleGeometry(r, 0.034, 6, 14), m, [0, 0.017, 0]);
      }
    }
  }

  return {
    originalColor,
    /** live = 正在拖滑杆：先不重算表情，停手后再用 live: false 补一次。返回比例有没有变。 */
    apply(raw, { live = false } = {}) {
      const look = sanitizeLook(raw), shape = JSON.stringify(look.sliders);
      const shaped = last.shape !== shape || (!live && last.live);
      if (shaped) { rebuildShape(look.sliders, !live); last.live = live; }
      const color = JSON.stringify(look.colors);
      if (last.color !== color) {
        for (const id of Object.keys(MATS)) if (id !== 'brow') paint(id, look.colors[id], id === 'skin' ? 0.94 : 1);
        paint('brow', look.colors.hair, 0.55);
      }
      const acc = JSON.stringify([look.acc, look.colors.acc, look.colors.hair, look.acc.includes('glasses') && shape]);
      if (last.acc !== acc) rebuildAccessories(look);
      last = { ...last, shape, color, acc };
      return shaped;
    },
    /** T 字姿势下各骨骼的新位置 */
    restOf(name) { return [...byNode.get(vrm.humanoid.getRawBoneNode(name)).N]; },
    /** 头顶（含配饰）的大致高度 */
    top(look) { const y = look.acc.some((a) => a === 'bunnyEars') ? 1.78 : look.acc.includes('halo') ? 1.7 : look.acc.some((a) => a === 'catEars' || a === 'horns') ? 1.67 : 1.62; return segN.head[1] + S.head[1] * (y - segP.head[1]); },
    animate(t) { tailBones.forEach((g, i) => { g.rotation.set(i < 5 ? 0.02 : 0.19, 0, -0.14 + 0.07 * Math.sin(t * 1.9 - i * 0.42)); }); },
  };
}
