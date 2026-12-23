// 桌宠主进程：透明置顶窗口、拖动、缩放、全局鼠标坐标、托盘菜单。
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, protocol, net, session, systemPreferences, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const ROOT = __dirname;
// 缩放为 1 时的窗口大小；实际大小 = 基准 × scale。
const BASE_W = 360;
const BASE_H = 480;
const MIN_SCALE = 0.4;
const MAX_SCALE = 2.5;
const SIZE_PRESETS = [['小', 0.6], ['中', 1], ['大', 1.5], ['特大', 2]];
// 内置角色，托盘菜单「角色」里切换（记住选择）。也可用环境变量换成任意模型：PET_MODEL=models/xxx/xxx.model3.json（或 .vrm） npm start
const CHARACTERS = [
  ['3D 女孩（全身、手指、腿都能动）', 'Pixiv', 'models/vrm/Pixiv.vrm'],
  ['3D 街头双马尾', 'AvatarSample_B', 'models/vrm/AvatarSample_B.vrm'],
  ['3D 少年 Seed-san', 'Seed-san', 'models/vrm/Seed-san.vrm'],
  ['2D Mao（手臂能举起、挥手）', 'Mao', 'models/Mao/Mao.model3.json'],
  ['2D Hiyori', 'Hiyori', 'models/Hiyori/Hiyori.model3.json'],
];
// models/vrm/ 里新放的 .vrm 不用改代码，自动出现在菜单里
for (const f of fs.existsSync(path.join(ROOT, 'models/vrm')) ? fs.readdirSync(path.join(ROOT, 'models/vrm')) : []) {
  const id = path.basename(f, '.vrm');
  if (f.endsWith('.vrm') && !CHARACTERS.some((c) => c[1] === id)) CHARACTERS.push([`3D ${id}`, id, `models/vrm/${f}`]);
}
// 捏脸网页（studio/）存下来的样子。网页和桌宠靠这个文件传数据：文件一变，桌宠就换上。
const LOOK_FILE = path.join(ROOT, 'custom/look.json');
const CUSTOM = ['我捏的角色', 'Custom', 'models/vrm/Pixiv.vrm'];
const characters = () => (fs.existsSync(LOOK_FILE) ? [CUSTOM, ...CHARACTERS] : CHARACTERS);
const modelPath = () => process.env.PET_MODEL || (characters().find((c) => c[1] === settings.model) || CHARACTERS[0])[2];
// Q 版开关：能捏脸的角色才有；自己捏的那个如果本来就存成 Q 版，开关就不用管了
const canChibi = () => ['Pixiv', 'Custom'].includes(settings.model) && !process.env.PET_MODEL;
const lookIsChibi = () => { if (settings.model !== 'Custom') return false; try { return JSON.parse(fs.readFileSync(LOOK_FILE, 'utf8')).picks.ratio === 'chibi'; } catch { return false; } };
const petUrl = () => `pet://app/renderer/index.html?model=${encodeURIComponent('pet://app/' + modelPath())}${settings.chibi && canChibi() ? '&ratio=chibi' : ''}`
  + (settings.model === 'Custom' && !process.env.PET_MODEL && fs.existsSync(LOOK_FILE) ? `&look=${encodeURIComponent(`pet://app/custom/look.json?t=${Date.now()}`)}` : '');

// 用自定义协议提供项目内文件，渲染层用 fetch/XHR 读模型时不受 file:// 限制。
protocol.registerSchemesAsPrivileged([
  { scheme: 'pet', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

let win;
let tray;
let cursorTimer;
let drag = null; // { offsetX, offsetY }
let tracking = false; // 面捕是否开着，由渲染层回报
let dance = 'idle'; // 跳舞到哪一步，由渲染层回报：idle 没学过 | ready 学过一段 | busy 正在录或学 | dancing
let danceFile = null; // 这次选的视频，只有它能从项目外面读

// 用户设置（目前只有缩放），存在 userData/settings.json，重启后保留。
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settings = { scale: 1, visible: true, model: 'Pixiv', chibi: false, danceSpeed: 1 };
function loadSettings() {
  try { settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; } catch { /* 第一次启动没有文件 */ }
}
function saveSettings() {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
}
const winSize = (scale = settings.scale) => ({ width: Math.round(BASE_W * scale), height: Math.round(BASE_H * scale) });

// 挪窗口一律带上宽高用 setBounds：Windows 高 DPI（如 150%）下 setPosition 每调一次窗口会涨 1px，
// 拖动时每秒挪 30 次，窗口就跟着变 30 次大小、画布重建，角色一闪一闪还越拖越大。
function moveWindow(x, y) {
  if (win) win.setBounds({ x: Math.round(x), y: Math.round(y), ...winSize() });
}

function defaultPosition() {
  const { workArea } = screen.getPrimaryDisplay();
  const { width, height } = winSize();
  return { x: workArea.x + workArea.width - width - 24, y: workArea.y + workArea.height - height };
}

// 缩放时以底边中点为锚，角色的脚站在原地不动。
function setScale(scale) {
  if (!win) return;
  // 上限还要受屏幕高度约束，否则窗口比屏幕高会被系统挤歪。
  const display = screen.getDisplayMatching(win.getBounds());
  const max = Math.min(MAX_SCALE, display.workArea.height / BASE_H);
  scale = Math.min(max, Math.max(MIN_SCALE, Math.round(scale * 100) / 100));
  if (scale === settings.scale) return;
  const b = win.getBounds();
  const { width, height } = winSize(scale);
  const wa = display.workArea;
  // 锚点算出来的位置超出屏幕时推回屏幕内。
  const x = Math.min(wa.x + wa.width - width, Math.max(wa.x, Math.round(b.x + b.width / 2 - width / 2)));
  const y = Math.min(wa.y + wa.height - height, Math.max(wa.y, b.y + b.height - height));
  win.setBounds({ x, y, width, height });
  settings.scale = scale;
  saveSettings();
  buildTrayMenu();
}

function createWindow() {
  const { x, y } = defaultPosition();
  win = new BrowserWindow({
    x, y, ...winSize(),
    show: settings.visible !== false, // 记住上次是显示还是隐藏
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required', // 跳舞时放视频里的音乐
    },
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // 默认整窗穿透，渲染层发现鼠标落在角色身上时再关掉穿透。
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadURL(petUrl());

  // 把全局鼠标位置（相对窗口）推给渲染层，用来做眼神跟随；鼠标在窗口外也能跟。
  cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    if (drag) moveWindow(p.x - drag.offsetX, p.y - drag.offsetY);
    win.webContents.send('cursor', { x: p.x - b.x, y: p.y - b.y, sx: p.x, sy: p.y });
  }, 33);

  // 渲染层日志转到终端，方便排查模型加载失败。
  win.webContents.on('console-message', (e) => console.log(`[renderer] ${e.message}`));
  win.on('closed',() => { clearInterval(cursorTimer); win = null; });
}

// 菜单栏图标：单击直接显示 / 隐藏桌宠，右键（或按住 Control 单击）弹出菜单。
let trayMenu = null;

function setPetVisible(visible) {
  if (!win) return;
  if (visible) {
    win.showInactive(); // 不抢当前应用的焦点
  } else {
    win.hide();
    // 藏起来时顺手关掉面捕，免得摄像头还亮着
    sendTracking('stop'); // 正在启动、还没回报的也要停
    sendDance({ type: 'stop' });
  }
  settings.visible = visible;
  saveSettings();
  updateTrayIcon();
  buildTrayMenu();
}
const togglePet = () => setPetVisible(!(win && win.isVisible()));
// 调试入口（node --inspect 时可调用）：自测菜单栏切换用
global.__deskPet = {
  togglePet,
  setCharacter,
  setChibi,
  openStudio,
  danceWith,
  recordDance,
  sendDance,
  setDanceSpeed,
  get dance() { return dance; },
  state: () => ({ model: settings.model, chibi: settings.chibi, characters: trayMenu && trayMenu.items.find((i) => i.label === '角色').submenu.items.map((i) => [i.label, i.checked]), visible: !!(win && win.isVisible()), title: tray && tray.getTitle(), menu: trayMenu && trayMenu.items[0].label, saved: settings.visible }),
};

function updateTrayIcon() {
  if (!tray) return;
  const visible = win ? win.isVisible() : settings.visible !== false;
  if (process.platform === 'darwin') tray.setTitle(visible ? '🐾' : '💤');
  else tray.setImage(trayIcon(visible));
  tray.setToolTip(visible ? 'desk-pet：点击隐藏，右键打开菜单' : 'desk-pet 已隐藏：点击显示，右键打开菜单');
}

// Windows / Linux 托盘不显示文字，要一张图：暖橘爪印 = 显示中，灰爪印 = 已隐藏。
// 图在 assets/，带 @1.5x/@2x 等多档，Electron 按屏幕缩放自动挑；改样子跑 scripts/make-tray-icons.ps1。
const trayIcon = (visible) => nativeImage.createFromPath(path.join(ROOT, 'assets', visible ? 'tray.png' : 'tray-sleep.png'));

function createTray() {
  tray = new Tray(process.platform === 'darwin' ? nativeImage.createEmpty() : trayIcon(settings.visible !== false));
  tray.on('click', (e) => (e.ctrlKey ? tray.popUpContextMenu(trayMenu) : togglePet()));
  tray.on('right-click', () => tray.popUpContextMenu(trayMenu));
  updateTrayIcon();
  buildTrayMenu();
}

function setCharacter(id, { reload = false } = {}) {
  if ((settings.model === id && !reload) || !win) return;
  settings.model = id;
  saveSettings();
  tracking = false; dance = 'idle'; // 重新加载页面，面捕、跳舞随之停掉
  win.loadURL(petUrl());
  buildTrayMenu();
}

function setChibi(on) {
  settings.chibi = on;
  setCharacter(settings.model, { reload: true });
}

// 网页上点「放到桌面」后换上新样子，藏着的话也显示出来
function watchLook() {
  fs.mkdirSync(path.dirname(LOOK_FILE), { recursive: true });
  const stamp = () => { try { return fs.statSync(LOOK_FILE).mtimeMs; } catch { return 0; } };
  let seen = stamp(), timer;
  fs.watch(path.dirname(LOOK_FILE), () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const now = stamp();
      if (!now || now === seen || process.env.PET_MODEL) return;
      seen = now;
      setCharacter('Custom', { reload: true });
      setPetVisible(true);
    }, 150);
  });
}

