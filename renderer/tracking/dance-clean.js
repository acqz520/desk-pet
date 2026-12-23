// 把 dance-scan.mjs 逐帧识别的结果前后对照着纠错，变成角色能照着跳的一段舞。纯数学，浏览器和 Node 单测共用。
// 实时面捕只能看过去；这里整段都在手上，所以：左右认反看前后连不连贯、骨头多长看整段、去抖不带延迟、漏掉的几帧从两头补。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DanceClean = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), AX = ['x', 'y', 'z'];
  const quantile = (a, q) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
  const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  // 左右成对的点（脸 1–10、肩到脚 11–32）
  const PAIR = Array.from({ length: 33 }, (_, i) => (i === 0 ? 0 : i <= 3 ? i + 3 : i <= 6 ? i - 3 : i % 2 ? i + 1 : i - 1));
  const BODY = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
  // 骨头：[起点, 终点, 左右共用的长度名]。从胯往外排，前一根的终点是后一根的起点
  const LIMBS = [[11, 13, '上臂'], [12, 14, '上臂'], [13, 15, '前臂'], [14, 16, '前臂'], [23, 25, '大腿'], [24, 26, '大腿'], [25, 27, '小腿'], [26, 28, '小腿']];
  const TAIL = { 15: [17, 19, 21], 16: [18, 20, 22], 27: [29, 31], 28: [30, 32] };

  /** 前后对称的平滑：不会像实时滤波那样拖后。w 是半宽（帧）；二次拟合，动作的尖峰不会被抹平 */
  function smooth(list, w) {
    const K = Array.from({ length: 2 * w + 1 }, (_, i) => { const x = i - w; return (3 * w * w + 3 * w - 1 - 5 * x * x) * 3 / ((2 * w + 1) * (4 * w * w + 4 * w - 3)); });
    const e = list.length - 1, at = (i) => (i < 0 ? 2 * list[0] - list[Math.min(e, -i)] : i > e ? 2 * list[e] - list[Math.max(0, 2 * e - i)] : list[i]); // 开头结尾顺着趋势往外延，不然快动作会被拖住
    return list.map((_, i) => { let s = 0; for (let k = -w; k <= w; k++) s += K[k + w] * at(i + k); return s; });
  }
  /** 去掉只冒一帧的尖刺 */
  const median3 = (v) => v.map((x, i) => { if (i === 0 || i === v.length - 1) return x; const [a, b, c] = [v[i - 1], x, v[i + 1]]; return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c)); });
  const blur = (v, sigma) => { const r = Math.ceil(sigma * 2.5), K = []; for (let k = -r; k <= r; k++) K.push(Math.exp(-(k * k) / (2 * sigma * sigma))); return v.map((_, i) => { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const j = i + k; if (j < 0 || j >= v.length) continue; s += v[j] * K[k + r]; n += K[k + r]; } return s / n; }); };
  /** 每帧从 states 种可能里选一种，让「这一帧像不像」加「和前一帧连不连」的总代价最小 */
  function viterbi(n, states, unary, step) {
    let cost = Array.from({ length: states }, (_, s) => unary(0, s)); const back = [];
    for (let i = 1; i < n; i++) { const next = [], from = []; for (let s = 0; s < states; s++) { let best = Infinity, arg = 0; for (let q = 0; q < states; q++) { const c = cost[q] + step(i, q, s); if (c < best) { best = c; arg = q; } } next.push(best + unary(i, s)); from.push(arg); } cost = next; back.push(from); }
    const out = new Array(n); out[n - 1] = cost.indexOf(Math.min(...cost)); for (let i = n - 1; i > 0; i--) out[i - 1] = back[i - 1][out[i]]; return out;
  }

  /** 画面高度 1 对应多少个「米」：画面里的人和三维坐标里的人比大小 */
  function scaleOf(lm, world, aspect) {
    const ids = [11, 12, 23, 24, 25, 26, 27, 28].filter((i) => (lm[i].visibility ?? 1) > 0.5), use = ids.length >= 4 ? ids : [11, 12, 23, 24];
    const spread = (get) => { const v = use.map(get), m = [0, 1].map((q) => v.reduce((s, p) => s + p[q], 0) / v.length); return Math.sqrt(v.reduce((s, p) => s + (p[0] - m[0]) ** 2 + (p[1] - m[1]) ** 2, 0)); };
    return spread((i) => [lm[i].x * aspect, lm[i].y]) / Math.max(spread((i) => [world[i].x, world[i].y]), 1e-4);
  }

  /** 连续没认到的帧从两头补；gap：最多补几帧，更长的留空（角色回到待机） */
  function bridge(items, gap, mix) {
    const out = [...items]; let last = -1;
    for (let i = 0; i < out.length; i++) { if (!items[i]) continue; if (last >= 0 && i - last > 1 && i - last - 1 <= gap) for (let k = last + 1; k < i; k++) out[k] = mix(items[last], items[i], (k - last) / (i - last)); last = i; }
    return out;
  }
  const mixPts = (a, b, t) => a.map((p, i) => ({ x: p.x + (b[i].x - p.x) * t, y: p.y + (b[i].y - p.y) * t, z: p.z + (b[i].z - p.z) * t, ...(p.visibility !== undefined && { visibility: p.visibility + (b[i].visibility - p.visibility) * t }) }));
  /** 把连续有值的几段分别处理 */
  function runs(items, fn) { let a = -1; for (let i = 0; i <= items.length; i++) { if (i < items.length && items[i]) { if (a < 0) a = i; } else if (a >= 0) { fn(a, i); a = -1; } } }
  /** 三阶差分惩罚的平滑（Whittaker）：out 尽量贴着 v，又尽量不突然变速。w：每帧信几分；p：每处要多平顺（越大越平）。cols：同一组权重的几条曲线一起解 */
  function whittaker(cols, w, p) {
    const n = w.length; if (n < 4) return cols.map((v) => [...v]);
    const D = [-1, 3, -3, 1], B = [0, 1, 2, 3].map(() => new Float64Array(n)); // B[k][i] = A[i][i+k]，对称带状
    for (let i = 0; i < n; i++) B[0][i] = w[i] + 1e-9;
    for (let i = 0; i + 3 < n; i++) for (let a = 0; a < 4; a++) for (let b = a; b < 4; b++) B[b - a][i + a] += p[i + 1] * D[a] * D[b];
    for (let i = 0; i < n; i++) for (let k = 1; k <= 3 && i + k < n; k++) { const f = B[k][i] / B[0][i]; for (let j = k; j <= 3 && i + j < n; j++) B[j - k][i + k] -= f * B[j][i]; } // LDL 分解
    return cols.map((v) => {
      const x = Float64Array.from(v, (q, i) => q * w[i]);
      for (let i = 0; i < n; i++) for (let k = 1; k <= 3 && i + k < n; k++) x[i + k] -= (B[k][i] / B[0][i]) * x[i];
      for (let i = n - 1; i >= 0; i--) { let q = x[i]; for (let k = 1; k <= 3 && i + k < n; k++) q -= B[k][i] * x[i + k]; x[i] = q / B[0][i]; }
      return Array.from(x);
    });
  }
  /** 前后各 R 帧的平均 */
  const around = (v, R) => { const S = [0]; for (const x of v) S.push(S[S.length - 1] + x); return v.map((_, i) => { const a = Math.max(0, i - R), b = Math.min(v.length, i + R + 1); return (S[b] - S[a]) / (b - a); }); };
  const stiff = (hz, fps) => (2 * Math.sin(Math.PI * Math.min(hz, 0.45 * fps) / fps)) ** -6; // 截止频率 → 惩罚系数
  /**
   * 几条一起动的曲线（一个点的 x、y、z，或一个四元数）去抖：慢的地方压得狠，快的地方放开，忽然飞出去又回来的不信。
   * hz：[静止时, 最快时] 的截止频率；fast：每秒动多少算最快；conf：每帧原本信几分
   */
  function steady(cols, fps, { hz, fast, conf = null }) {
    const n = cols[0].length; if (n < 4) return cols.map((v) => [...v]);
    const base = conf || new Array(n).fill(1), flat = new Array(n).fill(stiff((hz[0] + hz[1]) / 2, fps)); let w = base, x = whittaker(cols, w, flat), p = flat;
    for (let turn = 0; turn < 3; turn++) {
      const v = blur(w.map((_, i) => { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); return Math.hypot(...x.map((c) => c[b] - c[a])) * fps / (b - a); }), fps * 0.06);
      p = v.map((s) => stiff(hz[0] + (hz[1] - hz[0]) * Math.min(1, s / fast), fps));
      const r = w.map((_, i) => Math.hypot(...x.map((c, k) => c[i] - cols[k][i]))), far = around(r, 2 * fps).map((q) => 3 * q + 1e-6); // 和周围一两秒的抖动比，大得离谱的才不信
      w = base.map((q, i) => q / (1 + Math.max(0, r[i] / far[i] - 0.5) ** 2 * 4)); x = whittaker(cols, w, p);
    }
    return x;
  }
  const smoothPts = (frames, fps, opt) => { const n = frames[0].length, out = frames.map((f) => f.map((p) => ({ ...p }))); for (let i = 0; i < n; i++) steady(AX.map((q) => frames.map((f) => f[i][q])), fps, opt(i, frames)).forEach((v, k) => v.forEach((x, j) => { out[j][i][AX[k]] = x; })); return out; };

  /** 左右认反：正反两种读法里挑前后最连贯的；看得见脸时，正对镜头的那种更可信 */
  function fixSides(frames, aspect) {
    const put = (f, s) => (s ? { ...f, lm: PAIR.map((i) => f.lm[i]), world: PAIR.map((i) => f.world[i]), hands: { left: f.hands.right, right: f.hands.left } } : f);
    const both = frames.map((f) => [f, put(f, 1)]);
    const facing = (f) => { const a = f.world[11], b = f.world[12]; return (a.x - b.x) / Math.max(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), 1e-4); };
    const dist = (a, b) => BODY.reduce((s, i) => s + Math.min(0.5, Math.hypot(a.world[i].x - b.world[i].x, a.world[i].y - b.world[i].y, 0.5 * (a.world[i].z - b.world[i].z))), 0);
    const pick = viterbi(frames.length, 2, (i, s) => 0.15 * s + (frames[i].params ? 1.5 * Math.max(0, -facing(both[i][s])) : 0), (i, q, s) => dist(both[i - 1][q], both[i][s]));
    return both.map((b, i) => b[pick[i]]);
  }

  /** 前后方向：骨头长度不变，画面里看着短了多少，就说明朝前或朝后伸了多少。朝前还是朝后看模型的判断，并且前后帧要连贯 */
  function fixDepth(frames, aspect, fps) {
    const n = frames.length, k0 = median3(frames.map((f) => scaleOf(f.lm, f.world, aspect))), k = blur(k0.map((_, i) => quantile(k0.slice(Math.max(0, i - fps), i + fps + 1), 0.8)), fps / 3); // 蹲下时整个人变小，不能当成走远了：看前后各一秒里偏大的
    const flat = (f, i, a, b) => [(f.lm[b].x - f.lm[a].x) * aspect / k[i], (f.lm[b].y - f.lm[a].y) / k[i]], seen = (f, ...ids) => ids.every((q) => (f.lm[q].visibility ?? 1) > 0.5);
    const length = (pairs) => {
      const img = [], wld = []; frames.forEach((f, i) => { for (const [a, b] of pairs) { if (!seen(f, a, b)) continue; img.push(Math.hypot(...flat(f, i, a, b))); wld.push(Math.hypot(...AX.map((q) => f.world[b][q] - f.world[a][q]))); } });
      if (!img.length) return null; const w = quantile(wld, 0.5); return clamp(quantile(img, 0.65), 0.75 * w, 1.3 * w); // 不取最长的：估长一成，伸直的胳膊就会被算成往前歪 26 度
    };
    // 人体常识，只在模型自己也拿不准朝前朝后时起作用：胳膊、大腿往背后伸不远，伸向两侧比直直朝前常见，膝盖不会反着弯
    const out = frames.map((f) => ({ ...f, world: f.world.map((p) => ({ ...p })) }));
    const axes = (W, l, r) => { const x = AX.map((q) => W[l][q] - W[r][q]), n = Math.hypot(...x) || 1e-4, X = x.map((v) => v / n), up = AX.map((q) => (W[11][q] + W[12][q] - W[23][q] - W[24][q])), f = [X[1] * up[2] - X[2] * up[1], X[2] * up[0] - X[0] * up[2], X[0] * up[1] - X[1] * up[0]], m = Math.hypot(...f) || 1e-4; return { left: X, ahead: f.map((v) => v / m) }; };
    const odd = (name, i, a, v, L) => {
      const W = out[i].world, arm = name === '上臂' || name === '前臂', { left, ahead } = arm ? axes(W, 11, 12) : axes(W, 23, 24), dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2], go = dot(v, ahead);
      if (name === '小腿') { const h = a === 25 ? 23 : 24, t = AX.map((q) => W[a][q] - W[h][q]), c = [t[1] * v[2] - t[2] * v[1], t[2] * v[0] - t[0] * v[2], t[0] * v[1] - t[1] * v[0]], bend = dot(c, left) / (Math.hypot(...t) || 1e-4); return Math.max(0, -bend); }
      return (arm ? 0.15 * Math.max(0, go) : 0) + 0.5 * Math.max(0, -go - (name === '前臂' ? 0.3 : 0.4) * L);
    };
    const solve = (a, b, L, name) => {
      const size = [], guess = frames.map((f) => f.world[b].z - f.world[a].z), xy = [];
      frames.forEach((f, i) => {
        let [x, y] = flat(f, i, a, b); const d = Math.hypot(x, y), r = d / L; if (r > 1) { x /= r; y /= r; }
        const free = Math.sqrt(Math.max(0, L * L - Math.min(d, L) ** 2)), room = Math.sqrt(Math.max(0, (1.02 * L) ** 2 - Math.min(d, L) ** 2)), w = smoothstep(0.98, 0.85, r); // 看着几乎是全长时，差一点点长度就会算出很大的前后，这时信模型
        xy.push([x, y]); size.push((1 - w) * 0.3 * Math.min(Math.abs(guess[i]), room) + w * free);
      });
      const sign = viterbi(n, 2, (i, s) => Math.max(0, s ? guess[i] : -guess[i]) + odd(name, i, a, [...xy[i], s ? -size[i] : size[i]], L), (i, q, s) => (q === s ? 0 : 0.6 * (size[i - 1] + size[i])));
      return frames.map((_, i) => ({ x: xy[i][0], y: xy[i][1], z: sign[i] ? -size[i] : size[i] }));
    };
    const L = {}; for (const name of new Set(LIMBS.map((l) => l[2]))) L[name] = length(LIMBS.filter((l) => l[2] === name).map(([a, b]) => [a, b]));
    for (const [a, b, name] of LIMBS) { if (!L[name]) continue; solve(a, b, L[name], name).forEach((v, i) => { for (const q of AX) out[i].world[b][q] = out[i].world[a][q] + v[q]; }); }
    out.forEach((f, i) => { for (const [j, tail] of Object.entries(TAIL)) for (const t of tail) for (const q of AX) f.world[t][q] = frames[i].world[t][q] - frames[i].world[j][q] + f.world[j][q]; });
    return { frames: out, k };
  }

  /** 踩没踩实不来回闪：中间断了一两帧的接上，只踩了一两帧的不算 */
  function settle(on, fps) {
    const least = Math.max(2, Math.round(fps * 0.1)), out = [...on];
    for (const v of [true, false]) for (let i = 0; i < out.length; i++) { if (out[i] === v) continue; let k = i; while (k < out.length && out[k] !== v) k++; if (k - i < least && i > 0 && k < out.length) out.fill(v, i, k); i = k; }
    return out;
  }

  /** 整个人走到哪、跳多高（米），脚什么时候踩实（踩实的脚不该滑） */
  function rootOf(seen, k, aspect, fps) {
    const frames = seen.map((f) => ({ lm: f.lm.map((p) => ({ x: p.x - f.pan[0], y: p.y - f.pan[1] })) })); // 扣掉镜头自己的移动，站着不动的脚才不漂
    const n = frames.length, hip = frames.map((f, i) => ((f.lm[23].x + f.lm[24].x) / 2) * aspect / k[i]), x0 = quantile(hip, 0.5), FEET = { left: [27, 29, 31], right: [28, 30, 32] };
    const low = frames.map((f) => Math.max(...[...FEET.left, ...FEET.right].map((q) => f.lm[q].y))), R = Math.round(fps * 0.6);
    const ground = blur(low.map((_, i) => quantile(low.slice(Math.max(0, i - R), i + R + 1), 0.9)), fps * 0.3);
    const x = steady([hip.map((v) => v - x0)], fps, { hz: [1, 4], fast: 2 })[0], up = low.map((v, i) => { const u = (ground[i] - v) / k[i]; return u < 0.04 ? 0 : Math.min(u, 0.8); });
    runs(up, (a, b) => { if (Math.max(...up.slice(a, b)) < 0.07) for (let i = a; i < b; i++) up[i] = 0; }); // 只高出几厘米：多半是踮脚，或者脚尖没认准，不当成跳
    const lift = smooth(up, 2);
    const planted = (side, i) => { const [a, , t] = FEET[side], j = Math.max(1, Math.min(n - 1, i)), v = [a, t].map((q) => Math.hypot((frames[j].lm[q].x - frames[j - 1].lm[q].x) * aspect, frames[j].lm[q].y - frames[j - 1].lm[q].y) * fps / k[i]); return Math.min(...v) < 0.25 && (ground[i] - Math.max(...FEET[side].map((q) => frames[i].lm[q].y))) / k[i] < 0.07; };
    const down = { left: settle(frames.map((_, i) => planted('left', i)), fps), right: settle(frames.map((_, i) => planted('right', i)), fps) };
    return frames.map((_, i) => ({ x: x[i], lift: Math.max(0, lift[i]), planted: { left: down.left[i], right: down.right[i] } }));
  }

  // [静止时, 最快时] 保留多少 Hz 以内的动作。画面坐标先轻轻去掉尖刺，算完前后方向再压狠一点：有标准答案的八段动作上，压得比这轻，抖和误差都更大
  const LM = () => ({ hz: [4, 9], fast: 0.45 }), WORLD = () => ({ hz: [1.5, 4], fast: 4 }), HAND = () => ({ hz: [2, 6], fast: 0.6 });

  /** raw：scanDance 的输出。返回 { fps, mirror, frames: [{ params, pose, hands, root } | null] } */
  function cleanDance({ fps, aspect, mirror = false, frames: raw }) {
    const gap = Math.round(fps * 0.5), out = raw.map(() => null), pans = []; raw.forEach((f, i) => pans.push([0, 1].map((q) => (i ? pans[i - 1][q] : 0) + (f.pan ? f.pan[q] : 0)))); // 从开头算起，镜头让背景一共漂了多少
    const body = bridge(raw.map((f, i) => (f.lm && f.world ? { lm: f.lm, world: f.world, hands: f.hands, params: f.params, pan: pans[i] } : null)), gap, (a, b, t) => ({ lm: mixPts(a.lm, b.lm, t), world: mixPts(a.world, b.world, t), hands: { left: null, right: null }, params: null, pan: a.pan.map((v, q) => v + (b.pan[q] - v) * t) }));
    runs(body, (from, to) => {
      let part = fixSides(body.slice(from, to), aspect); const lm = smoothPts(part.map((f) => f.lm), fps, LM), fixed = fixDepth(part.map((f, i) => ({ ...f, lm: lm[i] })), aspect, fps), world = smoothPts(fixed.frames.map((f) => f.world), fps, WORLD), root = rootOf(fixed.frames, fixed.k, aspect, fps);
      // 踩实的脚放平：脚跟脚尖离得近，识别抖一点就翘起来
      for (const [s, heel, toe] of [['left', 29, 31], ['right', 30, 32]]) blur(root.map((r) => (r.planted[s] ? 1 : 0)), 1.5).forEach((w, i) => { const W = world[i]; W[toe].y += (W[heel].y - W[toe].y) * w; });
      const hands = {}; for (const s of ['left', 'right']) { const h = bridge(part.map((f) => f.hands[s]), Math.round(fps * 0.4), mixPts); runs(h, (a, b) => { smoothPts(h.slice(a, b), fps, HAND).forEach((v, i) => { h[a + i] = v; }); }); hands[s] = h; }
      const params = bridge(part.map((f) => f.params), gap, (a, b, t) => Object.fromEntries(Object.keys(a).map((q) => [q, a[q] + (b[q] - a[q]) * t])));
      // 歪头：脸小的时候单看脸会偏十几度，和两耳连线各占一半；整张脸的数值再前后抹一遍
      params.forEach((p, i) => { if (!p) return; const L = lm[i][7], R = lm[i][8], dx = (L.x - R.x) * aspect; if (dx < 0.02) return; const z = Math.atan2(L.y - R.y, dx) * 57.3 * (mirror ? -1 : 1); params[i] = { ...p, ParamAngleZ: (p.ParamAngleZ + clamp(z, -30, 30)) / 2 }; });
      runs(params, (a, b) => { if (b - a < 3) return; const seg = params.slice(a, b); for (const q of Object.keys(seg[0])) { const eye = /Eye|Mouth/.test(q), v = smooth(median3(seg.map((p) => p[q])), eye ? 1 : 4); v.forEach((x, i) => { params[a + i] = { ...params[a + i], [q]: x }; }); } });
      for (let i = from; i < to; i++) { const j = i - from; out[i] = { params: params[j], pose: { lm: lm[j], world: world[j] }, hands: { left: hands.left[j], right: hands.right[j] }, root: root[j] }; }
    });
    // 脸不到 100 像素高时眼睛只有几个像素，再戴个眼镜就会被当成一直半闭着：长时间的闭眼不信，只留一下就过去的眨眼
    const px = raw.filter((f) => f.facePx).map((f) => f.facePx);
    if (px.length && quantile(px, 0.5) < 100) runs(out.map((f) => f && f.params), (a, b) => {
      const W = Math.round(fps * 0.17), near = (v, fn) => v.map((_, i) => fn(...v.slice(Math.max(0, i - W), i + W + 1))), v = out.slice(a, b).map((f) => (f.params.ParamEyeLOpen + f.params.ParamEyeROpen) / 2), base = near(near(v, Math.max), Math.min);
      v.forEach((x, i) => { const open = clamp(1 - 1.5 * Math.max(0, base[i] - x - 0.15), 0, 1); out[a + i].params = { ...out[a + i].params, ParamEyeLOpen: open, ParamEyeROpen: open }; });
    });
    // 摄像头架得高低不同，整段的头和身子会一直偏着：按中间值扶正
    const got = out.filter(Boolean), mid = (v, max) => (v.length ? clamp(quantile(v, 0.5), -max, max) : 0), nod = mid(got.filter((f) => f.params).map((f) => f.params.ParamAngleY), 12);
    for (const f of got) if (f.params) {
      const q = { ...f.params, ParamAngleY: f.params.ParamAngleY - nod }, w = clamp((Math.abs(q.ParamAngleX) - 15) / 10, 0, 1), eye = Math.max(q.ParamEyeLOpen, q.ParamEyeROpen);
      for (const k of ['ParamEyeLOpen', 'ParamEyeROpen']) q[k] += (eye - q[k]) * w; f.params = q; // 侧脸时远处那只眼看不见，会被当成闭着：跟着近的那只
    }
    const lean = mid(got.map(({ pose: { world: W } }) => { const up = AX.map((q) => W[11][q] + W[12][q] - W[23][q] - W[24][q]), x = AX.map((q) => W[11][q] - W[12][q]), h = Math.hypot(x[0], x[2]) || 1e-4; return Math.asin(clamp((up[0] * x[2] - up[2] * x[0]) / h / (Math.hypot(...up) || 1e-4), -1, 1)) * 57.3; }), 15);
    return { fps, mirror, lean, frames: out };
  }

  return { cleanDance, math: { steady, blur, whittaker, stiff } };
});
