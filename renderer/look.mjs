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
  { id: 'hairLen', group: 'hair', part: '发型', label: '长度', lo: '齐肩', hi: '更长' },
  { id: 'blush', group: 'face', part: '妆容', label: '腮红', lo: '无', hi: '浓', min: 0 },
];
const FABRIC = ['#ffffff', '#2c2f3a', '#f2b8c6', '#a8d8c0', '#f4d35e', '#7aa5e0', '#e5674e', '#b9a4e3', '#8a5a3c', '#2f4a7a'];
export const COLORS = [
  { id: 'hair', label: '头发颜色', swatches: ['#2b2430', '#8a5a3c', '#e8c37a', '#f2a7b8', '#8fb8e8', '#9b86d9', '#e2e4ea', '#c8452f'] },
  { id: 'hairTip', label: '发尾渐变', none: '不渐变', swatches: ['#f2a7b8', '#8fb8e8', '#9b86d9', '#7fd1b9', '#f4d35e', '#e5674e', '#ffffff', '#2b2430'] },
  { id: 'eye', label: '眼睛颜色', swatches: ['#b0692e', '#3f86d6', '#3f9e63', '#8a5bd0', '#d94f6b', '#e0a52c', '#5fc4c9', '#6b6f7d'] },
  { id: 'eye2', label: '另一只眼睛', none: '一样', swatches: ['#b0692e', '#3f86d6', '#3f9e63', '#8a5bd0', '#d94f6b', '#e0a52c', '#5fc4c9', '#6b6f7d'] },
  { id: 'skin', label: '皮肤', swatches: ['#fbe6d8', '#f5d3ba', '#eec3a0', '#d9a27a', '#b07850', '#7d5138'] },
  { id: 'lip', label: '口红', none: '不涂', swatches: ['#e8808a', '#d8435a', '#b3203c', '#f0906a', '#a85a74', '#7a2a3a'] },
  { id: 'top', label: '上衣颜色', swatches: FABRIC },
  { id: 'bottom', label: '下装颜色', swatches: FABRIC },
  { id: 'outer', label: '外套颜色', swatches: FABRIC },
  { id: 'socks', label: '袜子颜色', swatches: FABRIC },
  { id: 'shoes', label: '鞋子颜色', swatches: ['#2b2b30', '#f0f0f2', '#d9483b', '#3f78c9', '#f0b93a', '#8a5a3c', '#7fc6a4', '#e58fb0'] },
  { id: 'pattern', label: '花纹颜色', swatches: ['#ffffff', '#2c2f3a', '#e5674e', '#f4d35e', '#3f78c9', '#f2728c', '#4f9a78', '#a07be0'] },
  { id: 'acc', label: '配饰颜色', swatches: ['#f2728c', '#2b2b30', '#f4c542', '#ffffff', '#6aa9e9', '#a07be0', '#e5674e', '#6cc49a'] },
];
const PATTERNS = [['none', '纯色'], ['stripe', '条纹'], ['dot', '波点'], ['plaid', '格子'], ['heart', '爱心'], ['star', '星星']];
/** 每组选一个，第一个是默认 */
export const PICKS = [
  { id: 'finish', group: 'style', label: '画风', options: [['toon', '平涂'], ['soft', '插画']] },
  { id: 'ratio', group: 'style', label: '头身比', options: [['real', '原样'], ['anime', '动漫'], ['chibi', 'Q 版']] },
  { id: 'pose', group: 'style', label: '姿势', options: [['auto', '自动'], ['stand', '站好'], ['peace', '比耶'], ['hip', '叉腰'], ['hair', '撩发'], ['shy', '害羞'], ['lean', '探身'], ['cat', '猫爪'], ['heart', '期待'], ['pray', '合十'], ['tease', '坏笑'], ['pocket', '插兜']] },
  { id: 'hairStyle', group: 'hair', label: '发型', options: [['long', '披发'], ['twin', '双马尾'], ['pony', '单马尾'], ['bun', '丸子头']] },
  { id: 'top', group: 'wear', label: '上衣', options: [['tee', 'T 恤'], ['tank', '背心'], ['long', '长袖'], ['turtle', '高领毛衣'], ['hoodie', '卫衣'], ['sailor', '水手服']] },
  { id: 'print', group: 'wear', label: '胸前图案', options: [['none', '无'], ['heart', '爱心'], ['star', '星星'], ['cat', '猫脸'], ['bolt', '闪电'], ['text', '写字']] },
  { id: 'topPattern', group: 'wear', label: '上衣花纹', options: PATTERNS },
  { id: 'bottom', group: 'wear', label: '下装', options: [['shorts', '短裤'], ['pants', '长裤'], ['wide', '阔腿裤'], ['skirt', '百褶裙'], ['midi', '长裙'], ['dress', '连衣裙']] },
  { id: 'bottomPattern', group: 'wear', label: '下装花纹', options: PATTERNS },
  { id: 'outer', group: 'wear', label: '外套', options: [['none', '不穿'], ['jacket', '开襟外套'], ['cape', '小披肩'], ['apron', '围裙']] },
  { id: 'socks', group: 'wear', label: '袜子', options: [['none', '不穿'], ['ankle', '短袜'], ['knee', '及膝袜'], ['thigh', '过膝袜'], ['tights', '连裤袜']] },
  { id: 'shoes', group: 'wear', label: '鞋子', options: [['sneaker', '运动鞋'], ['boots', '长靴'], ['barefoot', '光脚']] },
];
export const ACCESSORIES = [
  { id: 'ahoge', part: 'hair', label: '呆毛' },
  { id: 'freckles', part: 'makeup', label: '雀斑' }, { id: 'mole', part: 'makeup', label: '泪痣' }, { id: 'whiskers', part: 'makeup', label: '猫胡须' }, { id: 'sticker', part: 'makeup', label: '脸贴星星' },
  { id: 'catEars', part: '头上', label: '猫耳' }, { id: 'bunnyEars', part: '头上', label: '兔耳' }, { id: 'horns', part: '头上', label: '小恶魔角' }, { id: 'halo', part: '头上', label: '光环' },
  { id: 'beret', part: '头上', label: '贝雷帽' }, { id: 'witch', part: '头上', label: '魔女帽' }, { id: 'crown', part: '头上', label: '皇冠' }, { id: 'headphones', part: '头上', label: '耳机' },
  { id: 'bow', part: '头上', label: '蝴蝶结' }, { id: 'flower', part: '头上', label: '小花' },
  { id: 'glasses', part: '脸上和脖子', label: '圆眼镜' }, { id: 'choker', part: '脸上和脖子', label: '项圈' }, { id: 'scarf', part: '脸上和脖子', label: '围巾' },
  { id: 'wings', part: '身上', label: '翅膀' }, { id: 'backpack', part: '身上', label: '双肩包' }, { id: 'tail', part: '身上', label: '猫尾巴' },
];
/** 头顶大件一次只能戴一样，戴新的就换下旧的 */
export const HATS = ['catEars', 'bunnyEars', 'horns', 'halo', 'beret', 'witch', 'crown'];
export function toggleAcc(list, id) {
  if (list.includes(id)) return list.filter((x) => x !== id);
  const drop = HATS.includes(id) ? HATS : id === 'wings' ? ['backpack'] : id === 'backpack' ? ['wings'] : [];
  return [...list.filter((x) => !drop.includes(x)), id];
}
/** 印在衣服上的字：去掉换行和控制字符，最多 8 个 */
export const cleanText = (v) => (typeof v === 'string' ? [...v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]/g, '')].slice(0, 8).join('') : '');
const HEX = /^#[0-9a-f]{6}$/i;

