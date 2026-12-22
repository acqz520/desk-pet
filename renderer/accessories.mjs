// 配饰和扎起来的头发：都用代码建，坐标是原模型 T 字姿势下的米。挂在头 / 上胸 / 胯骨下面，跟着动。
import * as THREE from 'three';
import { warpFace } from './look.mjs';

const V = (a) => new THREE.Vector3(...a);

/** 一条会摆的毛束（马尾、尾巴、呆毛）：points 是中心线，radius(t) 是粗细，自带骨骼 */
function strand(points, radius, material, { flat = 1, sides = 12, rings = 36 } = {}) {
  const root = new THREE.Group(); root.position.copy(V(points[0]));
  const bones = []; let parent = root;
  points.forEach((p, i) => { const b = new THREE.Bone(); if (i) b.position.copy(V(p).sub(V(points[i - 1]))); parent.add(b); bones.push(b); parent = b; });
  const curve = new THREE.CatmullRomCurve3(points.map((p) => V(p).sub(V(points[0])))), frames = curve.computeFrenetFrames(rings, false);
  const pos = [], uv = [], si = [], sw = [], idx = [];
  for (let r = 0; r <= rings; r++) {
    const t = r / rings, c = curve.getPoint(t), R = radius(t), g = Math.min(points.length - 1.001, t * (points.length - 1)), j = Math.floor(g);
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2, d = frames.normals[r].clone().multiplyScalar(Math.cos(a) * R).addScaledVector(frames.binormals[r], Math.sin(a) * R * flat);
      pos.push(c.x + d.x, c.y + d.y, c.z + d.z); uv.push(0.1 + (s / sides) * 0.5, 0.25 + t * 0.72); si.push(j, j + 1, 0, 0); sw.push(1 - (g - j), g - j, 0, 0);
      if (r < rings && s < sides) { const k = r * (sides + 1) + s; idx.push(k, k + 1, k + sides + 1, k + 1, k + sides + 2, k + sides + 1); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4)); g.setIndex(idx); g.computeVertexNormals();
  const mesh = new THREE.SkinnedMesh(g, material); mesh.frustumCulled = false; root.add(mesh);
  root.updateMatrixWorld(true); mesh.bind(new THREE.Skeleton(bones), mesh.matrixWorld);
  return { root, bones, mesh };
}

