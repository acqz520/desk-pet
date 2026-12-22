// 面捕参数 → VRM 表情权重和视线角度。各模型的表情画法不同，这里按模型自己声明的属性选用。纯计算，可单测。
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 从加载好的 vrm 里读出表情和视线的属性。 */
export function readFaceTraits(vrm) {
  const em = vrm.expressionManager, get = (n) => em && em.getExpression(n);
  const relaxed = get('relaxed'), happy = get('happy'), surprised = get('surprised');
  const ap = vrm.lookAt && vrm.lookAt.applier;
  const range = (m) => ({ max: m.inputMaxValue, scale: m.outputScale });
  return {
    look: ap && { type: ap.constructor.type, h: range(ap.rangeMapHorizontalOuter), v: range(ap.rangeMapVerticalDown) },
    // 开关式、或者声明了会挡住眨眼的 relaxed 多半是「>_<」这类夸张表情，当不了微笑
    relaxedIsSmile: !!relaxed && !relaxed.isBinary && relaxed.overrideBlink !== 'block',
    // VRM 0.x 没有这项声明，按多数模型的画法当作自带张嘴
    happyOpensMouth: !!happy && (happy.overrideMouth !== 'none' || !!(vrm.meta && vrm.meta.metaVersion === '0')),
    surprisedBinary: !!surprised && surprised.isBinary,
  };
}

export function faceTargets(p, traits) {
  const smile = clamp(p.ParamMouthForm, 0, 1), open = p.ParamMouthOpenY;
  // 参数里笑的时候眼睛已经压低过（给 Live2D 的笑眼用），这里还原，免得当成半闭眼
  const eye = (v) => clamp(1 - v / (1 - 0.4 * smile), 0, 1);
  return {
    blinkL: eye(p.ParamEyeLOpen), blinkR: eye(p.ParamEyeROpen),
    happy: traits.relaxedIsSmile ? smile * open * 0.85 : smile * 0.85,
    relaxed: traits.relaxedIsSmile ? smile * (1 - open) : 0,
    aa: traits.happyOpensMouth ? open * (1 - 0.85 * smile) : open,
    // 开关式表情过 0.5 才生效，减半就永远触发不了
    surprised: clamp((p.ParamBrowLY + p.ParamBrowRY) / 2, 0, 1) * (traits.surprisedBinary ? 1 : 0.5) * (1 - smile),
    ...gaze(p.ParamEyeBallX, p.ParamEyeBallY, traits),
  };
}

// 眼睛看到头时眼球骨骼转多少度；表情式视线直接用满
const EYE_DEG = 12;
/** x 正 = 屏幕右，y 正 = 往上看，都是 -1..1 → three-vrm 的 yaw / pitch（度，pitch 正 = 往下看）。
 *  模型自带「视线角 → 眼球转角」的压缩（常见 90° → 10°），这里按它反推，不然几乎看不出眼睛在动。 */
export function gaze(x, y, traits) {
  if (!traits.look) return { yaw: 0, pitch: 0 };
  const { type, h, v } = traits.look;
  const full = (r) => (type === 'expression' ? r.max : r.max * Math.min(1, EYE_DEG / r.scale));
  return { yaw: x * full(h), pitch: -y * full(v) || 0 };
}

// ---- 待机时的神态 ----
// 配方里的每一项都是 0..1：smile 微笑，joy 笑成 ^^ 的眼睛，open 张嘴，wink 'L'|'R' 眨一只眼，lid 眯眼，shut 闭眼，wide 瞪大眼，brow 挑眉，sad 委屈，angry 皱眉，
// smirk 坏笑，pout 噘嘴，tiny 小嘴，yawn 打哈欠，fang 小虎牙，blush 脸红（由材质画）
const c01 = (v) => clamp(v || 0, 0, 1);
/** 有的角色「大笑」口型做得很含蓄，嘴几乎没张开。joy：这个口型的顶点位移；size：身高比例。返回还差几成，0 = 够大 */
export function weakGrin(joy, size) {
  let lo = 0, hi = 0; for (let i = 0; joy && i < joy.count; i++) { const y = joy.getY(i); lo = Math.min(lo, y); hi = Math.max(hi, y); }
  return joy ? clamp(1 - (hi - lo) / (0.016 * size), 0, 1) : 0;
}
/** VRoid 模型：拆成眉、眼、嘴的细分部件。名字是 Fcl_ 后面那段。weak：大笑差几成，用「啊」的口型补 */
export function faceParts(f, blinkL = 0, blinkR = 0, weak = 0) {
  const joy = c01(f.joy), jl = Math.max(joy, f.wink === 'L' ? 1 : 0), jr = Math.max(joy, f.wink === 'R' ? 1 : 0);
  const cl = Math.max(c01(f.shut), blinkL) * (1 - jl), cr = Math.max(c01(f.shut), blinkR) * (1 - jr), seen = 1 - Math.max(jl, jr, cl, cr); // 笑眼、闭眼、眯眼不叠加，叠了会变形
  const smile = Math.max(c01(f.smile), c01(f.smirk) * 0.75), yawn = c01(f.yawn), pout = c01(f.pout), tiny = c01(f.tiny), open = c01(f.open), calm = (1 - yawn) * (1 - pout) * (1 - tiny);
  return {
    EYE_Joy_L: jl, EYE_Joy_R: jr, EYE_Close_L: cl, EYE_Close_R: cr, EYE_Fun: c01(f.lid) * seen, EYE_Spread: c01(f.wide) * 0.9 * seen,
    BRW_Fun: smile * 0.5 * (1 - c01(f.angry)) * (1 - c01(f.sad)), BRW_Surprised: c01(f.brow) * 0.8, BRW_Angry: Math.max(c01(f.angry), c01(f.smirk) * 0.35), BRW_Sorrow: c01(f.sad) * 0.8,
    MTH_Fun: smile * (1 - open) * calm, MTH_Joy: smile * open * calm * 0.85, MTH_A: ((1 - smile) * 0.75 + smile * weak * 0.7) * open * calm, MTH_O: yawn * 0.95, MTH_Angry: pout * 0.8, MTH_Small: Math.max(pout * 0.45, tiny * 0.8, c01(f.smirk) * 0.35),
    HA_Fung1: c01(f.fang) * open, MTH_SkinFung_R: c01(f.fang) * (1 - open),
  };
}
export const PART_NAMES = Object.keys(faceParts({}));
/** 没有细分部件的模型：用标准表情凑 */
export function facePresets(f, traits) {
  const smile = Math.max(c01(f.smile), c01(f.smirk) * 0.7), joy = c01(f.joy), open = c01(f.open);
  return {
    blinkL: Math.max(c01(f.shut), f.wink === 'L' ? 1 : 0, c01(f.lid) * 0.35) * (1 - joy), blinkR: Math.max(c01(f.shut), f.wink === 'R' ? 1 : 0, c01(f.lid) * 0.35) * (1 - joy),
    happy: traits.relaxedIsSmile ? Math.max(joy, smile * open) * 0.85 : Math.max(joy * 0.9, smile * 0.35), relaxed: traits.relaxedIsSmile ? smile * (1 - Math.max(joy, open)) * 0.8 : 0,
    aa: Math.max(open * (traits.happyOpensMouth ? 1 - smile : 0.8), c01(f.yawn)), surprised: c01(f.wide) * (traits.surprisedBinary ? 0 : 0.6),
  };
}
