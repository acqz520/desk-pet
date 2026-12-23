// 全身换算：MediaPipe 的人体 33 点 + 每只手 21 点（3D 世界坐标）→ VRM 人形骨骼的局部旋转。
// 纯数学，不依赖 three.js，浏览器和 Node 单测共用。
//
// 坐标：MediaPipe 是 x 向图像右、y 向下、z 远离镜头；VRM 是 x 向角色左手边、y 向上、z 朝前（面向镜头）。
//   不镜像：(x, -y, -z)，被拍者左手 → 角色左手。
//   镜像（像照镜子）：(-x, -y, -z)，同时左右互换，被拍者左手 → 角色右手（都在屏幕左侧）。
// 骨骼用 three-vrm 的 normalized 骨骼：T 字姿势时所有骨骼的旋转都是单位四元数，所以「父骨骼世界旋转的逆 × 目标世界旋转」就是局部旋转。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BodySolver = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DEG = 180 / Math.PI;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---- 向量 [x,y,z] / 四元数 [x,y,z,w] ----
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const norm = (a) => { const l = len(a) || 1e-9; return [a[0] / l, a[1] / l, a[2] / l]; };
  const ID = [0, 0, 0, 1];
  const qmul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
  const qinv = (q) => [-q[0], -q[1], -q[2], q[3]];
  const qnorm = (q) => { const l = Math.hypot(...q) || 1e-9; return q.map((v) => v / l); };
  const qrot = (q, v) => { const t = cross(q, v).map((c) => c * 2); const u = cross(q, t); return [v[0] + q[3] * t[0] + u[0], v[1] + q[3] * t[1] + u[1], v[2] + q[3] * t[2] + u[2]]; };
  const axisAngle = (axis, rad) => { const s = Math.sin(rad / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(rad / 2)]; };
  const qangle = (q) => 2 * Math.acos(clamp(Math.abs(q[3]), 0, 1));
  const slerp = (a, b, t) => {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    const c = d < 0 ? b.map((v) => -v) : b; d = Math.abs(d);
    if (d > 0.9995) return qnorm(a.map((v, i) => v + (c[i] - v) * t));
    const th = Math.acos(d), s = Math.sin(th);
    return a.map((v, i) => (Math.sin((1 - t) * th) * v + Math.sin(t * th) * c[i]) / s);
  };
  const limit = (q, maxDeg) => { const a = qangle(q) * DEG; return a > maxDeg ? slerp(ID, q, maxDeg / a) : q; };
  // 把 from 转到 to 的最小旋转
  const swing = (from, to) => {
    const f = norm(from), t = norm(to), d = dot(f, t);
    if (d < -0.9999) { const ax = Math.abs(f[1]) < 0.9 ? cross(f, [0, 1, 0]) : cross(f, [1, 0, 0]); return axisAngle(norm(ax), Math.PI); }
    const c = cross(f, t); return qnorm([c[0], c[1], c[2], 1 + d]);
  };
  // q 里绕 axis 自转的部分
  const twistOf = (q, axis) => { const p = dot(q, axis); const t = [axis[0] * p, axis[1] * p, axis[2] * p, q[3]]; return Math.hypot(...t) < 1e-6 ? ID : qnorm(t); };
  // 三个正交轴（列向量）→ 四元数
  const fromBasis = (x, y, z) => {
    const m00 = x[0], m10 = x[1], m20 = x[2], m01 = y[0], m11 = y[1], m21 = y[2], m02 = z[0], m12 = z[1], m22 = z[2];
    const tr = m00 + m11 + m22; let s;
    if (tr > 0) { s = Math.sqrt(tr + 1) * 2; return [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4]; }
    if (m00 > m11 && m00 > m22) { s = Math.sqrt(1 + m00 - m11 - m22) * 2; return [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; }
    if (m11 > m22) { s = Math.sqrt(1 + m11 - m00 - m22) * 2; return [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s]; }
    s = Math.sqrt(1 + m22 - m00 - m11) * 2; return [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s];
  };
  // 以 main 为准、side 去掉 main 分量后组成的朝向
  const frame = (main, side) => { const a = norm(main); const b = norm(sub(side, a.map((v) => v * dot(side, a)))); return fromBasis(a, b, cross(a, b)); };
  // 躯干朝向 ↔ 偏航（正 = 转向 +x）、俯仰（正 = 前倾）、侧倾（正 = 往 +x 倒）
  const fromYPR = ({ yaw, pitch, roll }) => qmul(qmul(axisAngle([0, 1, 0], yaw / DEG), axisAngle([1, 0, 0], pitch / DEG)), axisAngle([0, 0, 1], -roll / DEG));
  const toYPR = (q) => {
    const z = qrot(q, [0, 0, 1]), x = qrot(q, [1, 0, 0]), y = qrot(q, [0, 1, 0]);
    return { yaw: Math.atan2(z[0], z[2]) * DEG, pitch: Math.asin(clamp(-z[1], -1, 1)) * DEG, roll: Math.atan2(-x[1], y[1]) * DEG };
  };
  const past = (d, dead) => Math.sign(d) * Math.max(0, Math.abs(d) - dead);

  const FINGERS = { Index: 5, Middle: 9, Ring: 13, Little: 17 };
  const VISIBLE = 0.5;
  const DEAD = { yaw: 5, pitch: 6, roll: 2 };
  // T 字姿势下的骨骼位置（没有传模型自己的 rest 时用，单测和兜底）
  function defaultRest() {
    const r = { hips: [0, 0.9, 0], spine: [0, 1, 0], chest: [0, 1.1, 0], neck: [0, 1.32, 0], head: [0, 1.4, 0] };
    for (const [side, s] of [['left', 1], ['right', -1]]) {
      Object.assign(r, {
        [side + 'UpperArm']: [s * 0.11, 1.27, 0], [side + 'LowerArm']: [s * 0.33, 1.27, 0], [side + 'Hand']: [s * 0.54, 1.27, 0],
        [side + 'UpperLeg']: [s * 0.08, 0.87, 0], [side + 'LowerLeg']: [s * 0.08, 0.51, 0], [side + 'Foot']: [s * 0.08, 0.1, 0], [side + 'Toes']: [s * 0.08, 0.04, 0.11],
        [side + 'ThumbMetacarpal']: [s * 0.547, 1.264, 0.016], [side + 'ThumbProximal']: [s * 0.582, 1.261, 0.046], [side + 'ThumbDistal']: [s * 0.605, 1.26, 0.063],
      });
      for (const [f, z] of [['Index', 0.02], ['Middle', 0.002], ['Ring', -0.014], ['Little', -0.03]]) {
        r[`${side}${f}Proximal`] = [s * 0.608, 1.27, z]; r[`${side}${f}Intermediate`] = [s * 0.64, 1.27, z]; r[`${side}${f}Distal`] = [s * 0.66, 1.27, z];
      }
    }
    return r;
  }

  /** dead：躯干转多少度以内当没动；visible：可信度多少算看得见；lean：人站直时算出来前倾几度（实时面捕靠校准得到，跟视频跳舞时整段量好传进来）；spread：把手腕的自转分给前臂（跟视频跳舞时要看着整段分，见 dance-bake.js） */
  function createBodySolver({ mirror = true, rest = defaultRest(), dead = DEAD, visible = VISIBLE, lean = 0, spread = true } = {}) {
    const R = (a, b) => norm(sub(rest[b], rest[a]));
    // 胸和胯各记各的零点：坐斜的时候两者歪的角度不一样
    const ZERO = { yaw: 0, pitch: 0, roll: 0 };
    const UPRIGHT = { ...ZERO, pitch: lean };
    const base = { chest: UPRIGHT, hips: UPRIGHT };
    const samples = { chest: [], hips: [] };
    function calibrate(part, v) {
      const list = samples[part];
      list.push(v); if (list.length > 20) list.shift();
      const avg = (k, m) => clamp(list.reduce((s, x) => s + x[k], 0) / list.length, -m, m);
      base[part] = { yaw: avg('yaw', 25), pitch: avg('pitch', 25), roll: avg('roll', 15) };
    }

    // 角色的 side 侧对应被拍者哪一侧
    const personSide = (side) => (mirror ? (side === 'left' ? 'right' : 'left') : side);
    const P = (p) => [mirror ? -p.x : p.x, -p.y, -p.z];
    const byHand = { left: false, right: false }; // 这条胳膊现在是不是靠手反推的（切换时错开一点，不来回跳）

    /** 只看得见手：肩是起点、手腕是终点，两段骨头长度已知，手肘只剩绕着「肩—腕」这根轴转的自由，按人的习惯定 */
    function reachArm(side, { rel, len: L }, hand, hint) {
      const w = P(rel), d = clamp(len(w), 0.3 * L, 0.985 * L), n = norm(w), L1 = 0.53 * L, L2 = 0.47 * L, out = side === 'left' ? 1 : -1;
      // 手肘自然往下、往外、略往后；前臂大致顺着手的方向，所以手肘在手指的反方向
      let pole = [out * 0.45, -1, -0.35];
      if (hand) { const h = norm(sub(P(hand[9]), P(hand[0]))); pole = pole.map((v, i) => v - 0.7 * h[i]); }
      if (hint) pole = pole.map((v, i) => v + hint[i]);
      const flat = sub(pole, n.map((v) => v * dot(pole, n))), side1 = len(flat) > 1e-3 ? norm(flat) : norm(cross(n, [0, 0, 1]));
      const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), r = Math.sqrt(Math.max(0, L1 * L1 - a * a));
      return { E: n.map((v, i) => v * a + side1[i] * r), W: n.map((v) => v * d) };
    }

    function solveHand(out, side, hand, armW, lowerLocal) {
      const H = hand.map(P);
      const s = side;
      const handRest = frame(sub(rest[s + 'MiddleProximal'], rest[s + 'Hand']), sub(rest[s + 'LittleProximal'], rest[s + 'IndexProximal']));
      const handW = qmul(frame(sub(H[9], H[0]), sub(H[17], H[5])), qinv(handRest));
      // 手腕自转的大半由前臂承担（真人也是前臂在转），否则手腕处的皮肤会拧成麻花
      const axis = R(s + 'LowerArm', s + 'Hand');
      let lower = lowerLocal, lowerW = qmul(armW, lower);
      const tw = twistOf(qmul(qinv(lowerW), handW), axis);
      if (spread) lower = qmul(lower, slerp(ID, tw, 0.7));
      lowerW = qmul(armW, lower);
      out[s + 'LowerArm'] = lower;
      const hl = limit(qmul(qinv(lowerW), handW), spread ? 95 : 180);
      out[s + 'Hand'] = hl;
      const hw = qmul(lowerW, hl);

      const palm = [0, -1, 0]; // T 字姿势手心朝下
      for (const [f, i] of Object.entries(FINGERS)) {
        const seg = [sub(H[i + 1], H[i]), sub(H[i + 2], H[i + 1]), sub(H[i + 3], H[i + 2])];
        const dir = R(`${s}${f}Proximal`, `${s}${f}Intermediate`);
        const prox = limit(swing(dir, qrot(qinv(handW), seg[0])), 100);
        out[`${s}${f}Proximal`] = prox;
        // 第二、三指节只能像合页一样往手心弯：不接受侧向和反向，识别噪声就不会把手指掰歪
        const hinge = norm(cross(dir, palm));
        let w = qmul(hw, prox);
        for (const [k, name] of [[1, 'Intermediate'], [2, 'Distal']]) {
          const c = cross(seg[k - 1], seg[k]);
          const a = Math.atan2(len(c) * Math.sign(dot(c, qrot(w, hinge)) || 1), dot(seg[k - 1], seg[k]));
          const q = axisAngle(hinge, clamp(a, 0, k === 1 ? 1.95 : 1.5));
          out[`${s}${f}${name}`] = q; w = qmul(w, q);
        }
      }
      let w = hw;
      const t0 = R(s + 'ThumbMetacarpal', s + 'ThumbProximal'), t1 = R(s + 'ThumbProximal', s + 'ThumbDistal');
      for (const [name, k, dir, max] of [['ThumbMetacarpal', 1, t0, 60], ['ThumbProximal', 2, t1, 70], ['ThumbDistal', 3, t1, 80]]) {
        const q = limit(swing(dir, qrot(qinv(w), sub(H[k + 1], H[k]))), max);
        out[s + name] = q; w = qmul(w, q);
      }
    }

    /**
     * pose：{ lm: 33 点（归一化，看 visibility 和是否出画面）, world: 33 点（米） }，没识别到传 null
     * hands：{ left, right } 被拍者左、右手的 21 点世界坐标，缺的传 null
     * reach：{ left, right } 只看得见手时，手腕相对肩膀的位置（见 handReach），缺的传 null
     * calibrating：校准中，把当前躯干朝向记成零点
     * 返回 { 骨骼名: 局部四元数 [x,y,z,w] }，只包含这一帧看得见的部位，其余由调用方回到待机姿势。
     */
    function solve({ pose, hands = {}, reach = {}, calibrating = false }) {
      const out = {};
      const arm = (side, chestW, E, Wr) => {
        out[side + 'UpperArm'] = swing(R(side + 'UpperArm', side + 'LowerArm'), qrot(qinv(chestW), E));
        const uaW = qmul(chestW, out[side + 'UpperArm']);
        out[side + 'LowerArm'] = limit(swing(R(side + 'LowerArm', side + 'Hand'), qrot(qinv(uaW), sub(Wr, E))), 150);
        const hand = hands[personSide(side)];
        if (hand) solveHand(out, side, hand, uaW, out[side + 'LowerArm']);
      };
      const armByHand = (side, chestW, hint) => { const r = reachArm(side, reach[personSide(side)], hands[personSide(side)], hint); arm(side, chestW, r.E, r.W); };
      const handsOnly = () => { for (const side of ['left', 'right']) { byHand[side] = !!reach[personSide(side)]; if (byHand[side]) armByHand(side, ID); } return out; };
      if (!pose || !pose.world || !pose.lm) return handsOnly();
      const W = pose.world.map(P);
      const seen = (i) => (pose.lm[i].visibility ?? 1) >= visible;
      const inFrame = (i) => pose.lm[i].y < 1.03 && pose.lm[i].y > -0.03 && pose.lm[i].x > -0.03 && pose.lm[i].x < 1.03;
      // 被拍者某侧的点号：左侧是奇数，右侧 +1
      const idx = (side, n) => n + (personSide(side) === 'left' ? 0 : 1);
      const at = (side, n) => W[idx(side, n)];
      const ok = (side, ...ns) => ns.every((n) => seen(idx(side, n)) && inFrame(idx(side, n)));
      if (!ok('left', 11) || !ok('right', 11)) return handsOnly();

      // ---- 躯干 ----
      const shX = sub(at('left', 11), at('right', 11));
      const hipsOk = seen(23) && seen(24) && inFrame(23) && inFrame(24);
      const up = hipsOk ? sub(mid(W[11], W[12]), mid(W[23], W[24])) : [0, 1, 0];
      const orient = (x) => { const X = norm(x); const Z = norm(cross(X, up)); return fromBasis(X, cross(Z, X), Z); };
      const raw = toYPR(orient(shX));
      if (!hipsOk) raw.pitch = 0;
      const rawHips = hipsOk ? toYPR(orient(sub(at('left', 23), at('right', 23)))) : null;
      if (calibrating) { calibrate('chest', raw); if (rawHips) calibrate('hips', rawHips); }
      const dz = (v, b) => fromYPR({ yaw: past(v.yaw - b.yaw, dead.yaw), pitch: clamp(past(v.pitch - b.pitch, dead.pitch), -30, 80), roll: past(v.roll - b.roll, dead.roll) });
      const chestW = dz(raw, base.chest);
      const legsOk = { left: hipsOk && ok('left', 25, 27), right: hipsOk && ok('right', 25, 27) };
      // 腿看得见才转胯；坐在桌前时只扭上半身
      const hipsW = legsOk.left || legsOk.right ? dz(rawHips, base.hips) : ID;
      out.hips = hipsW;
      const twist = qmul(qinv(hipsW), chestW);
      const half = slerp(ID, twist, 0.5);
      out.spine = half;
      out.chest = qmul(qinv(half), twist);

      // ---- 头（没有人脸数据时的兜底，由两耳和鼻尖估计） ----
      if (seen(0) && (seen(7) || seen(8))) {
        const X = norm(sub(at('left', 7), at('right', 7)));
        const f = sub(W[0], mid(W[7], W[8]));
        const Z = norm(sub(f, X.map((v) => v * dot(f, X))));
        const headW = qmul(fromBasis(X, cross(Z, X), Z), axisAngle([1, 0, 0], -12 / DEG)); // 鼻尖天然比耳朵低
        out.headFallback = limit(qmul(qinv(chestW), headW), 65);
      }

      // ---- 手臂、手 ----
      for (const side of ['left', 'right']) {
        const S = at(side, 11), E = sub(at(side, 13), S), Wr = sub(at(side, 15), S), e = pose.lm[idx(side, 13)];
        // 半身坐着、手肘贴着画面下沿时，模型猜的手肘不可靠，有手就以手为准；全身都看得见时手很小，还是信手肘
        const ev = e.visibility ?? 1, close = !ok(side, 23), back = byHand[side];
        const seesArm = ok(side, 13, 15) && (close ? ev > (back ? 0.87 : 0.8) && e.y < (back ? 0.86 : 0.9) : !back || ev > 0.65);
        byHand[side] = !seesArm && !!reach[personSide(side)];
        // 看不见手肘但看得见手：从手反推。人体模型猜的手肘有几分可信就参考几分
        if (byHand[side]) { const v = e.visibility ?? 1; armByHand(side, chestW, v > 0.15 ? norm(E).map((x) => x * v * 1.5) : null); continue; }
        // 只露出小臂、没认出手指：手肘用模型猜的。手腕要真在画面里才算，画面外的手腕模型也会猜一个、可信度能到 0.57
        const w = pose.lm[idx(side, 15)], wristOnly = (w.visibility ?? 1) >= 0.7 && w.y < 0.97 && w.x > 0.02 && w.x < 0.98;
        if (ok(side, 13, 15) || wristOnly) { arm(side, chestW, E, Wr); continue; }
        if (ok(side, 13)) out[side + 'UpperArm'] = swing(R(side + 'UpperArm', side + 'LowerArm'), qrot(qinv(chestW), E));
      }

      // ---- 腿、脚 ----
      for (const side of ['left', 'right']) {
        if (!legsOk[side]) continue;
        const ul = swing(R(side + 'UpperLeg', side + 'LowerLeg'), qrot(qinv(hipsW), sub(at(side, 25), at(side, 23))));
        const ulW = qmul(hipsW, ul);
        const ll = limit(swing(R(side + 'LowerLeg', side + 'Foot'), qrot(qinv(ulW), sub(at(side, 27), at(side, 25)))), 150);
        out[side + 'UpperLeg'] = ul; out[side + 'LowerLeg'] = ll;
        if (ok(side, 29, 31)) out[side + 'Foot'] = limit(swing([0, 0, 1], qrot(qinv(qmul(ulW, ll)), sub(at(side, 31), at(side, 29)))), 55);
      }
      return out;
    }
    return { solve, get baseline() { return base; }, recalibrate() { byHand.left = byHand.right = false; for (const k of ['chest', 'hips']) { samples[k].length = 0; base[k] = UPRIGHT; } } };
  }

  // 视角：画面高度 1 对应的焦距。笔记本摄像头竖直视角多在 43°–50°
  const FOCAL = 1.15;
  /** 画面上的一组点和它们的真实尺寸（米）相比，每米占多少画面高度。点越近，占得越多 */
  function perMetre(img, world, ids, aspect) {
    const spread = (get) => { const v = ids.map(get), m = v.reduce((a, b) => [a[0] + b[0] / v.length, a[1] + b[1] / v.length], [0, 0]); return Math.sqrt(v.reduce((q, b) => q + (b[0] - m[0]) ** 2 + (b[1] - m[1]) ** 2, 0)); };
    return spread((i) => [img[i].x * aspect, img[i].y]) / Math.max(spread((i) => [world[i].x, world[i].y]), 1e-4);
  }
  const PALM = [0, 1, 2, 5, 9, 13, 17];
  /**
   * 只看得见手（手肘、小臂在画面外）时，估出手腕相对同侧肩膀在哪（米，MediaPipe 的方向）。
   * 手在画面里多大 → 离镜头多远；肩膀的位置看人体模型，人体也没认出来就从脸往下推。
   * side：被拍者的哪只手。返回 { rel: {x,y,z}, len: 整条胳膊多长 }，没有脸也没有肩膀时返回 null。
   */
  function handReach({ hand, world, side, face, pose, aspect = 1 }) {
    if (!hand || !world) return null;
    const lift = (p, z) => ({ x: (p.x - 0.5) * aspect * z / FOCAL, y: (p.y - 0.5) * z / FOCAL, z });
    const d3 = (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y, ((a.z || 0) - (b.z || 0)) * aspect);
    const lm = pose && pose.lm, sees = lm && pose.world && [11, 12].every((i) => (lm[i].visibility ?? 1) >= VISIBLE);
    // 脸宽（两外眼角 8.9 厘米）和脸长（额头到下巴 17.7 厘米）各估一次，取平均
    const zFace = face ? FOCAL / ((d3(face[33], face[263]) / 0.089 + d3(face[10], face[152]) / 0.177) / 2) : null;
    if (!zFace && !sees) return null;
    const own = side === 'left' ? 11 : 12;
    let S, L = 0.53;
    if (sees) {
      const z = zFace ? zFace + 0.05 : FOCAL / perMetre(lm, pose.world, [0, 7, 8, 11, 12], aspect), a = pose.world[11], b = pose.world[12];
      S = lift(lm[own], z); S.z += pose.world[own].z - (a.z + b.z) / 2;
      L = clamp(1.4 * Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), 0.34, 0.6);
    } else {
      const eye = lift({ x: (face[33].x + face[263].x) / 2, y: (face[33].y + face[263].y) / 2 }, zFace);
      S = { x: eye.x + (side === 'left' ? 0.17 : -0.17), y: eye.y + 0.25, z: eye.z + 0.05 };
    }
    // 离镜头近的手在画面里会偏高偏外；角色是从远处看的，全按透视还原反而和镜子里看到的对不上，所以取一半
    const zHand = FOCAL / perMetre(hand, world, PALM, aspect), W = { ...lift(hand[0], (zHand + S.z) / 2), z: zHand };
    return { rel: { x: W.x - S.x, y: W.y - S.y, z: clamp(W.z - S.z, -L, 0) }, len: L }; // 手不会在肩膀后面：估出来在后面，多半是手比常人小
  }

  /**
   * 把识别到的手按离人体两个手腕的远近分给左右手（识别模型自带的左右标签在镜像、背对时会错）。
   * labels：手部模型认为是被拍者的哪只手。人体模型看不见手腕时（只露手）靠它分。
   */
  function assignHands(handLms, handWorlds, poseLm, aspect = 1, labels = null) {
    const out = { left: null, right: null };
    if (!handLms) return out;
    const used = new Set();
    if (poseLm) near();
    if (labels) handLms.forEach((_, k) => {
      if (used.has(k)) return;
      const side = labels[k], free = !out[side] ? side : null; // 两只手都标成同一边时，后一只给另一边
      const to = free || (labels.filter((l) => l === side).length > 1 ? (side === 'left' ? 'right' : 'left') : null);
      if (to && !out[to]) { out[to] = handWorlds[k]; used.add(k); }
    });
    return out;
    function near() {
    const d = (h, i) => Math.hypot((h[0].x - poseLm[i].x) * aspect, h[0].y - poseLm[i].y);
    const pairs = [];
    const shown = (i) => !labels || ((poseLm[i].visibility ?? 1) >= VISIBLE && poseLm[i].y < 1.03);
    handLms.forEach((h, k) => { if (shown(15)) pairs.push([d(h, 15), k, 'left']); if (shown(16)) pairs.push([d(h, 16), k, 'right']); });
    pairs.sort((a, b) => a[0] - b[0]);
    for (const [dist, k, side] of pairs) if (dist < 0.2 && !out[side] && !used.has(k)) { out[side] = handWorlds[k]; used.add(k); }
    }
  }

  /**
   * 一组关键点的去抖：不动时压得狠，动得快时几乎不压，跳舞时手脚才跟得上。
   * x、y、z 共用同一个强度（按三维速度算），方向不会被压歪；可信度低的点多压一点。隔太久没更新就重新开始。
   * cutoff：静止时的截止频率（Hz）；gain：速度每快 1 米/秒，截止频率加多少。
   */
  function createPointSmoother({ cutoff = 1.5, gain = 6, gapMs = 300 } = {}) {
    let last = null, speed = [], t0 = 0;
    const alpha = (fc, dt) => { const r = 2 * Math.PI * fc * dt; return r / (r + 1); };
    return {
      reset() { last = null; },
      next(pts, t) {
        if (!pts) return pts;
        const dt = (t - t0) / 1000;
        if (!last || last.length !== pts.length || dt > gapMs / 1000 || dt <= 0) { last = pts.map((p) => ({ ...p })); speed = pts.map(() => [0, 0, 0]); t0 = t; return last; }
        t0 = t;
        last = pts.map((p, i) => {
          const q = last[i], v = speed[i], a = alpha(2.5, dt);
          v[0] += a * ((p.x - q.x) / dt - v[0]); v[1] += a * ((p.y - q.y) / dt - v[1]); v[2] += a * ((p.z - q.z) / dt - v[2]);
          const k = alpha((cutoff + gain * Math.hypot(...v)) * (0.35 + 0.65 * (p.visibility ?? 1)), dt);
          return { ...p, x: q.x + k * (p.x - q.x), y: q.y + k * (p.y - q.y), z: q.z + k * (p.z - q.z) };
        });
        return last;
      },
    };
  }

  // 左右成对的点（脸 1–10、肩到脚 11–32）
  const PAIR = Array.from({ length: 33 }, (_, i) => (i === 0 ? 0 : i <= 3 ? i + 3 : i <= 6 ? i - 3 : i % 2 ? i + 1 : i - 1));
  /**
   * 快动作时模型偶尔有一两帧把正面认成背面（左右对调），角色会猛地转身再转回来。
   * 真转身时肩膀在画面里会先变窄再翻过来；肩膀还很宽就突然翻面的，把左右换回来。连续半秒都是反的才信。
   */
  function createFlipGuard() {
    let facing = 0, since = null;
    return {
      reset() { facing = 0; since = null; },
      next({ lm, world }, t) {
        const a = world[11], b = world[12], c = (a.x - b.x) / Math.max(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), 1e-4);
        if (Math.abs(c) < 0.5) { facing = c; since = null; return { lm, world }; } // 侧身：接下来朝哪边转都可能
        if (!facing || Math.abs(facing) < 0.5 || Math.sign(c) === Math.sign(facing)) { facing = c; since = null; return { lm, world }; }
        since ??= t;
        if (t - since > 500) { facing = c; since = null; return { lm, world }; }
        return { lm: PAIR.map((i) => lm[i]), world: PAIR.map((i) => world[i]) };
      },
    };
  }

  /**
   * 单个摄像头看不出前后，模型常把胳膊、小腿猜得过于朝前。骨头长度是固定的：
   * 画面里看着越长，前后能歪的就越少。左右上下用画面里的位置，前后超出骨头长度允许的部分收回来。
   */
  function createDepthFix() {
    const CHAINS = [[11, 13, 15], [12, 14, 16], [23, 25, 27], [24, 26, 28]], TAIL = { 15: [17, 19, 21], 16: [18, 20, 22], 27: [29, 31], 28: [30, 32] }, L = {};
    let k = null;
    return {
      reset() { k = null; for (const i of Object.keys(L)) delete L[i]; },
      next(lm, world, aspect) {
        const core = [11, 12, 23, 24, 25, 26, 27, 28];
        if (!core.every((i) => (lm[i].visibility ?? 1) >= VISIBLE && lm[i].y < 1.03)) return world; // 看不全时量不准一米有多长
        const now = perMetre(lm, world, core, aspect); k = k === null ? now : k + (now - k) * 0.15;
        const out = world.map((p) => ({ ...p }));
        for (const [r, m, e] of CHAINS) for (const [a, b] of [[r, m], [m, e]]) {
          const w = { x: world[b].x - world[a].x, y: world[b].y - world[a].y, z: world[b].z - world[a].z }, wl = Math.hypot(w.x, w.y, w.z);
          let x = (lm[b].x - lm[a].x) * aspect / k, y = (lm[b].y - lm[a].y) / k; const d = Math.hypot(x, y);
          // 骨头多长：从模型给的长度起步，画面里见过更长的就跟着变长
          const old = L[b] ?? wl; L[b] = clamp(d > old ? old + (d - old) * 0.15 : old + (wl - old) * 0.01, wl * 0.8, wl * 1.3);
          const cut = d > L[b] ? L[b] / d : 1; x *= cut; y *= cut;
          const room = Math.sqrt(Math.max(0, (L[b] * 1.02) ** 2 - x * x - y * y)), z = clamp(w.z, -room, room);
          out[b] = { ...world[b], x: out[a].x + x, y: out[a].y + y, z: out[a].z + z };
        }
        for (const [j, tail] of Object.entries(TAIL)) for (const i of tail) for (const q of ['x', 'y', 'z']) out[i][q] = world[i][q] - world[j][q] + out[j][q];
        return out;
      },
    };
  }

  /**
   * 整个人的移动：左右走了多远、跳起来多高（米）。人体模型的三维坐标以胯为原点，人走动、起跳时它不变，所以要另外从画面里量。
   * 两只脚都看得见才算；返回 { x 正 = 图像右侧, lift 离地 }，看不见脚返回 null。
   */
  function createRootTracker() {
    const BODY = [11, 12, 23, 24, 25, 26, 27, 28];
    let k = 0, x0 = null, ground = null, t0 = 0;
    return {
      reset() { x0 = ground = null; k = 0; },
      update(lm, world, aspect, t) {
        const sees = lm && world && BODY.every((i) => (lm[i].visibility ?? 1) >= VISIBLE && lm[i].y < 1.03);
        if (!sees) { if (t - t0 > 1000) x0 = ground = null; return null; }
        const dt = clamp((t - t0) / 1000, 0, 0.2), fresh = ground === null; t0 = t;
        const now = perMetre(lm, world, BODY, aspect); k = fresh ? now : k + (now - k) * (1 - Math.exp(-dt / 0.4));
        const x = ((lm[23].x + lm[24].x) / 2) * aspect, foot = Math.max(...[27, 28, 29, 30, 31, 32].map((i) => lm[i].y));
        if (fresh) { x0 = x; ground = foot; }
        x0 += (x - x0) * (1 - Math.exp(-dt / 5)); // 站到一边不走了，慢慢回到中间
        // 地面在画面里的高度：脚更低就马上跟（人走近了），更高时慢慢跟（可能是跳起来，也可能是往后退）
        ground += (foot - ground) * (1 - Math.exp(-dt / (foot > ground ? 0.05 : 1.5)));
        const up = (ground - foot) / k;
        return { x: (x - x0) / k, lift: clamp((up - 0.05) * 1.15, 0, 0.6) };
      },
    };
  }

  /**
   * 人体和人脸是两个模型各认各的，拿脸核对身体：手臂挡住上身时人体模型会认错，可信度却照样报 1。
   * 以脸的方向为准：两肩左右要和两眼一致，肩膀要在脸下方，躯干和头的方向相差不超过 75°。
   */
  function plausible(poseLm, faceLm, aspect = 1) {
    if (!poseLm || !faceLm) return true;
    const F = (i) => [faceLm[i].x * aspect, faceLm[i].y], B = (i) => [poseLm[i].x * aspect, poseLm[i].y];
    const m = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d = (a, b) => [a[0] - b[0], a[1] - b[1]], dp = (a, b) => a[0] * b[0] + a[1] * b[1];
    const unit = (a) => { const l = Math.hypot(...a) || 1e-9; return [a[0] / l, a[1] / l]; };
    const right = unit(d(F(263), F(33))), down = [-right[1], right[0]];
    if (dp(d(B(11), B(12)), right) <= 0) return false;
    const sh = m(B(11), B(12));
    if (dp(d(sh, m(F(33), F(263))), down) <= 0) return false;
    if (poseLm[23].visibility > VISIBLE && poseLm[24].visibility > VISIBLE) {
      if (dp(unit(d(m(B(23), B(24)), sh)), down) < Math.cos(75 / DEG)) return false;
    }
    return true;
  }

  return { createBodySolver, assignHands, handReach, perMetre, createPointSmoother, createRootTracker, createFlipGuard, createDepthFix, plausible, defaultRest, math: { qmul, qinv, qrot, slerp, qangle, axisAngle, norm, sub, dot, cross, ID } };
});
