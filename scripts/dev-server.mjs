// 本地开发服务器：静态文件 + 演示用的写盘接口（提取底模、逐帧录制）。只监听 127.0.0.1。
//   node scripts/dev-server.mjs [port]
// POST /__save?path=demo/xxx.json      把请求体写到项目内 demo/ 下（不允许写到别处）
// POST /__frame?i=12                   写一帧到 demo/out/frames/00012.jpg
// POST /__look                         把捏脸数据写到 custom/look.json，桌宠会马上换上
// POST /__frames/reset                 清空 demo/out/frames
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || 5179);
const FRAMES = path.join(ROOT, 'demo/out/frames');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.task': 'application/octet-stream', '.moc3': 'application/octet-stream',
  '.mp4': 'video/mp4', '.css': 'text/css',
};

const inside = (p, dir) => p === dir || p.startsWith(dir + path.sep);
const body = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  try {
    if (req.method === 'POST' && url.pathname === '/__save') {
      const target = path.resolve(ROOT, url.searchParams.get('path') || '');
      if (!inside(target, path.join(ROOT, 'demo'))) { res.writeHead(403).end('only demo/'); return; }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, await body(req));
      res.writeHead(200).end('ok');
      return;
    }
    if (req.method === 'POST' && url.pathname === '/__look') { // 捏脸网页「放到桌面」：写给桌宠读
      // 要求 JSON 类型：别的网站跨域发 JSON 会先被浏览器拦下，不能偷偷改你的桌宠
      if (!/^application\/json/.test(req.headers['content-type'] || '')) { res.writeHead(415).end('need json'); return; }
      const data = await body(req);
      if (data.length > 20000) { res.writeHead(413).end('too big'); return; }
      try { JSON.parse(data); } catch { res.writeHead(400).end('bad json'); return; }
      fs.mkdirSync(path.join(ROOT, 'custom'), { recursive: true });
      fs.writeFileSync(path.join(ROOT, 'custom/look.json'), data);
      res.writeHead(200).end('ok');
      return;
    }
    if (req.method === 'POST' && url.pathname === '/__frames/reset') {
      fs.rmSync(FRAMES, { recursive: true, force: true });
      fs.mkdirSync(FRAMES, { recursive: true });
      res.writeHead(200).end('ok');
      return;
    }
    if (req.method === 'POST' && url.pathname === '/__frame') {
      const i = Number(url.searchParams.get('i'));
      if (!Number.isInteger(i) || i < 0) { res.writeHead(400).end('bad i'); return; }
      fs.mkdirSync(FRAMES, { recursive: true });
      fs.writeFileSync(path.join(FRAMES, `${String(i).padStart(5, '0')}.jpg`), await body(req));
      res.writeHead(200).end('ok');
      return;
    }
    if (url.pathname === '/studio' || url.pathname === '/studio/') { res.writeHead(302, { Location: '/studio/index.html' }).end(); return; }
    const file = path.resolve(ROOT, '.' + decodeURIComponent(url.pathname));
    if (!inside(file, ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    res.writeHead(500).end(String(err));
  }
}).listen(PORT, '127.0.0.1', () => console.log(`desk-pet dev server: http://127.0.0.1:${PORT}/`));
