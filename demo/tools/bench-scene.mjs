// 面捕量化对比用的「假摄像头」：在真人照片上合成眼镜、反光、暗光噪点，并按已知幅度把上眼皮拉下来，
// 这样每一帧眼睛该开多少是知道的，识别结果能直接算误差。tracking-bench.html 用。
const UP = { A: [33, 246, 161, 160, 159, 158, 157, 173, 133], B: [362, 398, 384, 385, 386, 387, 388, 466, 263] };
const LOW = { A: [33, 7, 163, 144, 145, 153, 154, 155, 133], B: [362, 382, 381, 380, 374, 373, 390, 249, 263] };
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const NOISE = Float32Array.from({ length: 1 << 16 }, () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd()));
const at = (pts, x) => { for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) { const [a, b] = [pts[i - 1], pts[i]], t = (x - a[0]) / (b[0] - a[0] || 1e-6); return a[1] + (b[1] - a[1]) * Math.max(0, t); } return pts.at(-1)[1]; };

/** img：照片；lm：这张照片的 478 点（归一化） */
export function createScene(img, lm, { width = 640, height = 480, scale = 0.8, cx, cy } = {}) {
  const iw = img.naturalWidth, ih = img.naturalHeight, p = (i) => [lm[i].x * iw, lm[i].y * ih];
  const [e0, e1] = [p(33), p(263)], tilt = Math.atan2(e1[1] - e0[1], e1[0] - e0[0]), iod = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]) * 0.68;
  const O = [(e0[0] + e1[0]) / 2, (e0[1] + e1[1]) / 2];
  const face = canvas(iw, ih), f = face.getContext('2d');
  // 眼睛局部坐标：绕两眼中点摆正，按列把眉眼之间的皮肤往下拉，盖住眼睛
  const local = ([x, y]) => { const dx = x - O[0], dy = y - O[1], c = Math.cos(-tilt), s = Math.sin(-tilt); return [dx * c - dy * s, dx * s + dy * c]; };
  const up = canvas(iw, ih), u = up.getContext('2d'); u.translate(O[0], O[1]); u.rotate(-tilt); u.drawImage(img, -O[0], -O[1]);
  const eyes = ['A', 'B'].map((k) => ({ up: UP[k].map((i) => local(p(i))), low: LOW[k].map((i) => local(p(i))) }));
  const eyeC = eyes.map((e) => [(e.up[0][0] + e.up.at(-1)[0]) / 2, (e.up[4][1] + e.low[4][1]) / 2]);
  function drawFace(shut) {
    f.setTransform(1, 0, 0, 1, 0, 0); f.drawImage(img, 0, 0); f.translate(O[0], O[1]); f.rotate(tilt);
    eyes.forEach((e, k) => {
      const t = Array.isArray(shut) ? shut[k] : shut; if (t <= 0) return;
      const h = iod * 0.16; // 眼皮上方拿来拉伸的皮肤高度，不到眉毛
      for (let x = Math.ceil(e.up[0][0]); x < e.up.at(-1)[0]; x++) {
        const a = at(e.up, x), b = at(e.low, x), to = a + (b - a) * t; if (b - a < 0.3) continue;
        f.drawImage(up, x + O[0], a + O[1] - h, 1, h + 1.5, x, a - h, 1.35, to - a + h + 1.5);
      }
    });
  }
  function glasses(glare, i) {
    const w = iod * 0.4, h = iod * 0.29, line = iod * 0.055;
    eyeC.forEach(([x, y0], k) => {
      const y = y0 + iod * 0.05, box = () => { f.beginPath(); f.roundRect(x - w, y - h, w * 2, h * 2, h * 0.45); };
      f.save(); box(); f.clip(); f.fillStyle = 'rgba(150,170,200,.10)'; f.fillRect(x - w, y - h, w * 2, h * 2);
      if (glare) { // 屏幕反光：一块随头动飘来飘去的亮斑，压住部分眼睛
        const gx = x + w * 0.55 * Math.sin(i / 17 + k * 0.6), g = f.createLinearGradient(gx - w * 0.5, 0, gx + w * 0.5, 0);
        g.addColorStop(0, 'rgba(210,228,255,0)'); g.addColorStop(0.3, `rgba(215,232,255,${glare})`); g.addColorStop(0.7, `rgba(215,232,255,${glare})`); g.addColorStop(1, 'rgba(210,228,255,0)');
        f.fillStyle = g; f.transform(1, 0, -0.35, 1, y * 0.35, 0); f.fillRect(gx - w * 0.6, y - h * 0.75, w * 1.2, h * 1.5);
      }
      f.restore(); box(); f.lineWidth = line; f.strokeStyle = '#17171b'; f.stroke();
      const s = k ? 1 : -1; f.beginPath(); f.moveTo(x + s * w, y - h * 0.4); f.lineTo(x + s * (w + iod * 0.3), y - h * 0.5); f.stroke();
    });
    f.beginPath(); f.moveTo(eyeC[0][0] + w, eyeC[0][1]); f.quadraticCurveTo(0, eyeC[0][1] - h * 0.35, eyeC[1][0] - w, eyeC[1][1]); f.lineWidth = line; f.stroke();
  }
  const out = canvas(width, height), g = out.getContext('2d', { willReadFrequently: true });
  return {
    canvas: out,
    /** i：第几帧；shut：0 睁 1 闭；look：{ glasses, glare, dark, noise, side } */
    draw(i, shut, look = {}, move = { x: 0, y: 0, roll: 0 }) {
      drawFace(shut); if (look.glasses) glasses(look.glare || 0, i);
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#777'; g.fillRect(0, 0, width, height);
      g.translate((cx ?? 0.5) * width + move.x, (cy ?? 0.4) * height + move.y); g.rotate((move.roll * Math.PI) / 180); g.scale(scale, scale); g.drawImage(face, -O[0], -O[1]);
      if (!look.dark && !look.noise) return out;
      const d = g.getImageData(0, 0, width, height), a = d.data, k = look.dark || 1, n = look.noise || 0; let q = Math.floor(rnd() * 65536);
      for (let j = 0, px = 0; j < a.length; j += 4, px++) { const s = look.side ? 1 - look.side * ((px % width) / width) : 1, m = NOISE[(q += 1) & 65535] * n; for (let c = 0; c < 3; c++) a[j + c] = a[j + c] * k * s + m + NOISE[(q + 7919 * (c + 1)) & 65535] * n * 0.6; if (!(px & 1023)) q += (rnd() * 997) | 0; }
      g.setTransform(1, 0, 0, 1, 0, 0); g.putImageData(d, 0, 0); return out;
    },
  };
}
