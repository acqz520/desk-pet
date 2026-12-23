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

/**
 * 舞跳到第几秒。跟着自己的表匀速往前走，再慢慢往音乐的进度上靠：直接用 currentTime 的话，它一格一格地跳，动作会一顿一顿的。
 * now() 返回毫秒；media：正在放的音乐（没有就传 null）
 */
export function createClock(now, media = null) {
  let at = 0, last = null;
  return (speed = 1) => {
    const t = now(), dt = last === null ? 0 : Math.min(0.5, (t - last) / 1000); last = t; const playing = media && !media.paused && !media.ended;
    if (media && media.paused && !media.ended) return at; // 音乐还没响，先等着
    at += dt * speed; if (playing) { const off = media.currentTime - at; at = Math.abs(off) > 0.25 ? media.currentTime : at + Math.max(-0.5 * dt * speed, off * Math.min(1, dt * 2)); } // 差太多直接对上，差一点慢慢靠，不倒着走
    return at;
  };
}

/** onState：'idle' 没有舞 | 'ready' 有一段可以跳 | 'busy' 正在录、正在看 | 'dancing' */
export function createDancer({ avatar, say, onState = () => {} }) {
  let state = 'idle', job = 0, saved = null, clock = null, music = null, speed = 1, frameAt = 0;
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
    const now = () => frameAt; if (!saved.sound) { clock = createClock(now); return; }
    music = document.createElement('video'); music.src = URL.createObjectURL(saved.sound); music.playsInline = true; music.playbackRate = speed; clock = createClock(now, music); // 调快调慢时音高不变
    try { await music.play(); } catch (e) { if (mine !== job) return; console.warn('[desk-pet] 声音放不出来，只跳舞', e); clock = createClock(now); }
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
    /** 几倍速跳，正在跳的马上变 */
    setSpeed(v) { speed = Math.min(3, Math.max(0.25, Number(v) || 1)); if (music) music.playbackRate = speed; }, get speed() { return speed; },
    /** 每帧画之前调。t：这一帧的时刻（requestAnimationFrame 给的，间隔比现看表均匀） */
    tick(t = performance.now()) { frameAt = t; if (state === 'dancing' && clock && !avatar.danceAt(clock(speed))) { stop(); say('跳完啦～', 2500); } },
  };
}
