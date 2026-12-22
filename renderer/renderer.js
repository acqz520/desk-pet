// 渲染层：加载 Live2D 模型，眼神跟随、点击互动、拖动、按像素决定是否点击穿透、面捕驱动。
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
  const app = new PIXI.Application({
    view: canvas,
    resizeTo: window,
    backgroundAlpha: 0,
    antialias: true,
    autoDensity: true,
    resolution: window.devicePixelRatio || 1,
    preserveDrawingBuffer: true, // 读像素判断鼠标是否落在角色上
  });
  app.ticker.maxFPS = 30; // 常驻程序，限帧省电

  const model = await PIXI.live2d.Live2DModel.from(modelUrl, { autoInteract: false });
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
  if (pet) pet.onCursor(({ x, y }) => { if (!faceParams) model.focus(x, y); });
  else window.addEventListener('mousemove', (e) => { if (!faceParams) model.focus(e.clientX, e.clientY); });

  // ---- 鼠标是否落在角色的不透明像素上 ----
  const gl = app.renderer.gl;
  const px = new Uint8Array(4);
  function overModel(x, y) {
    const r = app.renderer.resolution;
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
    const relY = (y - model.y) / (model.height || 1);
    if (relY < 0.25) {
      say('别摸头啦！');
    } else {
      say(LINES[Math.floor(Math.random() * LINES.length)]);
    }
    model.motion('TapBody', undefined, PIXI.live2d.MotionPriority.FORCE);
  }

  // ---- 面捕 ----
  // 每帧在动作、眨眼、视线都算完之后、模型变形之前，用面捕参数覆盖对应项。
  let faceParams = null;
  let tracker = null;
  let demo = null;
  let starting = false;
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

  async function startTracking({ source = 'camera', calibrationFrames = 20 } = {}) {
    if (tracker || starting) return tracker;
    starting = true;
    say(source === 'camera' ? '正在打开摄像头…' : '正在加载面捕模型…', 10000);
    try {
      const { startFaceTracking, createPortraitDemoSource } = await import('./tracking/face-tracker.mjs');
      let src = source;
      if (source === 'demo') {
        demo = await createPortraitDemoSource('../test/fixtures/portrait.jpg');
        src = demo.canvas;
      }
      tracker = await startFaceTracking({
        source: src,
        calibrationFrames,
        onParams: (p) => { faceParams = p; },
        onEvent: (type) => {
          if (type === 'calibrated') say('校准好了，动一动试试～');
          if (type === 'face-lost') say('找不到你的脸啦', 2000);
          if (type === 'face-found') say('看到你了', 1500);
        },
      });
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
        stopTracking();
        say('面捕已关闭', 1500);
      } else if (cmd === 'recalibrate' && tracker) {
        tracker.recalibrate();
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
  const mb = model.getBounds();
  console.log('[desk-pet] model loaded', modelUrl, JSON.stringify({ iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio, x: mb.x, y: mb.y, w: mb.width, h: mb.height, sx: screenX, sy: screenY }));
})().catch((err) => {
  console.error('[desk-pet] init failed', err);
});
