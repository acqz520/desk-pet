// 渲染层：加载 Live2D 或 3D（VRM）角色，眼神跟随、点击互动、拖动、按像素决定是否点击穿透、面捕驱动。
// 在普通浏览器里打开也能跑（没有 window.pet 时跳过和主进程的通信），方便调试。
(async () => {
  const pet = window.pet || null;
  const params = new URLSearchParams(location.search);
  const modelUrl = params.get('model') || '../models/Hiyori/Hiyori.model3.json';

  const LINES = [
    '今天也辛苦啦～', '要不要起来喝口水？', '别摸头啦！', '代码写完了吗？',
    '记得提交哦', '我在这儿陪着你', '休息五分钟吧', '嘿嘿',
  ];

  const canvas = document.getElementById('stage');
  const bubble = document.getElementById('bubble');
  const is3d = /\.vrm$/i.test(modelUrl);
  let app, model, avatar;
  if (is3d) await setup3d(); else await setup2d();

  // ---- 3D 角色 ----
  async function setup3d() {
    const { createVrmAvatar } = await import('./vrm-avatar.mjs');
    avatar = await createVrmAvatar({ canvas, url: modelUrl, width: innerWidth, height: innerHeight });
    if (params.get('look')) {
      try {
        const res = await fetch(params.get('look'));
        if (!res.ok) throw new Error(`读不到捏脸数据（${res.status}）`);
        avatar.setLook(await res.json());
        avatar.setView(avatar.fitView());
      } catch (err) { console.error('[desk-pet] 捏脸数据没用上，显示原来的样子', err); }
    }
    window.addEventListener('resize', () => avatar.resize(innerWidth, innerHeight));
    let last = performance.now();
    const loop = (now) => {
      requestAnimationFrame(loop);
      if (now - last < 1000 / 30 - 2) return; // 常驻程序，限 30 帧省电
      avatar.update((now - last) / 1000);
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
  if (pet) pet.onCursor(({ x, y }) => lookAtCursor(x, y));
  else window.addEventListener('mousemove', (e) => lookAtCursor(e.clientX, e.clientY));

  // ---- 鼠标是否落在角色的不透明像素上 ----
  const gl = is3d ? avatar.renderer.getContext() : app.renderer.gl;
  const px = new Uint8Array(4);
  function overModel(x, y) {
    const r = is3d ? avatar.renderer.getPixelRatio() : app.renderer.resolution;
    gl.readPixels(Math.floor(x * r), Math.floor(canvas.height - y * r), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px[3] > 10;
  }

  // ---- 穿透、拖动、点击 ----
  let ignoring = true;
  let down = null; // { x, y, dragging }
  window.addEventListener('mousemove', (e) => {
    if (down) {
      if (!down.dragging && Math.hypot(e.screenX - down.x, e.screenY - down.y) > 4) {
        down.dragging = true;
        if (pet) pet.dragStart();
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
    if (wasDrag) { if (pet) pet.dragEnd(); return; }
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

  function onTap(x, y) {
    const relY = is3d ? y / innerHeight + 0.02 : (y - model.y) / (model.height || 1);
    if (relY < 0.25) {
      say('别摸头啦！');
    } else {
      say(LINES[Math.floor(Math.random() * LINES.length)]);
    }
    if (is3d) avatar.wave();
    else model.motion('TapBody', undefined, PIXI.live2d.MotionPriority.FORCE);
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

  if (pet) {
    pet.onTrackingCmd(async (cmd) => {
      if (cmd === 'camera' || cmd === 'demo') {
        if (tracker) stopTracking();
        else await startTracking({ source: cmd }).catch(() => {});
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
