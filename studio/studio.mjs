// 捏脸网页：左边实时预览，右边调节。数据格式和变形计算在 renderer/look.mjs，用到模型上的部分在 renderer/vrm-custom.mjs。
import { createVrmAvatar } from '../renderer/vrm-avatar.mjs';
import { ACCESSORIES, COLORS, PICKS, SLIDERS, STYLES, cleanText, decodeLook, encodeLook, freshLook, randomLook, sanitizeLook, toggleAcc } from '../renderer/look.mjs';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const KEY = 'desk-pet-look', SAVES = 'desk-pet-saves', MAX_SAVES = 24;
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }, // 隐私模式、空间满了会失败
};
// 存档：[{ look, img }]，img 是小图；读出来的东西一律再过滤一遍
let saves = (Array.isArray(store.get(SAVES)) ? store.get(SAVES) : []).filter((s) => s && s.look).slice(0, MAX_SAVES).map((s) => ({ look: sanitizeLook(s.look), img: /^data:image\/(webp|png|jpeg);base64,/.test(s.img) ? s.img : '' }));

/** 上次捏到一半的角色。头身比是后来才有的：以前存的没有这一项，打开时换上新画风（想换回去，「风格」页里点「平涂」「原样」） */
function resume() { const raw = store.get(KEY); if (!raw) return freshLook(); const l = sanitizeLook(raw); return raw.picks && raw.picks.ratio ? l : { ...l, picks: { ...l.picks, finish: 'soft', ratio: 'anime' } }; }
let look = resume();
let tab = 'style', view = 'body', yaw = 0, zoom = 1, avatar = null;
const undo = [];

