// 漫画符号（爱心、星星、问号、汗滴……）和脚下的影子。画在同一个场景里，拍照、桌宠、网页都有。
import * as THREE from 'three';

const TAU = Math.PI * 2;
/** 每种符号：画法、一次冒几个、颜色。画布 128×128，坐标 -1..1 */
const heart = (x) => { x.moveTo(0, 0.78); x.bezierCurveTo(-1.35, -0.1, -0.78, -1.05, 0, -0.4); x.bezierCurveTo(0.78, -1.05, 1.35, -0.1, 0, 0.78); };
const spark = (x) => { for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4 - Math.PI / 2, r = i % 2 ? 0.24 : 0.9; x.lineTo(Math.cos(a) * r, Math.sin(a) * r); } x.closePath(); };
const sweat = (x) => { x.moveTo(0, -0.85); x.bezierCurveTo(0.25, -0.35, 0.55, 0.0, 0.55, 0.32); x.arc(0, 0.32, 0.55, 0, Math.PI); x.bezierCurveTo(-0.55, 0.0, -0.25, -0.35, 0, -0.85); };
// 羽毛：一根弯弯的羽轴，两边是羽片
const feather = (x) => { x.moveTo(0.05, -0.95); x.bezierCurveTo(0.62, -0.55, 0.5, 0.35, 0.02, 0.62); x.bezierCurveTo(-0.42, 0.3, -0.5, -0.5, 0.05, -0.95); };
const text = (s) => ({ text: s });
const KINDS = {
  heart: { draw: heart, fill: '#ff6f91', n: 3, size: 0.075 }, spark: { draw: spark, fill: '#ffd65c', n: 5, size: 0.07, burst: true }, sweat: { draw: sweat, fill: '#8fd3ff', n: 1, size: 0.055, side: 1, fall: true },
  note: { ...text('♪'), fill: '#7a6ff0', n: 1, size: 0.085 }, ask: { ...text('?'), fill: '#5b8def', n: 1, size: 0.1, stay: true }, bang: { ...text('!'), fill: '#ff5a4f', n: 1, size: 0.11, stay: true }, zzz: { ...text('z'), fill: '#7f8fd8', n: 1, size: 0.07 },
  feather: { draw: feather, fill: '#fffaf2', edge: '#9a84d4', vein: true, n: 2, size: 0.115, drift: true },
  angry: { draw: null, fill: '#f0483e', n: 1, size: 0.08, stay: true, cross: true },
};
const texture = (k) => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'); x.translate(64, 64); x.scale(50, 50); x.lineJoin = x.lineCap = 'round';
  const paint = () => {
    if (k.text) { x.font = '900 1.75px ui-rounded, "SF Pro Rounded", "PingFang SC", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineWidth = 0.42; x.strokeStyle = '#fff'; x.strokeText(k.text, 0, 0.06); x.fillStyle = k.fill; x.fillText(k.text, 0, 0.06); return; }
    if (k.cross) { const arcs = () => { x.beginPath(); for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2, r = (px, py) => [px * Math.cos(a) - py * Math.sin(a), px * Math.sin(a) + py * Math.cos(a)]; x.moveTo(...r(0.2, 0.75)); x.quadraticCurveTo(...r(0.2, 0.2), ...r(0.75, 0.2)); } x.stroke(); }; x.strokeStyle = '#fff'; x.lineWidth = 0.46; arcs(); x.strokeStyle = k.fill; x.lineWidth = 0.22; arcs(); return; }
    x.beginPath(); k.draw(x); x.closePath(); x.lineWidth = k.edge ? 0.16 : 0.3; x.strokeStyle = k.edge || '#fff'; x.stroke(); x.fillStyle = k.fill; x.fill();
    if (k.vein) { x.beginPath(); x.moveTo(0.05, -0.92); x.quadraticCurveTo(0.22, -0.1, -0.05, 0.95); x.lineWidth = 0.08; x.strokeStyle = k.edge; x.stroke(); }
  };
  paint(); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
};

