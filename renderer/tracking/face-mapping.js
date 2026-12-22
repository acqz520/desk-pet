// 人脸关键点 → Live2D 参数。纯计算，不依赖 DOM，浏览器和 Node 单测共用。
//
// 输入是 MediaPipe Face Landmarker 的 478 个关键点（x、y 按图像宽高归一化，x 向右、y 向下），
// 来自摄像头原始画面（没有镜像）。全部用几何量计算，不依赖 blendshape 的左右命名，方向是确定的。
//
// Live2D 参数方向（在 Hiyori 上用网格顶点实测，2026-12-21）：
//   ParamAngleX +  脸转向屏幕右      ParamAngleY +  抬头      ParamAngleZ +  头顺时针歪
//   ParamEyeBallX + 眼珠看屏幕右     ParamEyeBallY + 看上
//   ParamEyeLOpen / ParamBrowLY 是屏幕右侧那只眼 / 那条眉（角色自己的左边）
//
// mirror=true（默认）时角色像镜子：你往自己左边转头，角色往屏幕左边转。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FaceMapping = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 关键点编号。A = 图像左侧（被拍者的右边），B = 图像右侧（被拍者的左边）。
  const IDX = {
    nose: 1, chin: 152, forehead: 10,
    eyeA: { outer: 33, inner: 133, top: 159, bottom: 145 },
    eyeB: { outer: 263, inner: 362, top: 386, bottom: 374 },
    browA: 105, browB: 334,
    lipTop: 13, lipBottom: 14, mouthA: 61, mouthB: 291,
    iris: [468, 473],
  };

  const DEG = 180 / Math.PI;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const mid = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

  // 没校准时用的基线：正脸、自然表情的典型值，取自 MediaPipe 示例人像的实测（2026-12-21）。校准后用用户自己的实测值替换。
  const DEFAULT_BASELINE = { yaw: 0, roll: 0, pitch: 0.72, earA: 0.23, earB: 0.23, gazeX: 0, gazeY: 0, smile: 0.05, browA: 0.32, browB: 0.32, bodyYaw: 0, bodyRoll: 0, armL: 10, armR: 10 };

  /**
   * 从关键点算出与表情相关的原始几何量（图像坐标系，未镜像）。
   * aspect = 图像宽 / 高，用来把归一化坐标换回等比例。
   */
  const sub3 = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: (a.z || 0) - (b.z || 0) });
  const mid3 = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z || 0) + (b.z || 0)) / 2 });

  function features(lm, aspect = 1) {
    const P = (i) => ({ x: lm[i].x * aspect, y: lm[i].y, z: (lm[i].z || 0) * aspect }); // z 与 x 同尺度（MediaPipe 约定）
    const eyeCenter = (e) => mid(P(e.outer), P(e.inner));
    const cA = eyeCenter(IDX.eyeA);
    const cB = eyeCenter(IDX.eyeB);
    const origin = mid(cA, cB);
    const iod = dist(cA, cB) || 1e-6; // 两眼间距，用来归一化

    // roll：两眼连线的倾角。正值 = 图像右侧那只眼更低 = 头在画面里顺时针歪。
    const roll = Math.atan2(cB.y - cA.y, cB.x - cA.x);
    const cos = Math.cos(-roll), sin = Math.sin(-roll);
    // 转到"脸坐标系"：原点在两眼中点，去掉 roll，以两眼间距为单位。之后的量都和歪头、远近无关。
    const F = (i) => {
      const p = P(i);
      const dx = p.x - origin.x, dy = p.y - origin.y;
      return { x: (dx * cos - dy * sin) / iod, y: (dx * sin + dy * cos) / iod };
    };

    const nose = F(IDX.nose);
    const chin = F(IDX.chin);
    const fA = { outer: F(IDX.eyeA.outer), inner: F(IDX.eyeA.inner), top: F(IDX.eyeA.top), bottom: F(IDX.eyeA.bottom) };
    const fB = { outer: F(IDX.eyeB.outer), inner: F(IDX.eyeB.inner), top: F(IDX.eyeB.top), bottom: F(IDX.eyeB.bottom) };
    const ear = (e) => Math.abs(e.bottom.y - e.top.y) / (dist(e.outer, e.inner) || 1e-6);

    // yaw：鼻尖相对两眼中点的水平偏移。正值 = 鼻尖偏向图像右侧。
    const yaw = Math.asin(clamp(nose.x / 0.9, -1, 1)) * DEG;
    // pitch：鼻尖低于两眼的距离 ÷ 额头高出两眼的距离。低头时鼻尖在画面里往下走、额头被压扁，这个值变大。
    // 不用下巴当参照：张嘴时下巴会下移，会被误判成抬头。
    const upper = Math.max(-F(IDX.forehead).y, 1e-6);
    const pitch = nose.y / upper;

    // 视线：虹膜中心在眼眶里的相对位置，两只眼取平均。正 x = 看向图像右侧，正 y = 看下。
    let gazeX = 0, gazeY = 0, n = 0;
    if (lm.length > Math.max(...IDX.iris)) {
      for (const i of IDX.iris) {
        const ir = F(i);
        const e = Math.abs(ir.x - mid(fA.outer, fA.inner).x) < Math.abs(ir.x - mid(fB.outer, fB.inner).x) ? fA : fB;
        const left = Math.min(e.outer.x, e.inner.x), right = Math.max(e.outer.x, e.inner.x);
        const w = right - left || 1e-6;
        gazeX += (ir.x - left) / w - 0.5;
        gazeY += (ir.y - mid(e.top, e.bottom).y) / w;
        n += 1;
      }
      gazeX /= n; gazeY /= n;
    }

    const lipTop = F(IDX.lipTop), lipBottom = F(IDX.lipBottom), mA = F(IDX.mouthA), mB = F(IDX.mouthB);
    const mouthW = dist(mA, mB) || 1e-6;
    const mouthOpen = Math.abs(lipBottom.y - lipTop.y) / mouthW;
    // 嘴角比上唇高多少，按嘴宽归一化。正值 = 笑。
    // 以上唇为参照：张嘴时下唇和中线会往下走，拿中线比会把「啊」误判成笑。
    // 在 3D 里沿"脸的竖直轴"（鼻尖 → 额头，都长在头骨上、不随下巴动）量：上唇比嘴角靠前，
    // 只看画面里的 y 的话，抬头时上唇被投影得更高，会被当成撇嘴（抬 16° 嘴型 -0.69）。
    const R = (i) => P(i);
    const upV = sub3(R(IDX.forehead), R(IDX.nose));
    const upN = Math.hypot(upV.x, upV.y, upV.z) || 1e-6;
    const cm = mid3(R(IDX.mouthA), R(IDX.mouthB));
    const lv = sub3(cm, R(IDX.lipTop));
    const mouthW3 = Math.hypot(...Object.values(sub3(R(IDX.mouthA), R(IDX.mouthB)))) || 1e-6;
    const smile = (lv.x * upV.x + lv.y * upV.y + lv.z * upV.z) / upN / mouthW3;

    // 眉毛高出眼睛多少，除以额头高度。不能只用两眼间距（转头时间距变窄，眉毛显得变高，被误判成挑眉），
    // 也不能用下巴（张嘴时下巴下移）。
    const browH = (b, e) => (mid(e.top, e.bottom).y - F(b).y) / upper;

    return {
      yaw, roll: roll * DEG, pitch,
      earA: ear(fA), earB: ear(fB),
      gazeX, gazeY, mouthOpen, smile,
      browA: browH(IDX.browA, fA), browB: browH(IDX.browB, fB),
    };
  }

  // ---------- 身体：MediaPipe Pose Landmarker 的 33 个点 ----------
  // 11 / 12 = 被拍者的左 / 右肩（左肩在图像右侧），13 / 14 肘，15 / 16 腕。
  const POSE = { lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14, lWrist: 15, rWrist: 16 };
  const VISIBLE = 0.5;
  const BODY_DEADZONE = { yaw: 5, roll: 2 };

  /**
   * 从人体关键点算身体朝向和手臂张开角度（图像坐标系，未镜像）。肩膀不可信时返回 null。
   *   bodyYaw  度，正 = 左肩离镜头更远 = 被拍者向自己左边转身（和头部 yaw 同一约定）
   *   bodyRoll 度，正 = 图像右侧的肩更低 = 身体在画面里顺时针歪
   *   armL / armR 上臂离开躯干的角度（0 = 自然下垂，90 = 平举），该侧不可信时为 null
   *   foreL / foreR 前臂（肘 → 腕）的朝向，同样从竖直向下往外量：90 = 平举，180 = 竖直朝上，超过 180 = 往头这边收
   * world 可选：Pose Landmarker 的 worldLandmarks（米，原点在两髋中点）。有它时转身角用它算：
   * 示例人像静止时，图像深度 z 算出的转身角抖 ±8°（标准差），世界坐标只抖 ±1.9°（2026-12-21 实测）。
   */
  function bodyFeatures(lm, aspect = 1, world = null) {
    if (!lm) return null;
    const P = (i) => ({ x: lm[i].x * aspect, y: lm[i].y, z: (lm[i].z || 0) * aspect, v: lm[i].visibility ?? 1 });
    const L = P(POSE.lShoulder), R = P(POSE.rShoulder);
    if (L.v < VISIBLE || R.v < VISIBLE) return null;
    const dx = L.x - R.x, dy = L.y - R.y, dz = L.z - R.z;
    const bodyRoll = Math.atan2(dy, dx);
    const cos = Math.cos(-bodyRoll), sin = Math.sin(-bodyRoll);
    // 上臂向量先去掉身体侧倾，再量它离竖直向下有多少度；outward 是远离身体中线的方向。
    const arm = (S, E, outward) => {
      if (S.v < VISIBLE || E.v < VISIBLE) return null;
      const vx = E.x - S.x, vy = E.y - S.y;
      const rx = vx * cos - vy * sin, ry = vx * sin + vy * cos;
      const a = Math.atan2(rx * outward, ry) * DEG;
      // 取 (-130, 230]：举手时前臂往外倒、往里收是连续的 170 → 190，不会在 ±180 处跳。
      // 接缝不能放在 -90：双臂交叉时前臂正好在 -90 ~ -115，会跳成 260 被当成举手。
      return a <= -130 ? a + 360 : a;
    };
    let bodyYaw = Math.atan2(dz, Math.hypot(dx, dy)) * DEG;
    if (world && world[POSE.lShoulder] && world[POSE.rShoulder]) {
      const WL = world[POSE.lShoulder], WR = world[POSE.rShoulder];
      bodyYaw = Math.atan2(WL.z - WR.z, Math.hypot(WL.x - WR.x, WL.y - WR.y)) * DEG;
    }
    return {
      bodyYaw,
      bodyRoll: bodyRoll * DEG,
      armL: arm(L, P(POSE.lElbow), 1),
      armR: arm(R, P(POSE.rElbow), -1),
      foreL: arm(P(POSE.lElbow), P(POSE.lWrist), 1),
      foreR: arm(P(POSE.rElbow), P(POSE.rWrist), -1),
    };
  }

  /**
   * 原始几何量 + 基线 → Live2D 参数。
   * body 为 bodyFeatures 的结果：有身体时，头用「相对身体」的角度，身体单独驱动；没有时身体固定不动。
   */
  function toParams(f, base = DEFAULT_BASELINE, mirror = true, body = null) {
    const dir = mirror ? -1 : 1; // 图像右侧在屏幕上对应的方向
    // 身体死区：转身不到 BODY_DEADZONE.yaw、侧倾不到 .roll 都当作没动，只有超出的部分算数。
    // 从 0 连续起步，识别抖动在死区边缘进出时身体和头都不会跳。
    const past = (d, limit) => Math.sign(d) * Math.max(0, Math.abs(d) - limit);
    const bodyYawP = body ? past(body.bodyYaw - base.bodyYaw, BODY_DEADZONE.yaw) : 0;
    const bodyRollP = body ? past(body.bodyRoll - base.bodyRoll, BODY_DEADZONE.roll) : 0;
    // Live2D 里头挂在身体下面，ParamAngleX 是头相对身体的转角。所以减掉身体（超出死区部分的）转角。
    const relYaw = f.yaw - base.yaw - bodyYawP;
    const relRoll = f.roll - base.roll - bodyRollP;
    const angleX = clamp(dir * relYaw * 1.2, -30, 30);
    const angleZ = clamp(dir * relRoll, -30, 30);
    // pitch 比值随低头变大；示例人像上抬头、低头 16° 时变化约 ±0.3，系数把它对到约 ±20°。
    // 有整脸矩阵时直接用它的俯仰角：几百个点一起定的，镜片反光、鼻尖抖一下影响很小。
    const angleY = f.pitchDeg != null && base.pitchDeg != null ? clamp(f.pitchDeg - base.pitchDeg, -30, 30) : clamp(-(f.pitch - base.pitch) * 65, -30, 30);

    // 闭到自然睁眼的几成算全闭，各人各光线差很多（实测 0.3–0.6），由 createEyeRange 边用边学；没学到时用 0.45
    const eyeOpen = (ear, ear0, shut = SHUT) => clamp((ear / ear0 - shut) / (0.85 - shut), 0, 1);
    let openA = eyeOpen(f.earA, base.earA, base.shutA);
    let openB = eyeOpen(f.earB, base.earB, base.shutB);
    // 两眼差不多时取平均，避免单眼抖动看起来像在眨一只眼。
    if (Math.abs(openA - openB) < 0.25) openA = openB = (openA + openB) / 2;

    // 镜像时图像左侧那只眼（被拍者的右眼）显示在屏幕右侧 = 角色的左眼。
    const screenRight = mirror ? { open: openA, brow: f.browA - base.browA } : { open: openB, brow: f.browB - base.browB };
    const screenLeft = mirror ? { open: openB, brow: f.browB - base.browB } : { open: openA, brow: f.browA - base.browA };

    const mouthForm = clamp((f.smile - base.smile) * 8, -1, 1);
    // 动漫角色的笑主要靠眼睛和脸颊，只动嘴角那一条线几乎看不出来。所以笑同时带上眯眼和脸红，撇嘴时不带。
    const smileAmt = Math.max(0, mouthForm);

    // 身体：BodyAngle 范围只有 ±10，转身 20° 就到头。没识别到身体时固定为 0（不跟头转、也不跟待机动作晃）。
    // `+ 0` 把 -0 规整成 0（镜像方向乘出来的负零）
    const bodyX = clamp((dir * bodyYawP) / 2, -10, 10) + 0;
    const bodyZ = clamp((dir * bodyRollP) / 2, -10, 10) + 0;
    // 手臂：上臂比校准时多张开 50° 就到最大。镜像时被拍者的左臂（图像右侧）显示在屏幕左侧 = 角色右臂 ArmRA。
    const arms = {};
    if (body) {
      const armA = (abd, abd0) => clamp(((abd - abd0) / 50) * 10, -3, 10);
      const [toL, toR] = mirror ? ['ParamArmRA', 'ParamArmLA'] : ['ParamArmLA', 'ParamArmRA'];
      if (body.armL != null) arms[toL] = armA(body.armL, base.armL);
      if (body.armR != null) arms[toR] = armA(body.armR, base.armR);
      // 屏幕左右两侧手臂的绝对角度（度），给 renderer/rigs.js 按模型换算；以 _ 开头，不是 Live2D 参数。
      const [sl, sr] = mirror ? ['L', 'R'] : ['R', 'L'];
      for (const [side, who] of [['SL', sl], ['SR', sr]]) {
        if (body['arm' + who] != null) arms[`_arm${side}_abd`] = body['arm' + who];
        if (body['arm' + who] != null && body['fore' + who] != null) arms[`_arm${side}_fore`] = body['fore' + who];
      }
    }

    return {
      ParamAngleX: angleX,
      ParamAngleY: angleY,
      ParamAngleZ: angleZ,
      ParamBodyAngleX: bodyX,
      ParamBodyAngleZ: bodyZ,
      ParamBodyAngleY: 0, // 前后倾暂不识别，固定住，免得待机动作带着身体晃
      ...arms,
      // 笑的时候眼睛跟着眯（配合 EyeSmile 成「笑眼」）
      ParamEyeLOpen: screenRight.open * (1 - 0.4 * smileAmt),
      ParamEyeROpen: screenLeft.open * (1 - 0.4 * smileAmt),
      ParamEyeBallX: clamp(dir * (f.gazeX - base.gazeX) * 4, -1, 1),
      ParamEyeBallY: clamp(-(f.gazeY - base.gazeY) * 6, -1, 1),
      // 唇缝不到嘴宽 10% 算闭嘴（自然放松时双唇常微微分开），到 35% 算张到最大（说话时很少张得更大）。
      ParamMouthOpenY: clamp((f.mouthOpen - 0.1) / 0.25, 0, 1),
      ParamMouthForm: mouthForm,
      ParamEyeLSmile: smileAmt * 0.8,
      ParamEyeRSmile: smileAmt * 0.8,
      ParamCheek: smileAmt,
      ParamBrowLY: clamp(screenRight.brow * 5, -1, 1),
      ParamBrowRY: clamp(screenLeft.brow * 5, -1, 1),
    };
  }

  // 眼睛开合的范围：从真实的眨眼里学「闭上时量出来是多少」，睁眼的零点也慢慢跟着光线、坐姿走。
  // 写死门槛的话，戴眼镜或光线暗时眼睛明明闭上了，量出来仍有六成，会被当成半睁。
  const SHUT = 0.45;
  function createEyeRange() {
    let open = null, shut = SHUT, ref = null, low = 1, since = null, fell = 0, lastOpen = null;
    return {
      get shut() { return shut; },
      reset() { open = ref = since = lastOpen = null; shut = SHUT; },
      /** ear：这一帧的开合比；ear0：校准时的睁眼值；calm：没在笑、没低头，可以拿来修正睁眼的零点 */
      update(ear, ear0, tMs, dt, calm) {
        if (ref !== ear0) { ref = open = ear0; }
        const r = ear / open;
        if (r > 0.85) lastOpen = tMs;
        // 一次眨眼：从睁开很快掉下去、又在 0.6 秒内回来。慢慢眯眼、低头看不算
        if (since === null) { if (r < 0.76) { since = tMs; fell = lastOpen === null ? Infinity : tMs - lastOpen; low = r; } } else {
          low = Math.min(low, r);
          if (r > 0.8) {
            const took = tMs - since; since = null;
            if (took < 600 && fell < 200) { const got = clamp(low + 0.04, 0.3, 0.6); shut += (got - shut) * (got < shut ? 0.7 : 0.4); }
          }
        }
        if (calm && since === null) { if (r > 1.04) open += (ear - open) * Math.min(1, dt * 0.5); else if (r > 0.82) open += (ear - open) * Math.min(1, dt * 0.12); }
        open = clamp(open, ear0 * 0.75, ear0 * 1.35);
        return { open, shut };
      },
    };
  }

  /** 整脸变换矩阵（MediaPipe facialTransformationMatrixes，按列存，x 右 y 上 z 朝镜头）→ 角度。yaw 正 = 脸朝图像右侧，pitch 正 = 抬头 */
  function matrixAngles(m) {
    if (!m || m.length < 11) return null;
    const l = Math.hypot(m[8], m[9], m[10]) || 1;
    return { yaw: Math.atan2(m[8], m[10]) * DEG, pitch: Math.asin(clamp(m[9] / l, -1, 1)) * DEG };
  }

  // One Euro Filter：静止时强平滑去抖，快速运动时少平滑减少延迟。
  class OneEuro {
    constructor({ minCutoff = 1.5, beta = 0.05, dCutoff = 1 } = {}) {
      Object.assign(this, { minCutoff, beta, dCutoff });
      this.x = null; this.dx = 0; this.t = null;
    }
    static alpha(cutoff, dt) { const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); }
    filter(v, tMs) {
      if (this.x === null) { this.x = v; this.t = tMs; return v; }
      const dt = Math.max((tMs - this.t) / 1000, 1e-3);
      this.t = tMs;
      const dx = (v - this.x) / dt;
      this.dx += OneEuro.alpha(this.dCutoff, dt) * (dx - this.dx);
      const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
      this.x += OneEuro.alpha(cutoff, dt) * (v - this.x);
      return this.x;
    }
  }

  // 每个参数的平滑强度：角度变化大要跟手；眼睛嘴巴要快，否则眨眼会被抹平。
  const FILTER_OPTS = {
    ParamAngleX: { minCutoff: 0.9, beta: 0.05 }, ParamAngleY: { minCutoff: 0.8, beta: 0.05 }, ParamAngleZ: { minCutoff: 1.2, beta: 0.05 },
    // 身体动得慢，平滑多一点
    ParamBodyAngleX: { minCutoff: 0.6, beta: 0.02 }, ParamBodyAngleZ: { minCutoff: 0.6, beta: 0.02 },
    ParamArmLA: { minCutoff: 1.5, beta: 0.05 }, ParamArmRA: { minCutoff: 1.5, beta: 0.05 },
    _armSL_abd: { minCutoff: 1.5, beta: 0.05 }, _armSR_abd: { minCutoff: 1.5, beta: 0.05 },
    _armSL_fore: { minCutoff: 2, beta: 0.1 }, _armSR_fore: { minCutoff: 2, beta: 0.1 }, // 挥手要跟得上
    // 眨一下只有三四帧，平滑稍多就闭不实
    ParamEyeLOpen: { minCutoff: 5, beta: 2 }, ParamEyeROpen: { minCutoff: 5, beta: 2 },
    ParamEyeBallX: { minCutoff: 0.8, beta: 0.5 }, ParamEyeBallY: { minCutoff: 0.8, beta: 0.5 }, // 镜片反光会让虹膜乱飘
    ParamMouthOpenY: { minCutoff: 3, beta: 0.5 },
  };

  // 校准窗口内允许的晃动幅度（最大值减最小值）。
  const STILL_RANGE = { yaw: 2.5, roll: 2.5, pitch: 0.06 };
  // 暗光噪点本身就能让角度抖出这个范围，那样校准永远完不成：掐掉两头各一成再比，等得越久放得越宽（每 2 秒放宽一倍，最多 4 倍）。
  function isStill(frames, waited = 0) {
    const loose = Math.min(4, 1 + waited / 60);
    return Object.entries(STILL_RANGE).every(([k, limit]) => {
      const vs = frames.map((f) => f[k]).sort((a, b) => a - b), cut = Math.floor(vs.length * 0.1);
      return vs[vs.length - 1 - cut] - vs[cut] <= limit * loose;
    });
  }

  /**
   * 有状态的换算器：头稳住的连续 calibrationFrames 帧取平均当基线（让用户以舒服的正脸姿势为零点），之后逐帧输出平滑过的参数。
   * 窗口里头部角度晃动超过 STILL_RANGE 就继续等，避免用户还在调整姿势时把歪着的头记成零点。
   */
  function createFaceMapper({ mirror = true, calibrationFrames = 15 } = {}) {
    let baseline = { ...DEFAULT_BASELINE };
    let calib = [];
    let calibrating = calibrationFrames > 0;
    let filters = {};
    let bodyFilters = {};
    let gaze = null, lastT = null, waited = 0;
    const eyes = { A: createEyeRange(), B: createEyeRange() };

    function finishCalibration() {
      const keys = Object.keys(DEFAULT_BASELINE);
      // 取中位数：校准时眨了一下眼，平均值会被拉低，之后眼睛就一直像瞪着
      const median = (k) => { const v = calib.map((f) => f[k]).sort((a, b) => a - b), n = v.length >> 1; return v.length % 2 ? v[n] : (v[n - 1] + v[n]) / 2; };
      baseline = Object.fromEntries(keys.map((k) => [k, median(k)]));
      if (calib.every((f) => f.pitchDeg != null)) baseline.pitchDeg = median('pitchDeg');
      calibrating = false; waited = 0;
      calib = [];
    }

    return {
      get mirror() { return mirror; },
      set mirror(v) { mirror = !!v; },
      get baseline() { return { ...baseline }; },
      get calibrating() { return calibrating; },
      recalibrate() { calibrating = calibrationFrames > 0; calib = []; filters = {}; bodyFilters = {}; gaze = null; waited = 0; eyes.A.reset(); eyes.B.reset(); },
      /**
       * 返回 { params, features, body }；没检测到脸时传 null，返回 null。
       * poseLandmarks 可选（MediaPipe Pose 33 点）；poseAspect 默认同 aspect。
       */
      update(landmarks, tMs, aspect = 1, poseLandmarks = null, poseAspect = aspect, poseWorld = null, matrix = null) {
        if (!landmarks) return null;
        const f = features(landmarks, aspect);
        const turn = matrixAngles(matrix);
        if (turn) { f.yaw = turn.yaw; f.pitchDeg = turn.pitch; }
        const body = bodyFeatures(poseLandmarks, poseAspect, poseWorld);
        if (body) {
          // 身体原始角度先平滑再进死区：转身角识别噪声大（世界坐标下仍有 ±2°），不先压一下会频繁穿过死区边缘。
          for (const k of ['bodyYaw', 'bodyRoll']) {
            if (!bodyFilters[k]) bodyFilters[k] = new OneEuro({ minCutoff: 0.5, beta: 0.02 });
            body[k] = bodyFilters[k].filter(body[k], tMs);
          }
        }
        if (calibrating) {
          // 没识别到身体（或某只手臂）时，这一帧的身体基线沿用当前值
          calib.push({ ...f, bodyYaw: body ? body.bodyYaw : baseline.bodyYaw, bodyRoll: body ? body.bodyRoll : baseline.bodyRoll,
            armL: body && body.armL != null ? body.armL : baseline.armL, armR: body && body.armR != null ? body.armR : baseline.armR });
          if (calib.length > calibrationFrames) calib.shift();
          waited += 1;
          if (calib.length === calibrationFrames && isStill(calib, waited - calibrationFrames)) finishCalibration();
        }
        const dt = lastT === null ? 0 : clamp((tMs - lastT) / 1000, 0, 0.2); lastT = tMs;
        const live = { ...baseline };
        if (f.pitchDeg != null && live.pitchDeg == null) live.pitchDeg = calibrating && calib.length ? calib[calib.length - 1].pitchDeg : 0;
        const calm = !calibrating && f.smile - baseline.smile < 0.06 && Math.abs(f.pitch - baseline.pitch) < 0.12;
        for (const k of ['A', 'B']) { const e = eyes[k].update(f['ear' + k], baseline['ear' + k], tMs, dt, calm); live['ear' + k] = e.open; live['shut' + k] = e.shut; }
        // 眼睛快闭上时看不见虹膜，位置是猜的：沿用闭眼前的视线，不然每眨一下眼珠就跳一下
        const seen = Math.min(f.earA / live.earA, f.earB / live.earB);
        if (seen > 0.72 || !gaze) gaze = { x: f.gazeX, y: f.gazeY }; else { f.gazeX = gaze.x; f.gazeY = gaze.y; }
        const raw = toParams(f, live, mirror, body);
        const params = {};
        for (const [k, v] of Object.entries(raw)) {
          if (!filters[k]) filters[k] = new OneEuro(FILTER_OPTS[k]);
          params[k] = filters[k].filter(v, tMs);
        }
        return { params, features: f, body };
      },
    };
  }

  return { IDX, POSE, DEFAULT_BASELINE, createEyeRange, matrixAngles, features, bodyFeatures, toParams, OneEuro, createFaceMapper };
});
