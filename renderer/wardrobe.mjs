// 衣橱：衣服不是现成素材，是从身体和 T 恤的网格裁剪、往外撑出来的，裙子和披肩按身体尺寸生成。
// 全部在 T 字姿势的原始尺寸下建，带骨骼权重；体型变形和动作由 vrm-custom.mjs / 骨架统一处理，所以衣服天生合身。
// 网格格式 M：{ v: [{ x,y,z, nx,ny,nz, u,t, w: [[骨骼序号, 权重], ...], k 画深一点（负数，褶子用） }], f: [a,b,c, ...] }
import * as THREE from 'three';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const ramp = (a, b, t) => { const k = clamp((t - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
const mix = (a, b, t) => a + (b - a) * t;

// ---- 网格工具 ----
const mixV = (a, b, t) => {
  const o = {}; for (const k of ['x', 'y', 'z', 'nx', 'ny', 'nz', 'u', 't']) o[k] = mix(a[k], b[k], t); if (a.k || b.k) o.k = mix(a.k || 0, b.k || 0, t);
  const m = new Map(); for (const [j, w] of a.w) m.set(j, w * (1 - t)); for (const [j, w] of b.w) m.set(j, (m.get(j) || 0) + w * t);
  o.w = [...m].filter((e) => e[1] > 1e-4).sort((p, q) => q[1] - p[1]).slice(0, 4);
  return o;
};
/** 只留 field(v) >= 0 的部分，跨边界的三角形沿边界切开，裁口是平的 */
export function clip(M, field) {
  const v = [...M.v], d = v.map(field), f = [], cut = new Map();
  const edge = (i, j) => { const k = i < j ? `${i},${j}` : `${j},${i}`; if (!cut.has(k)) { const [a, b] = i < j ? [i, j] : [j, i]; v.push(mixV(v[a], v[b], d[a] / (d[a] - d[b]))); cut.set(k, v.length - 1); } return cut.get(k); };
  for (let n = 0; n < M.f.length; n += 3) {
    const poly = [];
    for (let k = 0; k < 3; k++) { const i = M.f[n + k], j = M.f[n + (k + 1) % 3]; if (d[i] >= 0) poly.push(i); if ((d[i] >= 0) !== (d[j] >= 0)) poly.push(edge(i, j)); }
    for (let k = 2; k < poly.length; k++) f.push(poly[0], poly[k - 1], poly[k]);
  }
  return { v, f };
}
function subdivide(M) {
  const v = [...M.v], f = [], mids = new Map();
  const mid = (i, j) => { const k = i < j ? `${i},${j}` : `${j},${i}`; if (!mids.has(k)) { v.push(mixV(v[i], v[j], 0.5)); mids.set(k, v.length - 1); } return mids.get(k); };
  for (let n = 0; n < M.f.length; n += 3) { const [a, b, c] = [M.f[n], M.f[n + 1], M.f[n + 2]], p = mid(a, b), q = mid(b, c), r = mid(c, a); f.push(a, p, r, p, b, q, r, q, c, p, q, r); }
  return { v, f };
}
const move = (M, fn) => ({ v: M.v.map((p) => { const [x, y, z] = fn(p); return { ...p, x, y, z }; }), f: M.f });
const join = (...Ms) => { const v = [], f = []; for (const M of Ms) { const o = v.length; for (const p of M.v) v.push(p); for (const i of M.f) f.push(i + o); } return { v, f }; };
/** 按位置合并同一点的法线，接缝两边一起往外撑才不会裂开 */
function smoothNormals(M) {
  const acc = new Map(), key = (p) => `${Math.round(p.x * 5e4)},${Math.round(p.y * 5e4)},${Math.round(p.z * 5e4)}`;
  const add = (p, n) => { const k = key(p), a = acc.get(k) || [0, 0, 0]; a[0] += n[0]; a[1] += n[1]; a[2] += n[2]; acc.set(k, a); };
  for (let n = 0; n < M.f.length; n += 3) {
    const [a, b, c] = [M.v[M.f[n]], M.v[M.f[n + 1]], M.v[M.f[n + 2]]];
    const e = [b.x - a.x, b.y - a.y, b.z - a.z], g = [c.x - a.x, c.y - a.y, c.z - a.z];
    const m = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]];
    add(a, m); add(b, m); add(c, m);
  }
  for (const p of M.v) { const a = acc.get(key(p)) || [p.nx, p.ny, p.nz], l = Math.hypot(...a) || 1; [p.nx, p.ny, p.nz] = [a[0] / l, a[1] / l, a[2] / l]; }
  return M;
}
const push = (M, d) => move(M, (p) => { const k = typeof d === 'function' ? d(p) : d; return [p.x + p.nx * k, p.y + p.ny * k, p.z + p.nz * k]; });
const uv = (M, fn) => { for (const p of M.v) [p.u, p.t] = fn(p); return M; };
/** three 的几何体 → M，整块跟一组骨骼 */
function fromGeometry(geo, matrix, w) {
  if (matrix) geo.applyMatrix4(matrix);
  const p = geo.attributes.position, n = geo.attributes.normal, t = geo.attributes.uv, v = [];
  for (let i = 0; i < p.count; i++) { const o = { x: p.getX(i), y: p.getY(i), z: p.getZ(i), nx: n.getX(i), ny: n.getY(i), nz: n.getZ(i), u: t ? t.getX(i) : 0, t: t ? t.getY(i) : 0 }; o.w = typeof w === 'function' ? w(o) : w; v.push(o); }
  const f = geo.index ? [...geo.index.array] : v.map((_, i) => i); geo.dispose();
  return { v, f };
}
const at = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
/** 一圈圈截面连成的面（裙子、披肩）：ring(行 0..1, 角度) → [x,y,z, 画深多少]，角度 0 = 正前方，往角色左手边增加 */
function loft(rows, segs, ring, weight, tile) {
  const v = [], f = [];
  for (let r = 0; r <= rows; r++) for (let s = 0; s <= segs; s++) {
    const a = (s / segs) * Math.PI * 2, [x, y, z, k = 0] = ring(r / rows, a);
    v.push({ x, y, z, k, nx: 0, ny: 0, nz: 1, u: (s / segs) * tile[0], t: (r / rows) * tile[1], w: weight(x, y, z) });
  }
  for (let r = 0; r < rows; r++) for (let s = 0; s < segs; s++) { const a = r * (segs + 1) + s, b = a + segs + 1; f.push(a, b, a + 1, b, b + 1, a + 1); }
  return Object.assign(smoothNormals({ v, f }), { grid: { rows, segs } }); // grid：可以交给布料模拟
}

// ---- 衣橱 ----
const ARM = { y: 1.274, z: -0.026 }; // 手臂中轴
const TILE = 0.1; // 花纹一格 10 厘米

/** src(kind)：'body' | 'top' | 'bottom' | 'shoes' → 原始网格 M；bone(name) → 骨骼序号；seg(序号) → 属于哪一段身体 */
export function createWardrobe({ src, bone, seg }) {
  const cache = new Map();
  const once = (k, fn) => { if (!cache.has(k)) cache.set(k, fn()); return cache.get(k); };
  const body = () => once('body', () => smoothNormals(src('body')));
  const tee = () => once('tee', () => smoothNormals(src('top')));
  const B = (n) => bone(n);

  // 腿的中轴：每 2 厘米切一片取中点
  const legAxis = once('axis', () => {
    const bins = [];
    for (const p of body().v) if (p.x > 0.012 && p.x < 0.2 && p.y < 0.84) { const k = Math.floor(p.y / 0.02), b = bins[k] || (bins[k] = [9, -9, 9, -9]); b[0] = Math.min(b[0], p.x); b[1] = Math.max(b[1], p.x); b[2] = Math.min(b[2], p.z); b[3] = Math.max(b[3], p.z); }
    const c = bins.map((b) => b && [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2]);
    return (y) => { const g = clamp(y / 0.02 - 0.5, 6, 39), i = Math.floor(g), a = c[i] || c[6], b = c[i + 1] || a; return [mix(a[0], b[0], g - i), mix(a[1], b[1], g - i)]; };
  });
  const legAngle = (p) => { const [cx, cz] = legAxis(p.y), s = p.x < 0 ? -1 : 1; return Math.atan2(Math.abs(p.x) - cx, p.z - cz) * s; };
  /** 腿的外壳：贴身 gap，且离中轴至少 minR(y)（宽松的裤腿、靴筒） */
  const legShell = (top, bottom, gap, minR = () => 0) => {
    let M = clip(clip(body(), (p) => top - p.y), (p) => p.y - bottom);
    M = clip(M, (p) => 0.2 - Math.abs(p.x)); // 手不要
    return smoothNormals(uv(move(M, (p) => {
      const g = typeof gap === 'function' ? gap(p) : gap, s = p.x < 0 ? -1 : 1, out = [p.x + p.nx * g, p.y + p.ny * g * 0.3, p.z + p.nz * g];
      const k = 1 - ramp(0.78, 0.86, p.y);
      if (!k) return out;
      const [cx, cz] = legAxis(p.y), dx = Math.abs(p.x) - cx, dz = p.z - cz, r = Math.hypot(dx, dz) || 1e-6, R = Math.max(r + g, minR(p.y)) / r;
      const x = Math.max(0.003, cx + dx * R) * s;
      return [mix(out[0], x, k), p.y, mix(out[2], cz + dz * R, k)];
    }), (p) => [legAngle(p) * 0.9, -p.y / TILE]));
  };
  /** 袖子跟小臂走，不跟手：手腕处的皮肤大半跟着手（含手腕的辅助骨），照搬的话一弯手腕、一变 Q 版袖子就和袖口脱开 */
  const onArm = (M) => ({ v: M.v.map((p) => ({ ...p, w: p.w.map(([j, w]) => { const s = seg(j); return [s === 'leftHand' ? B('leftLowerArm') : s === 'rightHand' ? B('rightLowerArm') : j, w]; }) })), f: M.f });
  /** 袖子：从 T 恤袖口里面接出来到手腕 */
  const sleeves = (from, to, gap, R) => onArm(smoothNormals(uv(move(clip(clip(body(), (p) => Math.abs(p.x) - from), (p) => to - Math.abs(p.x)), (p) => {
    const dy = p.y - ARM.y, dz = p.z - ARM.z, r = Math.hypot(dy, dz) || 1e-6, k = Math.max(r + gap, R(Math.abs(p.x))) / r, e = 1 - 0.2 * ramp(0.42, 0.26, Math.abs(p.x)); // 靠肩处压扁一点，和 T 恤袖子接上
    return [p.x, ARM.y - 0.006 * ramp(0.42, 0.26, Math.abs(p.x)) + dy * k, ARM.z + dz * k * e];
  }), (p) => [Math.atan2(p.y - ARM.y, p.z - ARM.z) * 0.6, Math.abs(p.x) / TILE])));
  const cuffs = (x, r, w = 0.022) => join(...[1, -1].map((s) => fromGeometry(new THREE.CylinderGeometry(r, r, w, 28, 1, true), at(s * x, ARM.y, ARM.z, 0, 0, Math.PI / 2), [[B(s > 0 ? 'leftLowerArm' : 'rightLowerArm'), 1]])));

  /** 塞进裙腰：腰以上逐渐收拢，腰以下剪掉 */
  const WAIST = { y: 0.985, rx: 0.126, rz: 0.104, cz: 0.017 };
  const tuck = (M) => clip(move(M, (p) => {
    const k = 1 - ramp(0.98, 1.1, p.y), a = Math.atan2(p.x, p.z - WAIST.cz);
    const x = Math.sin(a) * (WAIST.rx - 0.006), z = WAIST.cz + Math.cos(a) * (WAIST.rz - 0.006);
    return Math.abs(p.x) > 0.2 ? [p.x, p.y, p.z] : [mix(p.x, x, k), p.y, mix(p.z, z, k)];
  }), (p) => (Math.abs(p.x) > 0.2 ? 1 : p.y - 0.965));

  /** 穿在裙子外面：下摆放宽，罩住裙腰 */
  const loosen = (M) => move(M, (p) => { const k = Math.abs(p.x) > 0.2 || p.y > 1.1 ? 1 : 1 + 0.2 * ramp(1.05, 0.88, p.y); return [p.x * k, p.y, p.z * (k + (k - 1) * 0.6)]; });

  /** 穿着外套时，里衬只留看得见的：前襟、领口、袖口、下摆。盖住的不裁掉，一抬手就从外套里戳出来 */
  const seen = (p) => { const x = Math.abs(p.x); return Math.max(p.z > 0 ? 0.075 + Math.max(0, 1.0 - p.y) * 0.12 - x : -1, Math.min(p.y - 1.262, 0.12 - x), x - 0.45, Math.min(0.9 - p.y, 0.3 - x)); };
  const slim = (p) => { const y = p.y - ARM.y, z = p.z - ARM.z, k = Math.abs(p.x) > 0.45 ? Math.min(1, 0.044 / (Math.hypot(y, z) || 1)) : 1; return [p.x, ARM.y + y * k, ARM.z + z * k]; }; // 袖口收进外套袖口里
  const lining = (alter) => { const fn = (M) => move(clip(alter ? alter(M) : M, seen), slim); Object.defineProperty(fn, 'name', { value: `${alter ? alter.name : ''}+lining` }); return fn; }; // 名字是缓存的键

  /** 围裙罩在裙子外面：越往下越放宽 */
  const widen = (M) => move(M, (p) => { const k = 1 + 0.24 * ramp(0.95, 0.62, p.y); return [p.x * k, p.y, p.z * k]; });

  const hipW = (x, y) => {
    const t = ramp(0.95, 0.76, y), l = ramp(-0.09, 0.09, x);
    return [[B('hips'), 1 - t], [B('leftUpperLeg'), t * l], [B('rightUpperLeg'), t * (1 - l)]].filter((e) => e[1] > 0.001);
  };
  const skirt = (hem, flare, pleats) => loft(22, 144, (r, a) => {
    const y = mix(WAIST.y, hem, r), h = ramp(0.985, 0.86, y), d = Math.max(0, 0.87 - y);
    const pl = pleats ? (Math.abs(((a / (Math.PI * 2)) * pleats) % 1 - 0.5) - 0.25) * 0.05 * ramp(0.95, 0.72, y) : Math.sin(a * 9) * 0.006 * ramp(0.8, 0.45, y);
    // 褶子：每个褶从折线处往一侧由深到浅，正面看也有一条条的线；没有褶的长裙只有柔和的起伏
    const ph = pleats ? ((a / (Math.PI * 2)) * pleats + 0.5) % 1 : 0, ink = pleats ? -0.5 * Math.max(0, 1 - ph / 0.62) * ramp(0.975, 0.9, y) : -0.13 * (0.5 - 0.5 * Math.sin(a * 9)) ** 1.5 * ramp(0.86, 0.5, y);
    const rx = mix(WAIST.rx, 0.176, h) + d * flare + pl, rz = mix(WAIST.rz, 0.138, h) + d * flare * 1.05 + pl, cz = mix(WAIST.cz, 0.002, h);
    return [Math.sin(a) * rx, y, cz + Math.cos(a) * rz, ink];
  }, hipW, [12, (WAIST.y - hem) / TILE]);
  const waistband = () => loft(2, 72, (r, a) => [Math.sin(a) * (WAIST.rx + 0.002), WAIST.y + 0.006 - r * 0.03, WAIST.cz - 0.002 + Math.cos(a) * (WAIST.rz + 0.004 + r * 0.004)], hipW, [12, 0.3]);

  const up = () => [[B('upperChest'), 1]];
  const hood = () => fromGeometry(new THREE.TorusGeometry(0.078, 0.03, 14, 40, Math.PI * 1.5), at(0, 1.318, -0.036, Math.PI / 2 - 0.3, 0, 0, 1, 0.9, 1).multiply(new THREE.Matrix4().makeRotationZ(Math.PI * 0.75)), up()); // 缺口朝前

  const parts = {
    tee: () => [{ m: tee(), base: 'top' }],
    tank: () => [{ m: clip(subdivide(tee()), (p) => (p.y > 1.15 ? 0.118 + Math.max(0, 1.24 - p.y) * 0.9 - Math.abs(p.x) : 1)), base: 'top' }],
    long: () => [{ m: clip(tee(), (p) => 0.262 - Math.abs(p.x)), base: 'top' }, { m: sleeves(0.2, 0.53, 0.006, (x) => mix(0.067, 0.037, ramp(0.24, 0.52, x))) }],
    turtle: () => [
      { m: push(clip(tee(), (p) => 0.262 - Math.abs(p.x)), 0.004), base: 'top' }, { m: sleeves(0.2, 0.525, 0.009, (x) => mix(0.071, 0.046, ramp(0.24, 0.52, x))) }, { m: cuffs(0.528, 0.041, 0.034), dark: 0.94 },
      { m: loft(5, 40, (r, a) => { const b = 1 + 0.12 * Math.sin(r * Math.PI); return [Math.sin(a) * 0.052 * b, 1.355 - r * 0.045, -0.013 + r * -0.004 + Math.cos(a) * 0.052 * b]; }, () => [[B('neck'), 0.6], [B('upperChest'), 0.4]], [3, 0.4]), dark: 0.94 },
    ],
    hoodie: () => [
      { m: push(clip(tee(), (p) => 0.262 - Math.abs(p.x)), 0.007), base: 'top' }, { m: sleeves(0.2, 0.52, 0.01, (x) => mix(0.074, 0.051, ramp(0.24, 0.52, x))) }, { m: cuffs(0.524, 0.041, 0.03), dark: 0.9 }, { m: hood(), dark: 0.95 },
      { m: join(...[1, -1].map((s) => fromGeometry(new THREE.CapsuleGeometry(0.0032, 0.085, 4, 10), at(s * 0.028, 1.205, 0.139, -0.12, 0, s * 0.06), up()))), color: '#ffffff', plain: true }, // 胸前有图案时不画抽绳，不然压在图案上
    ],
    sailor: () => {
      const flap = (p) => { const x = Math.abs(p.x), k = p.y - 1.155; return p.y > 1.285 && p.z < 0.02 ? 0.118 - x : Math.min(x - k * 0.34, 0.03 + k * 0.62 - x, k, 0.118 - x); };
      const rear = (p) => (p.z < 0 ? Math.min(0.105 - Math.abs(p.x), p.y - 1.165) : -1), half = (M) => clip(M, (p) => (p.z > 0 ? 1 : -1) * 1 + (p.y > 1.285 ? 1.1 : 0));
      const T = subdivide(push(tee(), 0.005)), lapel = clip(half(T), flap), back = clip(T, rear);
      // 领子沿外缘的白边
      const U = subdivide(subdivide(push(tee(), 0.0066))), edge = (p) => { const x = Math.abs(p.x), k = p.y - 1.155; return p.y > 1.285 && p.z < 0.02 ? 0.118 - x : Math.min(0.03 + k * 0.62 - x, 0.118 - x); }, band = (M, f) => clip(clip(M, (p) => f(p) - 0.008), (p) => 0.0135 - f(p));
      const piping = join(clip(band(half(U), edge), (p) => flap(p) - 0.004), band(U, rear));
      return [{ m: tee(), base: 'top' }, { m: join(lapel, back), slot: 'pattern', fallback: '#2f4a7a' }, { m: piping, color: '#ffffff', line: false }, { m: bowTie(1.158, 0.136, 1.15), slot: 'acc', fallback: '#d9483b' }];
    },
    shorts: () => [{ m: smoothNormals(src('bottom')), base: 'bottom' }],
    pants: () => [{ seam: true, m: legShell(1.0, 0.09, (p) => 0.007 + 0.003 * ramp(0.7, 0.9, p.y), (y) => mix(0.05, 0.08, ramp(0.1, 0.8, y))) }],
    wide: () => [{ seam: true, m: legShell(1.0, 0.075, (p) => 0.008 + 0.003 * ramp(0.7, 0.9, p.y), (y) => mix(0.108, 0.086, ramp(0.08, 0.8, y))) }],
    skirt: () => [{ m: skirt(0.66, 0.32, 24), drape: { closed: true, margin: 0.008 }, hem: { len: WAIST.y - 0.66, lines: [0.02, 0.026, 0.034, 0.037], color: '#ffffff', top: 'sailor' } }, { m: waistband(), dark: 0.88 }, { m: safety(), color: '#23232a' }],
    midi: () => [{ m: skirt(0.27, 0.16, 0), drape: { closed: true, margin: 0.008 } }, { m: waistband(), dark: 0.88 }, { m: safety(), color: '#23232a' }],
    dress: () => [{ m: skirt(0.56, 0.3, 0), drape: { closed: true, margin: 0.008 }, slot: 'top', fallback: '#ffffff', pattern: 'top', hem: { len: WAIST.y - 0.56, lines: [0.012, 0.026, 0.035, 0.038], slot: 'acc', fallback: '#f2728c' } }, { m: waistband(), slot: 'acc', fallback: '#f2728c' }, { m: safety(), color: '#23232a' }],
    jacket: () => {
      const T = clip(push(tee(), 0.015), (p) => Math.min(p.z > 0 ? Math.abs(p.x) - 0.04 - Math.max(0, 1.0 - p.y) * 0.12 : 1, 0.262 - Math.abs(p.x)));
      return [{ m: T }, { m: sleeves(0.2, 0.505, 0.014, (x) => mix(0.082, 0.057, ramp(0.24, 0.52, x))) }, { m: cuffs(0.508, 0.051, 0.03), dark: 0.86 }];
    },
    cape: () => [
      { m: clip(move(push(subdivide(tee()), 0.016), (p) => { const k = 0.045 * ramp(1.27, 1.1, p.y), l = Math.hypot(p.nx, p.nz) || 1; return Math.abs(p.x) > 0.2 ? [p.x, p.y, p.z] : [p.x + (p.nx / l) * k, p.y, p.z + (p.nz / l) * k]; }), (p) => Math.min(p.y - 1.1, 0.3 - Math.abs(p.x), p.z > 0 ? Math.abs(p.x) - 0.008 - Math.max(0, 1.28 - p.y) * 0.22 : 1)) },
      { m: fromGeometry(new THREE.SphereGeometry(0.012, 16, 12), at(0, 1.284, 0.072), up()), color: '#f4c542' },
    ],
    apron: () => {
      const front = subdivide(push(tee(), 0.009)), bib = clip(front, (p) => (p.z > 0.02 ? Math.min(0.078 - Math.abs(p.x), 1.235 - p.y, p.y - 0.96) : -1));
      const w = (x, y) => hipW(x, y);
      const lap = loft(18, 48, (r, a) => { const b = (a / (Math.PI * 2) - 0.5) * 2.5, y = 0.995 - r * 0.4, h = ramp(0.985, 0.86, y), d = Math.max(0, 0.87 - y); return [Math.sin(b) * (mix(0.155, 0.19, h) + d * 0.2), y, mix(0.012, 0.004, h) + Math.cos(b) * (mix(0.133, 0.152, h) + d * 0.32)]; }, w, [5, 4]);
      const belt = loft(2, 72, (r, a) => [Math.sin(a) * 0.158, 1.0 - r * 0.026, 0.008 + Math.cos(a) * 0.136], w, [12, 0.3]);
      const straps = clip(front, (p) => (p.y > 1.2 ? 0.011 - Math.abs(Math.abs(p.x) - 0.066) : -1));
      const knot = bowTie(0.985, -0.137, 1.9, true);
      return [{ m: bib }, { m: lap, drape: { closed: false, margin: 0.024 }, hem: { len: 0.4, lines: [0.018, 0.023, 9, 9], color: '#ffffff' } }, { m: join(belt, straps), dark: 0.88 }, { m: knot, dark: 0.94 }];
    },
    ankle: () => [{ m: legShell(0.165, 0.0, 0.003) }],
    knee: () => [{ m: legShell(0.5, 0.0, 0.0022) }, { m: legBand(0.5, 0.0045), dark: 0.9 }],
    thigh: () => [{ m: legShell(0.665, 0.0, 0.0022) }, { m: legBand(0.665, 0.0045), dark: 0.9 }],
    tights: () => [{ seam: true, m: legShell(0.99, 0.0, 0.002) }],
    sneaker: () => [{ m: smoothNormals(src('shoes')), base: 'shoes' }],
    boots: () => [{ m: smoothNormals(src('shoes')), base: 'shoes' }, { m: legShell(0.4, 0.05, 0.008, (y) => mix(0.046, 0.056, ramp(0.1, 0.36, y))) }, { m: legBand(0.4, 0.012, 0.02), dark: 0.8 }],
    bootsIn: () => [{ m: smoothNormals(src('shoes')), base: 'shoes' }], // 穿长裤时靴筒在裤腿里，画出来会从膝盖戳出来
    barefoot: () => [],
    choker: () => [{ m: loft(2, 48, (r, a) => [Math.sin(a) * 0.0405, 1.349 - r * 0.012, -0.012 + Math.cos(a) * 0.0425], () => [[B('neck'), 1]], [3, 0.2]) }, { m: fromGeometry(new THREE.SphereGeometry(0.0085, 16, 12), at(0, 1.332, 0.032), [[B('neck'), 1]]), color: '#f4c542' }],
    scarf: () => [
      { m: fromGeometry(new THREE.TorusGeometry(0.066, 0.025, 14, 48), at(0, 1.327, -0.012, Math.PI / 2 + 0.12, 0, 0, 1, 1.02, 1.05), [[B('neck'), 0.5], [B('upperChest'), 0.5]]) },
      { m: fromGeometry(new THREE.BoxGeometry(0.052, 0.2, 0.012, 2, 8, 1), at(0.034, 1.215, 0.142, -0.05, 0.1, 0.05), up()) },
      { m: join(...[0, 1, 2, 3, 4].map((i) => fromGeometry(new THREE.BoxGeometry(0.006, 0.02, 0.006), at(0.02 + i * 0.0105 + 0.002, 1.106, 0.147, 0, 0, 0.05), up()))), dark: 0.85 },
    ],
    backpack: () => {
      const box = (x, y, z, w, h, d, r) => { const s = new THREE.Shape(), a = w / 2 - r, b = h / 2 - r; s.absarc(a, b, r, 0, Math.PI / 2); s.absarc(-a, b, r, Math.PI / 2, Math.PI); s.absarc(-a, -b, r, Math.PI, Math.PI * 1.5); s.absarc(a, -b, r, Math.PI * 1.5, Math.PI * 2); return fromGeometry(new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.008, bevelSegments: 3, curveSegments: 8 }), at(x, y, z - d), up()); };
      const T = subdivide(push(tee(), 0.02)), straps = clip(T, (p) => (p.y > 1.08 && (p.z > -0.075) ? 0.013 - Math.abs(Math.abs(p.x) - 0.088) : -1));
      return [{ m: box(0, 1.165, -0.112, 0.2, 0.25, 0.075, 0.045) }, { m: box(0, 1.115, -0.198, 0.15, 0.11, 0.02, 0.025), dark: 0.85 }, { m: straps, dark: 0.7 }];
    },
  };
  function safety() { return once('safety', () => legShell(0.93, 0.76, 0.003)); }
  function legBand(y, gap, h = 0.018) { return legShell(y + 0.002, y - h, gap); }
  function bowTie(y, z, k, back = false) {
    const wing = new THREE.Shape(); wing.moveTo(0, 0); wing.bezierCurveTo(0.018, 0.022, 0.042, 0.026, 0.042, 0.012); wing.lineTo(0.042, -0.012); wing.bezierCurveTo(0.042, -0.026, 0.018, -0.022, 0, 0);
    const tail = new THREE.Shape(); tail.moveTo(-0.004, 0); tail.lineTo(0.004, 0); tail.lineTo(0.026, -0.06); tail.lineTo(0.012, -0.066); tail.lineTo(-0.004, 0);
    const geo = (s) => new THREE.ExtrudeGeometry(s, { depth: 0.004, bevelEnabled: true, bevelSize: 0.0015, bevelThickness: 0.002, bevelSegments: 2, curveSegments: 10 });
    const w = back ? [[B('hips'), 0.5], [B('spine'), 0.5]] : up(), base = at(0, y, z, back ? 0 : -0.06, back ? Math.PI : 0, 0, k);
    const p = (g, m) => fromGeometry(g, base.clone().multiply(m), w);
    return join(p(geo(wing), at(0, 0, 0)), p(geo(wing), at(0, 0, 0.004, 0, Math.PI)), p(geo(tail), at(0, 0, -0.003)), p(geo(tail), at(0, 0, 0.001, 0, Math.PI)), p(new THREE.SphereGeometry(0.0075, 14, 10), at(0, 0, 0.004)));
  }

  /** 这身搭配要画哪些网格。返回 [{ m, slot 取哪组颜色, pattern 花纹组, base 用哪张原贴图, dark, color, fallback }]，以及原来的哪些要藏起来 */
  return {
    outfit(look) {
      const P = look.picks, out = [], skirted = ['skirt', 'midi', 'dress'].includes(P.bottom);
      const put = (id, slot, extra = {}, alter = null) => { for (const [i, g] of once(`${id}|${alter ? alter.name : ''}`, () => parts[id]().map((x) => ({ ...x, m: alter ? Object.assign(alter(x.m), { grid: x.m.grid }) : x.m }))).entries()) if (!g.plain || P.print === 'none') out.push({ slot, id: `${id}${i}`, ...extra, ...g }); };
      // 裙子配薄上衣时把下摆塞进裙腰；毛衣、卫衣放在外面
      const tucked = skirted && ['tee', 'tank', 'long', 'sailor'].includes(P.top);
      const fit = tucked ? tuck : skirted ? loosen : null;
      put(P.top, 'top', { pattern: 'top' }, P.outer === 'jacket' ? lining(fit) : fit);
      put(P.bottom, 'bottom', { pattern: 'bottom' });
      if (P.socks !== 'none') put(P.socks, 'socks');
      put(P.shoes === 'boots' && ['pants', 'wide'].includes(P.bottom) ? 'bootsIn' : P.shoes, 'shoes');
      if (P.outer !== 'none') put(P.outer, 'outer', {}, !skirted ? null : P.outer === 'jacket' ? loosen : P.outer === 'apron' ? widen : null);
      for (const a of ['choker', 'scarf', 'backpack']) if (look.acc.includes(a)) put(a, 'acc');
      return out;
    },
  };
}

