// 捏脸的数据和纯计算：有哪些可调项、取值范围、脸和头发怎么变形、体型比例。不依赖 three，可单测。
// 数值针对 Pixiv 女孩（models/vrm/Pixiv.vrm）的五官位置，单位是米；滑杆一律 -1..1，0 = 原样。
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** a→b 从 0 平滑到 1；a > b 时反向 */
const ramp = (a, b, t) => { const k = clamp((t - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

export const SLIDERS = [
  { id: 'eyeSize', group: 'face', part: '眼睛', label: '大小', lo: '小', hi: '大' },
  { id: 'eyeOpen', group: 'face', part: '眼睛', label: '形状', lo: '细长', hi: '圆' },
  { id: 'eyeGap', group: 'face', part: '眼睛', label: '间距', lo: '近', hi: '远' },
  { id: 'eyeY', group: 'face', part: '眼睛', label: '位置', lo: '低', hi: '高' },
  { id: 'eyeTilt', group: 'face', part: '眼睛', label: '眼角', lo: '下垂', hi: '上挑' },
  { id: 'iris', group: 'face', part: '眼睛', label: '瞳孔', lo: '小', hi: '大' },
  { id: 'browY', group: 'face', part: '眉毛', label: '位置', lo: '低', hi: '高' },
  { id: 'browTilt', group: 'face', part: '眉毛', label: '眉形', lo: '委屈', hi: '英气' },
  { id: 'faceWidth', group: 'face', part: '脸型', label: '脸宽', lo: '窄', hi: '宽' },
  { id: 'cheek', group: 'face', part: '脸型', label: '脸颊', lo: '瘦', hi: '肉嘟嘟' },
  { id: 'chinLen', group: 'face', part: '脸型', label: '下巴长短', lo: '短', hi: '长' },
  { id: 'chinSharp', group: 'face', part: '脸型', label: '下巴形状', lo: '圆', hi: '尖' },
  { id: 'nose', group: 'face', part: '鼻子和嘴', label: '鼻梁', lo: '平', hi: '挺' },
  { id: 'mouthSize', group: 'face', part: '鼻子和嘴', label: '嘴巴大小', lo: '小', hi: '大' },
  { id: 'mouthY', group: 'face', part: '鼻子和嘴', label: '嘴巴位置', lo: '低', hi: '高' },
  { id: 'head', group: 'body', part: '比例', label: '头的大小', lo: '小', hi: '大头' },
  { id: 'build', group: 'body', part: '比例', label: '胖瘦', lo: '瘦', hi: '胖' },
  { id: 'shoulder', group: 'body', part: '比例', label: '肩宽', lo: '窄', hi: '宽' },
  { id: 'leg', group: 'body', part: '手脚', label: '腿长', lo: '短', hi: '长' },
  { id: 'arm', group: 'body', part: '手脚', label: '手臂长', lo: '短', hi: '长' },
  { id: 'hand', group: 'body', part: '手脚', label: '手的大小', lo: '小', hi: '大' },
  { id: 'hairLen', group: 'body', part: '头发', label: '长度', lo: '齐肩', hi: '更长' },
];
export const COLORS = [
  { id: 'hair', label: '头发', swatches: ['#2b2430', '#8a5a3c', '#e8c37a', '#f2a7b8', '#8fb8e8', '#9b86d9', '#e2e4ea', '#c8452f'] },
  { id: 'eye', label: '眼睛', swatches: ['#b0692e', '#3f86d6', '#3f9e63', '#8a5bd0', '#d94f6b', '#e0a52c', '#5fc4c9', '#6b6f7d'] },
  { id: 'skin', label: '皮肤', swatches: ['#fbe6d8', '#f5d3ba', '#eec3a0', '#d9a27a', '#b07850', '#7d5138'] },
  { id: 'top', label: '上衣', swatches: ['#ffffff', '#2c2f3a', '#f2b8c6', '#a8d8c0', '#f4d35e', '#7aa5e0', '#e5674e', '#b9a4e3'] },
  { id: 'bottom', label: '裤子', swatches: ['#2b2b30', '#4a6da7', '#c9b28f', '#f0f0f2', '#7b4a5b', '#5d7a4f', '#e08aa0', '#8a8f9c'] },
  { id: 'shoes', label: '鞋子', swatches: ['#2b2b30', '#f0f0f2', '#d9483b', '#3f78c9', '#f0b93a', '#8a5a3c', '#7fc6a4', '#e58fb0'] },
  { id: 'acc', label: '配饰', swatches: ['#f2728c', '#2b2b30', '#f4c542', '#ffffff', '#6aa9e9', '#a07be0', '#e5674e', '#6cc49a'] },
];
export const ACCESSORIES = [
  { id: 'catEars', label: '猫耳' }, { id: 'bunnyEars', label: '兔耳' }, { id: 'horns', label: '小恶魔角' }, { id: 'halo', label: '光环' },
  { id: 'glasses', label: '圆眼镜' }, { id: 'bow', label: '蝴蝶结' }, { id: 'tail', label: '猫尾巴' },
];
const HEX = /^#[0-9a-f]{6}$/i;

export function defaultLook() {
  return { v: 1, sliders: Object.fromEntries(SLIDERS.map((s) => [s.id, 0])), colors: {}, acc: [] };
}
/** 外面来的数据（存档、分享码、别人发的）一律过一遍：只留认识的项，数值夹进范围。 */
export function sanitizeLook(raw) {
  const out = defaultLook(), r = raw && typeof raw === 'object' ? raw : {};
  for (const s of SLIDERS) { const v = r.sliders && r.sliders[s.id]; if (Number.isFinite(v)) out.sliders[s.id] = Math.round(clamp(v, -1, 1) * 100) / 100; }
  for (const c of COLORS) { const v = r.colors && r.colors[c.id]; if (typeof v === 'string' && HEX.test(v)) out.colors[c.id] = v.toLowerCase(); }
  if (Array.isArray(r.acc)) out.acc = ACCESSORIES.map((a) => a.id).filter((id) => r.acc.includes(id));
  return out;
}
export function randomLook(rnd = Math.random) {
  const look = defaultLook(), pick = (a) => a[Math.floor(rnd() * a.length)];
  // 两次取平均：多数落在中间，偶尔出极端，比均匀随机好看
  for (const s of SLIDERS) look.sliders[s.id] = (rnd() + rnd() - 1) * 0.9;
  look.sliders.hairLen = rnd() * 2 - 1;
  for (const c of COLORS) look.colors[c.id] = pick(c.swatches);
  look.colors.skin = pick(COLORS.find((c) => c.id === 'skin').swatches.slice(0, 4));
  // 头顶只戴一样，免得叠在一起
  const top = pick([null, 'catEars', 'bunnyEars', 'horns', 'halo', 'bow']);
  look.acc = [top, rnd() < 0.35 && 'glasses', top === 'catEars' && rnd() < 0.7 && 'tail'].filter(Boolean);
  return sanitizeLook(look);
}
const PREFIX = 'PET1.';
export const encodeLook = (look) => PREFIX + btoa(JSON.stringify(sanitizeLook(look)));
export function decodeLook(code) {
  const s = String(code).trim();
  if (!s.startsWith(PREFIX)) throw new Error('不是捏脸分享码');
  try { return sanitizeLook(JSON.parse(atob(s.slice(PREFIX.length)))); } catch { throw new Error('分享码不完整'); }
}

// ---- 脸部变形 ----
const EYE = { x: 0.0445, y: 1.445, rx: 0.027, ry: 0.024 };
const MOUTH = { y: 1.389, rx: 0.025, ry: 0.015 };
/** 椭圆内是 1，到 far 倍半径降到 0 */
const blob = (dx, dy, far = 2) => 1 - ramp(1, far, Math.hypot(dx, dy));

/** 脸上一点 → 变形后的位置，写进 out。part：'iris' | 'brow' | 其他。左右对称。 */
export function warpFace(x, y, z, s, part, out) {
  const side = x < 0 ? -1 : 1;
  let u = Math.abs(x), v = y, w = z;
  const front = ramp(0, 0.03, z);
  if (part === 'iris') { const k = 1 + 0.25 * s.iris; u = 0.0415 + (u - 0.0415) * k; v = 1.443 + (v - 1.443) * k; }
  if (part === 'brow') {
    const a = -0.32 * s.browTilt, du = u - 0.045, dv = v - 1.48;
    v = 1.48 + dv - du * a + 0.008 * s.browY; w += 0.0008 * Math.abs(s.browY);
  }
  { // 眼睛：缩放、旋转、平移，眼眶外渐渐不动
    const du = u - EYE.x, dv = v - EYE.y;
    const k = blob(du / EYE.rx, dv / EYE.ry, 2.5) * front;
    if (k > 0) {
      const sx = 1 + 0.18 * s.eyeSize, sy = sx * (1 + 0.11 * s.eyeOpen), a = 0.17 * s.eyeTilt;
      const c = Math.cos(a), n = Math.sin(a);
      const ru = du * sx * c - dv * sy * n, rv = du * sx * n + dv * sy * c;
      let mu = (ru - du + 0.006 * s.eyeGap) * k;
      const lim = 0.4 * u; // 往中线靠时离得越近越动不了，两只眼不会撞上，鼻梁也不会翻折
      if (mu < 0) mu = lim > 0 ? -lim * (1 - Math.exp(mu / lim)) : 0; else mu *= ramp(0, 0.02, u);
      u += mu; v += (rv - dv + 0.005 * s.eyeY) * k * (0.45 + 0.55 * ramp(0, 0.02, Math.abs(x)));
    }
  }
  { // 嘴
    const dv = v - MOUTH.y, k = blob(u / MOUTH.rx, dv / MOUTH.ry) * front;
    u += u * 0.28 * s.mouthSize * k; v += (dv * 0.2 * s.mouthSize + 0.004 * s.mouthY) * k;
  }
  w += 0.007 * s.nose * (1 - ramp(0, 1, Math.hypot(u / 0.014, (v - 1.41) / 0.02))) * front;
  u += (s.cheek > 0 ? 0.007 : 0.004) * s.cheek * blob((u - 0.072) / 0.024, (v - 1.402) / 0.02, 2.4) * ramp(0, 0.03, u);
  u *= 1 - (s.chinSharp > 0 ? 0.22 : 0.13) * s.chinSharp * ramp(1.43, 1.37, v);
  v -= 0.011 * s.chinLen * ramp(1.405, 1.36, v);
  u *= 1 + 0.07 * s.faceWidth * ramp(1.52, 1.43, v);
  out[0] = u * side; out[1] = v; out[2] = w;
  return out;
}

/** 头发长度：下巴附近以下的部分按比例伸缩 */
export function warpHairY(y, s) {
  const top = 1.44, k = s.hairLen < 0 ? 1 + 0.68 * s.hairLen : 1 + 0.15 * s.hairLen;
  return y >= top ? y : top - (top - y) * k;
}

/** 各段身体在 T 字姿势下三个方向的缩放 [左右, 上下, 前后] */
export function bodyScales(s) {
  const b = 1 + (s.build > 0 ? 0.32 : 0.16) * s.build, at = 1 + 0.9 * (b - 1), n = 1 + 0.35 * (b - 1), f = 1 + 0.3 * (b - 1);
  const h = 1 + (s.head > 0 ? 0.45 : 0.12) * s.head, hd = 1 + 0.3 * s.hand;
  const leg = 1 + (s.leg > 0 ? 0.2 : 0.4) * s.leg, arm = 1 + (s.arm > 0 ? 0.15 : 0.3) * s.arm;
  const torso = [b, 1, b];
  return {
    hips: torso, spine: torso, chest: torso, upperChest: torso, neck: [n, 1, n], head: [h, h, h],
    shoulder: [b * (1 + 0.25 * s.shoulder), 1, b], upperArm: [arm, at, at], lowerArm: [arm, at, at], hand: [hd, hd, hd],
    upperLeg: [at, leg, at], lowerLeg: [at, leg, at], foot: [f, f, f],
  };
}
