// 渲染层：加载 Live2D 或 3D（VRM）角色，眼神跟随、点击互动、拖动、按像素决定是否点击穿透、面捕驱动。
// 在普通浏览器里打开也能跑（没有 window.pet 时跳过和主进程的通信），方便调试。
(async () => {
  const pet = window.pet || null;
  const params = new URLSearchParams(location.search);
  const modelUrl = params.get('model') || '../models/Hiyori/Hiyori.model3.json';

  const LINES = [
    '今天也辛苦啦～', '要不要起来喝口水？', '代码写完了吗？',
    '记得提交哦', '我在这儿陪着你', '休息五分钟吧', '嘿嘿',
  ];
  const PAT_LINES = ['嘿嘿……', '再摸一下嘛～', '头发要乱啦', '别摸头啦！'], POUT_LINES = ['哼，不理你了！', '戳够了没有！'];

  const canvas = document.getElementById('stage');
  const bubble = document.getElementById('bubble');
  const is3d = /\.vrm$/i.test(modelUrl);
  let app, model, avatar, dancer;
  if (is3d) await setup3d(); else await setup2d();

  // ---- 3D 角色 ----
  async function setup3d() {
    const { createVrmAvatar } = await import('./vrm-avatar.mjs');
    const { freshLook } = await import('./look.mjs');
    avatar = await createVrmAvatar({ canvas, url: modelUrl, width: innerWidth, height: innerHeight });
    const wear = (look) => { if (params.get('ratio')) look = { ...look, picks: { ...look.picks, ratio: params.get('ratio') } }; avatar.setLook(look); avatar.setView(avatar.fitView()); };
    if (avatar.customizable) wear(freshLook());
    if (params.get('look')) {
      try {
        const res = await fetch(params.get('look'));
        if (!res.ok) throw new Error(`读不到捏脸数据（${res.status}）`);
        wear(await res.json());
      } catch (err) { console.error('[desk-pet] 捏脸数据没用上，显示原来的样子', err); }
    }
    window.addEventListener('resize', () => avatar.resize(innerWidth, innerHeight));
    // 面捕时张开手、走动、跳起会伸出窗口：要出去了马上拉远一点，收回来后慢慢还原。脚在窗口里的位置不变
    let zoom = 1;
    const keepInFrame = (dt) => {
      const v = avatar.fitView(), low = v.y - v.h / 2, aspect = innerWidth / innerHeight; let need = 1;
      if (avatar.tracked) for (const n of ['leftHand', 'rightHand', 'leftFoot', 'rightFoot', 'head']) {
        const [x, y] = avatar.bonePosition(n), pad = (n.endsWith('Hand') ? 0.17 : 0.12) * avatar.size;
        need = Math.max(need, (Math.abs(x) + pad) * 2 / (v.h * aspect), (y + (n === 'head' ? 0.3 * avatar.size : pad) - low) / v.h);
      }
      need = Math.min(need, 1.45);
      const to = zoom + (need - zoom) * (1 - Math.exp(-dt / (need > zoom ? 0.12 : 2.5)));
      if (Math.abs(to - zoom) < 1e-4) return;
      zoom = to < 1.002 ? 1 : to; avatar.setView({ x: v.x, y: low + v.h * zoom / 2, h: v.h * zoom });
    };
    let last = performance.now();
    const loop = (now) => {
      requestAnimationFrame(loop);
      if (now - last < 1000 / (dancer?.state === 'dancing' ? 60 : 30) - 2) return; // 常驻程序，限 30 帧省电；跳舞动作快，画 60 帧才顺
      if (dancer) dancer.tick(now);
      avatar.update((now - last) / 1000);
      keepInFrame(Math.min(0.1, (now - last) / 1000));
      last = now;
      avatar.render();
    };
    requestAnimationFrame(loop);
    window.__pet = { avatar }; // 调试用
  }

  // ---- 2D 角色（Live2D） ----
  async function setup2d() {
  app = new PIXI.Application({
    view: canvas,
    resizeTo: window,
    backgroundAlpha: 0,
    antialias: true,
    autoDensity: true,
    resolution: window.devicePixelRatio || 1,
    preserveDrawingBuffer: true, // 读像素判断鼠标是否落在角色上
  });
  app.ticker.maxFPS = 30; // 常驻程序，限帧省电

  model = await PIXI.live2d.Live2DModel.from(modelUrl, { autoInteract: false });
  app.stage.addChild(model);

  function layout() {
    const scale = Math.min(window.innerWidth / model.internalModel.width, window.innerHeight / model.internalModel.height) * 0.95;
    model.scale.set(scale);
    model.x = (window.innerWidth - model.internalModel.width * scale) / 2;
    model.y = window.innerHeight - model.internalModel.height * scale;
  }
  layout();
  window.addEventListener('resize', layout);
  window.__pet = { app, model }; // 调试用
  }

  // ---- 气泡 ----
  let bubbleTimer;
  function say(text, ms = 3000) {
    bubble.textContent = text;
    bubble.classList.add('show');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => bubble.classList.remove('show'), ms);
  }

  // ---- 眼神跟随 ----
  // 面捕开着时由面捕接管头和眼，不跟鼠标。
  function lookAtCursor(x, y) {
    if (faceParams) return;
    if (is3d) avatar.setFocus((x - innerWidth / 2) / 500, (y - innerHeight * 0.2) / 400);
    else model.focus(x, y);
  }
  let lastX = null, lastY = null; // 拖着走时按鼠标在屏幕上的速度让她晃、扑腾
  if (pet) pet.onCursor(({ x, y, sx, sy }) => {
    lookAtCursor(x, y);
    if (is3d && down && down.dragging && lastX !== null) avatar.drag((sx - lastX) * 30 * avatar.metersPerPoint, ((sy ?? lastY) - lastY) * 30 * avatar.metersPerPoint);
    lastX = sx; lastY = sy ?? 0;
  });
  else window.addEventListener('mousemove', (e) => lookAtCursor(e.clientX, e.clientY));

  // ---- 鼠标是否落在角色的不透明像素上 ----
  const gl = is3d ? avatar.renderer.getContext() : app.renderer.gl;
  const px = new Uint8Array(4);
  function overModel(x, y) {
    const r = is3d ? avatar.renderer.getPixelRatio() : app.renderer.resolution;
    gl.readPixels(Math.floor(x * r), Math.floor(canvas.height - y * r), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px[3] > (is3d ? 180 : 10); // 3D 脚下的影子是半透明的，点到影子不算点到她
  }

  // ---- 穿透、拖动、点击 ----
  let ignoring = true;
  let down = null; // { x, y, dragging }
  window.addEventListener('mousemove', (e) => {
    if (down) {
      if (!down.dragging && Math.hypot(e.screenX - down.x, e.screenY - down.y) > 4) {
        down.dragging = true;
        if (pet) pet.dragStart();
        if (is3d && !faceParams && dancer?.state !== 'dancing') avatar.hold(true);
      }
      return;
    }
    const hit = overModel(e.clientX, e.clientY);
    if (pet && hit === ignoring) {
      ignoring = !hit;
      pet.setIgnore(ignoring);
    }
    canvas.style.cursor = hit ? 'pointer' : 'default';
  });
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !overModel(e.clientX, e.clientY)) return;
    down = { x: e.screenX, y: e.screenY, dragging: false };
  });
  window.addEventListener('mouseup', (e) => {
    if (!down) return;
    const wasDrag = down.dragging;
    down = null;
    if (wasDrag) { if (pet) pet.dragEnd(); if (is3d) avatar.hold(false); return; }
    onTap(e.clientX, e.clientY);
  });

  // ⌘/Ctrl + 滚轮在角色身上缩放；不按修饰键的滚轮不拦，免得误触。
  let wheelAcc = 0;
  window.addEventListener('wheel', (e) => {
    if (!(e.metaKey || e.ctrlKey) || !pet) return;
    e.preventDefault();
    wheelAcc += e.deltaY;
    if (Math.abs(wheelAcc) < 40) return;
    pet.scaleBy(wheelAcc < 0 ? 1.1 : 1 / 1.1);
    wheelAcc = 0;
  }, { passive: false });

  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  let taps = [], lastReact = '';
  function onTap(x, y) {
    if (!is3d) {
      say((y - model.y) / (model.height || 1) < 0.25 ? pick(PAT_LINES) : pick(LINES));
      model.motion('TapBody', undefined, PIXI.live2d.MotionPriority.FORCE);
      return;
    }
    if (faceParams || dancer?.state === 'dancing') { say(pick(LINES)); return; } // 面捕时动作由你来做
    if (avatar.acting === 'pout') return; // 正生气呢
    const now = performance.now(); taps = [...taps.filter((t) => now - t < 3000), now];
    if (taps.length >= 6) { taps = []; avatar.play('pout'); say(pick(POUT_LINES)); return; } // 三秒内连戳六下
    if (avatar.partAt(x / innerWidth, y / innerHeight) === 'head') { avatar.play('pat'); say(pick(PAT_LINES)); return; }
    lastReact = pick(['wave', 'hop', 'heart', 'peace'].filter((a) => a !== lastReact)); // 不连着做同一个
    avatar.play(lastReact); say(pick(LINES));
  }

  // ---- 面捕 ----
  // 每帧在动作、眨眼、视线都算完之后、模型变形之前，用面捕参数覆盖对应项。
  let faceParams = null;
  let tracker = null;
  let demo = null;
  let starting = false;
  let session = 0; // 加载模型、开摄像头要好几秒，这期间点了关闭或隐藏就作废
  if (!is3d) {
    const core = model.internalModel.coreModel;
    // 通用参数 → 这个模型自己的参数和部件（Hiyori、Mao 各不相同，见 rigs.js）
    const rig = PetRigs.detectRig(PetRigs.paramIds(core));
    console.log('[desk-pet] rig', rig.name);
    model.internalModel.on('beforeModelUpdate', () => {
      if (!faceParams) return;
      const { params, parts } = rig.apply(faceParams);
      for (const [id, v] of Object.entries(params)) core.setParameterValueById(id, v);
      // 识别到手臂时由面捕决定显示哪套手臂，不让待机动作切走
      for (const [id, v] of Object.entries(parts)) core.setPartOpacityById(id, v);
    });
  }

  async function startTracking({ source = 'camera', calibrationFrames = 20 } = {}) {
    if (tracker || starting) return tracker;
    starting = true;
    const mine = ++session;
    if (is3d) avatar.recalibrate(); // 上次的零点不带到这次
    say(source === 'camera' ? '正在打开摄像头…' : '正在加载面捕模型…', 10000);
    try {
      const { startFaceTracking, createPortraitDemoSource } = await import('./tracking/face-tracker.mjs');
      let src = source;
      if (source === 'demo') {
        demo = await createPortraitDemoSource('../test/fixtures/portrait.jpg');
        src = demo.canvas;
      }
      const started = await startFaceTracking({
        source: src,
        calibrationFrames,
        fullBody: is3d,
        onFrame: (f) => { if (is3d) avatar.setTracking(f); },
        onParams: (p) => { faceParams = p; },
        onEvent: (type) => {
          if (type === 'calibrated') say('校准好了，动一动试试～');
          if (type === 'face-lost') say('找不到你的脸啦', 2000);
          if (type === 'face-found') say('看到你了', 1500);
        },
      });
      if (mine !== session) { started.stop(); return null; }
      tracker = started;
      say(calibrationFrames ? '保持正脸别动，校准中…' : '面捕已开启', 3000);
      if (pet) pet.trackingState(true);
      return tracker;
    } catch (err) {
      console.error('[desk-pet] 面捕启动失败', err);
      say(`面捕启动失败：${err.message || err}`, 5000);
      stopTracking();
      throw err;
    } finally {
      starting = false;
    }
  }

  function stopTracking() {
    session += 1;
    if (tracker) tracker.stop();
    if (demo) demo.stop();
    tracker = null;
    demo = null;
    faceParams = null;
    if (pet) pet.trackingState(false);
  }

  // ---- 照着跳舞（只有 3D 角色能跳） ----
  if (is3d) {
    const { createDancer } = await import('./dance.mjs');
    dancer = createDancer({ avatar, say, onState: (s) => { if (pet) pet.danceState(s); } });
    if (pet) pet.onDanceCmd(({ type, secs, url, speed }) => {
      if (speed) dancer.setSpeed(speed);
      if (type === 'speed') return;
      if (type === 'stop') { dancer.stop(); return; }
      if (tracker || starting) stopTracking(); // 摄像头和身体只能给一边用
      if (type === 'record') dancer.record(secs); else if (type === 'file') dancer.file(url); else if (type === 'play') dancer.play();
    });
  }

  if (pet) {
    pet.onTrackingCmd(async (cmd) => {
      if (cmd === 'camera' || cmd === 'demo') {
        if (tracker) stopTracking();
        else { if (dancer) dancer.stop(); await startTracking({ source: cmd }).catch(() => {}); }
      } else if (cmd === 'stop') {
        const was = tracker || starting;
        stopTracking();
        if (was) say('面捕已关闭', 1500);
      } else if (cmd === 'recalibrate' && tracker) {
        tracker.recalibrate();
        if (is3d) avatar.recalibrate();
        say('保持正脸别动，校准中…', 3000);
      }
    });
  }
  // 调试和自测入口。用 defineProperties，Object.assign 会把 getter 当场求值成 null。
  Object.defineProperties(window.__pet, {
    startTracking: { value: startTracking },
    stopTracking: { value: stopTracking },
    tracker: { get: () => tracker },
    dancer: { get: () => dancer },
    demo: { get: () => demo },
    faceParams: { get: () => faceParams },
  });

  // 启动打个招呼
  setTimeout(() => say('你好呀，我在右下角陪你～'), 800);
  if (is3d) { console.log('[desk-pet] 3D model loaded', modelUrl, avatar.meta.name); return; }
  const mb = model.getBounds();
  console.log('[desk-pet] model loaded', modelUrl, JSON.stringify({ iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio, x: mb.x, y: mb.y, w: mb.width, h: mb.height, sx: screenX, sy: screenY }));
})().catch((err) => {
  console.error('[desk-pet] init failed', err);
});
