// 演示用的"假人脸"：在一张真实人脸的 478 个关键点（底模）上施加转头、点头、歪头、眨眼、视线、张嘴、笑、挑眉，
// 输出和 MediaPipe 同格式的关键点（归一化坐标，原始摄像头画面，未镜像）。浏览器和 Node 单测共用。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FaceRig = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // MediaPipe Face Mesh 的轮廓编号。A = 图像左侧（被拍者右边），B = 图像右侧。
  const SETS = {
    oval: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109],
    eyeA: { upper: [246, 161, 160, 159, 158, 157, 173], lower: [33, 7, 163, 144, 145, 153, 154, 155, 133],
      contour: [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7] },
    eyeB: { upper: [466, 388, 387, 386, 385, 384, 398], lower: [263, 249, 390, 373, 374, 380, 381, 382, 362],
      contour: [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249] },
    browA: [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
    browB: [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
    browALine: [70, 63, 105, 66, 107], browBLine: [300, 293, 334, 296, 336],
    lipsOuter: [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146],
    lipsInner: [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95],
    noseLine: [168, 6, 197, 195, 5, 4, 1],
    irisA: [], irisB: [], // 按位置分配，见 createRig
  };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  /**
   * base: [[x, y, z], ...]（归一化，z 和 x 同尺度）；width/height：底模图像尺寸。
   */
  function createRig(base, width, height) {
    const P0 = base.map(([x, y, z]) => ({ x: x * width, y: y * height, z: z * width }));
    const sets = JSON.parse(JSON.stringify(SETS));
    const center = (ids, P = P0) => ({ x: ids.reduce((s, i) => s + P[i].x, 0) / ids.length, y: ids.reduce((s, i) => s + P[i].y, 0) / ids.length });
    // 虹膜两组 468–472、473–477，哪组属于哪只眼按距离判断，不依赖命名约定。
    const cA = center(sets.eyeA.contour);
    const g1 = [468, 469, 470, 471, 472], g2 = [473, 474, 475, 476, 477];
    const d1 = Math.hypot(P0[468].x - cA.x, P0[468].y - cA.y), d2 = Math.hypot(P0[473].x - cA.x, P0[473].y - cA.y);
    [sets.irisA, sets.irisB] = d1 < d2 ? [g1, g2] : [g2, g1];

    const iod = Math.hypot(center(sets.eyeB.contour).x - cA.x, center(sets.eyeB.contour).y - cA.y);
    const faceCx = center(sets.oval).x;
    const faceHalfW = (Math.max(...sets.oval.map((i) => P0[i].x)) - Math.min(...sets.oval.map((i) => P0[i].x))) / 2;
    const mouthCx = (P0[61].x + P0[291].x) / 2;
    const mouthHalfW = Math.abs(P0[291].x - P0[61].x) / 2;
    const lipLineY = P0[13].y;
    const baseGap = P0[14].y - P0[13].y;
    const lowerJaw = P0.map((p) => p.y > lipLineY + baseGap * 0.3); // 下唇、下巴、下颌：张嘴时一起往下
    const mouthPts = new Set([...sets.lipsOuter, ...sets.lipsInner]);

    function jaw(P, d) {
      for (let i = 0; i < P.length; i++) {
        if (!lowerJaw[i]) continue;
        const wx = clamp(1 - Math.abs(P0[i].x - faceCx) / (faceHalfW * 1.05), 0, 1) ** 0.7;
        P[i].y += d * wx;
      }
    }
    function blink(P, eye, t) {
      if (t <= 0) return;
      const lower = eye.lower.map((i) => P[i]).sort((a, b) => a.x - b.x);
      const lowerAt = (x) => {
        if (x <= lower[0].x) return lower[0].y;
        for (let k = 1; k < lower.length; k++) {
          if (x <= lower[k].x) return lerp(lower[k - 1].y, lower[k].y, (x - lower[k - 1].x) / (lower[k].x - lower[k - 1].x || 1));
        }
        return lower[lower.length - 1].y;
      };
      for (const i of eye.upper) P[i].y = lerp(P[i].y, lowerAt(P[i].x) - 0.5, clamp(t, 0, 1) * 0.97);
    }

    // 底模的示例人像在笑、露着牙；先把嘴合上，当作"自然表情"。
    const NEUTRAL = P0.map((p) => ({ ...p }));
    jaw(NEUTRAL, -baseGap * 0.92);

    /**
     * pose 参数（都可省略，默认 0）：
     *   yaw   度，正 = 被拍者向自己左边转头（鼻尖往图像右侧）
     *   pitch 度，正 = 抬头
     *   roll  度，正 = 在画面里顺时针歪头
     *   blinkA / blinkB 0–1，图像左侧 / 右侧那只眼闭合程度
     *   gazeX -1–1，正 = 眼珠看向图像右侧；gazeY 正 = 看下
     *   jaw 0–1 张嘴；smile 0–1 笑；brow 0–1 挑眉
     */
    function pose({ yaw = 0, pitch = 0, roll = 0, blinkA = 0, blinkB = 0, gazeX = 0, gazeY = 0, jaw: jawOpen = 0, smile = 0, brow = 0 } = {}) {
      const P = NEUTRAL.map((p) => ({ ...p }));

      // 表情：在没转头的脸上做
      if (jawOpen) jaw(P, jawOpen * iod * 0.55);
      if (smile) {
        for (const i of mouthPts) {
          const k = (P[i].x - mouthCx) / mouthHalfW; // -1 … 1
          P[i].x += Math.sign(k) * smile * mouthHalfW * 0.08 * Math.abs(k);
          P[i].y -= smile * mouthHalfW * 0.28 * k * k;
        }
      }
      if (brow) for (const i of [...sets.browA, ...sets.browB]) P[i].y -= brow * iod * 0.14;
      if (gazeX || gazeY) {
        for (const [ids, eye] of [[sets.irisA, sets.eyeA], [sets.irisB, sets.eyeB]]) {
          const w = Math.abs(P[eye.lower[0]].x - P[eye.lower[eye.lower.length - 1]].x);
          for (const i of ids) { P[i].x += gazeX * w * 0.2; P[i].y += gazeY * w * 0.12; }
        }
      }
      blink(P, sets.eyeA, blinkA);
      blink(P, sets.eyeB, blinkB);

      // 虹膜相对眼眶的位置（按眼宽归一化），转头后按这个比例放回去：模拟"转头时眼睛还盯着屏幕"。
      const eyeFrame = (Q, eye) => {
        // 以两个眼角的中点为眼眶中心：眼睑上的点深浅不一，转头时质心会偏，眼角最稳。
        const o = Q[eye.lower[0]], n = Q[eye.lower[eye.lower.length - 1]];
        return { c: { x: (o.x + n.x) / 2, y: (o.y + n.y) / 2 }, w: Math.hypot(n.x - o.x, n.y - o.y) || 1 };
      };
      const irisRel = [[sets.irisA, sets.eyeA], [sets.irisB, sets.eyeB]].map(([ids, eye]) => {
        const f = eyeFrame(P, eye);
        return { ids, eye, rel: ids.map((i) => ({ x: (P[i].x - f.c.x) / f.w, y: (P[i].y - f.c.y) / f.w })) };
      });

      // 头部 3D 旋转：绕鼻梁后方的点转，顺序 yaw → pitch → roll，正交投影。
      const pivot = { x: P[168].x, y: P[168].y, z: P[168].z + iod * 1.3 };
      const a = (-yaw * Math.PI) / 180, b = (pitch * Math.PI) / 180, r = (roll * Math.PI) / 180;
      const [ca, sa, cb, sb, cr, sr] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(r), Math.sin(r)];
      const R = P.map((p) => {
        let dx = p.x - pivot.x, dy = p.y - pivot.y, dz = p.z - pivot.z;
        [dx, dz] = [dx * ca + dz * sa, -dx * sa + dz * ca];
        [dy, dz] = [dy * cb + dz * sb, -dy * sb + dz * cb];
        [dx, dy] = [dx * cr - dy * sr, dx * sr + dy * cr];
        return { x: pivot.x + dx, y: pivot.y + dy, z: pivot.z + dz };
      });
      for (const { ids, eye, rel } of irisRel) {
        const f = eyeFrame(R, eye);
        ids.forEach((i, k) => {
          const { x: rx, y: ry } = rel[k];
          R[i].x = f.c.x + (rx * cr - ry * sr) * f.w;
          R[i].y = f.c.y + (rx * sr + ry * cr) * f.w;
        });
      }
      return R.map((p) => ({ x: p.x / width, y: p.y / height, z: p.z / width }));
    }

    return { pose, sets, width, height, aspect: width / height, iod };
  }

  return { SETS, createRig };
});
