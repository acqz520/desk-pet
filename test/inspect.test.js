// 体检命令给网址时只读文件头：下载前就能查授权，也不会悄悄把整个模型拉下来。
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const both = (...n) => n.flatMap((x) => ['left' + x, 'right' + x]);
const BONES = ['hips', 'spine', 'chest', 'neck', 'head', ...both('UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot', 'Toes')];
const glb = () => {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, extensions: { VRMC_vrm: {
    meta: { name: '测试角色', authors: ['某作者'], commercialUsage: 'corporation', allowRedistribution: true },
    humanoid: { humanBones: Object.fromEntries(BONES.map((b, i) => [b, { node: i }])) }, expressions: { preset: { aa: {} } } } } }));
  const pad = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]), bin = Buffer.alloc(3e6), h = Buffer.alloc(20), c = Buffer.alloc(8);
  h.write('glTF'); h.writeUInt32LE(2, 4); h.writeUInt32LE(28 + pad.length + bin.length, 8); h.writeUInt32LE(pad.length, 12); h.write('JSON', 16);
  c.writeUInt32LE(bin.length); c.write('BIN\0', 4);
  return Buffer.concat([h, pad, c, bin]);
};
async function inspect(ranged) {
  const file = glb(); let sent = 0;
  const srv = http.createServer((q, s) => {
    const m = ranged && /bytes=(\d+)-(\d+)/.exec(q.headers.range || ''), part = m ? file.subarray(+m[1], +m[2] + 1) : file;
    s.writeHead(m ? 206 : 200, m ? { 'content-range': `bytes ${m[1]}-${m[2]}/${file.length}` } : {});
    let at = 0; const next = () => { while (at < part.length && !s.destroyed) { const x = part.subarray(at, at + 16384); at += x.length; sent += x.length; if (!s.write(x)) { s.once('drain', next); return; } } s.end(); }; next();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const p = spawn(process.execPath, [path.join(__dirname, '../scripts/character.mjs'), 'inspect', `http://127.0.0.1:${srv.address().port}/a.vrm`]);
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const code = await new Promise((r) => p.on('exit', r));
  srv.closeAllConnections(); srv.close();
  return { code, out, sent, size: file.length };
}

test('给网址：查得到授权和大小，只读了文件头', async () => {
  const r = await inspect(true);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /测试角色，作者 某作者，VRM 1\.0，3\.0 MB/);
  assert.match(r.out, /commercialUsage: corporation/);
  assert.ok(r.sent < 10000, `只该读几 KB，实际读了 ${r.sent}`);
});

test('网站不支持只读开头：说清楚并停下，不把整个文件拉下来', async () => {
  const r = await inspect(false);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /✗ .*不支持只读开头/);
  assert.ok(r.sent < r.size, `不该读完整个文件，实际读了 ${r.sent}/${r.size}`);
});
