// 用 Electron 离屏打开一个页面，等 expr 为真后把它的值打印成一行 RESULT:<json>，再退出。character.mjs 调用。
// electron scripts/run-page.cjs -- <url> <expr> [超时秒]
const { app, BrowserWindow } = require('electron');
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
const [url, expr, secs = '120'] = process.argv.slice(2).filter((a) => a !== '--'); // Windows 上网址前要加 --，不然 Electron 看到网址后面还有参数会直接退出
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'desk-pet-page-'))); // 不碰桌宠自己的设置
if (process.platform === 'darwin') app.dock.hide();
app.whenReady().then(async () => {
  // 离屏渲染：不弹窗口，也不会像隐藏窗口那样被降速
  const win = new BrowserWindow({ show: false, width: 960, height: 600, webPreferences: { offscreen: true, backgroundThrottling: false } });
  win.webContents.setFrameRate(60);
  let fatal = '';
  win.webContents.on('console-message', (e) => { if (e.level === 'error' && !/^INFO:/.test(e.message)) { console.error('[页面]', e.message); if (/^Uncaught/.test(e.message)) fatal = e.message; } });
  await win.loadURL(url);
  const t0 = Date.now();
  for (;;) {
    const v = await win.webContents.executeJavaScript(`(()=>{const v=${expr};return v?JSON.stringify(v):''})()`);
    if (v) { console.log(`RESULT:${v}`); app.exit(0); return; }
    if (fatal || Date.now() - t0 > Number(secs) * 1000) { console.error(fatal || `超时 ${secs} 秒`); app.exit(1); return; }
    await new Promise((r) => setTimeout(r, 200));
  }
}).catch((err) => { console.error(err); app.exit(1); });
