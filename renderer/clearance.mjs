// 手不插进衣服：换成别的模型时，先量出裙子、外套在腰胯附近往外伸多远，手要放的位置落在里面就往外推。
// 纯计算，可单测。坐标是模型自己的 T 字姿势（米，+X 是角色左边，+Z 朝前）。
const ROWS = 16, COLS = 36, TAU = Math.PI * 2;

/**
 * triangles：衣服和身体表面的三角形 [[x, y, z], …]×3，不含手臂和头发；axis：身体中线 [x, z]；span：量哪一段高度 [低, 高]；k：身高比例。
 * 返回 clear(手腕位置, 指尖朝向) → 不会插进衣服的手腕位置。
 */
export function createClearance(triangles, { axis: [x0, z0], span: [lo, hi], k = 1 }) {
  const far = new Float32Array(ROWS * COLS); // 每个高度、每个方向上，衣服离身体中线最远多少
  const row = (y) => Math.floor(((y - lo) / (hi - lo)) * ROWS), col = (x, z) => Math.floor((Math.atan2(x - x0, z - z0) / TAU + 1) * COLS) % COLS;
  for (const [a, b, c] of triangles) {
    const top = Math.max(a[1], b[1], c[1]), low = Math.min(a[1], b[1], c[1]); if (top < lo || low > hi) continue;
    const edge = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), n = Math.min(40, Math.ceil(Math.max(edge(a, b), edge(b, c), edge(c, a)) / (0.012 * k)) || 1); // 裙子的面很大，在面上取够密的点，格子才不会漏
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
      const u = i / n, v = j / n, w = 1 - u - v, x = a[0] * u + b[0] * v + c[0] * w, y = a[1] * u + b[1] * v + c[1] * w, z = a[2] * u + b[2] * v + c[2] * w, r = row(y);
      if (r >= 0 && r < ROWS) { const at = r * COLS + col(x, z); far[at] = Math.max(far[at], Math.hypot(x - x0, z - z0)); }
    }
  }
  const reach = ([x, y, z]) => { const r = row(y), c = col(x, z); let m = 0; if (r < 0 || r >= ROWS) return 0; for (let i = Math.max(0, r - 1); i <= Math.min(ROWS - 1, r + 1); i++) for (let j = -1; j <= 1; j++) m = Math.max(m, far[i * COLS + ((c + j + COLS) % COLS)]); return m; };
  return (p, point) => {
    const len = Math.hypot(...point) || 1, r = Math.hypot(p[0] - x0, p[2] - z0) || 1e-6; let push = 0;
    for (const t of [0, 0.08, 0.15]) { // 手腕、掌根、指尖都不能在里面
      const q = p.map((v, i) => v + (point[i] / len) * t * k), out = reach(q); if (out) push = Math.max(push, out + 0.02 * k - Math.hypot(q[0] - x0, q[2] - z0));
    }
    if (!push) return p;
    const s = 1 + Math.min(push, 0.12 * k) / r; return [x0 + (p[0] - x0) * s, p[1], z0 + (p[2] - z0) * s];
  };
}