export function createEffects(scene, { rnd = Math.random } = {}) {
  const mats = {}, live = [];
  const blob = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 4, 64, 64, 64); g.addColorStop(0, 'rgba(58,40,84,.62)'); g.addColorStop(0.45, 'rgba(58,40,84,.34)'); g.addColorStop(1, 'rgba(58,40,84,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false, toneMapped: false })); shadow.rotation.x = -Math.PI / 2; shadow.position.y = -0.002; shadow.renderOrder = -5; shadow.frustumCulled = false; scene.add(shadow);
  const drop = (i) => { live[i].o.removeFromParent(); live[i].o.material.dispose(); live.splice(i, 1); };
  return {
    /** head：头有多大 { k }，size 是符号另外放大几倍 */
    spawn(kind, head) {
      const k = KINDS[kind]; if (!k) return;
      if (!mats[kind]) mats[kind] = texture(k);
      for (let i = live.length - 1; i >= 0; i--) if (live[i].kind !== kind) { if (live[i].t < 0.1) drop(i); else live[i].t = Math.max(live[i].t, live[i].life * 0.78); } // 换了一种符号，上一种赶紧收：生气时不能还飘着爱心
      const n = k.n, s0 = k.side || (rnd() < 0.5 ? -1 : 1);
      for (let i = 0; i < n; i++) {
        const o = new THREE.Sprite(new THREE.SpriteMaterial({ map: mats[kind], transparent: true, depthTest: false, depthWrite: false, toneMapped: false, opacity: 0 }));
        o.renderOrder = 50; o.userData.fx = true;
        const s = n === 1 ? s0 : i % 2 ? -s0 : s0, a = k.burst ? (i / n) * Math.PI * 1.25 - Math.PI * 0.12 : 0;
        // 羽毛从张开的手臂那儿掉下来，晃悠着往下飘
        const at = k.burst ? [Math.cos(a) * 0.23, 0.1 + Math.sin(a) * 0.17] : k.drift ? [s * (0.3 + rnd() * 0.15), -0.12 - rnd() * 0.08] : [s * (0.16 + rnd() * 0.03), k.fall ? 0.13 : 0.12 + rnd() * 0.05];
        const go = k.burst ? [Math.cos(a) * 0.05, Math.sin(a) * 0.05] : k.drift ? [s * (0.05 + rnd() * 0.05), -0.4] : k.stay ? [0, 0.015] : k.fall ? [0.004, -0.06] : [s * 0.05, 0.16];
        live.push({ o, kind, t: -i * (k.burst ? 0.05 : 0.22), life: k.stay ? 1.5 : 1.6, size: k.size * (0.85 + rnd() * 0.3) * head.k * (head.size || 1), at: at.map((v) => v * head.k), go: go.map((v) => v * head.k), wob: rnd() * TAU, stay: k.stay || k.fall, drift: k.drift });
        scene.add(o);
      }
    },
    /** foot：{ x, z, lift 离地多高, w 影子多宽 }；head 同上，符号跟着头走 */
    update(dt, head, foot) {
      for (let i = live.length - 1; i >= 0; i--) {
        const e = live[i]; e.t += dt; if (e.t < 0) continue;
        const p = e.t / e.life; if (p >= 1) { drop(i); continue; }
        const pop = p < 0.12 ? 1.18 * (p / 0.12) : p < 0.2 ? 1.18 - 0.18 * ((p - 0.12) / 0.08) : 1, s = e.size * pop, out = 1 - (1 - p) ** 2;
        const sway = e.drift ? 0.05 * head.k * Math.sin(e.t * 3.2 + e.wob) : e.stay ? 0 : 0.012 * Math.sin(e.t * 5 + e.wob), down = e.drift ? p : out; // 羽毛匀速往下飘、左右荡
        e.o.position.set(head.x + e.at[0] + e.go[0] * out + sway, head.y + e.at[1] + e.go[1] * down, head.z + 0.12); e.o.scale.set(s, s, 1);
        e.o.material.opacity = Math.min(1, p / 0.08, (1 - p) / 0.25); e.o.material.rotation = e.stay ? 0 : (e.drift ? 0.7 : 0.2) * Math.sin(e.t * (e.drift ? 3.2 : 4) + e.wob);
      }
      if (foot) { const f = Math.max(0, 1 - foot.lift * 3.2); shadow.visible = f > 0.02; shadow.position.x = foot.x; shadow.position.z = foot.z; shadow.scale.set(foot.w * (0.65 + 0.35 * f), foot.w * 0.72 * (0.65 + 0.35 * f), 1); shadow.material.opacity = f; }
    },
    clear() { while (live.length) drop(live.length - 1); },
    shadow,
  };
}
