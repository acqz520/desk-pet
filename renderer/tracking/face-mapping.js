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
    nose: 1, chin: 152,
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
  const DEFAULT_BASELINE = { yaw: 0, roll: 0, pitch: 1.55, earA: 0.23, earB: 0.23, gazeX: 0, gazeY: 0, smile: 0.05, browA: 0.16, browB: 0.16 };

  /**
   * 从关键点算出与表情相关的原始几何量（图像坐标系，未镜像）。
   * aspect = 图像宽 / 高，用来把归一化坐标换回等比例。
   */
  function features(lm, aspect = 1) {
    const P = (i) => ({ x: lm[i].x * aspect, y: lm[i].y });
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
    // pitch：鼻尖到下巴的竖直比例，低头时鼻尖在画面里往下巴靠，这个值变小。
    const pitch = chin.y > 1e-6 ? chin.y / Math.max(nose.y, 1e-6) / 2 : DEFAULT_BASELINE.pitch;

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
    // 嘴角比嘴唇中线高多少（y 向下，所以中线减嘴角）。正值 = 笑。
    const smile = (mid(lipTop, lipBottom).y - mid(mA, mB).y) / mouthW;

    // 眉毛高出眼睛多少，除以脸高（两眼中点到下巴）。不能只用两眼间距：转头时间距在画面里变窄，眉毛会显得变高，被误判成挑眉。
    const browH = (b, e) => (mid(e.top, e.bottom).y - F(b).y) / Math.max(chin.y, 1e-6);

    return {
      yaw, roll: roll * DEG, pitch,
      earA: ear(fA), earB: ear(fB),
      gazeX, gazeY, mouthOpen, smile,
      browA: browH(IDX.browA, fA), browB: browH(IDX.browB, fB),
    };
  }

  /** 原始几何量 + 基线 → Live2D 参数。 */
  function toParams(f, base = DEFAULT_BASELINE, mirror = true) {
    const dir = mirror ? -1 : 1; // 图像右侧在屏幕上对应的方向
    const angleX = clamp(dir * (f.yaw - base.yaw) * 1.2, -30, 30);
    const angleZ = clamp(dir * (f.roll - base.roll), -30, 30);
    // pitch 比值随低头变小；系数是在示例图上把 ±20° 左右的变化对到 ±30。
    const angleY = clamp((f.pitch - base.pitch) * 120, -30, 30);

    const eyeOpen = (ear, ear0) => clamp((ear - ear0 * 0.45) / (ear0 * 0.4), 0, 1);
    let openA = eyeOpen(f.earA, base.earA);
    let openB = eyeOpen(f.earB, base.earB);
    // 两眼差不多时取平均，避免单眼抖动看起来像在眨一只眼。
    if (Math.abs(openA - openB) < 0.25) openA = openB = (openA + openB) / 2;

    // 镜像时图像左侧那只眼（被拍者的右眼）显示在屏幕右侧 = 角色的左眼。
    const screenRight = mirror ? { open: openA, brow: f.browA - base.browA } : { open: openB, brow: f.browB - base.browB };
    const screenLeft = mirror ? { open: openB, brow: f.browB - base.browB } : { open: openA, brow: f.browA - base.browA };

    return {
      ParamAngleX: angleX,
      ParamAngleY: angleY,
      ParamAngleZ: angleZ,
      ParamBodyAngleX: angleX / 3,
      ParamEyeLOpen: screenRight.open,
      ParamEyeROpen: screenLeft.open,
      ParamEyeBallX: clamp(dir * (f.gazeX - base.gazeX) * 4, -1, 1),
      ParamEyeBallY: clamp(-(f.gazeY - base.gazeY) * 6, -1, 1),
      // 唇缝不到嘴宽 10% 算闭嘴（自然放松时双唇常微微分开），到 45% 算张到最大。
      ParamMouthOpenY: clamp((f.mouthOpen - 0.1) / 0.35, 0, 1),
      ParamMouthForm: clamp((f.smile - base.smile) * 8, -1, 1),
      ParamBrowLY: clamp(screenRight.brow * 8, -1, 1),
      ParamBrowRY: clamp(screenLeft.brow * 8, -1, 1),
    };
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
    ParamAngleX: { minCutoff: 1.2, beta: 0.02 }, ParamAngleY: { minCutoff: 1.2, beta: 0.02 }, ParamAngleZ: { minCutoff: 1.2, beta: 0.02 },
    ParamBodyAngleX: { minCutoff: 1, beta: 0.02 },
    ParamEyeLOpen: { minCutoff: 4, beta: 0.5 }, ParamEyeROpen: { minCutoff: 4, beta: 0.5 },
    ParamMouthOpenY: { minCutoff: 3, beta: 0.5 },
  };

  // 校准窗口内允许的晃动幅度（最大值减最小值）。
  const STILL_RANGE = { yaw: 2.5, roll: 2.5, pitch: 0.06 };
  function isStill(frames) {
    return Object.entries(STILL_RANGE).every(([k, limit]) => {
      const vs = frames.map((f) => f[k]);
      return Math.max(...vs) - Math.min(...vs) <= limit;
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

    function finishCalibration() {
      const keys = Object.keys(DEFAULT_BASELINE);
      baseline = Object.fromEntries(keys.map((k) => [k, calib.reduce((s, f) => s + f[k], 0) / calib.length]));
      calibrating = false;
      calib = [];
    }

    return {
      get mirror() { return mirror; },
      set mirror(v) { mirror = !!v; },
      get baseline() { return { ...baseline }; },
      get calibrating() { return calibrating; },
      recalibrate() { calibrating = calibrationFrames > 0; calib = []; filters = {}; },
      /** 返回 { params, features }；没检测到脸时传 null，返回 null。 */
      update(landmarks, tMs, aspect = 1) {
        if (!landmarks) return null;
        const f = features(landmarks, aspect);
        if (calibrating) {
          calib.push(f);
          if (calib.length > calibrationFrames) calib.shift();
          if (calib.length === calibrationFrames && isStill(calib)) finishCalibration();
        }
        const raw = toParams(f, baseline, mirror);
        const params = {};
        for (const [k, v] of Object.entries(raw)) {
          if (!filters[k]) filters[k] = new OneEuro(FILTER_OPTS[k]);
          params[k] = filters[k].filter(v, tMs);
        }
        return { params, features: f };
      },
    };
  }

  return { IDX, DEFAULT_BASELINE, features, toParams, OneEuro, createFaceMapper };
});
