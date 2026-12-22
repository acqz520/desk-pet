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
    const upperArm = U * 2.9, foreArm = U * 2.6, hand = U * 1.7;
    const thigh = U * 3.9, shin = U * 3.7, foot = U * 1.3;
    const bodyZ = chin.z + U * 0.6; // 躯干比下巴略靠后
    const pivot = { x: faceCx, y: hipY, z: bodyZ }; // 转身、侧倾都绕两髋中点

    const groundY = (() => { const g = leg({ x: 0, y: hipY, z: 0 }, 1, {}); return Math.max(g.A.y, g.heel.y, g.toe.y); })();

    // 摆手臂：abd 上臂离开躯干的角度（0 下垂，90 平举，180 举过头顶），
    // bend 肘弯（前臂相对上臂再往上翻多少度）
    function arm(S, side, { abd = 8, bend = 4, fwd = 0, foreFwd = 0 } = {}, handOpts = {}) {
      const out = side; // +1 = 图像右侧（被拍者左臂），-1 = 图像左侧
      const a = abd * D2R, b = (abd + bend) * D2R;
      // fwd / foreFwd：上臂 / 前臂往镜头前伸的角度（z 越小离镜头越近）
      const dirOf = (t, f) => ({ x: out * Math.sin(t) * Math.cos(f), y: Math.cos(t) * Math.cos(f), z: -Math.sin(f) });
      const u = dirOf(a, fwd * D2R), dir = dirOf(b, foreFwd * D2R);
      const E = { x: S.x + u.x * upperArm, y: S.y + u.y * upperArm, z: S.z + u.z * upperArm };
      const W = { x: E.x + dir.x * foreArm, y: E.y + dir.y * foreArm, z: E.z + dir.z * foreArm };
      const H = handPoints(W, dir, side, abd + bend, handOpts);
      return { E, W, P: H[17], I: H[5], T: H[2], H };
    }

    // 21 个手部关键点（MediaPipe Hand 编号）。curl：拇指到小指各自的弯曲程度 0（伸直）– 1（握紧）；spread：张开程度。
    // palm：手心朝向。'auto' = 下垂时朝大腿、举起来时朝镜头（都是放松时的自然朝向）。
    function handPoints(W, d, side, foreDeg, { curl = [0.15, 0.2, 0.22, 0.25, 0.28], spread = 0.5 } = {}) {
      const v = (o, ...terms) => terms.reduce((q, [vec, k]) => ({ x: q.x + vec.x * k, y: q.y + vec.y * k, z: q.z + vec.z * k }), o);
      const O = { x: 0, y: 0, z: 0 };
      const nrm = (q) => { const l = Math.hypot(q.x, q.y, q.z) || 1; return { x: q.x / l, y: q.y / l, z: q.z / l }; };
      const crs = (p, q) => ({ x: p.y * q.z - p.z * q.y, y: p.z * q.x - p.x * q.z, z: p.x * q.y - p.y * q.x });
      const k = Math.min(1, Math.max(0, (foreDeg - 50) / 60));
      // back：手背朝向。下垂时朝外侧，举起时背对镜头（z 正）
      let back = { x: side * (1 - k), y: 0, z: k };
      const bd = back.x * d.x + back.y * d.y + back.z * d.z;
      back = nrm(v(back, [d, -bd]));
      const c = crs(back, d);
      const across = { x: c.x * side, y: c.y * side, z: c.z * side }; // 食指 → 小指
      const H = [W];
      const chain = (root, dir, toward, lens, curls, base) => {
        let p = root; H[base] = p; let a = 0;
        lens.forEach((L, n) => { a += curls[n] * D2R; p = v(p, [dir, Math.cos(a) * L], [toward, Math.sin(a) * L]); H[base + 1 + n] = p; });
      };
      const palm = { x: -back.x, y: -back.y, z: -back.z };
      [[-0.32, 0.92, 0.95], [-0.1, 0.96, 1.05], [0.12, 0.92, 0.97], [0.32, 0.85, 0.78]].forEach(([off, up, len], f) => {
        const root = v(W, [d, hand * up * 0.52], [across, hand * off * 0.62]);
        const dir = nrm(v(O, [d, 1], [across, off * spread * 0.9]));
        const cu = curl[f + 1];
        chain(root, dir, palm, [hand * 0.27 * len, hand * 0.17 * len, hand * 0.13 * len], [80 * cu, 100 * cu, 65 * cu], 5 + f * 4);
      });
      // 拇指：伸开时往食指外侧斜伸，弯起来时横过手心
      const ct = curl[0];
      const t0 = nrm(v(O, [d, 0.75], [across, -0.75], [palm, 0.25]));
      const t1 = nrm(v(O, [d, 0.95 - 0.35 * ct], [across, -0.5 + 1.3 * ct], [palm, 0.15 + 0.6 * ct]));
      const t2 = nrm(v(O, [d, 1 - 0.8 * ct], [across, -0.35 + 1.8 * ct], [palm, 0.1 + 0.35 * ct]));
      H[1] = v(W, [t0, hand * 0.16]); H[2] = v(H[1], [t0, hand * 0.24]); H[3] = v(H[2], [t1, hand * 0.18]); H[4] = v(H[3], [t2, hand * 0.15]);
      return H;
    }

    // abd 往外侧抬、fwd 往前抬、knee 膝盖弯曲（度）
    function leg(H, side, { abd = 3, fwd = 0, knee = 0 } = {}) {
      const dirOf = (f) => ({ x: side * Math.sin(abd * D2R) * Math.cos(f), y: Math.cos(abd * D2R) * Math.cos(f), z: -Math.sin(f) });
      const add = (p, q, k) => ({ x: p.x + q.x * k, y: p.y + q.y * k, z: p.z + q.z * k });
      const f = fwd * D2R, g = (fwd - knee) * D2R;
      const K = add(H, dirOf(f), thigh), A = add(K, dirOf(g), shin);
      const pitch = g * 0.5, toe = { x: side * 0.12, y: -Math.sin(pitch), z: -Math.cos(pitch) };
      const heel = add(add(A, toe, -foot * 0.25), dirOf(g), foot * 0.25);
      return { K, A, heel, toe: add(heel, toe, foot) };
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
     *            还可带 fwd / foreFwd（上臂 / 前臂往镜头前伸）
     *   handL / handR { curl: [拇,食,中,无名,小], spread }
     *   legL / legR { abd, fwd, knee }；脚始终踩在地上，蹲下时整个人往下沉
     *   face     人脸关键点（FaceRig.pose 的输出），会随身体一起转
     * 返回 { pose, world, face, hands, handsLm }（hands 是左右手各 21 点米制坐标，handsLm 是归一化坐标；wide 是同一姿势站远拍全身时的归一化坐标）：pose / face 是归一化坐标（未镜像），world 是米制（原点两髋中点）。
     */
    function pose({ bodyYaw = 0, bodyRoll = 0, armL = {}, armR = {}, handL = {}, handR = {}, legL = {}, legR = {}, face = neutral } = {}) {
      const lS = { x: faceCx + halfShoulder, y: shoulderY, z: bodyZ };
      const rS = { x: faceCx - halfShoulder, y: shoulderY, z: bodyZ };
      const L = arm(lS, 1, armL, handL);
      const R = arm(rS, -1, armR, handR);
      const P = Array.from({ length: 33 }, () => ({ x: faceCx, y: chin.y, z: bodyZ }));
      Object.assign(P, {
        [IDS.lS]: lS, [IDS.rS]: rS, [IDS.lE]: L.E, [IDS.rE]: R.E, [IDS.lW]: L.W, [IDS.rW]: R.W,
        [IDS.lP]: L.P, [IDS.rP]: R.P, [IDS.lI]: L.I, [IDS.rI]: R.I, [IDS.lT]: L.T, [IDS.rT]: R.T,
        [IDS.lH]: { x: faceCx + halfHip, y: hipY, z: bodyZ }, [IDS.rH]: { x: faceCx - halfHip, y: hipY, z: bodyZ },
      });
      // 0–10 是脸上的点（鼻、眼、耳、嘴），用人脸关键点近似
      const F = face.map(px);
      [[0, 1], [2, 386], [5, 159], [7, 454], [8, 234], [9, 291], [10, 61]].forEach(([k, i]) => { P[k] = { ...F[i] }; });

      // 上半身绕髋转；腿只跟一小半转身、不跟侧倾
      const upper = rotateAll([...P, ...F, ...L.H, ...R.H], bodyYaw, bodyRoll);
      const body = upper.slice(0, 33);
      const LL = leg({ x: faceCx + halfHip, y: hipY, z: bodyZ }, 1, legL), RL = leg({ x: faceCx - halfHip, y: hipY, z: bodyZ }, -1, legR);
      const legPts = rotateAll([{ x: faceCx + halfHip, y: hipY, z: bodyZ }, { x: faceCx - halfHip, y: hipY, z: bodyZ }, LL.K, RL.K, LL.A, RL.A, LL.heel, RL.heel, LL.toe, RL.toe], bodyYaw * 0.4, 0);
      legPts.forEach((p, k) => { body[23 + k] = p; });
      const drop = groundY - Math.max(...body.slice(27, 33).map((p) => p.y));
      const norm = (p) => ({ x: p.x / width, y: (p.y + drop) / height, z: p.z / width, visibility: 0.99 });
      const meters = (p) => ({ x: ((p.x - pivot.x) / U) * M_PER_U, y: ((p.y - pivot.y) / U) * M_PER_U, z: ((p.z - pivot.z) / U) * M_PER_U, visibility: 0.99 });
      // 站远拍全身的机位：整个人缩到画面里（pose 是贴近拍半身的机位，手脚会出画面）
      const far = (p) => { const q = norm(p); return { ...q, x: 0.5 + (q.x - faceCx / width) * 0.33, y: 0.12 + q.y * 0.5, z: q.z * 0.33 }; };
      const n = 33 + F.length, HL = upper.slice(n, n + 21), HR = upper.slice(n + 21, n + 42);
      return {
        pose: body.map(norm),
        world: body.map(meters),
        face: upper.slice(33, n).map((p) => ({ x: p.x / width, y: (p.y + drop) / height, z: p.z / width })),
        hands: { left: HL.map(meters), right: HR.map(meters) },
        handsLm: { left: HL.map(norm), right: HR.map(norm) },
        wide: { pose: body.map(far), hands: { left: HL.map(far), right: HR.map(far) } },
      };
    }

    return { pose, IDS, pivot, unit: U, groundY };
  }

  return { IDS, createBodyRig };
});
