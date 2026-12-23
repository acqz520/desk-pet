// 镜头自己动了多少：看背景从上一帧到这一帧平移了多少（端着手机拍、跟着人摇镜头时，站着不动的脚在画面里也会漂）。纯数学，可单测。
/**
 * a、b：前后两帧的灰度小图（w × h）；skip：[x0, y0, x1, y1] 人所在的方框，不看。
 * 返回 [右移几个像素, 下移几个像素]。假设两帧之间画面亮度不变，按亮度变化反推位移；对不上的点（灯光、路人）越来越不信。
 */
export function panBetween(a, b, w, h, skip = null) {
  let dx = 0, dy = 0, far = Infinity;
  for (let turn = 0; turn < 6; turn++) {
    let xx = 0, xy = 0, yy = 0, xt = 0, yt = 0, sum = 0, n = 0;
    for (let y = 3; y < h - 3; y++) for (let x = 3; x < w - 3; x++) {
      if (skip && x > skip[0] && x < skip[2] && y > skip[1] && y < skip[3]) continue;
      const u = x + dx, v = y + dy, i = Math.floor(u), j = Math.floor(v); if (i < 1 || j < 1 || i > w - 3 || j > h - 3) continue;
      const p = u - i, q = v - j, o = j * w + i, at = (k) => (b[k] * (1 - p) + b[k + 1] * p) * (1 - q) + (b[k + w] * (1 - p) + b[k + w + 1] * p) * q;
      const t = at(o) - a[y * w + x], gx = (at(o + 1) - at(o - 1)) / 2, gy = (at(o + w) - at(o - w)) / 2, k = 1 / (1 + (t / far) ** 2);
      xx += k * gx * gx; xy += k * gx * gy; yy += k * gy * gy; xt += k * gx * t; yt += k * gy * t; sum += Math.abs(t); n++;
    }
    const det = xx * yy - xy * xy; if (n < 100 || det < 1e-3 * (xx + yy) ** 2 || xx + yy < n * 0.5) return [0, 0]; // 背景太素，看不出来
    dx -= (yy * xt - xy * yt) / det; dy -= (xx * yt - xy * xt) / det; far = Math.max(2, 1.5 * sum / n);
    if (Math.hypot(dx, dy) > 0.1 * w) return [0, 0]; // 切镜头了，不是平移
  }
  return [dx, dy];
}