// ---- 布料贴图 ----
/** 在画布上铺花纹；tile = 一格多少像素 */
export function drawPattern(x, w, h, kind, color, tile) {
  if (!kind || kind === 'none') return;
  x.fillStyle = color; x.strokeStyle = color;
  if (kind === 'stripe') { for (let y = 0; y < h; y += tile / 2) x.fillRect(0, y, w, tile / 5); return; }
  if (kind === 'plaid') {
    x.globalAlpha = 0.38; for (let y = 0; y < h; y += tile) x.fillRect(0, y, w, tile * 0.42); for (let a = 0; a < w; a += tile) x.fillRect(a, 0, tile * 0.42, h);
    x.globalAlpha = 0.8; for (let y = tile * 0.69; y < h; y += tile) x.fillRect(0, y, w, tile * 0.045); for (let a = tile * 0.69; a < w; a += tile) x.fillRect(a, 0, tile * 0.045, h);
    x.globalAlpha = 1; return;
  }
  const s = tile / 2;
  for (let r = 0, y = s / 2; y < h; y += s, r++) for (let a = r % 2 ? s : s / 2 - s / 2; a <= w; a += s * 2) {
    if (kind === 'dot') { x.beginPath(); x.arc(a + s / 2, y, s * 0.24, 0, 7); x.fill(); } else drawIcon(x, kind, a + s / 2, y, s * 0.62);
  }
}
export function drawIcon(x, kind, cx, cy, size, text = '') {
  x.save(); x.translate(cx, cy); x.scale(size / 2, size / 2); x.beginPath();
  if (kind === 'heart') { x.moveTo(0, 0.85); x.bezierCurveTo(-1.5, -0.15, -0.85, -1.15, 0, -0.45); x.bezierCurveTo(0.85, -1.15, 1.5, -0.15, 0, 0.85); x.fill(); }
  if (kind === 'star') { for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.45 : 1; x.lineTo(Math.cos(a) * r, Math.sin(a) * r); } x.fill(); }
  if (kind === 'bolt') { for (const [a, b] of [[0.25, -1], [-0.6, 0.15], [-0.05, 0.15], [-0.25, 1], [0.6, -0.2], [0.05, -0.2]]) x.lineTo(a, b); x.fill(); }
  if (kind === 'cat') {
    for (const [a, b] of [[-0.85, -0.95], [-0.3, -0.6], [0.3, -0.6], [0.85, -0.95], [0.95, 0.1]]) x.lineTo(a, b); x.bezierCurveTo(0.9, 1.05, -0.9, 1.05, -0.95, 0.1); x.fill();
    x.globalCompositeOperation = 'destination-out'; x.beginPath(); x.arc(-0.42, 0.05, 0.13, 0, 7); x.fill(); x.beginPath(); x.arc(0.42, 0.05, 0.13, 0, 7); x.fill();
    x.lineWidth = 0.09; x.lineCap = 'round'; x.beginPath(); x.moveTo(-0.22, 0.38); x.quadraticCurveTo(-0.1, 0.52, 0, 0.36); x.quadraticCurveTo(0.1, 0.52, 0.22, 0.38); x.stroke();
  }
  if (kind === 'text' && text) { x.font = '800 1px ui-rounded, "SF Pro Rounded", "PingFang SC", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; const k = Math.min(1.1, 2.6 / Math.max(0.1, x.measureText(text).width)); x.scale(k, k); x.fillText(text, 0, 0); }
  x.restore();
}
