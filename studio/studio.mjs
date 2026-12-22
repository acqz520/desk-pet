// 捏脸网页：左边实时预览，右边调节。数据格式和变形计算在 renderer/look.mjs，用到模型上的部分在 renderer/vrm-custom.mjs。
import { createVrmAvatar } from '../renderer/vrm-avatar.mjs';
import { ACCESSORIES, COLORS, SLIDERS, decodeLook, defaultLook, encodeLook, randomLook, sanitizeLook } from '../renderer/look.mjs';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const KEY = 'desk-pet-look';
const store = { get() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }, set(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* 隐私模式存不了，不影响捏 */ } } };

let look = sanitizeLook(store.get());
let tab = 'face', view = 'face', yaw = 0, zoom = 1, avatar = null;
const undo = [];

// ---- 预览 ----
const canvas = $('view'), stage = canvas.parentElement;
const cam = { x: 0, y: 0.93, h: 2, yaw: 0 };
function targetView() {
  if (view === 'body') { const v = avatar.fitView(); return { x: 0, y: v.y - 0.045 * v.h, h: v.h * 1.13 * zoom }; } // 下面给表情按钮留位置
  const k = 1 + 0.45 * Math.max(0, look.sliders.head);
  const tall = look.acc.some((a) => a !== 'glasses' && a !== 'tail') ? 0.03 : 0;
  return { x: 0, y: avatar.rest.head[1] + (0.045 + tall) * k, h: (0.46 + tall * 2) * k * zoom };
}
function start() {
  const size = () => avatar.resize(stage.clientWidth, stage.clientHeight);
  new ResizeObserver(size).observe(stage); size();
  let last = performance.now(), snap = true;
  const loop = (now) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    avatar.update(dt);
    const to = targetView(), k = snap ? 1 : 1 - Math.exp(-dt * 9); snap = false;
    // 窄窗口里按宽度留够位置，手臂不出画
    const narrow = view === 'body' ? Math.max(1, 0.62 / (stage.clientWidth / stage.clientHeight)) : Math.max(1, 0.8 / (stage.clientWidth / stage.clientHeight));
    cam.y += (to.y - cam.y) * k; cam.h += (to.h * narrow - cam.h) * k; cam.yaw += (yaw - cam.yaw) * Math.min(1, dt * 16);
    avatar.setView(cam); avatar.render();
  };
  requestAnimationFrame(loop);
}
let grab = null;
canvas.addEventListener('pointerdown', (e) => { grab = { x: e.clientX, yaw }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag'); });
canvas.addEventListener('pointermove', (e) => { if (grab) yaw = grab.yaw - (e.clientX - grab.x) * 0.5; });
for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, () => { grab = null; canvas.classList.remove('drag'); });
canvas.addEventListener('dblclick', () => { yaw = Math.round(yaw / 360) * 360; zoom = 1; });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom = Math.min(1.8, Math.max(0.5, zoom * Math.exp(e.deltaY * 0.001))); }, { passive: false });
function setView(v) { view = v; zoom = 1; for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', b.dataset.view === v); }
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => setView(b.dataset.view);

const P0 = { ParamAngleX: 0, ParamAngleY: 0, ParamAngleZ: 0, ParamMouthForm: 0, ParamMouthOpenY: 0, ParamEyeLOpen: 1, ParamEyeROpen: 1, ParamEyeBallX: 0, ParamEyeBallY: 0, ParamBrowLY: 0, ParamBrowRY: 0 };
const MOODS = { smile: { ParamMouthForm: 1, ParamEyeLOpen: 0.6, ParamEyeROpen: 0.6 }, laugh: { ParamMouthForm: 1, ParamMouthOpenY: 1, ParamEyeLOpen: 0.6, ParamEyeROpen: 0.6 }, shut: { ParamEyeLOpen: 0, ParamEyeROpen: 0 } };
let moodTimer;
for (const b of document.querySelectorAll('[data-mood]')) b.onclick = () => {
  if (!avatar) return;
  clearTimeout(moodTimer); avatar.setTracking(null);
  if (b.dataset.mood === 'wave') { setView('body'); avatar.wave(); return; }
  avatar.setTracking({ params: { ...P0, ...MOODS[b.dataset.mood] }, pose: null });
  moodTimer = setTimeout(() => avatar.setTracking(null), 1800);
};

// ---- 改动 ----
let settle;
function show(live) {
  if (avatar) avatar.setLook(look, { live });
  clearTimeout(settle);
  if (live) settle = setTimeout(() => avatar && avatar.setLook(look), 160); // 停手后把表情也补算好
  store.set(look);
}
function remember() { undo.push(structuredClone(look)); if (undo.length > 60) undo.shift(); $('undo').disabled = false; }
function commit(next) { remember(); look = sanitizeLook(next); show(false); renderTab(); }

// ---- 面板 ----
function slider(s) {
  const input = el('input', { type: 'range', id: `s-${s.id}`, min: -1, max: 1, step: 0.02, value: look.sliders[s.id] });
  const fill = () => {
    const v = +input.value, p = 50 + v * 50 * 0.93; // 0.93：滑块有宽度，两头到不了边
    input.style.setProperty('--a', `${Math.min(50, p)}%`); input.style.setProperty('--b', `${Math.max(50, p)}%`);
    input.setAttribute('aria-valuetext', Math.abs(v) < 0.03 ? '原样' : `${v < 0 ? s.lo : s.hi} ${Math.round(Math.abs(v) * 100)}%`);
  };
  let fresh = true; // 一次拖动只记一步撤销
  input.addEventListener('input', () => {
    if (fresh) { remember(); fresh = false; }
    if (Math.abs(+input.value) < 0.05) input.value = 0; // 靠近中间自动吸到原样
    look.sliders[s.id] = +input.value; fill(); show(true);
  });
  input.addEventListener('change', () => { fresh = true; });
  input.addEventListener('dblclick', () => { if (look.sliders[s.id]) { const n = structuredClone(look); n.sliders[s.id] = 0; commit(n); } });
  fill();
  return el('div', { className: 'slider' }, el('label', { htmlFor: input.id, textContent: s.label }), input, el('div', { className: 'ends', ariaHidden: 'true' }, el('span', { textContent: s.lo }), el('span', { textContent: s.hi })));
}
function colorRow(c) {
  const cur = look.colors[c.id], set = (hex) => { const n = structuredClone(look); if (hex) n.colors[c.id] = hex; else delete n.colors[c.id]; commit(n); };
  const row = el('div', { className: 'swatches', role: 'group', ariaLabel: c.label });
  const orig = el('button', { type: 'button', className: 'orig', textContent: '原色', onclick: () => set(null) }); orig.setAttribute('aria-pressed', !cur);
  row.append(orig);
  for (const hex of c.swatches) { const b = el('button', { type: 'button', ariaLabel: `${c.label} ${hex}`, onclick: () => set(hex) }); b.style.background = hex; b.setAttribute('aria-pressed', cur === hex); row.append(b); }
  const own = cur && !c.swatches.includes(cur);
  const pick = el('input', { type: 'color', ariaLabel: `${c.label}自选颜色`, value: cur || (avatar && avatar.originalColor(c.id)) || c.swatches[0] });
  const lab = el('label', { className: own ? 'on' : '', title: '自选颜色' }, own ? '' : '＋', pick);
  if (own) lab.style.background = cur;
  let fresh = true;
  pick.addEventListener('input', () => { if (fresh) { remember(); fresh = false; } look.colors[c.id] = pick.value; show(true); });
  pick.addEventListener('change', () => renderTab());
  row.append(lab);
  return [el('h3', { textContent: c.label }), row];
}
function renderTab() {
  const box = $('tab'), top = box.scrollTop, focus = document.activeElement && box.contains(document.activeElement) ? [...box.querySelectorAll('button,input')].indexOf(document.activeElement) : -1;
  box.setAttribute('aria-labelledby', `t-${tab}`);
  for (const t of document.querySelectorAll('[data-tab]')) { const on = t.dataset.tab === tab; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; }
  const kids = [];
  if (tab === 'face' || tab === 'body') {
    let part = '';
    for (const s of SLIDERS.filter((x) => x.group === tab)) { if (s.part !== part) kids.push(el('h3', { textContent: part = s.part })); kids.push(slider(s)); }
  } else if (tab === 'color') {
    for (const c of COLORS) if (c.id !== 'acc') kids.push(...colorRow(c));
  } else {
    const grid = el('div', { className: 'accs' });
    for (const a of ACCESSORIES) {
      const on = look.acc.includes(a.id), b = el('button', { type: 'button', textContent: a.label, onclick: () => commit({ ...look, acc: on ? look.acc.filter((x) => x !== a.id) : [...look.acc, a.id] }) });
      b.setAttribute('aria-pressed', on); grid.append(b);
    }
    const [h, row] = colorRow(COLORS.find((c) => c.id === 'acc'));
    h.textContent = '配饰颜色'; kids.push(grid, h, row, el('p', { className: 'ends', textContent: '猫耳和尾巴跟着头发的颜色走。' }));
  }
  box.replaceChildren(...kids); box.scrollTop = top;
  if (focus >= 0) { const n = box.querySelectorAll('button,input')[focus]; if (n) n.focus({ preventScroll: true }); }
}
function setTab(t) { tab = t; renderTab(); $('tab').scrollTop = 0; setView(t === 'body' ? 'body' : t === 'color' ? 'body' : 'face'); }
const tabs = [...document.querySelectorAll('[data-tab]')];
tabs.forEach((t, i) => {
  t.onclick = () => setTab(t.dataset.tab);
  t.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; setTab(n.dataset.tab); n.focus(); } };
});

