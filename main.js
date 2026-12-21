// 桌宠主进程：透明置顶窗口、拖动、全局鼠标坐标、托盘菜单。
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, protocol, net } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = __dirname;
const WIN_W = 360;
const WIN_H = 480;
// 模型可用环境变量换：PET_MODEL=models/xxx/xxx.model3.json npm start
const MODEL = process.env.PET_MODEL || 'models/Hiyori/Hiyori.model3.json';

// 用自定义协议提供项目内文件，渲染层用 fetch/XHR 读模型时不受 file:// 限制。
protocol.registerSchemesAsPrivileged([
  { scheme: 'pet', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

let win;
let tray;
let cursorTimer;
let drag = null; // { offsetX, offsetY }

function defaultPosition() {
  const { workArea } = screen.getPrimaryDisplay();
  return { x: workArea.x + workArea.width - WIN_W - 24, y: workArea.y + workArea.height - WIN_H };
}

function createWindow() {
  const { x, y } = defaultPosition();
  win = new BrowserWindow({
    x, y, width: WIN_W, height: WIN_H,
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
    },
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // 默认整窗穿透，渲染层发现鼠标落在角色身上时再关掉穿透。
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadURL(`pet://app/renderer/index.html?model=${encodeURIComponent('pet://app/' + MODEL)}`);

  // 把全局鼠标位置（相对窗口）推给渲染层，用来做眼神跟随；鼠标在窗口外也能跟。
  cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    if (drag) win.setPosition(p.x - drag.offsetX, p.y - drag.offsetY);
    win.webContents.send('cursor', { x: p.x - b.x, y: p.y - b.y });
  }, 33);

  // 渲染层日志转到终端，方便排查模型加载失败。
  win.webContents.on('console-message', (e) => console.log(`[renderer] ${e.message}`));
  win.on('closed',() => { clearInterval(cursorTimer); win = null; });
}

function createTray() {
  tray = new Tray(nativeImage.createEmpty());
  if (process.platform === 'darwin') tray.setTitle('🐾');
  const menu = Menu.buildFromTemplate([
    { label: '显示 / 隐藏', click: () => (win.isVisible() ? win.hide() : win.show()) },
    { label: '回到右下角', click: () => { const p = defaultPosition(); win.setPosition(p.x, p.y); } },
    { label: '始终置顶', type: 'checkbox', checked: true, click: (item) => win.setAlwaysOnTop(item.checked, 'floating') },
    { label: '打开调试工具', click: () => win.webContents.openDevTools({ mode: 'detach' }) },
    { type: 'separator' },
    { label: '退出', role: 'quit' },
  ]);
  tray.setToolTip('desk-pet');
  tray.setContextMenu(menu);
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

app.whenReady().then(() => {
  protocol.handle('pet', (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(ROOT, decodeURIComponent(pathname)));
    if (!file.startsWith(ROOT)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  if (process.platform === 'darwin') app.dock.hide();
  createWindow();
  createTray();
});

app.on('window-all-closed', () => app.quit());
