// 把捏脸数据（look.mjs）用到加载好的 VRM 上：改网格和静止骨架、换颜色、挂配饰。
// 不在运行时缩放骨骼，而是按新比例重算 T 字姿势（顶点、绑定矩阵、骨骼位置），所以弯膝盖、抬手都不会歪斜，动作跟随照常用。
import * as THREE from 'three';
import { MToonMaterial } from '@pixiv/three-vrm';
import { bodyScales, sanitizeLook, shapeOf, warpFace, warpHairY, warpHairZ } from './look.mjs';
import { buildAccessories } from './accessories.mjs';
import { createWardrobe, drawIcon, drawPattern } from './wardrobe.mjs';
import { createCloth } from './cloth-sim.mjs';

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
const MATS = { hair: /HAIR/, eye: /EyeIris/, skin: /SKIN/, brow: /FaceBrow/ };
const ORIGINAL = { top: /Tops/, bottom: /Bottoms/, shoes: /Shoes/, body: /Body_00_SKIN/ }; // 原模型自带的衣服和身体
const DEFAULT_COLOR = { top: '#ffffff', bottom: '#2c2f3a', outer: '#7aa5e0', socks: '#ffffff', shoes: '#2b2b30', acc: '#f2728c', pattern: '#e5674e' };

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
    const names = Object.fromEntries(Object.entries(o.morphTargetDictionary || {}).map(([k, i]) => [i, k]));
    const morphs = (g.morphAttributes.position || []).map((a, k) => {
      const src = own(a), idx = [];
      // 瞳孔放大后，闭眼、笑眼时眼皮盖不住，会从皮肤里顶出来：眼球（瞳孔、高光、眼白一起）跟着往后退
      const shut = /EyeIris|EyeHighlight|EyeWhite/.test(matName) && /(?:EYE_(?:Joy|Close)|ALL_Joy)(_[LR])?$/.exec(names[k] || '');
      if (shut) for (let i = 0; i < a.count; i++) if (!shut[1] || (pos.getX(i) > 0) === (shut[1] === '_L')) src[i * 3 + 2] -= 0.014;
      for (let i = 0; i < a.count; i++) if (src[i * 3] || src[i * 3 + 1] || src[i * 3 + 2]) idx.push(i);
      return { attr: a, src, idx };
    });
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight, sk = o.skeleton;
    const joints = new Uint16Array(pos.count * 4), weights = new Float32Array(pos.count * 4);
    const list = sk.bones.map((b) => byNode.get(b));
    for (let i = 0; i < pos.count; i++) for (let k = 0; k < 4; k++) { joints[i * 4 + k] = si.getComponent(i, k); weights[i * 4 + k] = sw.getComponent(i, k); }
    if (!seenSkeleton.has(sk)) seenSkeleton.set(sk, list.map((b, i) => new THREE.Matrix4().multiplyMatrices(b.node.matrixWorld, sk.boneInverses[i]))); // 绑定时与 T 字姿势的差，正常是单位阵
    meshes.push({ o, g, pos, kind, src: own(pos), morphs, joints, weights, list });
  });
  // 「插画」画风用的部位颜色：皮肤在膝盖、手肘、指尖、耳朵泛红，刘海垂到脸前的部分透出一点肤色
  for (const { g, kind, src, o } of meshes) {
    const n = src.length / 3, tone = new Float32Array(n * 3), ball = (x, y, z, r) => Math.max(0, 1 - Math.hypot(x, y, z) / r), up = (a, b, t) => { const k = Math.min(1, Math.max(0, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
    const skin = kind === 'body' && /SKIN/.test([].concat(o.material)[0].name);
    for (let i = 0; i < n; i++) {
      const x = Math.abs(src[i * 3]), y = src[i * 3 + 1], z = src[i * 3 + 2]; let k = 0;
      if (skin) k = Math.max(1.1 * ball(x - 0.077, (y - 0.5) * 0.8, z - 0.045, 0.06), ball(x - 0.328, y - 1.262, z + 0.06, 0.05), 0.9 * up(0.635, 0.71, x), 0.5 * ball(x - 0.13, y - 1.3, z + 0.02, 0.05), y < 0.06 ? 0.9 * up(0.07, 0.13, z) : 0, y < 0.09 ? 0.6 * up(-0.045, -0.08, z) : 0);
      else if (kind === 'face') k = Math.max(0.9 * up(0.09, 0.105, x) * up(1.39, 1.41, y) * up(1.5, 1.47, y), 0.55 * ball(x, y - 1.413, z - 0.093, 0.016));
      if (kind === 'hair') tone[i * 3] = 0.13 * up(1.5, 1.45, y) * up(1.36, 1.41, y) * up(0.035, 0.065, z) * up(0.1, 0.07, x); else if (k) tone.set([0, -0.17 * k, -0.15 * k], i * 3);
      if (skin && x < 0.075 && y > 1.29) tone[i * 3] = Math.min(1, Math.max(0, 0.5 + (y - (1.316 + 1.5 * Math.abs(src[i * 3] + 0.006) ** 1.35)) / 0.02)); // 下巴的影子：中间低、两边高
    }
    if (kind !== 'iris' && kind !== 'brow') g.setAttribute('aTone', new THREE.BufferAttribute(tone, 3));
  }
  // 眉毛和睫毛透过刘海隐约可见（动漫常用画法），不然表情有一半被头发挡住
  const peek = [];
  for (const m of [...meshes]) {
    const src = [].concat(m.o.material)[0]; if (!/FaceBrow|FaceEyeline/.test(src.name)) continue;
    const mat = src.clone(); mat.name = `PEEK_${src.name}`; mat.transparent = true; mat.opacity = 0.42; mat.depthWrite = false;
    const own = mat.onBeforeCompile, key = mat.customProgramCacheKey;
    mat.onBeforeCompile = (s, r) => { own(s, r); s.vertexShader = s.vertexShader.replace('#include <logdepthbuf_vertex>', '#include <logdepthbuf_vertex>\n{ vec4 q = projectionMatrix * vec4( mvPosition.xy, mvPosition.z + .034, 1. ); gl_Position.z = q.z / q.w * gl_Position.w; }'); }; // 只往镜头方向提前 3.4 厘米：压过刘海，压不过手和帽子
    mat.customProgramCacheKey = () => `${key()},peek`;
    const o = new THREE.SkinnedMesh(m.g, mat); o.name = 'peek'; o.frustumCulled = false; o.renderOrder = 30; o.visible = false; m.o.parent.add(o); o.bind(m.o.skeleton, m.o.bindMatrix);
    o.morphTargetInfluences = m.o.morphTargetInfluences; o.morphTargetDictionary = null; peek.push({ o, mat, src });
  }

  const springs = vrm.springBoneManager;
  const joints = springs ? [...springs.joints].map((j) => ({ j, r: j.settings.hitRadius })) : [];
  const colliders = springs ? springs.colliders.map((c) => ({ c, offset: c.shape.offset && c.shape.offset.clone(), tail: c.shape.tail && c.shape.tail.clone(), r: c.shape.radius, seg: (byNode.get(c.parent) || {}).seg })) : [];

  // ---- 颜色 ----
  const mats = {}; // id → [{ m, color, shade, avg }]
  scene.traverse((o) => {
    for (const m of [].concat(o.material || [])) for (const [id, re] of Object.entries(MATS)) {
      if (!re.test(m.name) || !m.color || (mats[id] || []).some((x) => x.m === m)) continue;
      (mats[id] = mats[id] || []).push({ m, color: m.color.clone(), shade: m.shadeColorFactor.clone(), glow: m.emissive.clone(), map: m.map, shadeMap: m.shadeMultiplyTexture });
    }
  });
  // 原模型两只眼共用贴图右半边的虹膜；把一只挪到左半边（图案相同），才能各上各的颜色
  for (const { g, o, src } of meshes) if (/EyeIris/.test([].concat(o.material)[0].name)) {
    const t = g.attributes.uv, us = []; for (let i = 0; i < t.count; i++) us.push(t.getX(i));
    const side = us.reduce((a, b) => a + b, 0) / us.length > 0.6 ? -0.494 : us.reduce((a, b) => a + b, 0) / us.length < 0.4 ? 0.494 : 0;
    if (side) { for (let i = 0; i < t.count; i++) if (src[i * 3] < 0) t.setX(i, us[i] + side); t.needsUpdate = true; }
  }
  const texInfo = new Map();
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })]; };
  function info(tex) { // 贴图的平均色（线性空间）；light：同样的明暗、但提亮成浅灰底的画布，原贴图太黑时换色用
    if (texInfo.has(tex)) return texInfo.get(tex);
    const [c, x] = canvasOf(tex.image.width, tex.image.height); x.drawImage(tex.image, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height), a = d.data, sum = [0, 0, 0]; let n = 0;
    for (let i = 0; i < a.length; i += 4 * 7) if (a[i] + a[i + 1] + a[i + 2] > 45) { sum[0] += lin(a[i]); sum[1] += lin(a[i + 1]); sum[2] += lin(a[i + 2]); n++; }
    const out = { avg: sum.map((v) => Math.max(v / Math.max(1, n), 0.004)), get light() {
      const L = (i) => 0.3 * a[i] + 0.59 * a[i + 1] + 0.11 * a[i + 2]; let s = 0, m = 0;
      for (let i = 0; i < a.length; i += 28) if (L(i) > 15) { s += L(i); m++; }
      const mid = s / Math.max(1, m);
      for (let i = 0; i < a.length; i += 4) a[i] = a[i + 1] = a[i + 2] = Math.min(255, 255 * (0.55 + 0.45 * Math.min(1, L(i) / mid)));
      x.putImageData(d, 0, 0); Object.defineProperty(out, 'light', { value: c }); return c;
    } };
    texInfo.set(tex, out); return out;
  }
  const toTexture = (canvas, like, repeat) => { const t = new THREE.CanvasTexture(canvas); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 4; if (like) for (const k of ['wrapS', 'wrapT', 'magFilter', 'minFilter', 'channel']) t[k] = like[k]; if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  const factor = (hex, avg, dim = 1) => new THREE.Color(hex).toArray().map((v, i) => (v * dim) / avg[i]);
  const setMap = (e, map) => { if (e.made && e.made !== map) e.made.dispose(); e.made = map; e.m.map = map || e.map; e.m.shadeMultiplyTexture = map || e.shadeMap; };
  const setTint = (e, f) => { const s = e.shade.toArray(); if (f) { e.m.color.setRGB(...f); e.m.shadeColorFactor.setRGB(f[0] * s[0], f[1] * s[1], f[2] * s[2]); } else { e.m.color.copy(e.color); e.m.shadeColorFactor.copy(e.shade); } };
  function paint(id, hex, dim = 1) { for (const e of mats[id] || []) setTint(e, hex && factor(hex, info(e.map).avg, dim)); }
  /** 贴图逐像素换色：colorAt(u, v) 给目标色（线性） */
  function bake(e, w, h, colorAt) {
    const { avg } = info(e.map), [c, x] = canvasOf(w, h); x.drawImage(e.map.image, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h), a = d.data, enc = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055) * 255;
    for (let y = 0; y < h; y++) for (let q = 0; q < w; q++) { const i = (y * w + q) * 4, t = colorAt(q / w, y / h); for (let k = 0; k < 3; k++) a[i + k] = enc((lin(a[i + k]) * t[k]) / avg[k]); }
    x.putImageData(d, 0, 0); setMap(e, toTexture(c, e.map)); setTint(e, null);
  }
  function paintHair(look) {
    const { hair, hairTip } = look.colors;
    paint('hair', hair); paint('brow', hair, 0.55);
    for (const e of mats.hair || []) {
      // 头顶那圈反光单独一层，原来写死是橘色；换了发色就换成同色系的亮色
      if (hair) { const c = new THREE.Color(hair), h = { h: 0, s: 0, l: 0 }; c.getHSL(h, THREE.SRGBColorSpace); e.m.emissive.setHSL(h.h, h.s * 0.6, Math.min(0.97, h.l + 0.26), THREE.SRGBColorSpace); for (const k of ['r', 'g', 'b']) e.m.emissive[k] = Math.max(0.03, e.m.emissive[k] - c[k]); } else e.m.emissive.copy(e.glow);
      if (!hairTip || !/^Hair_/.test(e.m.name)) { setMap(e, null); continue; }
      // 贴图从上到下就是从发根到发梢
      const A = hair ? new THREE.Color(hair).toArray() : info(e.map).avg, B = new THREE.Color(hairTip).toArray(), t = [0, 0, 0];
      bake(e, 128, 512, (u, v) => { const k = THREE.MathUtils.smoothstep(v, 0.6, 0.97); for (let i = 0; i < 3; i++) t[i] = A[i] + (B[i] - A[i]) * k; return t; });
    }
  }
  /** 插画画风的眼睛：上深下浅，底部一弯亮光，朝光的一侧一大一小两点高光（贴图左右和画面相反） */
  function drawIris(x, cx, cy, rx, ry, hex) {
    const h = { h: 0, s: 0, l: 0 }; new THREE.Color(hex).getHSL(h, THREE.SRGBColorSpace); const sat = Math.min(1, h.s * 1.12 + 0.04), L = Math.min(0.62, Math.max(0.3, h.l));
    const c = (l, a = 1, dh = 0, ds = 1) => `hsla(${(h.h * 360 + dh + 360) % 360},${Math.min(100, sat * ds * 100)}%,${Math.min(97, l * 100)}%,${a})`;
    const oval = (a, b, u, v, r = 0) => { x.beginPath(); x.ellipse(a, b, u, v, r, 0, 7); };
    x.save(); oval(cx, cy, rx, ry); x.clip();
    let g = x.createLinearGradient(0, cy - ry, 0, cy + ry); g.addColorStop(0, c(L * 0.46, 1, -5)); g.addColorStop(0.36, c(L * 0.8, 1, -2)); g.addColorStop(0.6, c(L * 1.12)); g.addColorStop(1, c(Math.min(0.84, L * 1.4 + 0.1), 1, 7)); x.fillStyle = g; x.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
    for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2 + 0.1, k = i % 3 ? 0.84 : 0.95; x.strokeStyle = c(Math.min(0.92, L * 1.6), 0.22 + 0.2 * Math.max(0, Math.sin(a))); x.lineWidth = rx * 0.05; x.beginPath(); x.moveTo(cx + Math.cos(a) * rx * 0.42, cy + Math.sin(a) * ry * 0.46); x.lineTo(cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k); x.stroke(); }
    g = x.createRadialGradient(cx, cy + ry * 0.74, 0, cx, cy + ry * 0.74, rx * 1.02); g.addColorStop(0, c(Math.min(0.9, L + 0.4), 0.95, 12)); g.addColorStop(0.45, c(Math.min(0.8, L + 0.28), 0.6, 9)); g.addColorStop(1, c(Math.min(0.8, L + 0.2), 0, 7)); x.fillStyle = g; x.fillRect(cx - rx, cy - ry * 0.2, rx * 2, ry * 1.2); // 底部反光
    g = x.createRadialGradient(cx, cy, rx * 0.1, cx, cy, rx * 0.37); g.addColorStop(0, c(0.08, 1, -10, 0.85)); g.addColorStop(0.72, c(0.12, 0.96, -10, 0.85)); g.addColorStop(1, c(0.16, 0, -10)); x.save(); x.translate(cx, cy - ry * 0.02); x.scale(1, 1.22); x.translate(-cx, -cy); x.fillStyle = g; x.fillRect(cx - rx, cy - ry, rx * 2, ry * 2); x.restore(); // 瞳孔
    g = x.createLinearGradient(0, cy - ry, 0, cy - ry * 0.2); g.addColorStop(0, c(0.06, 0.7, -14)); g.addColorStop(1, c(0.1, 0, -14)); x.fillStyle = g; x.fillRect(cx - rx, cy - ry, rx * 2, ry); // 上眼睑的影子
    x.strokeStyle = c(L * 0.3, 0.9, -12); x.lineWidth = rx * 0.15; oval(cx, cy, rx * 0.955, ry * 0.955); x.stroke();
    x.fillStyle = '#fff'; oval(cx - rx * 0.34, cy - ry * 0.34, rx * 0.33, ry * 0.28, -0.35); x.fill(); oval(cx + rx * 0.42, cy + ry * 0.36, rx * 0.15, ry * 0.13); x.fill(); x.globalAlpha = 0.9; oval(cx + rx * 0.12, cy + ry * 0.62, rx * 0.075, ry * 0.065); x.fill();
    x.restore();
  }
  const shine = meshes.filter((m) => /EyeHighlight/.test([].concat(m.o.material)[0].name));
  function paintEyes(look) {
    const { eye, eye2 } = look.colors, art = look.picks.finish === 'soft';
    for (const m of shine) m.o.visible = !art; // 高光画进虹膜里了
    for (const e of mats.eye || []) {
      if (art) {
        const [c, x] = canvasOf(1024, 512), own = originalColor('eye'); x.fillStyle = '#1a1014'; x.fillRect(0, 0, 1024, 512); drawIris(x, 255, 261, 106, 124, eye || own); drawIris(x, 762, 261, 106, 124, eye2 || eye || own);
        setMap(e, toTexture(c, e.map)); setTint(e, null); continue;
      }
      if (!eye2) { setMap(e, null); setTint(e, eye && factor(eye, info(e.map).avg)); continue; }
      const A = eye ? new THREE.Color(eye).toArray() : info(e.map).avg, B = new THREE.Color(eye2).toArray();
      bake(e, 1024, 512, (u) => (u < 0.5 ? A : B));
    }
  }
  function paintSkin(look) {
    const { skin, lip } = look.colors, has = (id) => look.acc.includes(id), art = look.picks.finish === 'soft', blush = Math.max(look.sliders.blush, art ? 0.22 : 0);
    paint('skin', skin, 0.94);
    for (const e of mats.skin || []) {
      if (!/^Face_/.test(e.m.name)) continue;
      if (!art && !lip && !blush && !['freckles', 'mole', 'whiskers', 'sticker'].some(has)) { setMap(e, null); continue; }
      const S = 1024, [c, x] = canvasOf(S, S); x.drawImage(e.map.image, 0, 0, S, S);
      // 皮肤颜色是整张相乘的，妆的颜色先除回去，深肤色上也是本来的颜色
      const f = skin ? factor(skin, info(e.map).avg, 0.94) : [1, 1, 1];
      const col = (hex, a = 1) => { const k = new THREE.Color(hex).toArray().map((v, i) => Math.min(1, v / f[i])), g = new THREE.Color(...k); return `rgba(${g.getHexString().match(/../g).map((q) => parseInt(q, 16)).join()},${a})`; };
      const at = (u, v) => [u * S, v * S];
      if (blush) for (const u of [0.335, 0.665]) { const [px, py] = at(u, 0.645), g = x.createRadialGradient(0, 0, 0, 0, 0, 78); g.addColorStop(0, col('#f0607a', 0.6 * blush)); g.addColorStop(1, col('#f0607a', 0)); x.save(); x.translate(px, py); x.scale(1, 0.62); x.fillStyle = g; x.fillRect(-90, -90, 180, 180); x.restore(); }
      if (art && !lip) { x.strokeStyle = col('#a8483f', 0.75); x.lineCap = 'round'; x.lineWidth = 4.5; x.beginPath(); x.moveTo(...at(0.448, 0.7565)); x.lineTo(...at(0.552, 0.7565)); x.stroke(); } // 嘴的线画深一点，小尺寸下也看得清在笑
      if (lip) { x.strokeStyle = col(lip, 0.92); x.lineCap = 'round'; x.lineWidth = 13; x.beginPath(); x.moveTo(...at(0.45, 0.757)); x.quadraticCurveTo(...at(0.5, 0.768), ...at(0.55, 0.757)); x.stroke(); }
      if (has('freckles')) { x.fillStyle = col('#a8623c', 0.55); for (const s of [-1, 1]) for (const [a, b, q] of [[0.1, 0.61, 4], [0.125, 0.635, 5], [0.15, 0.612, 4], [0.175, 0.64, 5], [0.2, 0.618, 4], [0.145, 0.662, 4], [0.188, 0.668, 4]]) { x.beginPath(); x.arc(...at(0.5 + s * a, b), q, 0, 7); x.fill(); } }
      if (has('mole')) { x.fillStyle = col('#4a2a22', 0.95); x.beginPath(); x.arc(...at(0.7, 0.612), 6.5, 0, 7); x.fill(); }
      if (has('whiskers')) { x.strokeStyle = col('#3a2a2a', 0.85); x.lineWidth = 5; x.lineCap = 'round'; for (const s of [-1, 1]) for (const [a, b] of [[0.655, 0.64], [0.69, 0.692], [0.725, 0.745]]) { x.beginPath(); x.moveTo(...at(0.5 + s * 0.17, a)); x.quadraticCurveTo(...at(0.5 + s * 0.22, (a + b) / 2 - 0.004), ...at(0.5 + s * 0.27, b)); x.stroke(); } }
      if (has('sticker')) { x.fillStyle = col(look.colors.acc || DEFAULT_COLOR.acc); drawIcon(x, 'star', ...at(0.315, 0.645), 58); x.fillStyle = col('#ffffff'); drawIcon(x, 'star', ...at(0.375, 0.672), 30); }
      setMap(e, toTexture(c, e.map));
    }
  }

  // ---- 衣服 ----
  const original = Object.fromEntries(Object.entries(ORIGINAL).map(([id, re]) => [id, meshes.find((m) => re.test([].concat(m.o.material)[0].name))]));
  const boneIndex = (name) => original.body.list.findIndex((b) => b.node === vrm.humanoid.getRawBoneNode(name));
  const wardrobe = createWardrobe({
    bone: boneIndex, seg: (j) => (original.body.list[j] || {}).seg,
    src(id) {
      const m = original[id], n = m.g.attributes.normal, t = m.g.attributes.uv, remap = m.list.map((b) => original.body.list.indexOf(b)), used = new Map(), v = [], f = [];
      for (const i of m.g.index.array) {
        if (!used.has(i)) {
          used.set(i, v.length); const w = [];
          for (let k = i * 4; k < i * 4 + 4; k++) if (m.weights[k] > 0) w.push([remap[m.joints[k]], m.weights[k]]);
          v.push({ x: m.src[i * 3], y: m.src[i * 3 + 1], z: m.src[i * 3 + 2], nx: n.getX(i), ny: n.getY(i), nz: n.getZ(i), u: t.getX(i), t: t.getY(i), w });
        }
        f.push(used.get(i));
      }
      return { v, f };
    },
  });
  const clothMats = [].concat(original.top.o.material);
  const baseMap = Object.fromEntries(['top', 'bottom', 'shoes'].map((id) => [id, [].concat(original[id].o.material)[0].map]));
  let garments = [];
  function cloth(part, look) { // 一件衣服的贴图
    const C = look.colors, P = look.picks, dark = part.dark || 1;
    const hex = part.color || C[part.slot], solidHex = hex || part.fallback || DEFAULT_COLOR[part.slot];
    const shade = (h) => `#${new THREE.Color(h).multiplyScalar(dark * dark).getHexString()}`;
    const kind = !part.color && part.pattern && !part.dark ? P[`${part.pattern}Pattern`] : 'none', ink = C.pattern || DEFAULT_COLOR.pattern;
    if (part.base) {
      const map = baseMap[part.base], w = map.image.width, h = map.image.height, print = part.base === 'top' ? P.print : 'none', [c, x] = canvasOf(w, h);
      if (hex) { x.fillStyle = solidHex; x.fillRect(0, 0, w, h); } else x.drawImage(map.image, 0, 0);
      drawPattern(x, w, h, kind, ink, 121); // 原贴图 1 米 = 1210 像素
      if (print !== 'none') { const [q, y] = canvasOf(480, 300); y.fillStyle = y.strokeStyle = ink; drawIcon(y, print, 240, 150, print === 'text' ? 190 : 170, look.text); x.drawImage(q, w / 2 - 240, 0.208 * h - 150); }
      if (hex) { x.globalCompositeOperation = 'multiply'; x.drawImage(info(map).light, 0, 0); }
      return toTexture(c, map);
    }
    const [c, x] = canvasOf(kind === 'none' ? 4 : 256, kind === 'none' ? 4 : 256);
    x.fillStyle = shade(solidHex); x.fillRect(0, 0, 256, 256); drawPattern(x, 256, 256, kind, ink, 256);
    return toTexture(c, null, true);
  }
  function dress(look, scaled) {
    for (const g of garments) { g.o.removeFromParent(); g.g.dispose(); g.o.material.forEach((m) => m.dispose()); g.map.dispose(); }
    for (const id of ['top', 'bottom', 'shoes']) original[id].o.visible = false; // 捏过以后衣服统一由衣橱来画
    const body = original.body;
    garments = wardrobe.outfit(look).map((part) => {
      const { v, f } = part.m, edge = part.seam ? f.filter((_, i) => { const t = i - (i % 3); return ![0, 1, 2].every((k) => { const p = v[f[t + k]]; return Math.abs(p.x) < 0.035 && p.y > 0.77 && p.y < 0.92; }); }) : null, g = new THREE.BufferGeometry(), n = v.length, src = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), joints = new Uint16Array(n * 4), weights = new Float32Array(n * 4);
      v.forEach((p, i) => { src.set([p.x, p.y, p.z], i * 3); nor.set([p.nx, p.ny, p.nz], i * 3); uv.set([p.u, p.t], i * 2); const t = p.w.reduce((a, e) => a + e[1], 0) || 1; p.w.slice(0, 4).forEach(([j, w], k) => { joints[i * 4 + k] = j; weights[i * 4 + k] = w / t; }); });
      const pos = new THREE.BufferAttribute(src.slice(), 3);
      g.setAttribute('position', pos); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('skinIndex', new THREE.BufferAttribute(joints, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4)); g.setIndex(part.seam ? [...f, ...edge] : f);
      if (v.some((p) => p.k)) { const k = new Float32Array(n * 3); v.forEach((p, i) => k.fill(p.k || 0, i * 3, i * 3 + 3)); g.setAttribute('aTone', new THREE.BufferAttribute(k, 3)); }
      g.addGroup(0, f.length, 0); if (part.line !== false) g.addGroup(edge ? f.length : 0, edge ? edge.length : f.length, 1);
      const map = cloth(part, look);
      const material = clothMats.map((src0) => { const m = src0.clone(); m.isOutline = src0.isOutline; m.map = m.shadeMultiplyTexture = map; m.normalMap = null; m.side = src0.isOutline ? THREE.BackSide : THREE.DoubleSide; m.needsUpdate = true; return m; });
      const o = new THREE.SkinnedMesh(g, material); o.name = `衣服_${part.id}`; o.frustumCulled = false;
      if (part.hem && (!part.hem.top || part.hem.top === look.picks.top)) o.userData.hem = { ...part.hem, color: part.hem.color || look.colors[part.hem.slot] || part.hem.fallback }; // 裙摆的滚边，插画画风才画
      body.o.parent.add(o); o.bind(body.o.skeleton, body.o.bindMatrix);
      const m = { o, g, pos, kind: 'body', src, morphs: [], joints, weights, list: body.list, map };
      if (part.drape) m.drape = createDrape(m, part.m.grid, part.drape);
      if (scaled) deform(m, scaled, false);
      return m;
    });
  }
  // ---- 裙子、围裙的布料模拟 ----
  // 画的网格很密，模拟只用其中一部分点；算出每个点偏离「跟着胯走的原样」多少，再插值到所有顶点。
  const hipsAt = original.body.list.findIndex((b) => b.node === vrm.humanoid.getRawBoneNode('hips'));
  const M4 = new THREE.Matrix4(), R3 = new THREE.Matrix3(), P1 = new THREE.Vector3();
  function createDrape(m, { rows, segs }, { closed, margin }) {
    const dr = 2, dc = 4, R = rows / dr + 1, C = closed ? segs / dc : segs / dc + 1, W1 = segs + 1, n = m.pos.count;
    const base = new Float32Array(n * 3), rest = new Float32Array(R * C * 3), off = new Float32Array(R * C * 3);
    const cloth = createCloth({ rows: R, cols: C, closed, rest, margin });
    const joint = m.g.attributes.skinIndex, weight = m.g.attributes.skinWeight; // 显示时整件跟胯，腿的影响交给碰撞
    for (let i = 0; i < n; i++) { joint.setXYZW(i, hipsAt, 0, 0, 0); weight.setXYZW(i, 1, 0, 0, 0); }
    return {
      rebase() { base.set(m.pos.array); this.fresh = true; cloth.reset(); },
      step(dt, caps) {
        if (this.fresh) { this.fresh = false; for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) { const s = (r * dr * W1 + c * dc) * 3, d = (r * C + c) * 3; for (let k = 0; k < 3; k++) rest[d + k] = base[s + k]; } cloth.relink(); }
        const sk = original.body.o.skeleton; M4.multiplyMatrices(sk.bones[hipsAt].matrixWorld, sk.boneInverses[hipsAt]);
        cloth.step(dt, M4.elements, caps);
        const e = R3.setFromMatrix4(M4).transpose().elements; // 世界方向 → 原始姿势方向
        for (let i = 0; i < off.length; i += 3) { const x = cloth.pos[i] - cloth.goal[i], y = cloth.pos[i + 1] - cloth.goal[i + 1], z = cloth.pos[i + 2] - cloth.goal[i + 2]; off[i] = e[0] * x + e[3] * y + e[6] * z; off[i + 1] = e[1] * x + e[4] * y + e[7] * z; off[i + 2] = e[2] * x + e[5] * y + e[8] * z; }
        const a = m.pos.array;
        for (let r = 0, v = 0; r <= rows; r++) { const r0 = Math.min(R - 2, Math.floor(r / dr)), fr = r / dr - r0;
          for (let s = 0; s <= segs; s++, v += 3) {
            const c0 = closed ? Math.floor(s / dc) % C : Math.min(C - 2, Math.floor(s / dc)), fc = closed ? (s % dc) / dc : s / dc - c0, c1 = (c0 + 1) % C;
            const A = (r0 * C + c0) * 3, B = (r0 * C + c1) * 3, D = A + C * 3, E = B + C * 3;
            for (let k = 0; k < 3; k++) a[v + k] = base[v + k] + (off[A + k] * (1 - fc) + off[B + k] * fc) * (1 - fr) + (off[D + k] * (1 - fc) + off[E + k] * fc) * fr;
          } }
        m.pos.needsUpdate = true; m.g.computeVertexNormals();
        if (closed) { const q = m.g.attributes.normal.array; for (let r = 0; r <= rows; r++) { const A = r * W1 * 3, B = A + segs * 3; for (let k = 0; k < 3; k++) q[A + k] = q[B + k] = (q[A + k] + q[B + k]) / 2; } } // 前中线的接缝
      },
    };
  }
  const LEGS = ['left', 'right'].flatMap((s) => [[s + 'UpperLeg', s + 'LowerLeg', 0.09, 0.064, 'upperLeg'], [s + 'LowerLeg', s + 'Foot', 0.06, 0.044, 'lowerLeg']]);
  function drape(dt) {
    const list = garments.filter((m) => m.drape); if (!list.length) return;
    scene.updateMatrixWorld(true);
    const p = (n) => vrm.humanoid.getRawBoneNode(n).getWorldPosition(P1).toArray();
    const caps = LEGS.map(([a, b, ra, rb, k]) => ({ a: p(a), b: p(b), ra: ra * S[k][0], rb: rb * S[k][0], thigh: k === 'upperLeg' }));
    for (const m of list) m.drape.step(dt, caps);
  }

  /** 模型原来的颜色，给界面显示用 */
  const originalColor = (id) => { const e = (mats[id] || [])[0], map = e ? e.map : baseMap[id]; return map ? `#${new THREE.Color(...info(map).avg).getHexString()}` : DEFAULT_COLOR[id] || null; };

  // ---- 配饰 ----
  const accGroups = Object.fromEntries(['head', 'upperChest', 'hips'].map((k) => { const g = new THREE.Group(); vrm.humanoid.getRawBoneNode(k).add(g); return [k, g]; }));
  let sway = [];

  // ---- 应用 ----
  const last = {};
  const tmp = [0, 0, 0], tmp2 = [0, 0, 0];
  let segN = segP, S = bodyScales(sanitizeLook(null).sliders);

  function deform(m, s, withMorphs) {
    const { src, joints: J, weights: W, list } = m, out = m.pos, face = m.kind === 'face' || m.kind === 'iris' || m.kind === 'brow';
    const pre = (x, y, z, o) => { if (face) return warpFace(x, y, z, s, m.kind, o); o[0] = x; o[1] = m.kind === 'hair' ? warpHairY(y, s) : y; o[2] = m.kind === 'hair' ? warpHairZ(y, z, s) : z; return o; };
    const skin = (i, p, o) => {
      let a = 0, b = 0, c = 0, t = 0;
      for (let k = i * 4; k < i * 4 + 4; k++) {
        const w = W[k]; if (!w) continue;
        const seg = list[J[k]].seg;
        t += w;
        if (!seg) { a += w * p[0]; b += w * p[1]; c += w * p[2]; continue; }
        const q = S[scaleKeyOf(seg)], P = segP[seg], N = segN[seg];
        a += w * (N[0] + q[0] * (p[0] - P[0])); b += w * (N[1] + q[1] * (p[1] - P[1])); c += w * (N[2] + q[2] * (p[2] - P[2]));
      }
      t = t || 1; o[0] = a / t; o[1] = b / t; o[2] = c / t; return o;
    };
    for (let i = 0; i < out.count; i++) { skin(i, pre(src[i * 3], src[i * 3 + 1], src[i * 3 + 2], tmp), tmp); out.setXYZ(i, tmp[0], tmp[1], tmp[2]); }
    out.needsUpdate = true;
    if (m.drape) m.drape.rebase();
    if (!withMorphs || !m.morphs.length) return;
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
        const p = b.hair ? [b.P[0], warpHairY(b.P[1], s), warpHairZ(b.P[1], b.P[2], s)] : b.eye ? warpFace(...b.P, s, 'face', [0, 0, 0]) : b.P;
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
    for (const m of [...meshes, ...garments]) if (whole || m.kind === 'face' || m.kind === 'iris' || m.kind === 'brow') deform(m, s, withMorphs);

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
    for (const k of Object.keys(accGroups)) {
      // 配饰按原模型的坐标建，这里换算到骨骼下
      const q = byNode.get(vrm.humanoid.getRawBoneNode(k)).q.clone().invert();
      accGroups[k].quaternion.copy(q); accGroups[k].scale.set(...S[k]);
      accGroups[k].position.copy(V(segP[k].map((v, i) => -v * S[k][i])).applyQuaternion(q));
    }
  }
  const segKeyCache = {};
  function scaleKeyOf(seg) { return segKeyCache[seg] || (segKeyCache[seg] = scaleKey(seg)); }

  function rebuildAccessories(look, full) {
    for (const g of Object.values(accGroups)) { g.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); [].concat(o.material).forEach((m) => m.dispose()); if (o.skeleton) o.skeleton.dispose(); } }); g.clear(); }
    const solid = (hex, shade = 0.72) => { const c = new THREE.Color(hex), m = new MToonMaterial({ color: c, shadingToonyFactor: 0.8 }); m.name = 'ACC'; m.shadeColorFactor.copy(c).multiplyScalar(shade); m.side = THREE.DoubleSide; return m; };
    const hair0 = mats.hair.find((e) => /^Hair_/.test(e.m.name) && !e.m.isOutline).m;
    const hairMat = () => { const m = hair0.clone(); m.normalMap = null; m.side = THREE.DoubleSide; return m; };
    sway = buildAccessories({ ...look, sliders: full }, { groups: accGroups, solid, hairMat, hairColor: look.colors.hair || originalColor('hair') });
  }

  return {
    originalColor,
    /** live = 正在拖滑杆：先不重算表情，停手后再用 live: false 补一次。返回比例有没有变。 */
    apply(raw, { live = false } = {}) {
      const look = sanitizeLook(raw), hairLen = look.sliders.hairLen;
      const full = shapeOf(look), sliders = look.picks.hairStyle === 'long' ? full : { ...full, hairLen: -1 }; // 扎起来时散着的部分收短，长度滑杆管马尾
      const shape = JSON.stringify(sliders);
      const shaped = last.shape !== shape || (!live && last.live);
      if (shaped) { rebuildShape(sliders, !live); last.live = live; }
      const C = look.colors, P = look.picks, changed = (k, ...v) => { const n = JSON.stringify(v); if (last[k] === n) return false; last[k] = n; return true; };
      const hairNew = changed('hair', C.hair, C.hairTip); if (hairNew) paintHair(look);
      if (changed('eyes', C.eye, C.eye2, P.finish)) paintEyes(look);
      if (changed('skin', P.finish, C.skin, C.lip, look.sliders.blush, look.acc.filter((a) => ['freckles', 'mole', 'whiskers', 'sticker'].includes(a)), look.acc.includes('sticker') && C.acc)) paintSkin(look);
      const { hairStyle, ...wear } = P;
      if (changed('wear', wear, P.print === 'text' && look.text, C.top, C.bottom, C.outer, C.socks, C.shoes, C.pattern, C.acc, look.acc.filter((a) => ['choker', 'scarf', 'backpack'].includes(a)))) dress(look, sliders);
      if (changed('acc', look.acc, C.acc, C.hair, C.hairTip, hairStyle, P.ratio, hairStyle !== 'long' && hairLen, look.acc.includes('glasses') && shape)) rebuildAccessories(look, full);
      last.shape = shape;
      for (const p of peek) { p.o.visible = P.finish === 'soft'; p.mat.color.copy(p.src.color); p.mat.shadeColorFactor.copy(p.src.shadeColorFactor); }
      return shaped;
    },
    /** 原模型 T 字姿势下贴在某一段身体上的点 → 捏过以后的位置（姿势用：手该放在哪） */
    place(seg, p) { const k = S[scaleKeyOf(seg)], a = segP[seg], n = segN[seg]; return p.map((v, i) => n[i] + k[i] * (v - a[i])); },
    /** T 字姿势下各骨骼的新位置 */
    restOf(name) { return [...byNode.get(vrm.humanoid.getRawBoneNode(name)).N]; },
    /** 头顶（含配饰）的大致高度 */
    top(look) { const y = Math.max(1.62, ...Object.entries({ bunnyEars: 1.78, witch: 1.77, halo: 1.71, ahoge: 1.69, catEars: 1.67, horns: 1.67, crown: 1.67, beret: 1.66 }).filter(([k]) => look.acc.includes(k)).map((e) => e[1]), look.picks.hairStyle === 'bun' ? 1.68 : 0); return segN.head[1] + S.head[1] * (y - segP.head[1]); },
    headScale: () => S.head[0],
    /** 现在的发色（线性） */
    hairColor: (look) => new THREE.Color(look.colors.hair || originalColor('hair')),
    /** 现在的肤色（线性） */
    skinColor() { const e = (mats.skin || []).find((k) => /^Face_/.test(k.m.name)) || mats.skin[0]; return new THREE.Color(...info(e.map).avg).multiply(e.m.color); },
    animate(t) { for (const f of sway) f(t); },
    drape,
  };
}
