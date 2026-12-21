// 演示用的"假身体"：接在 FaceRig 的人脸下面的一副 3D 骨架（肩、肘、腕、手、髋），
// 输出和 MediaPipe Pose Landmarker 同格式的 33 个点（landmarks 归一化 + worldLandmarks 米制），
// 并把身体的转动和侧倾同样施加到人脸关键点上（头长在身体上）。浏览器和 Node 单测共用。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BodyRig = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // MediaPipe Pose 编号：11/12 左右肩（左 = 被拍者左边 = 图像右侧），13/14 肘，15/16 腕，
  // 17/18 小指根，19/20 食指根，21/22 拇指，23/24 髋。
  const IDS = { lS: 11, rS: 12, lE: 13, rE: 14, lW: 15, rW: 16, lP: 17, rP: 18, lI: 19, rI: 20, lT: 21, rT: 22, lH: 23, rH: 24 };
  const D2R = Math.PI / 180;

  /**
   * faceRig：FaceRig.createRig 的结果（用它的尺寸、两眼间距、下巴位置来定身体比例）。
   */
  function createBodyRig(faceRig) {
    const { width, height, iod } = faceRig;
    const neutral = faceRig.pose({});
    const px = (p) => ({ x: p.x * width, y: p.y * height, z: p.z * width });
    const chin = px(neutral[152]);
    const faceCx = px(neutral[168]).x;
    const U = iod; // 长度单位：两眼间距（成人约 6.3 cm）
    const M_PER_U = 0.063;

    // 静止姿势下的骨架（像素坐标，z 与 x 同尺度，越大越远）
    const shoulderY = chin.y + U * 1.1;
    const hipY = shoulderY + U * 4.6;
    const halfShoulder = U * 2.3, halfHip = U * 1.5;
    const upperArm = U * 2.9, foreArm = U * 2.6, hand = U * 0.9;
    const bodyZ = chin.z + U * 0.6; // 躯干比下巴略靠后
    const pivot = { x: faceCx, y: hipY, z: bodyZ }; // 转身、侧倾都绕两髋中点

    // 在身体平面内摆手臂：abd 上臂离开躯干的角度（0 下垂，90 平举，180 举过头顶），
    // bend 肘弯（前臂相对上臂再往上翻多少度）
    function arm(S, side, abd, bend) {
      const out = side; // +1 = 图像右侧（被拍者左臂），-1 = 图像左侧
      const a = abd * D2R, b = (abd + bend) * D2R;
      const E = { x: S.x + out * upperArm * Math.sin(a), y: S.y + upperArm * Math.cos(a), z: S.z };
      const W = { x: E.x + out * foreArm * Math.sin(b), y: E.y + foreArm * Math.cos(b), z: E.z };
      const dir = { x: out * Math.sin(b), y: Math.cos(b) };
      const perp = { x: -dir.y, y: dir.x };
      const at = (k, s) => ({ x: W.x + dir.x * hand * k + perp.x * hand * s * out, y: W.y + dir.y * hand * k + perp.y * hand * s * out, z: W.z });
      return { E, W, P: at(0.85, -0.35), I: at(0.95, 0.3), T: at(0.45, 0.55) };
    }

    function rotateAll(points, yawDeg, rollDeg) {
      const a = -yawDeg * D2R, r = rollDeg * D2R; // 和 FaceRig 同一约定：yaw 正 = 向自己左边转
      const [ca, sa, cr, sr] = [Math.cos(a), Math.sin(a), Math.cos(r), Math.sin(r)];
      return points.map((p) => {
        let dx = p.x - pivot.x, dy = p.y - pivot.y, dz = p.z - pivot.z;
        [dx, dz] = [dx * ca + dz * sa, -dx * sa + dz * ca];
        [dx, dy] = [dx * cr - dy * sr, dx * sr + dy * cr];
        return { x: pivot.x + dx, y: pivot.y + dy, z: pivot.z + dz };
      });
    }

    /**
     * opts：
     *   bodyYaw  度，正 = 整个上半身向自己左边转
     *   bodyRoll 度，正 = 画面里顺时针侧倾
     *   armL / armR { abd, bend }：被拍者左 / 右臂（左臂在图像右侧），默认自然下垂
     *   face     人脸关键点（FaceRig.pose 的输出），会随身体一起转
     * 返回 { pose, world, face }：pose / face 是归一化坐标（未镜像），world 是米制（原点两髋中点）。
     */
    function pose({ bodyYaw = 0, bodyRoll = 0, armL = {}, armR = {}, face = neutral } = {}) {
      const lS = { x: faceCx + halfShoulder, y: shoulderY, z: bodyZ };
      const rS = { x: faceCx - halfShoulder, y: shoulderY, z: bodyZ };
      const L = arm(lS, 1, armL.abd ?? 8, armL.bend ?? 4);
      const R = arm(rS, -1, armR.abd ?? 8, armR.bend ?? 4);
      const P = Array.from({ length: 33 }, () => ({ x: faceCx, y: chin.y, z: bodyZ }));
      Object.assign(P, {
        [IDS.lS]: lS, [IDS.rS]: rS, [IDS.lE]: L.E, [IDS.rE]: R.E, [IDS.lW]: L.W, [IDS.rW]: R.W,
        [IDS.lP]: L.P, [IDS.rP]: R.P, [IDS.lI]: L.I, [IDS.rI]: R.I, [IDS.lT]: L.T, [IDS.rT]: R.T,
        [IDS.lH]: { x: faceCx + halfHip, y: hipY, z: bodyZ }, [IDS.rH]: { x: faceCx - halfHip, y: hipY, z: bodyZ },
      });
      // 0–10 是脸上的点（鼻、眼、耳、嘴），用人脸关键点近似
      const F = face.map(px);
      [[0, 1], [2, 159], [5, 386], [7, 234], [8, 454], [9, 61], [10, 291]].forEach(([k, i]) => { P[k] = { ...F[i] }; });

      const body = rotateAll(P, bodyYaw, bodyRoll);
      const faceOut = rotateAll(F, bodyYaw, bodyRoll);
      const norm = (p) => ({ x: p.x / width, y: p.y / height, z: p.z / width, visibility: 0.99 });
      return {
        pose: body.map(norm),
        world: body.map((p) => ({ x: ((p.x - pivot.x) / U) * M_PER_U, y: ((p.y - pivot.y) / U) * M_PER_U, z: ((p.z - pivot.z) / U) * M_PER_U, visibility: 0.99 })),
        face: faceOut.map((p) => ({ x: p.x / width, y: p.y / height, z: p.z / width })),
      };
    }

    return { pose, IDS, pivot, unit: U };
  }

  return { IDS, createBodyRig };
});
