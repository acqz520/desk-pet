// 照着跳舞：摄像头录一段，或选一个视频 → 整段细看（dance-scan）→ 前后对照纠错（dance-clean）→ 角色照着跳，视频里的音乐一起放。
// 最近一段存在本机的 IndexedDB 里，换角色、重启后还能再跳。画面只在本机处理，不上传。
import { scanDance, videoSource } from './tracking/dance-scan.mjs';
import { openCamera } from './tracking/face-tracker.mjs';

const MAX_SECS = 180, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

function store(mode, run) {
  return new Promise((ok, no) => {
    const open = indexedDB.open('desk-pet', 1); open.onupgradeneeded = () => open.result.createObjectStore('dance'); open.onerror = () => no(open.error);
    open.onsuccess = () => { const tx = open.result.transaction('dance', mode), r = run(tx.objectStore('dance')); tx.oncomplete = () => { open.result.close(); ok(r.result); }; tx.onerror = tx.onabort = () => { open.result.close(); no(tx.error); }; };
  });
}

/** 录下来的一张张照片当视频用：摄像头的帧距不均匀，按时间取最近的一张 */
function shotSource(shots, width, height) {
  let k = 0, last = null;
  return { width, height, duration: shots.at(-1).t, async frameAt(t) { while (k < shots.length - 1 && Math.abs(shots[k + 1].t - t) <= Math.abs(shots[k].t - t)) k++; const img = await createImageBitmap(await shots[k].blob); if (last) last.close(); last = img; return img; } };
}

/** onState：'idle' 没有舞 | 'ready' 有一段可以跳 | 'busy' 正在录、正在看 | 'dancing' */
export function createDancer({ avatar, say, onState = () => {} }) {
  let state = 'idle', job = 0, saved = null, clock = null, music = null;
  const set = (s) => { state = s; onState(s); }, rest = () => set(saved ? 'ready' : 'idle');
  const loading = store('readonly', (s) => s.get('last')).then((d) => { if (d && !saved && state === 'idle') { saved = d; rest(); } }).catch((e) => console.warn('[desk-pet] 上次的舞读不出来', e));

  async function record(secs, mine) {
    const cam = await openCamera(), shots = [], v = cam.el, c = document.createElement('canvas'), g = c.getContext('2d'); c.width = v.videoWidth; c.height = v.videoHeight;
    try {
      for (let n = 5; n > 0; n--) { say(`站远一点，从头到脚都拍到\n${n} 秒后开始录`, 1500); await wait(1000); if (mine !== job) return null; }
      const t0 = performance.now(); let shown = -1;
      await new Promise((ok) => {
        const next = () => { // 每来一帧新画面存一张
          const t = (performance.now() - t0) / 1000, left = Math.ceil(secs - t); if (mine !== job || t > secs) { ok(); return; }
          g.drawImage(v, 0, 0); shots.push({ t, blob: new Promise((f) => c.toBlob(f, 'image/jpeg', 0.9)) }); if (left !== shown) { shown = left; say(`录着呢，跳起来！还剩 ${left} 秒`, 1500); } v.requestVideoFrameCallback(next);
        }; v.requestVideoFrameCallback(next);
      });
      await Promise.all(shots.map((s) => s.blob));
    } finally { cam.release(); }
    if (mine !== job) return null; if (shots.length < 10) throw new Error('摄像头没给画面'); return shotSource(shots, c.width, c.height);
  }

  /** get：拿到画面来源；mirror：像照镜子一样跳 */
  async function learn(get, { mirror }) {
    stop(); const mine = ++job; set('busy');
    try {
      const { src, sound = null } = (await get(mine)) || {}; if (!src || mine !== job) return;
      const cut = src.duration > MAX_SECS; if (cut) src.duration = MAX_SECS;
      say('我先看一遍，学一下…', 60000);
      const raw = await scanDance(src, { mirror, cancelled: () => mine !== job, onProgress: (p) => { if (mine === job) say(`正在学动作 ${Math.round(p * 100)}%`, 60000); } });
      if (src.close) src.close(); if (!raw || mine !== job) return;
      const seen = raw.frames.filter((f) => f.lm).length / raw.frames.length;
      if (seen < 0.3) throw new Error('没怎么看到人，换一段全身都在画面里的试试');
      saved = { dance: self.DanceClean.cleanDance(raw), sound }; if (cut) say(`只学了前 ${MAX_SECS / 60} 分钟`, 3000);
      store('readwrite', (s) => s.put(saved, 'last')).catch((e) => console.warn('[desk-pet] 这段舞没存下来，重启后要重新学', e));
      await play();
    } catch (err) { if (mine !== job) return; console.error('[desk-pet] 学跳舞失败', err); say(`没学会：${err.message || err}`, 6000); rest(); }
  }

  async function play() {
    if (!saved) return; stop(); const mine = ++job;
    avatar.startDance(saved.dance); set('dancing'); say('看我的！', 1500);
    const t0 = performance.now(); clock = () => (performance.now() - t0) / 1000;
    if (saved.sound) {
      music = document.createElement('video'); music.src = URL.createObjectURL(saved.sound); music.playsInline = true; const el = music;
      try { clock = () => 0; await el.play(); if (mine === job) clock = () => el.currentTime; } catch (e) { console.warn('[desk-pet] 声音放不出来，只跳舞', e); const t1 = performance.now(); if (mine === job) clock = () => (performance.now() - t1) / 1000; }
    }
  }
  function stop() {
    const was = state; job += 1; clock = null; if (music) { music.pause(); URL.revokeObjectURL(music.src); music = null; }
    if (was === 'dancing') avatar.stopDance(); if (was === 'dancing' || was === 'busy') { rest(); say('', 1); } return was === 'dancing' || was === 'busy';
  }
  return {
    get state() { return state; }, get dance() { return saved && saved.dance; }, loading,
    record: (secs) => learn(async (mine) => ({ src: await record(secs, mine) }), { mirror: true }),
    file: (url) => learn(async () => { const r = await fetch(url); if (!r.ok) throw new Error('文件读不到'); const sound = await r.blob(); return { src: await videoSource(sound), sound }; }, { mirror: false }),
    play, stop,
    /** 每帧画之前调 */
    tick() { if (state === 'dancing' && clock && !avatar.danceAt(clock())) { stop(); say('跳完啦～', 2500); } },
  };
}