/** groups：{ head, upperChest, hips }；solid(颜色, 暗部系数) 和 hairMat() 给材质。返回每帧要调用的摆动函数列表 */
export function buildAccessories(look, { groups, solid, hairMat, hairColor }) {
  const sway = [], tint = look.colors.acc || '#f2728c', on = (id) => look.acc.includes(id), H = groups.head;
  const add = (parent, geo, material, p = [0, 0, 0], r = [0, 0, 0], k = [1, 1, 1]) => { const o = new THREE.Mesh(geo, material); o.position.set(...p); o.rotation.set(...r); o.scale.set(...k); o.frustumCulled = false; parent.add(o); return o; };
  const thin = (o) => { o.userData.noShadow = true; return o; }; // 细框的影子落在脸上像皱纹
  const group = (parent, p, r = [0, 0, 0], k = 1) => { const g = new THREE.Group(); g.position.set(...p); g.rotation.set(...r); g.scale.setScalar(k); parent.add(g); return g; };
  const ball = (parent, r, m, p, k) => add(parent, new THREE.SphereGeometry(1, 26, 20), m, p, [0, 0, 0], k || [r, r, r]);
  const extrude = (shape, depth, bevel = 0.003) => new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 14 });
  const both = [-1, 1];
  /** 扎起来的头发：upright 让它在低头、歪头时仍大致朝下垂 */
  const lock = (parent, points, radius, opt, wave) => {
    const s = strand(points, radius, hairMat(), opt); parent.add(s.root);
    sway.push((t) => s.bones.forEach((b, i) => { if (i) b.rotation.set(wave.x * Math.sin(t * 1.5 + wave.p - i * 0.5), 0, wave.z * Math.sin(t * 1.3 + wave.p - i * 0.55)); }));
    return s;
  };

  // ---- 发型 ----
  const style = look.picks.hairStyle, L = (look.sliders.hairLen < 0 ? 1 + 0.6 * look.sliders.hairLen : 1 + 0.35 * look.sliders.hairLen) * (look.sliders.hairK || 1);
  const taper = (r0, r1) => (t) => (t < 0.18 ? r0 * (0.45 + (0.55 * t) / 0.18) : r1 + (r0 - r1) * (1 - ((t - 0.18) / 0.82) ** 1.7));
  if (style === 'twin') for (const s of both) {
    const g = group(H, [s * 0.1, 1.535, -0.045]);
    for (const [dx, dz, r, k, p] of [[0, 0, 0.034, 1, 0], [0.018, 0.02, 0.022, 0.86, 0.7], [-0.004, -0.024, 0.024, 0.93, 1.3]]) {
      lock(g, [[0, 0, 0], [s * (0.03 + dx * 0.5), 0.008, dz * 0.5], [s * (0.062 + dx), -0.05 * k, dz], [s * (0.074 + dx), -0.15 * L * k - 0.01, dz * 1.2], [s * (0.074 + dx), -0.27 * L * k, dz * 1.2], [s * (0.062 + dx), -0.4 * L * k, dz + 0.01]], taper(r, 0.001), { flat: 0.8 }, { x: 0.02, z: 0.022, p: p + s });
    }
    add(g, new THREE.TorusGeometry(0.017, 0.008, 12, 24), solid(tint), [s * 0.012, 0.004, 0], [0, Math.PI / 2, 0]);
  }
  if (style === 'pony') {
    const g = group(H, [0, 1.55, -0.135]);
    for (const [dx, dy, r, k, p] of [[0, 0, 0.04, 1, 0], [0.024, 0.004, 0.026, 0.88, 0.8], [-0.024, 0.004, 0.026, 0.92, 1.7]]) {
      lock(g, [[0, 0, 0], [dx * 0.5, 0.012, -0.03], [dx, -0.03 + dy, -0.062], [dx * 1.2, -0.14 * L * k, -0.074], [dx * 1.2, -0.28 * L * k, -0.064], [dx, -0.44 * L * k, -0.045]], taper(r, 0.001), { flat: 0.85 }, { x: 0.02, z: 0.035, p });
    }
    add(g, new THREE.TorusGeometry(0.02, 0.009, 12, 24), solid(tint), [0, 0.004, -0.008]);
  }
  if (style === 'bun') for (const s of both) {
    const low = ['witch', 'beret', 'headphones', 'catEars', 'horns'].some(on); // 头顶被帽子、猫耳占了，丸子扎低一点
    const g = group(H, low ? [s * 0.115, 1.5, -0.075] : [s * 0.075, 1.605, -0.045], [0, 0, -s * (low ? 1.5 : 0.5)]);
    ball(g, 0, hairMat(), [0, 0.022, 0], [0.041, 0.037, 0.041]);
    for (let i = 0; i < 3; i++) add(g, new THREE.TorusGeometry(0.031 - i * 0.008, 0.0095, 12, 32), hairMat(), [0, 0.02 + i * 0.013, 0], [Math.PI / 2 + 0.25 * (i - 1), 0.2 * i, 0]);
    add(g, new THREE.TorusGeometry(0.03, 0.006, 10, 28), solid(tint), [0, -0.004, 0], [Math.PI / 2, 0, 0]);
  }
  if (on('ahoge')) lock(H, [[0.004, 1.605, 0.0], [0.0, 1.635, 0.004], [0.016, 1.665, 0.01], [0.044, 1.672, 0.018], [0.062, 1.652, 0.024]], (t) => 0.0085 * Math.sin(Math.PI * Math.min(1, 0.25 + t * 0.75)) + 0.0006, { flat: 0.45, sides: 8, rings: 20 }, { x: 0.04, z: 0.07, p: 0 });

  // ---- 头上 ----
  for (const s of both) {
    if (on('catEars')) {
      const ear = (w, h, d) => { const t = new THREE.Shape(); t.moveTo(-w, 0); t.quadraticCurveTo(-w * 0.75, h * 0.65, 0, h); t.quadraticCurveTo(w * 0.75, h * 0.65, w, 0); t.quadraticCurveTo(0, -h * 0.12, -w, 0); return extrude(t, d); };
      const g = group(H, [s * 0.066, 1.575, -0.02], [-0.12, s * 0.25, -s * 0.38]);
      add(g, ear(0.034, 0.075, 0.008), solid(hairColor), [0, 0, -0.008]); add(g, ear(0.021, 0.052, 0.002), solid('#f7b9c4', 0.85), [0, 0.006, 0.003]);
      sway.push((t) => { const k = Math.max(0, Math.sin(t * 0.9 + s) - 0.93) * 14; g.rotation.z = -s * (0.38 + 0.16 * k * Math.abs(Math.sin(t * 14))); }); // 偶尔抖一下耳朵
    }
    if (on('bunnyEars')) {
      const g = group(H, [s * 0.038, 1.59, -0.02], [-0.1, 0, -s * 0.16]);
      ball(g, 0, solid(tint), [0, 0.085, 0], [0.023, 0.1, 0.012]); ball(g, 0, solid('#ffe3e6', 0.88), [0, 0.085, 0.006], [0.013, 0.078, 0.009]);
    }
    if (on('horns')) {
      const curve = new THREE.CatmullRomCurve3([[s * 0.05, 1.575, 0.03], [s * 0.068, 1.61, 0.034], [s * 0.07, 1.64, 0.03], [s * 0.058, 1.668, 0.024]].map(V));
      const geo = new THREE.TubeGeometry(curve, 24, 0.012, 12), p = geo.attributes.position; // 从根到尖收细
      for (let i = 0; i <= 24; i++) { const c = curve.getPointAt(i / 24), k = 1 - 0.96 * (i / 24) ** 1.3; for (let j = 0; j <= 12; j++) { const n = i * 13 + j; p.setXYZ(n, c.x + (p.getX(n) - c.x) * k, c.y + (p.getY(n) - c.y) * k, c.z + (p.getZ(n) - c.z) * k); } }
      geo.computeVertexNormals(); add(H, geo, solid(tint, 0.6));
    }
    if (on('glasses')) {
      const e = warpFace(s * 0.0445, 1.442, 0.06, look.sliders, 'face', []), r = 0.027 * (1 + 0.15 * look.sliders.eyeSize), z = 0.082, m = solid(tint);
      thin(add(H, new THREE.TorusGeometry(r, 0.0016, 10, 40), m, [e[0], e[1], z], [0, s * 0.16, 0]));
      const x0 = Math.abs(e[0]) - r * 0.98, x1 = Math.abs(e[0]) + r * 0.96, ear = 0.108 * (1 + 0.07 * look.sliders.faceWidth);
      if (s > 0) thin(add(H, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[-x0, e[1] + 0.003, z + 0.004], [0, e[1] + 0.008, z + 0.006], [x0, e[1] + 0.003, z + 0.004]].map(V)), 12, 0.0014, 8), m));
      thin(add(H, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[s * x1, e[1] + 0.004, z - 0.004], [s * ear * 0.84, e[1] + 0.004, 0.05], [s * ear * 0.93, e[1] + 0.002, 0.02], [s * ear * 0.96, 1.442, -0.02]].map(V)), 16, 0.0014, 8), m));
    }
    if (on('headphones')) {
      const g = group(H, [s * 0.121, 1.46, -0.025], [0, 0, -s * 0.06]);
      add(g, new THREE.CylinderGeometry(0.034, 0.038, 0.024, 32), solid(tint), [s * 0.006, 0, 0], [0, 0, Math.PI / 2]); add(g, new THREE.TorusGeometry(0.029, 0.011, 12, 32), solid('#33343d'), [-s * 0.008, 0, 0], [0, Math.PI / 2, 0]);
      add(g, new THREE.CylinderGeometry(0.019, 0.019, 0.004, 28), solid('#ffffff', 0.8), [s * 0.02, 0, 0], [0, 0, Math.PI / 2]);
    }
  }
  if (on('headphones')) add(H, new THREE.TorusGeometry(0.128, 0.0085, 12, 60, Math.PI), solid('#33343d'), [0, 1.49, -0.025], [0, 0, 0], [1, 1.12, 1.6]);
  if (on('halo')) { const o = add(H, new THREE.TorusGeometry(0.066, 0.006, 14, 48), new THREE.MeshBasicMaterial({ color: '#ffdf6b' }), [0, 1.69, -0.02], [Math.PI / 2 - 0.12, 0, 0]); sway.push((t) => { o.position.y = 1.69 + 0.005 * Math.sin(t * 1.7); }); }
  if (on('beret')) {
    const g = group(H, [0.012, 1.588, -0.03], [-0.16, 0, -0.2]);
    add(g, new THREE.LatheGeometry([[0.001, 0.052], [0.05, 0.05], [0.1, 0.036], [0.127, 0.012], [0.12, -0.008], [0.095, -0.016]].map(([a, b]) => new THREE.Vector2(a, b)), 56), solid(tint));
    add(g, new THREE.TorusGeometry(0.096, 0.007, 10, 48), solid(tint, 0.6), [0, -0.015, 0], [Math.PI / 2, 0, 0]); add(g, new THREE.CylinderGeometry(0.003, 0.004, 0.02, 10), solid(tint, 0.6), [0, 0.06, 0], [0, 0, 0.25]);
  }
  if (on('witch')) {
    const g = group(H, [0, 1.565, -0.03], [-0.14, 0, -0.06]), m = solid(tint, 0.62);
    add(g, new THREE.LatheGeometry([[0.1, 0.006], [0.15, 0.0], [0.2, -0.012], [0.212, -0.013], [0.2, -0.018], [0.1, 0.0]].map(([a, b]) => new THREE.Vector2(a, b)), 72), m);
    const cone = new THREE.CylinderGeometry(0.004, 0.105, 0.2, 48, 16, true), p = cone.attributes.position; // 帽尖往一边歪
    for (let i = 0; i < p.count; i++) { const t = Math.max(0, (p.getY(i) + 0.1) / 0.2); p.setXYZ(i, p.getX(i) + 0.055 * t ** 2.4, p.getY(i) - 0.02 * t ** 3 + 0.004 * Math.sin(t * 20), p.getZ(i) - 0.045 * t ** 2.2); }
    cone.computeVertexNormals(); add(g, cone, m, [0, 0.1, 0]);
    add(g, new THREE.CylinderGeometry(0.0975, 0.1065, 0.022, 48, 1, true), solid('#f4c542'), [0, 0.014, 0]);
    add(g, new THREE.TorusGeometry(0.012, 0.003, 8, 4), solid('#ffffff', 0.8), [0, 0.014, 0.107], [0, 0, Math.PI / 4]);
  }
  if (on('crown')) {
    const g = group(H, [0, 1.612, -0.025], [-0.12, 0, 0]), n = 7, geo = new THREE.CylinderGeometry(0.058, 0.052, 0.04, n * 8, 1, true), p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { const a = Math.atan2(p.getX(i), p.getZ(i)); p.setY(i, 0.002 + 0.03 * Math.abs((((a / (Math.PI * 2)) * n + 100) % 1) - 0.5) * 2); }
    geo.computeVertexNormals(); add(g, geo, solid('#f4c542', 0.72)); add(g, new THREE.TorusGeometry(0.0525, 0.0045, 10, 56), solid('#f4c542', 0.72), [0, -0.018, 0], [Math.PI / 2, 0, 0]);
    for (let i = 0; i < n; i++) { const a = ((i + 0.0) / n) * Math.PI * 2; ball(g, 0.0055, solid(tint), [Math.sin(a) * 0.0585, 0.035, Math.cos(a) * 0.0585]); }
  }
  if (on('bow')) {
    const g = group(H, [0.078, 1.575, 0.035], [-0.1, 0.45, -0.55]), m = solid(tint), w = new THREE.Shape(); w.moveTo(0, 0); w.bezierCurveTo(0.018, 0.03, 0.05, 0.034, 0.05, 0.018); w.lineTo(0.05, -0.018); w.bezierCurveTo(0.05, -0.034, 0.018, -0.03, 0, 0);
    add(g, extrude(w, 0.008), m, [0.004, 0, 0]); add(g, extrude(w, 0.008), m, [-0.004, 0, 0.008], [0, Math.PI, 0]); ball(g, 0, solid(tint, 0.6), [0, 0, 0.006], [0.011, 0.0127, 0.01]);
  }
  if (on('flower')) {
    const g = group(H, [-0.093, 1.535, 0.04], [0, -0.75, 0.1]);
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; add(g, new THREE.SphereGeometry(1, 18, 14), solid(tint, 0.8), [Math.cos(a) * 0.0165, Math.sin(a) * 0.0165, 0], [0, 0, a], [0.0145, 0.011, 0.005]); }
    ball(g, 0, solid('#f4c542'), [0, 0, 0.003], [0.008, 0.008, 0.006]);
  }

  // ---- 身上 ----
  if (on('wings')) for (const s of both) {
    const g = group(groups.upperChest, [s * 0.03, 1.2, -0.1], [0, 0, 0], 1.6), m = solid('#ffffff', 0.82);
    // 三层羽毛，越外越长
    for (const [row, n, len, y0] of [[0, 7, 0.2, 0], [1, 6, 0.14, 0.008], [2, 5, 0.085, 0.014]]) for (let i = 0; i < n; i++) {
      const k = i / (n - 1), a = 1.15 - k * 1.75, l = len * (1 - 0.45 * k), f = new THREE.Shape(); f.moveTo(0, -0.008); f.bezierCurveTo(l * 0.5, -0.026, l * 0.95, -0.02, l, 0); f.bezierCurveTo(l * 0.9, 0.018, l * 0.4, 0.02, 0, 0.008);
      const b = add(g, extrude(f, 0.002, 0.0015), m, [s * (0.02 + 0.07 * (1 - k)), 0.05 * (1 - k) - 0.02 + y0, -0.004 * row], [0, s > 0 ? 0 : Math.PI, 0]); b.rotation.order = 'YXZ'; b.rotation.z = a;
    }
    sway.push((t) => { g.rotation.y = s * (0.5 + 0.16 * Math.sin(t * 2.1)); });
  }
  if (on('tail')) {
    const pts = [[0, 0.87, -0.085]]; let d = -1.95, x = 0; // 先往后，再往上翘
    for (let i = 0; i < 13; i++) { d += i < 5 ? 0.02 : 0.19; x += 0.012 + i * 0.0012; const q = pts[pts.length - 1]; pts.push([x, q[1] + Math.cos(d) * 0.034, q[2] + Math.sin(d) * 0.034]); }
    const s = strand(pts, (t) => 0.0135 * (t > 0.9 ? Math.sqrt(Math.max(0, 1 - ((t - 0.9) / 0.1) ** 2)) : 1) + 0.0002, solid(hairColor), { rings: 60 }); groups.hips.add(s.root);
    sway.push((t) => s.bones.forEach((b, i) => { if (i) b.rotation.set(0, 0, -0.03 + 0.07 * Math.sin(t * 1.9 - i * 0.42)); }));
  }
  return sway;
}