// ---- 预览 ----
const canvas = $('view'), stage = canvas.parentElement;
const cam = { x: 0, y: 0.93, h: 2, yaw: 0 };
function targetView() {
  if (view === 'body') { const v = avatar.fitView(); return { x: 0, y: v.y - 0.045 * v.h, h: v.h * 1.13 * zoom }; } // 下面给表情按钮留位置
  const k = Math.max(1, avatar.headScale);
  const tall = ['bunnyEars', 'witch', 'halo'].some((a) => look.acc.includes(a)) ? 0.06 : look.picks.hairStyle === 'bun' || ACCESSORIES.some((a) => a.part === '头上' && look.acc.includes(a.id)) ? 0.03 : 0;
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
    if (shooting) return;
    avatar.setView(cam); avatar.render();
  };
  requestAnimationFrame(loop);
}
// ---- 拍照 ----
let shooting = false;
/** 按指定大小画一张透明底的图，画完把预览还原 */
function snapshot(w, h, viewOf) {
  shooting = true;
  const ratio = avatar.renderer.getPixelRatio();
  try {
    avatar.wake(); avatar.update(1 / 60); // 别拍到半闭眼；刚换过体型时骨架还停在 T 字姿势，也要先走一帧
    avatar.renderer.setPixelRatio(1); avatar.resize(w, h); avatar.setView(viewOf()); avatar.render();
    const c = el('canvas', { width: w, height: h }); c.getContext('2d').drawImage(canvas, 0, 0, w, h); return c;
  } finally { avatar.renderer.setPixelRatio(ratio); avatar.resize(stage.clientWidth, stage.clientHeight); shooting = false; }
}
const portrait = () => { const v = avatar.fitView(); return { x: 0, y: v.y, h: v.h * 1.02, yaw: 0 }; };
$('photo').onclick = () => {
  if (!avatar) return;
  const c = snapshot(1200, 1600, () => (view === 'body' ? { ...portrait(), yaw } : { ...targetView(), yaw }));
  c.toBlob((b) => {
    const a = el('a', { href: URL.createObjectURL(b), download: `我捏的角色-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast('照片存好了，背景是透明的');
  });
};
const thumb = () => snapshot(180, 240, portrait).toDataURL('image/webp', 0.85);
/** 风格卡片的小图：打开网页时借用同一个角色逐个换装拍一遍，拍完换回来。八套要两秒左右，所以换画风、头身比时不重拍 */
let styleThumbs = null;
function shootStyles() {
  styleThumbs = {};
  for (const s of STYLES) { avatar.setLook(keep(sanitizeLook(s.look), 'auto')); avatar.still(null); for (let i = 0; i < 12; i++) avatar.update(1 / 30); styleThumbs[s.id] = thumb(); }
  avatar.setLook(look); avatar.still(null);
}

let grab = null;
canvas.addEventListener('pointerdown', (e) => { grab = { x: e.clientX, y: e.clientY, yaw }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag'); });
canvas.addEventListener('pointermove', (e) => { if (grab) yaw = grab.yaw - (e.clientX - grab.x) * 0.5; });
for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, (e) => {
  if (grab && avatar && t === 'pointerup' && Math.hypot(e.clientX - grab.x, e.clientY - grab.y) < 4) { // 没拖动就是点了一下：点头是摸头，点别处随便来一个
    const r = canvas.getBoundingClientRect(), head = avatar.partAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height) === 'head';
    avatar.play(head ? 'pat' : ['wave', 'hop', 'heart', 'peace'][Math.floor(Math.random() * 4)]);
  }
  grab = null; canvas.classList.remove('drag');
});
canvas.addEventListener('dblclick', () => { yaw = Math.round(yaw / 360) * 360; zoom = 1; });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom = Math.min(1.8, Math.max(0.5, zoom * Math.exp(e.deltaY * 0.001))); }, { passive: false });
function setView(v) { view = v; zoom = 1; for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', b.dataset.view === v); }
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => setView(b.dataset.view);

for (const b of document.querySelectorAll('[data-act]')) b.onclick = () => { if (!avatar) return; if (['wave', 'hop', 'stretch'].includes(b.dataset.act)) setView('body'); avatar.play(b.dataset.act); };

// ---- 改动 ----
let settle;
function show(live) {
  if (avatar) avatar.setLook(look, { live });
  clearTimeout(settle);
  if (live) settle = setTimeout(() => avatar && avatar.setLook(look), 160); // 停手后把表情也补算好
  store.set(KEY, look);
}
function remember() { undo.push(structuredClone(look)); if (undo.length > 60) undo.shift(); $('undo').disabled = false; }
function commit(next) { remember(); look = sanitizeLook(next); show(false); renderTab(); }

// ---- 面板 ----
function slider(s) {
  const input = el('input', { type: 'range', id: `s-${s.id}`, min: s.min ?? -1, max: 1, step: 0.02, value: look.sliders[s.id] });
  const fill = () => {
    const v = +input.value, one = s.min === 0, mid = one ? 0 : 50, p = one ? v * 100 : 50 + v * 50 * 0.93; // 0.93：滑块有宽度，两头到不了边
    input.style.setProperty('--m', `${mid}%`); input.style.setProperty('--a', `${Math.min(mid, p)}%`); input.style.setProperty('--b', `${Math.max(mid, p)}%`);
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
  const orig = el('button', { type: 'button', className: 'orig', textContent: c.none || '原色', onclick: () => set(null) }); orig.setAttribute('aria-pressed', !cur);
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
const color = (id) => colorRow(COLORS.find((c) => c.id === id));
function pickRow(p) {
  const row = el('div', { className: 'picks', role: 'group', ariaLabel: p.label });
  for (const [v, label] of p.options) { if (p.id === 'pose' && v === 'pocket' && look.picks.top !== 'hoodie') continue; // 只有卫衣身前有兜
    const b = el('button', { type: 'button', textContent: label, onclick: () => commit({ ...look, picks: { ...look.picks, [p.id]: v } }) }); b.setAttribute('aria-pressed', look.picks[p.id] === v); row.append(b); }
  return [el('h3', { textContent: p.label }), row];
}
const pickOf = (id) => pickRow(PICKS.find((p) => p.id === id));
function accGrid(part, title) {
  const grid = el('div', { className: 'accs', role: 'group', ariaLabel: title });
  for (const a of ACCESSORIES.filter((x) => x.part === part)) {
    const b = el('button', { type: 'button', textContent: a.label, onclick: () => commit({ ...look, acc: toggleAcc(look.acc, a.id) }) });
    b.setAttribute('aria-pressed', look.acc.includes(a.id)); grid.append(b);
  }
  return title ? [el('h3', { textContent: title }), grid] : [grid];
}
function card(label, img, onclick, onDelete) {
  const b = el('button', { type: 'button', ariaLabel: label, onclick }, img ? el('img', { src: img, alt: '' }) : el('div', { className: 'blank' }), el('span', { textContent: label }));
  const c = el('div', { className: 'card' }, b);
  if (onDelete) c.append(el('button', { type: 'button', className: 'del', textContent: '✕', ariaLabel: `删除${label}`, onclick: onDelete }));
  return c;
}
function writeSaves(next) { if (!store.set(SAVES, next)) { toast('存不下了：浏览器不让写，或者空间满了'); return false; } saves = next; return true; }
function saveNow() {
  if (saves.length >= MAX_SAVES) { toast(`最多存 ${MAX_SAVES} 个，先删掉几个`); return; }
  if (writeSaves([{ look: structuredClone(look), img: thumb() }, ...saves])) { renderTab(); toast('存好了'); }
}
let removed = null;
function removeSave(i) { removed = { i, item: saves[i] }; if (writeSaves(saves.filter((_, k) => k !== i))) { renderTab(); toast('删掉了', 6000, '找回来', () => { const n = [...saves]; n.splice(removed.i, 0, removed.item); if (writeSaves(n)) renderTab(); }); } }

/** 换风格、随机时，画风、头身比、姿势不跟着变 */
const keep = (l, pose = look.picks.pose) => { Object.assign(l.picks, { finish: look.picks.finish, ratio: look.picks.ratio, pose }); return l; };
const PAGES = {
  style: () => {
    const styles = el('div', { className: 'cards' }, ...STYLES.map((s) => card(s.label, styleThumbs && styleThumbs[s.id], () => { commit(keep(sanitizeLook(s.look))); setView('body'); })));
    const mine = el('div', { className: 'cards' }, el('div', { className: 'card add' }, el('button', { type: 'button', textContent: '＋ 存下现在的', onclick: saveNow, disabled: !avatar })), ...saves.map((s, i) => card(`角色 ${saves.length - i}`, s.img, () => { commit(s.look); setView('body'); }, () => removeSave(i))));
    return [...pickOf('ratio'), ...pickOf('finish'), el('h3', { textContent: '一键风格' }), styles, ...pickOf('pose'), el('p', { className: 'note', textContent: '「自动」会看穿戴挑招牌姿势，过一会儿换一个，中间穿插小动作。' }), el('h3', { textContent: '我的角色' }), mine, el('p', { className: 'note', textContent: '存在这个浏览器里。换电脑或发给别人，用下面的「分享码」。' })];
  },
  face: () => [...slidersOf('face', (part) => (part === '眼睛' ? [...color('eye'), ...color('eye2')] : [])), ...accGrid('makeup', '点缀'), ...color('lip'), ...color('skin')],
  hair: () => [...pickOf('hairStyle'), ...slidersOf('hair').slice(1), ...accGrid('hair'), ...color('hair'), ...color('hairTip')],
  body: () => slidersOf('body'),
  wear: () => {
    const P = look.picks, out = [...pickOf('top'), ...color('top'), ...pickOf('print')];
    if (P.print === 'text') {
      const w = el('input', { className: 'word', value: look.text, ariaLabel: '印在胸前的字，最多 8 个', placeholder: '最多 8 个字' });
      let fresh = true, typing = false;
      const apply = () => { if (typing) return; if (fresh) { remember(); fresh = false; } look.text = cleanText(w.value); show(false); };
      w.addEventListener('compositionstart', () => { typing = true; }); w.addEventListener('compositionend', () => { typing = false; apply(); }); // 拼音打到一半时不动
      w.addEventListener('input', apply); w.addEventListener('change', () => { fresh = true; w.value = look.text; });
      out.push(w);
    }
    out.push(...pickOf('topPattern'), ...pickOf('bottom'));
    if (P.bottom !== 'dress') out.push(...color('bottom')); else out.push(el('p', { className: 'note', textContent: '连衣裙的颜色和花纹跟着上衣走。' }));
    if (P.bottom !== 'dress') out.push(...pickOf('bottomPattern'));
    if (P.print !== 'none' || P.topPattern !== 'none' || P.bottomPattern !== 'none' || P.top === 'sailor') out.push(...color('pattern'));
    out.push(...pickOf('outer')); if (P.outer !== 'none') out.push(...color('outer'));
    out.push(...pickOf('socks')); if (P.socks !== 'none') out.push(...color('socks'));
    out.push(...pickOf('shoes')); if (P.shoes !== 'barefoot') out.push(...color('shoes'));
    return out;
  },
  acc: () => [...accGrid('头上', '头上（大件一次戴一样）'), ...accGrid('脸上和脖子', '脸上和脖子'), ...accGrid('身上', '身上'), ...color('acc'), el('p', { className: 'note', textContent: '猫耳和尾巴跟着头发的颜色走。' })],
};
function slidersOf(group, after = () => []) {
  const out = []; let part = '';
  for (const s of SLIDERS.filter((x) => x.group === group)) { if (s.part !== part) { if (part) out.push(...after(part)); out.push(el('h3', { textContent: part = s.part })); } out.push(slider(s)); }
  return [...out, ...after(part)];
}
function renderTab() {
  const box = $('tab'), top = box.scrollTop, act = document.activeElement, inside = act && box.contains(act), key = (n) => `${n.closest('[role=group]')?.getAttribute('aria-label') || ''}|${n.getAttribute('aria-label') || n.id || n.textContent}`, was = inside ? key(act) : null;
  box.setAttribute('aria-labelledby', `t-${tab}`);
  for (const t of document.querySelectorAll('[data-tab]')) { const on = t.dataset.tab === tab; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; }
  const kids = PAGES[tab]();
  if (tab !== 'style') kids.unshift(el('button', { type: 'button', className: 'only', textContent: '只随机这一页', onclick: () => commit(randomLook(Math.random, tab, look)) }));
  box.replaceChildren(...kids); box.scrollTop = top;
  if (was) { const n = [...box.querySelectorAll('button,input')].find((x) => key(x) === was); if (n) n.focus({ preventScroll: true }); } // 重画后焦点还在原来的按钮上
}
const FACE_TABS = ['face', 'hair'];
function setTab(t) { tab = t; renderTab(); $('tab').scrollTop = 0; setView(FACE_TABS.includes(t) ? 'face' : 'body'); }
const tabs = [...document.querySelectorAll('[data-tab]')];
tabs.forEach((t, i) => {
  t.onclick = () => setTab(t.dataset.tab);
  t.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; setTab(n.dataset.tab); n.focus(); } };
});

// ---- 底部按钮 ----
let toastTimer;
function toast(text, ms = 3200, act, fn) {
  $('toast').replaceChildren(text); if (act) $('toast').append(el('button', { type: 'button', textContent: act, onclick: () => { $('toast').classList.remove('show'); fn(); } }));
  $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), ms); }
$('random').onclick = () => { commit(keep(randomLook())); setView('body'); };
$('undo').onclick = () => { look = undo.pop(); $('undo').disabled = !undo.length; show(false); renderTab(); };
$('reset').onclick = () => { commit(freshLook()); toast('恢复成刚打开时的样子了，点「撤销」可以找回来'); };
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
setTab('style');
try {
  avatar = await createVrmAvatar({ canvas, url: '../models/vrm/Pixiv.vrm', width: stage.clientWidth, height: stage.clientHeight });
  shootStyles(); renderTab(); start();
  $('loading').hidden = true;
  window.__studio = { avatar, get look() { return look; } };
} catch (err) {
  console.error(err);
  $('loading').textContent = '角色模型没加载出来。先在项目目录运行 npm run setup 下载模型，再刷新页面。';
}
