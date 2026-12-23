// 把纠错后的一段舞（dance-clean.js）整段换算成每根骨头每帧的旋转，再在旋转上做一遍连贯处理。纯数学，浏览器和 Node 单测共用。
// 关键点已经很平顺，换算成旋转后仍会突变：手掌翻过半圈时前臂的自转正负对调、手一会儿认到一会儿认不到、脸和耳朵估的头来回切换。这些只有看着整段才接得上。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./body-solver.js'), require('./dance-clean.js'));
  else root.DanceBake = factory(root.BodySolver, root.DanceClean);
})(typeof self !== 'undefined' ? self : this, function (BodySolver, DanceClean) {
  'use strict';
  const { qmul, qinv, slerp, qangle, axisAngle, norm, sub, dot, ID } = BodySolver.math, { steady, blur, whittaker, stiff } = DanceClean.math;
  const DEG = 180 / Math.PI, clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), ease = (t) => t * t * (3 - 2 * t), gapOf = (a, b) => qangle(qmul(qinv(a), b)) * DEG;
  const unit = (q) => { const l = Math.hypot(...q) || 1e-9; return q.map((v) => v / l); };
  const FACE_HZ = [1.2, 4], BODY_HZ = [2, 5], HAND_HZ = [1, 3.5]; // [静止时, 最快时] 留多少 Hz 以内的动作

  /** 忽然转走、不到半秒又转回来的不要：和前后各 1/4 秒里最居中的那个角度比 */
  function dropOdd(list, fps, max) {
    const R = Math.round(fps * 0.25), way = [0]; for (let i = 1; i < list.length; i++) way.push(way[i - 1] + (list[i] && list[i - 1] ? gapOf(list[i - 1], list[i]) : 1e3)); // 一路转了多少度
    return list.map((q, i) => {
      if (!q) return null; if (i >= R && i + R < list.length && way[i + R] - way[i - R] < max) return q; // 前后半秒总共也没转多少，不用细比
      const near = []; for (let k = Math.max(0, i - R); k <= Math.min(list.length - 1, i + R); k++) if (list[k]) near.push(list[k]);
      if (near.length < 4) return null; // 孤零零认到几帧，多半是认错
      let best = null, low = Infinity; for (const a of near) { let s = 0; for (const b of near) s += Math.min(90, gapOf(a, b)); if (s < low) { low = s; best = a; } }
      return gapOf(q, best) > max ? null : q;
    });
  }
  /** 缺的帧补上：短的两头连起来；长的先慢慢放回自然姿势 home，快认到时再慢慢抬起来 */
  function fill(list, fps, home) {
    const n = list.length, out = [...list], hold = Math.round(fps * 0.8), go = Math.round(fps * 0.5); let last = -1;
    if (!list.some(Boolean)) return null;
    for (let i = 0; i <= n; i++) {
      if (i < n && !list[i]) continue;
      if (i - last > 1) for (let k = last + 1; k < i; k++) {
        const a = last >= 0 ? list[last] : null, b = i < n ? list[i] : null, len = i - last;
        if (a && b && len <= hold) { out[k] = slerp(a, b, ease((k - last) / len)); continue; }
        const u = a ? Math.min(1, (k - last) / go) : 1, v = b ? Math.min(1, (i - k) / go) : 1; out[k] = u < v ? slerp(a, home, ease(u)) : v < 1 ? slerp(b, home, ease(v)) : home;
      }
      last = i;
    }
    return out;
  }
  /** 四元数去抖：q 和 -q 是同一个角度，先统一成连续的 */
  function calm(list, fps, hz) {
    let p = list[0]; const even = list.map((q) => { p = q[0] * p[0] + q[1] * p[1] + q[2] * p[2] + q[3] * p[3] < 0 ? q.map((v) => -v) : q; return p; });
    const c = steady([0, 1, 2, 3].map((k) => even.map((q) => q[k])), fps, { hz, fast: 4 }); return even.map((_, i) => unit(c.map((v) => v[i])));
  }
  /** 手掌相对前臂的旋转里，绕前臂自转了多少度。整段连着看：转过半圈就继续往上加，不会突然从 +180 跳到 -180 */
  function rollOf(list, axis) {
    let last = null; const raw = list.map((q) => { const p = dot(q, axis); return Math.hypot(p, q[3]) < 0.35 ? null : 2 * Math.atan2(p, q[3]); }); // 手腕折得太厉害时分不出自转
    const out = raw.map((a) => { if (a === null) return null; if (last !== null) a += Math.round((last - a) / (2 * Math.PI)) * 2 * Math.PI; last = a; return a; });
    const got = out.filter((a) => a !== null).sort((a, b) => a - b); if (!got.length) return out.map(() => 0);
    const shift = Math.round(got[got.length >> 1] / (2 * Math.PI)) * 2 * Math.PI; let prev = -1; // 整段落在最顺手的那一圈里
    for (let i = 0; i <= out.length; i++) { if (i < out.length && out[i] === null) continue; for (let k = prev + 1; k < i; k++) { const a = prev >= 0 ? out[prev] : null, b = i < out.length ? out[i] : null; out[k] = a === null ? b : b === null ? a : a + ((b - a) * (k - prev)) / (i - prev); } prev = i; }
    return out.map((a) => a - shift);
  }

  /** 头：看得见脸用脸的角度，侧过去、背过去用耳朵和鼻子估。两种来源差着几度，切换时用三分之一秒过渡 */
  function headTrack(frames, bones, fps) {
    const euler = (x, y, z) => qmul(qmul(axisAngle([0, 1, 0], y), axisAngle([1, 0, 0], x)), axisAngle([0, 0, 1], z)), R = 1 / DEG;
    const face = frames.map((f, i) => {
      const p = f.params; if (!p) return null; const b = bones[i]; // 脸的角度是相对镜头的，换成相对胸口的；脖子最多转 80 度
      const q = qmul(qinv(qmul(qmul(b.hips || ID, b.spine || ID), b.chest || ID)), euler(-p.ParamAngleY * R, p.ParamAngleX * R, -p.ParamAngleZ * R)), a = qangle(q) * DEG; return a > 80 ? slerp(ID, q, 80 / a) : q;
    });
    const ears = bones.map((b) => b.headFallback || null), trust = blur(frames.map((f, i) => (!f.params ? 0 : !ears[i] ? 1 : 1 - clamp((Math.abs(f.params.ParamAngleX) - 18) / 10, 0, 1))), fps * 0.12); // 脸的角度到 30 度就封顶，再侧就看耳朵
    const A = fill(face, fps, ID), B = fill(ears, fps, ID); if (!A && !B) return null;
    return calm(frames.map((_, i) => (!A ? B[i] : !B ? A[i] : slerp(B[i], A[i], clamp(trust[i], 0, 1)))), fps, FACE_HZ);
  }

  /** 走得比 roam 远时：小步照走，慢慢飘远的部分拉回中间。硬拦在边上的话，脚还在走、人不动，就成了原地打滑 */
  function stayNear(x, roam, fps) {
    for (const hz of [0, 0.05, 0.1, 0.2, 0.4]) { const drift = hz ? whittaker([x], x.map(() => 1), x.map(() => stiff(hz, fps)))[0] : x.map(() => 0), y = x.map((v, i) => v - drift[i]); if (Math.max(...y.map(Math.abs)) <= roam) return y; }
    return x.map((v) => clamp(v, -roam, roam));
  }

  /**
   * dance：cleanDance 的结果；rest：各骨骼在 T 字姿势下的位置；relaxed：{ 骨骼名: 四元数 } 看不见时的自然姿势；roam：最多离中间多远（米）
   * 返回 { fps, mirror, length, frames: [{ params, root, bones } | null] }
   */
  function bakeDance(dance, { rest = BodySolver.defaultRest(), relaxed = {}, roam = Infinity } = {}) {
    const { fps, mirror = false, frames } = dance, solver = BodySolver.createBodySolver({ mirror, rest, dead: { yaw: 0, pitch: 0, roll: 0 }, visible: 0.2, lean: dance.lean || 0, spread: false }), out = frames.map(() => null);
    let from = -1;
    for (let i = 0; i <= frames.length; i++) { if (i < frames.length && frames[i]) { if (from < 0) from = i; } else if (from >= 0) { section(from, i); from = -1; } }
    function section(a, b) {
      const part = frames.slice(a, b), raw = part.map((f) => solver.solve(f)), T = {}, home = (n) => relaxed[n] || ID, along = (s) => norm(sub(rest[s + 'Hand'], rest[s + 'LowerArm'])), folded = (q, n) => Math.hypot(dot(q, along(n.replace('Hand', ''))), q[3]) < 0.5, get = (n) => raw.map((r) => r[n] || null);
      for (const n of new Set(raw.flatMap((r) => Object.keys(r)))) {
        if (n === 'headFallback') continue; const hand = /Hand|Index|Middle|Ring|Little|Thumb/.test(n), v = fill(dropOdd(/Hand$/.test(n) ? get(n).map((q) => (q && folded(q, n) ? null : q)) : get(n), fps, hand ? 50 : 70), fps, home(n)); if (v) T[n] = calm(v, fps, hand ? HAND_HZ : BODY_HZ);
      }
      for (const s of ['left', 'right']) { // 手腕自转的大半由前臂承担（真人也是前臂在转），否则手腕处的皮肤会拧成麻花
        const L = T[s + 'LowerArm'], H = T[s + 'Hand']; if (!L || !H) continue; const axis = along(s);
        rollOf(H, axis).forEach((roll, i) => {
          const fore = clamp(0.7 * roll, -2.6, 2.6), q = axisAngle(axis, fore), S = qmul(H[i], axisAngle(axis, -roll)), bend = qangle(S) * DEG; // 先折手腕、再自转
          L[i] = qmul(L[i], q); H[i] = qmul(qmul(qinv(q), bend > 85 ? slerp(ID, S, 85 / bend) : S), axisAngle(axis, fore + clamp(roll - fore, -0.8, 0.8)));
        });
      }
      const head = headTrack(part, raw, fps); if (head) { T.neck = head.map((q) => slerp(ID, q, 0.4)); T.head = head.map((q) => slerp(ID, q, 0.6)); }
      for (const v of Object.values(T)) for (let i = 1; i < v.length; i++) if (v[i].reduce((q, x, k) => q + x * v[i - 1][k], 0) < 0) v[i] = v[i].map((x) => -x); // 符号连续，取中间值时才不会绕远路
      const x = stayNear(part.map((f) => f.root.x), roam, fps);
      part.forEach((f, i) => { out[a + i] = { params: f.params, root: { ...f.root, x: x[i] }, bones: Object.fromEntries(Object.entries(T).map(([n, v]) => [n, v[i]])) }; });
    }
    return { fps, mirror, frames: out };
  }

  /**
   * 踩实的脚钉在原地、贴着地。真人和角色腿长比例不同，只照搬关节角度，脚会打滑、悬空：整个人先挪一点，剩下的弯腿补上。
   * 边跳边算的话，脚一踩下、一抬起腿就抖一下；这里整段一起解，踩下之前就开始往落点靠。
   * feet：{ left: [[x, y, z]…], right } 照搬关节角度时脚在哪（米，y 是离地多高，脚跟脚尖里低的那个）；planted：{ left: [是否踩实…], right }；lift：跳起多高；reach：最多离谱多远（米）
   * 返回 { hips: [[左右挪, 上下挪, 前后挪]…], left: [[x, y, z]…], right }，后两个是脚还要再挪多少
   */
  function plantPlan({ fps, feet, planted, lift, reach = 0.08 }) {
    const n = lift.length, S = ['left', 'right'], ramp = Math.max(1, Math.round(fps * 0.1)), swing = Math.round(fps * 0.2), pin = { left: new Array(n).fill(null), right: new Array(n).fill(null) };
    const line = (cols, w, hz) => whittaker(cols, w, new Array(n).fill(stiff(hz, fps)));
    const up = steady([lift.map((v, i) => v - Math.min(...S.map((s) => feet[s][i][1])))], fps, { hz: [2.5, 6], fast: 1.5 })[0]; // 最低的那只脚正好着地
    for (const s of S) for (let i = 0; i < n; i++) { // 一次踩实：离这一段的中心不超过 reach；挪得更远说明脚其实在动，断开重新算
      if (!planted[s][i]) continue; let k = i, x = 0, z = 0;
      for (; k < n && planted[s][k]; k++) { const m = k - i, p = feet[s][k]; if (m && Math.hypot(p[0] - x / m, p[2] - z / m) > reach) break; x += p[0]; z += p[2]; }
      if (k - i >= ramp) for (let q = i; q < k; q++) pin[s][q] = [x / (k - i), z / (k - i)];
      i = k < n && planted[s][k] ? k + ramp : k; // 断开的地方留一点时间挪过去
    }
    const want = [0, 2].map((a, c) => lift.map((_, i) => { const v = S.filter((s) => pin[s][i]).map((s) => pin[s][i][c] - feet[s][i][a]); return v.length ? v.reduce((q, x) => q + x, 0) / v.length : 0; }));
    const [sx, sz] = line(want, lift.map((_, i) => (pin.left[i] || pin.right[i] ? 1 : 0.02)), 3), out = { hips: lift.map((_, i) => [sx[i], up[i], sz[i]]) };
    for (const s of S) {
      const near = (i) => { for (let k = 1; k <= swing; k++) if ((i >= k && pin[s][i - k]) || (i + k < n && pin[s][i + k])) return true; return false; };
      const gap = lift.map((_, i) => { const h = feet[s][i][1] + up[i]; return pin[s][i] ? [pin[s][i][0] - feet[s][i][0] - sx[i], -h, pin[s][i][1] - feet[s][i][2] - sz[i]] : [0, Math.max(0, -h), 0]; });
      const c = line([0, 1, 2].map((a) => gap.map((g) => g[a])), lift.map((_, i) => (pin[s][i] ? 1 : near(i) ? 0.001 : 0.3)), 5); out[s] = lift.map((_, i) => c.map((v) => v[i])); // 踩下前、抬起后的十分之一秒随它过渡
    }
    return out;
  }

  /** 第 t 秒该摆成什么样：在前后四帧之间走一条平滑的曲线，每秒画 60 帧、放慢放快都顺。超出长度返回 null */
  function sampleDance(dance, t) {
    const F = dance.frames, n = F.length, u = t * dance.fps; if (!(u >= 0) || u > n - 1) return null;
    const i = Math.min(n - 1, Math.floor(u)), j = Math.min(n - 1, i + 1), k = u - i, a = F[i], b = F[j]; if (!a || !b || k < 1e-3) return a || b;
    const z = F[i - 1] || a, c = F[j + 1] || b, w = [-0.5 * k * (1 - k) ** 2, 1 + k * k * (1.5 * k - 2.5), k * (0.5 + 2 * k - 1.5 * k * k), -0.5 * k * k * (1 - k)]; // Catmull-Rom
    const curve = (g) => w[0] * g(z) + w[1] * g(a) + w[2] * g(b) + w[3] * g(c), bones = {};
    for (const [name, q] of Object.entries(a.bones)) { const p = z.bones[name], r = b.bones[name], s = c.bones[name]; bones[name] = unit(q.map((v, m) => w[0] * p[m] + w[1] * v + w[2] * r[m] + w[3] * s[m])); }
    const params = a.params && b.params ? Object.fromEntries(Object.keys(a.params).map((q) => [q, a.params[q] + (b.params[q] - a.params[q]) * k])) : a.params || b.params;
    const row = (g) => g(a).map((_, m) => curve((f) => g(f)[m]));
    return { params, bones, root: { x: curve((f) => f.root.x), lift: Math.max(0, curve((f) => f.root.lift)), planted: a.root.planted }, ...(a.plant && b.plant && z.plant && c.plant && { plant: { hips: row((f) => f.plant.hips), left: row((f) => f.plant.left), right: row((f) => f.plant.right) } }) };
  }
  return { bakeDance, plantPlan, stayNear, sampleDance };
});