export function defaultLook() {
  return { v: 1, sliders: Object.fromEntries(SLIDERS.map((s) => [s.id, 0])), colors: {}, picks: Object.fromEntries(PICKS.map((p) => [p.id, p.options[0][0]])), text: 'HELLO', acc: [] };
}
/** 新角色从这里开始：插画画风、动漫头身、元气学园那身。defaultLook 保持模型原来的样子，旧存档和旧分享码里没写的项按它补，打开不会变样 */
export function freshLook() { const l = sanitizeLook(STYLES.find((s) => s.id === 'school').look); Object.assign(l.picks, { finish: 'soft', ratio: 'anime' }); return l; }
/** 外面来的数据（存档、分享码、别人发的）一律过一遍：只留认识的项，数值夹进范围。 */
export function sanitizeLook(raw) {
  const out = defaultLook(), r = raw && typeof raw === 'object' ? raw : {};
  for (const s of SLIDERS) { const v = r.sliders && r.sliders[s.id]; if (Number.isFinite(v)) out.sliders[s.id] = Math.round(clamp(v, s.min ?? -1, 1) * 100) / 100; }
  for (const c of COLORS) { const v = r.colors && r.colors[c.id]; if (typeof v === 'string' && HEX.test(v)) out.colors[c.id] = v.toLowerCase(); }
  for (const p of PICKS) { const v = r.picks && r.picks[p.id]; if (p.options.some((o) => o[0] === v)) out.picks[p.id] = v; }
  if (typeof r.text === 'string') out.text = cleanText(r.text);
  if (Array.isArray(r.acc)) out.acc = ACCESSORIES.map((a) => a.id).filter((id) => r.acc.includes(id));
  return out;
}
// 随机时整套取色，比每件各挑各的好看：[头发, 上衣, 下装, 外套, 袜子, 鞋, 花纹, 配饰]
const SCHEMES = [
  ['#2b2430', '#ffffff', '#2f4a7a', '#f4d35e', '#ffffff', '#8a5a3c', '#e5674e', '#e5674e'],
  ['#8a5a3c', '#f4d35e', '#2c2f3a', '#a8d8c0', '#ffffff', '#f0f0f2', '#ffffff', '#f4c542'],
  ['#f2a7b8', '#ffffff', '#b9a4e3', '#f2b8c6', '#ffffff', '#e58fb0', '#f2728c', '#f2728c'],
  ['#8fb8e8', '#2f4a7a', '#ffffff', '#7aa5e0', '#2f4a7a', '#2b2b30', '#ffffff', '#6aa9e9'],
  ['#9b86d9', '#2c2f3a', '#b9a4e3', '#2c2f3a', '#2c2f3a', '#2b2b30', '#a07be0', '#a07be0'],
  ['#e8c37a', '#a8d8c0', '#8a5a3c', '#ffffff', '#ffffff', '#8a5a3c', '#ffffff', '#6cc49a'],
  ['#c8452f', '#2c2f3a', '#e5674e', '#8a5a3c', '#2c2f3a', '#2b2b30', '#f4d35e', '#f4c542'],
  ['#e2e4ea', '#7aa5e0', '#2f4a7a', '#ffffff', '#ffffff', '#3f78c9', '#ffffff', '#6aa9e9'],
];
/** only：只随机某一页（face / hair / body / wear / acc），其余沿用 base */
export function randomLook(rnd = Math.random, only = null, base = null) {
  const look = defaultLook(), pick = (a) => a[Math.floor(rnd() * a.length)], maybe = (p, v, no) => (rnd() < p ? v() : no);
  // 两次取平均：多数落在中间，偶尔出极端，比均匀随机好看
  for (const s of SLIDERS) look.sliders[s.id] = (rnd() + rnd() - 1) * 0.9;
  look.sliders.hairLen = rnd() * 2 - 1; look.sliders.blush = maybe(0.5, rnd, 0);
  const [hair, top, bottom, outer, socks, shoes, pattern, acc] = pick(SCHEMES);
  Object.assign(look.colors, { hair, top, bottom, outer, socks, shoes, pattern, acc });
  look.colors.eye = pick(COLORS.find((c) => c.id === 'eye').swatches);
  look.colors.skin = pick(COLORS.find((c) => c.id === 'skin').swatches.slice(0, 4));
  if (rnd() < 0.25) look.colors.hairTip = pick(COLORS.find((c) => c.id === 'hairTip').swatches);
  if (rnd() < 0.12) look.colors.eye2 = pick(COLORS.find((c) => c.id === 'eye').swatches);
  if (rnd() < 0.3) look.colors.lip = pick(COLORS.find((c) => c.id === 'lip').swatches.slice(0, 4));
  for (const p of PICKS) look.picks[p.id] = pick(p.options)[0];
  Object.assign(look.picks, { finish: 'soft', ratio: 'anime', pose: 'auto' });
  // 上下装最多一件带花纹；图案和花纹不同时出现；围裙、赤脚少一点
  look.picks.topPattern = maybe(0.25, () => pick(PATTERNS)[0], 'none');
  look.picks.bottomPattern = look.picks.topPattern === 'none' ? maybe(0.35, () => pick(PATTERNS)[0], 'none') : 'none';
  look.picks.print = look.picks.topPattern === 'none' && look.picks.top !== 'sailor' ? maybe(0.4, () => pick(['heart', 'star', 'cat', 'bolt']), 'none') : 'none';
  look.picks.outer = maybe(0.3, () => pick(['jacket', 'jacket', 'cape', 'apron']), 'none');
  if (look.picks.shoes === 'barefoot' && rnd() < 0.8) look.picks.shoes = 'sneaker';
  const add = (p, ids) => maybe(p, () => { look.acc = toggleAcc(look.acc, pick(ids)); });
  add(0.55, HATS); add(0.3, ['glasses', 'choker', 'scarf']); add(0.2, ['bow', 'flower']); add(0.2, ['wings', 'backpack']); add(0.15, ['freckles', 'mole', 'whiskers', 'sticker']); add(0.2, ['ahoge']);
  if (look.acc.includes('catEars') && rnd() < 0.7) look.acc.push('tail');
  if (!only) return sanitizeLook(look);
  const out = sanitizeLook(base), hairAcc = (id) => ACCESSORIES.find((a) => a.id === id).part === 'hair', make = (id) => ACCESSORIES.find((a) => a.id === id).part === 'makeup';
  const COLOR_OF = { face: ['eye', 'eye2', 'skin', 'lip'], hair: ['hair', 'hairTip'], body: [], wear: ['top', 'bottom', 'outer', 'socks', 'shoes', 'pattern'], acc: ['acc'] };
  for (const s of SLIDERS) if (s.group === only) out.sliders[s.id] = look.sliders[s.id];
  for (const p of PICKS) if (p.group === only) out.picks[p.id] = look.picks[p.id];
  for (const c of COLOR_OF[only] || []) if (look.colors[c]) out.colors[c] = look.colors[c]; else delete out.colors[c];
  const mine = only === 'hair' ? hairAcc : only === 'face' ? make : only === 'acc' ? (id) => !hairAcc(id) && !make(id) : () => false;
  out.acc = [...out.acc.filter((id) => !mine(id)), ...look.acc.filter(mine)];
  return sanitizeLook(out);
}
/** 一键风格：只写和默认不同的部分 */
const style = (id, label, sliders, colors, picks, acc) => ({ id, label, look: { sliders, colors, picks, acc } });
export const STYLES = [
  style('school', '元气学园', { eyeSize: 0.4, hairLen: 0.1, blush: 0.3 }, { hair: '#8a5a3c', top: '#ffffff', bottom: '#2f4a7a', pattern: '#2f4a7a', socks: '#2c2f3a', shoes: '#8a5a3c', acc: '#e5674e' }, { top: 'sailor', bottom: 'skirt', socks: 'knee' }, ['bow']),
  style('neko', '猫猫', { eyeSize: 0.7, eyeTilt: 0.5, iris: 0.4, head: 0.35, hairLen: -0.6, blush: 0.5 }, { hair: '#2b2430', eye: '#e0a52c', top: '#f4d35e', bottom: '#2c2f3a', socks: '#2c2f3a', acc: '#e5674e' }, { top: 'hoodie', print: 'cat', socks: 'thigh' }, ['catEars', 'tail', 'choker', 'whiskers']),
  style('witch', '小魔女', { eyeSize: 0.3, eyeTilt: 0.4, chinSharp: 0.3, hairLen: 0.8 }, { hair: '#9b86d9', hairTip: '#f2a7b8', eye: '#8a5bd0', top: '#2c2f3a', bottom: '#2c2f3a', outer: '#5b4a8a', socks: '#5b4a8a', shoes: '#2b2b30', acc: '#5b4a8a' }, { top: 'long', bottom: 'dress', outer: 'cape', socks: 'tights', shoes: 'boots' }, ['witch', 'mole']),
  style('angel', '天使', { eyeSize: 0.5, eyeTilt: -0.4, hairLen: 1, blush: 0.4 }, { hair: '#e8c37a', eye: '#3f86d6', top: '#ffffff', bottom: '#ffffff', acc: '#ecc870' }, { top: 'tank', bottom: 'dress', shoes: 'barefoot' }, ['halo', 'wings']),
  style('street', '街头', { browTilt: 0.5, eyeOpen: -0.4, leg: 0.4 }, { hair: '#e2e4ea', hairTip: '#8fb8e8', eye: '#5fc4c9', top: '#2c2f3a', bottom: '#8a8f7a', pattern: '#ffffff', shoes: '#f0f0f2', acc: '#2b2b30' }, { top: 'hoodie', print: 'bolt', bottom: 'wide' }, ['headphones', 'choker']),
  style('winter', '冬日', { cheek: 0.6, head: 0.2, blush: 0.7 }, { hair: '#c8452f', eye: '#3f9e63', top: '#f3e9dc', bottom: '#8a5a3c', outer: '#c98a5a', pattern: '#ffffff', socks: '#2c2f3a', shoes: '#8a5a3c', acc: '#c8452f' }, { hairStyle: 'twin', top: 'turtle', bottom: 'skirt', bottomPattern: 'plaid', outer: 'jacket', socks: 'tights', shoes: 'boots' }, ['beret', 'scarf', 'freckles']),
  style('cafe', '咖啡店', { eyeSize: 0.3, hairLen: -0.3, blush: 0.3 }, { hair: '#8a5a3c', eye: '#3f9e63', top: '#ffffff', bottom: '#2c2f3a', outer: '#4f7a5f', socks: '#ffffff', shoes: '#2b2b30', acc: '#4f7a5f' }, { hairStyle: 'bun', top: 'long', bottom: 'midi', outer: 'apron', socks: 'ankle' }, ['glasses']),
  style('imp', '小恶魔', { eyeTilt: 0.8, eyeSize: 0.4, chinSharp: 0.6, browTilt: 0.4 }, { hair: '#f2a7b8', eye: '#d94f6b', eye2: '#e0a52c', top: '#2c2f3a', bottom: '#d9483b', pattern: '#2c2f3a', socks: '#2c2f3a', shoes: '#2b2b30', acc: '#d9483b', lip: '#d8435a' }, { hairStyle: 'twin', top: 'tank', bottom: 'skirt', bottomPattern: 'plaid', socks: 'thigh', shoes: 'boots' }, ['horns', 'choker', 'sticker']),
];
const PREFIX = 'PET1.';
export const encodeLook = (look) => PREFIX + btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(sanitizeLook(look)))));
export function decodeLook(code) {
  const s = String(code).trim();
  if (!s.startsWith(PREFIX)) throw new Error('不是捏脸分享码');
  try { return sanitizeLook(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.slice(PREFIX.length)), (c) => c.charCodeAt(0))))); } catch { throw new Error('分享码不完整'); }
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
  if (s.round > 0 && v < 1.41) { // 尖下巴撑成圆弧：每个高度上的脸宽，从原来的斜线往椭圆靠（椭圆和脸一样宽，到 1.41 处正好接上，不留台阶）
    const h = Math.max(v - 1.35, 0.002), line = Math.min(0.0715, 0.0045 + h * 1.72), arc = 0.0715 * Math.sqrt(Math.max(0, 1 - (1 - Math.min(1, h / 0.062)) ** 2));
    u *= 1 + s.round * Math.max(0, arc / line - 1) * ramp(-0.01, 0.045, z);
  }
  v -= 0.011 * s.chinLen * ramp(1.405, 1.36, v);
  u *= 1 + 0.07 * s.faceWidth * ramp(1.52, 1.43, v);
  out[0] = u * side; out[1] = v; out[2] = w;
  return out;
}

