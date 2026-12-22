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