let studio = null;
function openStudio() {
  if (studio) { studio.show(); studio.focus(); return; }
  studio = new BrowserWindow({
    width: 1120, height: 760, minWidth: 720, minHeight: 560, title: '捏脸', backgroundColor: '#efe9f7',
    webPreferences: { preload: path.join(ROOT, 'studio/preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  studio.loadURL('pet://app/studio/index.html');
  studio.on('closed', () => { studio = null; });
  app.focus({ steal: true });
}
ipcMain.handle('save-look', (e, json) => {
  if (!studio || e.sender !== studio.webContents) throw new Error('只接受捏脸窗口的请求');
  if (typeof json !== 'string' || json.length > 20000) throw new Error('数据不对');
  JSON.parse(json); // 不是 JSON 就抛错；内容由读取方过滤
  fs.writeFileSync(LOOK_FILE, json);
});

function buildTrayMenu() {
  if (!tray) return;
  const visible = win ? win.isVisible() : true;
  const sizeItems = SIZE_PRESETS.map(([label, scale]) => ({
    label, type: 'radio', checked: settings.scale === scale, click: () => setScale(scale),
  }));
  const menu = Menu.buildFromTemplate([
    { label: visible ? '隐藏桌宠' : '显示桌宠', click: togglePet },
    { label: `大小（${Math.round(settings.scale * 100)}%，按住 ${process.platform === 'darwin' ? '⌘' : 'Ctrl'} 在角色上滚轮可微调）`, submenu: sizeItems },
    { label: '回到右下角', click: () => { const p = defaultPosition(); moveWindow(p.x, p.y); } },
    {
      label: '角色',
      enabled: !process.env.PET_MODEL,
      submenu: characters().map(([label, id]) => ({ label, type: 'radio', checked: settings.model === id, click: () => setCharacter(id) })),
    },
    { label: 'Q 版（四头身，更可爱）', type: 'checkbox', checked: canChibi() && (settings.chibi || lookIsChibi()), enabled: canChibi() && !lookIsChibi(), click: (item) => setChibi(item.checked) },
    { label: '捏脸…', click: openStudio },
    { type: 'separator' },
    tracking
      ? { label: '关闭面捕', click: () => sendTracking('stop') }
      : { label: '摄像头面捕', click: () => startCameraTracking() },
    { label: '演示面捕（用示例人像，不开摄像头）', enabled: !tracking, click: () => sendTracking('demo') },
    { label: '重新校准', enabled: tracking, click: () => sendTracking('recalibrate') },
    { type: 'separator' },
    ...(dance === 'busy' || dance === 'dancing'
      ? [{ label: dance === 'busy' ? '不学了' : '别跳了', click: () => sendDance({ type: 'stop' }) }]
      : [
        { label: '学我跳舞（摄像头录一段，全身入镜）', enabled: canDance(), submenu: [10, 20, 30, 60].map((secs) => ({ label: `录 ${secs} 秒`, click: () => recordDance(secs) })) },
        { label: '照着视频跳…', enabled: canDance(), click: pickDance },
        { label: '再跳一遍', enabled: canDance() && dance === 'ready', click: () => sendDance({ type: 'play' }) },
      ]),
    { label: '跳舞速度', enabled: canDance(), submenu: DANCE_SPEEDS.map(([label, v]) => ({ label, type: 'radio', checked: settings.danceSpeed === v, click: () => setDanceSpeed(v) })) },
    { type: 'separator' },
    { label: '始终置顶', type: 'checkbox', checked: win ? win.isAlwaysOnTop() : true, click: (item) => win.setAlwaysOnTop(item.checked, 'floating') },
    { label: '打开调试工具', click: () => win.webContents.openDevTools({ mode: 'detach' }) },
    { type: 'separator' },
    { label: '退出', role: 'quit' },
  ]);
  trayMenu = menu;
}

ipcMain.on('set-ignore', (_e, ignore) => {
  if (win) win.setIgnoreMouseEvents(ignore, { forward: true });
});
ipcMain.on('drag-start', () => {
  if (!win) return;
  const p = screen.getCursorScreenPoint();
  const b = win.getBounds();
  drag = { offsetX: p.x - b.x, offsetY: p.y - b.y };
});
ipcMain.on('drag-end', () => { drag = null; });
function sendTracking(cmd) {
  if (win) win.webContents.send('tracking-cmd', cmd);
}

const canDance = () => /\.vrm$/i.test(modelPath()); // 2D 角色没有腿和手指的骨骼
function sendDance(cmd) {
  if (!win) return;
  if (!['stop', 'speed'].includes(cmd.type) && !win.isVisible()) setPetVisible(true); // 藏着的时候点了跳舞，先出来
  win.webContents.send('dance-cmd', { ...cmd, speed: settings.danceSpeed });
}
const DANCE_SPEEDS = [['慢动作 0.5 倍', 0.5], ['原速', 1], ['1.25 倍', 1.25], ['1.5 倍', 1.5], ['2 倍（视频本身是慢放时用）', 2]];
function setDanceSpeed(speed) { settings.danceSpeed = speed; saveSettings(); sendDance({ type: 'speed' }); buildTrayMenu(); }
async function recordDance(secs) { if (await cameraAllowed()) sendDance({ type: 'record', secs }); }
async function pickDance() {
  app.focus({ steal: true });
  const { filePaths } = await dialog.showOpenDialog({ title: '选一段跳舞的视频（全身入镜效果最好）', properties: ['openFile'], filters: [{ name: '视频', extensions: ['mp4', 'mov', 'm4v', 'webm', 'mkv'] }] });
  if (filePaths[0]) danceWith(filePaths[0]);
}
function danceWith(file) { danceFile = file; sendDance({ type: 'file', url: `pet://app/__dance?t=${Date.now()}` }); }

async function startCameraTracking() {
  if (await cameraAllowed()) sendTracking('camera');
}
async function cameraAllowed() {
  // macOS 要先拿到系统级摄像头授权，否则 getUserMedia 直接失败。
  if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('camera') !== 'granted') {
    const ok = await systemPreferences.askForMediaAccess('camera');
    if (!ok) {
      console.log('[main] 摄像头授权被拒绝：到 系统设置 → 隐私与安全性 → 摄像头 里打开');
      return false;
    }
  }
  return true;
}

ipcMain.on('dance-state', (_e, s) => { dance = String(s); buildTrayMenu(); });
ipcMain.on('tracking-state', (_e, on) => { tracking = !!on; buildTrayMenu(); });
ipcMain.on('scale-by', (_e, factor) => setScale(settings.scale * factor));

app.whenReady().then(() => {
  protocol.handle('pet', async (req) => {
    const { pathname } = new URL(req.url);
    const file = pathname === '/__dance' ? danceFile : path.normalize(path.join(ROOT, decodeURIComponent(pathname)));
    if (!file || (file !== danceFile && !file.startsWith(ROOT))) return new Response('forbidden', { status: 403 });
    const res = await net.fetch(pathToFileURL(file).toString());
    // 不让页面缓存：开着桌宠改了代码，切角色重载时要能看到新的
    return new Response(res.body, { status: res.status, headers: { ...Object.fromEntries(res.headers), 'cache-control': 'no-store' } });
  });
  if (process.platform === 'darwin') app.dock.hide();
  loadSettings();
  // 只放行自己页面的摄像头请求。
  const isOwn = (wc) => wc && wc.getURL().startsWith('pet://');
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media' && isOwn(wc)));
  session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media' && isOwn(wc));
  createWindow();
  createTray();
  watchLook();
});

app.on('window-all-closed', () => app.quit());
