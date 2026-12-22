// 暗光增强：识别前把画面按「脸有多亮」提亮、压噪点。脸够亮时原样返回，不花时间。
// 看脸不看整张画面：背后有窗、有灯时整体很亮，脸却是黑的。
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const TARGET = 118, MAX_GAIN = 6; // 脸提到多亮（0–255）、最多提几倍

/** 从一小块像素（RGBA）算要提亮几倍；最亮的那部分不许冲到纯白 */
export function gainFor(data) {
  const l = []; for (let i = 0; i < data.length; i += 4) l.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
  l.sort((a, b) => a - b); const mean = l.reduce((s, v) => s + v, 0) / (l.length || 1), hi = l[Math.floor(l.length * 0.9)] || 1;
  return clamp(Math.min(TARGET / Math.max(mean, 1), 235 / Math.max(hi, 1)), 1, MAX_GAIN);
}

export function createEnhancer() {
  const small = document.createElement('canvas'); small.width = small.height = 24; const sg = small.getContext('2d', { willReadFrequently: true });
  const out = document.createElement('canvas'), g = out.getContext('2d');
  let gain = 1, want = 1, n = 0, on = false;
  return {
    get gain() { return on ? gain : 1; },
    /** src：摄像头画面；face：上一帧的脸部关键点（归一化），没有就看画面中间 */
    process(src, w, h, face) {
      if (n++ % 20 === 0) { // 从显卡读回画面很慢，一秒量一两次就够
        let x0 = 0.25, y0 = 0.15, x1 = 0.75, y1 = 0.85;
        if (face) { x0 = y0 = 1; x1 = y1 = 0; for (const i of [10, 152, 234, 454, 33, 263]) { x0 = Math.min(x0, face[i].x); x1 = Math.max(x1, face[i].x); y0 = Math.min(y0, face[i].y); y1 = Math.max(y1, face[i].y); } }
        x0 = clamp(x0, 0, 0.95); y0 = clamp(y0, 0, 0.95); const sw = Math.max(0.04, Math.min(1, x1) - x0), sh = Math.max(0.04, Math.min(1, y1) - y0);
        sg.drawImage(src, x0 * w, y0 * h, sw * w, sh * h, 0, 0, 24, 24); want = gainFor(sg.getImageData(0, 0, 24, 24).data);
        if (n === 1) gain = want;
      }
      gain += (want - gain) * 0.12; // 慢慢变，不让画面一明一暗
      const was = on; on = gain > (on ? 1.15 : 1.35); // 开和关错开一点，不来回切
      if (!on) return src;
      if (out.width !== w || out.height !== h) { out.width = w; out.height = h; }
      // 越暗噪点越重：和前几帧叠一叠，再轻轻模糊一点
      g.globalAlpha = was ? clamp(1.1 - 0.1 * gain, 0.7, 1) : 1;
      g.filter = `brightness(${gain.toFixed(3)})${gain > 2 ? ` blur(${(0.35 * h / 480 * Math.min(3, gain - 1)).toFixed(2)}px)` : ''}`;
      g.drawImage(src, 0, 0, w, h); g.filter = 'none'; g.globalAlpha = 1;
      return out;
    },
  };
}
