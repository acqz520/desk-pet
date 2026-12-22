// 裙子、围裙的布料模拟：一张粗网格的质点，挂在腰上，受重力、惯性和腿的碰撞影响。纯计算，不依赖 three，可单测。
// 坐标都是世界坐标，单位米；矩阵是 three 的列优先 16 个数。
const at = (m, x, y, z, o, i) => { o[i] = m[0] * x + m[4] * y + m[8] * z + m[12]; o[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; o[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]; };
const STEP = 1 / 90, ITER = 6;

/**
 * rows × cols 个质点，按行存放，第 0 行在腰上；closed：一圈首尾相连（裙子），否则是一片（围裙）。
 * rest：质点在 T 字姿势下的位置；margin：布离腿表面的距离；lift：跳起、落地时裙摆最多往上掀自身长度的几分之几。
 */
export function createCloth({ rows, cols, closed, rest, margin = 0.006, lift = 0.13 }) {
  const n = rows * cols, goal = new Float32Array(n * 3), pos = new Float32Array(n * 3), prev = new Float32Array(n * 3);
  const links = []; // [a, b, 长度, 允许缩短]
  const len = (a, b) => Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1], rest[a * 3 + 2] - rest[b * 3 + 2]);
  const link = (a, b, slack) => links.push([a, b, len(a, b), slack]);
  /** rest 改过以后重新量布的长度 */
  function relink() {
  links.length = 0;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c, next = c + 1 < cols ? i + 1 : closed ? r * cols : -1;
    if (r + 1 < rows) link(i, i + cols, false);
    if (next >= 0) link(i, next, true); // 横向能堆褶子，只拦着不让扯长
  }
  }
  relink();
  let limit = lift; // 腿抬起来时裙子得跟着抬，按大腿抬了多高放宽
  const pinned = 2 * cols; // 裙腰两行跟着胯走
  // 越靠下越软：裙腰有腰头撑着，裙摆自由
  const stiff = Array.from({ length: rows }, (_, r) => 0.055 * (1 - r / (rows - 1)) ** 2 + 0.0045);
  let ready = false, left = 0, time = 0, was = null;

  function collide(caps) {
    for (let i = pinned; i < n; i++) {
      const k = i * 3;
      for (const c of caps) {
        const dx = c.b[0] - c.a[0], dy = c.b[1] - c.a[1], dz = c.b[2] - c.a[2];
        const px = pos[k] - c.a[0], py = pos[k + 1] - c.a[1], pz = pos[k + 2] - c.a[2];
        const t = Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz || 1)));
        const qx = px - dx * t, qy = py - dy * t, qz = pz - dz * t, d = Math.hypot(qx, qy, qz) || 1e-6, R = c.ra + (c.rb - c.ra) * t + margin;
        if (d >= R) continue;
        const f = R / d - 1; pos[k] += qx * f; pos[k + 1] += qy * f; pos[k + 2] += qz * f;
        // 贴着腿有摩擦，不会在腿上打滑乱抖
        for (let j = 0; j < 3; j++) prev[k + j] += (pos[k + j] - prev[k + j]) * 0.35;
      }
    }
  }
  function substep(caps) {
    time += STEP;
    const g = 9.8 * STEP * STEP;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c, k = i * 3, hang = rest[c * 3 + 1] - rest[k + 1];
      if (i < pinned) { for (let j = 0; j < 3; j++) { prev[k + j] = pos[k + j]; pos[k + j] = goal[k + j]; } continue; }
      const s = stiff[r], breeze = Math.sin(time * 1.3 + c * 0.35) * Math.sin(time * 0.47 + r) * 4e-6 * r;
      for (let j = 0; j < 3; j++) {
        const v = (pos[k + j] - prev[k + j]) * 0.975;
        prev[k + j] = pos[k + j];
        pos[k + j] += Math.max(-0.05, Math.min(0.05, v)) + (goal[k + j] - pos[k + j]) * s + (j === 1 ? -g * 0.12 : breeze); // 裙撑抵掉大部分重力
      }
      if (pos[k + 1] > goal[k + 1] + hang * limit) prev[k + 1] = pos[k + 1] = goal[k + 1] + hang * limit;
    }
    for (let it = 0; it < ITER; it++) {
      for (const [a, b, L, slack] of links) {
        const p = a * 3, q = b * 3, x = pos[q] - pos[p], y = pos[q + 1] - pos[p + 1], z = pos[q + 2] - pos[p + 2], d = Math.hypot(x, y, z) || 1e-6;
        if (slack && d > L * 0.35 && d < L * 1.12) continue;
        const want = slack ? (d < L ? L * 0.35 : L * 1.12) : L, wa = a < pinned ? 0 : 1, wb = b < pinned ? 0 : 1;
        if (!(wa + wb)) continue;
        const f = (d - want) / d / (wa + wb) * (slack ? 0.6 : 1);
        pos[p] += x * f * wa; pos[p + 1] += y * f * wa; pos[p + 2] += z * f * wa; pos[q] -= x * f * wb; pos[q + 1] -= y * f * wb; pos[q + 2] -= z * f * wb;
      }
      collide(caps);
    }
  }
  return {
    pos, goal, relink,
    /** matrix：胯的蒙皮矩阵；caps：[{ a, b, ra, rb, thigh }] 腿的胶囊，小腿标 thigh: false（往后翘小腿时裙子不该跟着掀） */
    step(dt, matrix, caps) {
      limit = lift + 1.3 * Math.max(0, ...caps.filter((c) => c.thigh !== false).map((c) => 1 - (c.a[1] - c.b[1]) / (Math.hypot(...c.a.map((v, i) => v - c.b[i])) || 1)));
      for (let i = 0; i < n; i++) at(matrix, rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2], goal, i * 3);
      if (!ready) { pos.set(goal); prev.set(goal); ready = true; }
      left = Math.min(left + dt, 0.1);
      // 腿在两帧之间也按连续移动算，动作快时才不会一步跨过布面
      const from = was && was.length === caps.length ? was : caps, total = Math.max(1, Math.floor(left / STEP + 1e-6)), go = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
      for (let s = 1; left >= STEP; s++, left -= STEP) { const t = Math.min(1, s / total); substep(caps.map((c, i) => ({ ...c, a: go(from[i].a, c.a, t), b: go(from[i].b, c.b, t) }))); }
      was = caps;
      if (!Number.isFinite(pos[pos.length - 1])) { pos.set(goal); prev.set(goal); }
    },
    reset() { ready = false; left = 0; was = null; },
  };
}