// ---- 底部按钮 ----
let toastTimer;
function toast(text, ms = 3200) { $('toast').textContent = text; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), ms); }
$('random').onclick = () => { commit(randomLook()); setView('body'); };
$('undo').onclick = () => { look = undo.pop(); $('undo').disabled = !undo.length; show(false); renderTab(); };
$('reset').onclick = () => { commit(defaultLook()); toast('已恢复原样，点「撤销」可以找回来'); };
$('desk').onclick = async () => {
  const json = JSON.stringify(look); $('desk').disabled = true;
  try {
    if (window.petStudio) { await window.petStudio.saveLook(json); toast('已经放到桌面了'); return; }
    const res = await fetch('/__look', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json }).catch(() => null);
    if (!res || !res.ok) throw new Error();
    toast('已经放到桌面。桌宠没开的话，启动后就是她', 4200);
  } catch { toast('放不到桌面：网页要在装了桌宠的电脑上打开。可以先复制分享码存着', 5000); } finally { $('desk').disabled = false; }
};
$('share').onclick = () => { $('mine').value = encodeLook(look); $('code').value = ''; $('err').textContent = ''; $('dlg').showModal(); $('mine').select(); };
$('copy').onclick = async () => {
  let ok = false;
  try { await navigator.clipboard.writeText($('mine').value); ok = true; } catch { $('mine').select(); ok = document.execCommand('copy'); }
  $('copy').textContent = ok ? '已复制' : '请手动复制'; setTimeout(() => { $('copy').textContent = '复制'; }, 1500);
};
$('use').onclick = () => { try { commit(decodeLook($('code').value)); $('dlg').close(); toast('换上了'); } catch (e) { $('err').textContent = `${e.message}，检查一下有没有复制全`; } };
$('code').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('use').click(); } };

// ---- 启动 ----
setTab('face');
try {
  avatar = await createVrmAvatar({ canvas, url: '../models/vrm/Pixiv.vrm', width: stage.clientWidth, height: stage.clientHeight });
  avatar.setLook(look); renderTab(); start();
  $('loading').hidden = true;
  window.__studio = { avatar, get look() { return look; } };
} catch (err) {
  console.error(err);
  $('loading').textContent = '角色模型没加载出来。先在项目目录运行 npm run setup 下载模型，再刷新页面。';
}