const HAIR_TOP = 1.44, hairScale = (s) => (s.hairLen < 0 ? 1 + 0.68 * s.hairLen : 1 + 0.15 * s.hairLen) * (s.hairK || 1);
/** 头发长度：下巴附近以下的部分按比例伸缩 */
export const warpHairY = (y, s) => (y >= HAIR_TOP ? y : HAIR_TOP - (HAIR_TOP - y) * hairScale(s));
/** 长发前面那缕是绕过胸口往前弯的；剪短以后往前伸的部分也要按比例收回来，不然侧面看像被风吹起来 */
export function warpHairZ(y, z, s) {
  const k = hairScale(s), z0 = 0.07;
  return k >= 1 || z <= z0 || y >= HAIR_TOP ? z : z0 + (z - z0) * (1 - (1 - k) * ramp(HAIR_TOP, HAIR_TOP - 0.06, y));
}

// 头身比：脸和头发在滑杆之外再加一点，身体各段另乘一套比例
export const RATIO = {
  anime: { hair: 0.9, face: { eyeSize: 0.4, iris: 0.3, chinLen: -0.3, round: 0.2, cheek: 0.15, browY: 0.1 }, body: { head: [1.22, 1.22, 1.22], neck: [0.9, 0.8, 0.9], torso: [0.92, 0.92, 0.95], shoulder: [0.9, 1, 0.94], arm: [0.91, 0.94, 0.94], leg: [0.94, 0.9, 0.95], hand: 0.98, foot: [0.98, 1, 0.98] } },
  // 头约占身高四分之一，手脚短一截，下巴圆一点。再大就吓人了（试过头占四成，被说「有点吓人」）
  chibi: { hair: 0.68, face: { eyeSize: 0.65, eyeOpen: 0.15, eyeY: -0.35, iris: 0.45, chinLen: -0.4, round: 0.5, cheek: 0.2, mouthY: 0.25, browY: 0.25 }, body: { head: [1.22, 1.22, 1.22], neck: [0.8, 0.65, 0.8], torso: [0.78, 0.68, 0.86], shoulder: [0.74, 1, 0.85], arm: [0.7, 0.88, 0.88], leg: [0.82, 0.65, 0.85], hand: 0.9, foot: [0.96, 0.94, 0.9] } },
};
/** 滑杆 + 头身比 = 真正拿去变形的数值 */
export function shapeOf(look) {
  const R = RATIO[look.picks.ratio], s = { ...look.sliders, ratio: look.picks.ratio };
  if (!R) return s;
  for (const [k, v] of Object.entries(R.face)) s[k] = clamp((s[k] || 0) + v, -1.3, 1.6);
  s.hairK = R.hair || 1; s.iris = Math.min(s.iris, 0.85); // 瞳孔再大，眯眼笑时就会从眼皮下面露出来
  if (s.ratio === 'chibi' && s.head > 0) s.head *= 0.5; // 头已经够大，「头」滑杆往大拉只算一半
  return s;
}

/** 各段身体在 T 字姿势下三个方向的缩放 [左右, 上下, 前后] */
export function bodyScales(s) {
  const R = RATIO[s.ratio], out = sliderScales(s); if (!R) return out;
  const B = R.body, by = { hips: B.torso, spine: B.torso, chest: B.torso, upperChest: B.torso, neck: B.neck, head: B.head, shoulder: B.shoulder, upperArm: B.arm, lowerArm: B.arm, hand: [B.hand, B.hand, B.hand], upperLeg: B.leg, lowerLeg: B.leg, foot: B.foot };
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.map((x, i) => x * by[k][i])]));
}
function sliderScales(s) {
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
