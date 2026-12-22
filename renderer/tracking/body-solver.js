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

  function createBodySolver({ mirror = true, rest = defaultRest() } = {}) {
    const R = (a, b) => norm(sub(rest[b], rest[a]));
    // 胸和胯各记各的零点：坐斜的时候两者歪的角度不一样
    const ZERO = { yaw: 0, pitch: 0, roll: 0 };
    const base = { chest: ZERO, hips: ZERO };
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

    function solveHand(out, side, hand, armW, lowerLocal) {
      const H = hand.map(P);
      const s = side;
      const handRest = frame(sub(rest[s + 'MiddleProximal'], rest[s + 'Hand']), sub(rest[s + 'LittleProximal'], rest[s + 'IndexProximal']));
      const handW = qmul(frame(sub(H[9], H[0]), sub(H[17], H[5])), qinv(handRest));
      // 手腕自转的大半由前臂承担（真人也是前臂在转），否则手腕处的皮肤会拧成麻花
      const axis = R(s + 'LowerArm', s + 'Hand');
      let lower = lowerLocal, lowerW = qmul(armW, lower);
      const tw = twistOf(qmul(qinv(lowerW), handW), axis);
      lower = qmul(lower, slerp(ID, tw, 0.7));
      lowerW = qmul(armW, lower);
      out[s + 'LowerArm'] = lower;
      const hl = limit(qmul(qinv(lowerW), handW), 95);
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
     * calibrating：校准中，把当前躯干朝向记成零点
     * 返回 { 骨骼名: 局部四元数 [x,y,z,w] }，只包含这一帧看得见的部位，其余由调用方回到待机姿势。
     */
    function solve({ pose, hands = {}, calibrating = false }) {
      const out = {};
      if (!pose || !pose.world || !pose.lm) return out;
      const W = pose.world.map(P);
      const seen = (i) => (pose.lm[i].visibility ?? 1) >= VISIBLE;
      const inFrame = (i) => pose.lm[i].y < 1.03 && pose.lm[i].y > -0.03 && pose.lm[i].x > -0.03 && pose.lm[i].x < 1.03;
      // 被拍者某侧的点号：左侧是奇数，右侧 +1
      const idx = (side, n) => n + (personSide(side) === 'left' ? 0 : 1);
      const at = (side, n) => W[idx(side, n)];
      const ok = (side, ...ns) => ns.every((n) => seen(idx(side, n)) && inFrame(idx(side, n)));
      if (!ok('left', 11) || !ok('right', 11)) return out;

      // ---- 躯干 ----
      const shX = sub(at('left', 11), at('right', 11));
      const hipsOk = seen(23) && seen(24) && inFrame(23) && inFrame(24);
      const up = hipsOk ? sub(mid(W[11], W[12]), mid(W[23], W[24])) : [0, 1, 0];
      const orient = (x) => { const X = norm(x); const Z = norm(cross(X, up)); return fromBasis(X, cross(Z, X), Z); };
      const raw = toYPR(orient(shX));
      if (!hipsOk) raw.pitch = 0;
      const rawHips = hipsOk ? toYPR(orient(sub(at('left', 23), at('right', 23)))) : null;
      if (calibrating) { calibrate('chest', raw); if (rawHips) calibrate('hips', rawHips); }
      const dz = (v, b) => fromYPR({ yaw: past(v.yaw - b.yaw, DEAD.yaw), pitch: clamp(past(v.pitch - b.pitch, DEAD.pitch), -30, 80), roll: past(v.roll - b.roll, DEAD.roll) });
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
        if (!ok(side, 13)) continue;
        const S = at(side, 11), E = at(side, 13), Wr = at(side, 15);
        const ua = swing(R(side + 'UpperArm', side + 'LowerArm'), qrot(qinv(chestW), sub(E, S)));
        out[side + 'UpperArm'] = ua;
        if (!ok(side, 15)) continue;
        const uaW = qmul(chestW, ua);
        const la = limit(swing(R(side + 'LowerArm', side + 'Hand'), qrot(qinv(uaW), sub(Wr, E))), 150);
        out[side + 'LowerArm'] = la;
        const hand = hands[personSide(side)];
        if (hand) solveHand(out, side, hand, uaW, la);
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
    return { solve, get baseline() { return base; }, recalibrate() { for (const k of ['chest', 'hips']) { samples[k].length = 0; base[k] = ZERO; } } };
  }

  /** 把识别到的手按离人体两个手腕的远近分给左右手（识别模型自带的左右标签在镜像、背对时会错）。 */
  function assignHands(handLms, handWorlds, poseLm, aspect = 1) {
    const out = { left: null, right: null };
    if (!poseLm || !handLms) return out;
    const d = (h, i) => Math.hypot((h[0].x - poseLm[i].x) * aspect, h[0].y - poseLm[i].y);
    const pairs = [];
    handLms.forEach((h, k) => { pairs.push([d(h, 15), k, 'left'], [d(h, 16), k, 'right']); });
    pairs.sort((a, b) => a[0] - b[0]);
    const used = new Set();
    for (const [dist, k, side] of pairs) if (dist < 0.2 && !out[side] && !used.has(k)) { out[side] = handWorlds[k]; used.add(k); }
    return out;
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

  return { createBodySolver, assignHands, plausible, defaultRest, math: { qmul, qinv, qrot, slerp, qangle, axisAngle, norm, sub, dot, cross, ID } };
});
