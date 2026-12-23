// 换角色的命令行工具（流程见 .claude/skills/desk-pet-character/SKILL.md）：
//   npm run character -- inspect <文件.vrm | 网址 | 文件.model3.json>   授权、骨骼、表情 / 参数齐不齐；给网址时只读文件头，下载前就能查
//   npm run character -- check <模型名>                          3D：真实照片核对 + 外观表情拼图
//   npm run character -- looks [face,body,…]                  捏脸：每个滑杆两头、表情、衣服、姿势、小动作、随机结果的拼图；可以只拍其中几张
//   npm run character -- record <模型名>                         录演示视频 + 抽帧拼图
//   npm run character -- dance <视频> [模型名] [--mirror] [--speed=1.5]   3D：照着视频跳，左边原视频右边角色，出一段每秒 60 帧的对比视频；视频本身是慢放时用 --speed 调快
//   npm run character -- compare <角色[=标题]…> [--video]         3D：和默认女孩并排拍全身、脸两张图，给人挑；加 --video 再录一段动作
// 模型名 = models/vrm/<模型名>.vrm 或 models/<模型名>/<模型名>.model3.json；compare 还认 demo/out/trial/ 里试拍的和 .vrm 路径。产物都在 demo/out/。
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseCast } from './cast.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const OUT = path.join(ROOT, 'demo/out');
const [cmd, arg] = process.argv.slice(2);
let bad = 0;
const ok = (c, msg) => { console.log(`${c ? '✓' : '✗'} ${msg}`); if (!c) bad += 1; };
const warn = (c, msg) => { if (!c) console.log(`! ${msg}`); };

/** 读 VRM 文件头里的说明和文件大小。网址只取开头这一段；网站不支持就停下，不把整个文件拉下来 */
async function vrmHead(src) {
  const b = /^https?:\/\//.test(src) ? null : fs.readFileSync(src);
  let size = b ? b.length : 0;
  const read = async (at, n) => {
    if (b) return b.subarray(at, at + n);
    const r = await fetch(src, { headers: { range: `bytes=${at}-${at + n - 1}`, 'accept-encoding': 'identity' } });
    if (r.status !== 206) { if (r.body) await r.body.cancel(); throw new Error(r.ok ? '这个网站不支持只读开头，要先下载才能体检' : `打不开：HTTP ${r.status}`); }
    size = Number((r.headers.get('content-range') || '').split('/')[1]) || 0;
    return Buffer.from(await r.arrayBuffer());
  };
  const h = await read(0, 20);
  if (h.length < 20 || h.toString('latin1', 0, 4) !== 'glTF') throw new Error('不是 glb / vrm 文件');
  const n = h.readUInt32LE(12);
  if (n > 3e7) throw new Error('文件头大得不正常，可能损坏');
  const j = JSON.parse((await read(20, n)).toString('utf8')); return { j, size, view: (i) => { const v = j.bufferViews[i]; return v.byteLength > 1e7 ? null : read(28 + n + (v.byteOffset || 0), v.byteLength); } };
}
/** 文件自带的头像。转存的副本可能换过头发、衣服，光看文件名会认错角色 */
async function saveThumb({ j, view }, name) {
  const v1 = j.extensions.VRMC_vrm, t = v1 ? v1.meta?.thumbnailImage : j.textures?.[j.extensions.VRM.meta?.texture]?.source, at = j.images?.[t]?.bufferView;
  const b = at === undefined ? null : await view(at), ext = !b ? '' : b.toString('hex', 0, 4) === '89504e47' ? 'png' : b.toString('hex', 0, 3) === 'ffd8ff' ? 'jpg' : ''; if (!ext) return '';
  const file = `demo/out/头像-${name.replace(/[^\p{L}\p{N}-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 60) || '未命名'}.${ext}`;
  fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(ROOT, file), b); return file;
}

async function inspectVrm(src) {
  let head; try { head = await vrmHead(src); } catch (e) { ok(false, e.message); return; }
  const { j, size } = head;
  const v1 = j.extensions?.VRMC_vrm, v0 = j.extensions?.VRM, v = v1 || v0;
  ok(!!v, 'VRM 扩展存在（普通 glb 要先在 Blender 里绑人形骨骼再导出 VRM）');
  if (!v) return;
  const m = v.meta || {};
  console.log(`  名称 ${m.name || m.title || '（空）'}，作者 ${[].concat(m.authors || m.author || []).join('、') || '（空）'}，VRM ${v1 ? '1.0' : '0.x'}，${(size / 1e6).toFixed(1)} MB`);
  const thumb = await saveThumb(head, String(m.name || m.title || '')); console.log(thumb ? `  头像 ${thumb}：先看一眼是不是要的角色，转存的副本可能换过头发、衣服` : '  文件没带头像，下载后先看一眼是不是要的角色');
  console.log('  授权（文件自带，来源网站另有条款时以更严的为准）：');
  for (const k of ['avatarPermission', 'commercialUsage', 'creditNotation', 'allowRedistribution', 'modification', 'licenseUrl', 'otherLicenseUrl', 'allowedUserName', 'commercialUssageName', 'licenseName', 'otherPermissionUrl']) if (m[k] !== undefined && m[k] !== '') console.log(`    ${k}: ${m[k]}`);
  const bones = new Set(v1 ? Object.keys(v.humanoid.humanBones) : v.humanoid.humanBones.map((x) => x.bone));
  const both = (...n) => n.flatMap((x) => ['left' + x, 'right' + x]);
  const miss = (l) => l.filter((x) => !bones.has(x));
  const core = miss(['hips', 'spine', 'head', ...both('UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot')]);
  ok(!core.length, `躯干、手臂、腿骨骼${core.length ? ` 缺 ${core.join('、')}` : '齐全'}`);
  const fingers = miss(both(...['Index', 'Middle', 'Ring', 'Little'].flatMap((f) => [f + 'Proximal', f + 'Intermediate', f + 'Distal']), 'ThumbProximal', 'ThumbDistal'));
  warn(!fingers.length, `缺 ${fingers.length} 根手指骨骼，对应手指不会动：${fingers.slice(0, 6).join('、')}${fingers.length > 6 ? '…' : ''}`);
  for (const [n, why] of [['chest', '转身会显得硬'], ['neck', '转头会显得硬'], ['leftToes', '踩地高度只按脚踝算']]) warn(bones.has(n), `缺 ${n}：${why}`);
  const alias = { a: 'aa', blink_l: 'blinkLeft', blink_r: 'blinkRight', joy: 'happy', fun: 'relaxed' };
  const ex = new Set(v1 ? Object.keys(v.expressions?.preset || {}) : (v.blendShapeMaster?.blendShapeGroups || []).map((g) => alias[g.presetName] || g.presetName));
  for (const [n, why] of [['aa', '说话嘴不动'], ['blinkLeft', '不能单独眨左眼'], ['blinkRight', '不能单独眨右眼'], ['happy', '大笑没表情'], ['relaxed', '微笑没表情'], ['surprised', '挑眉没反应']]) warn(ex.has(n), `缺表情 ${n}：${why}`);
  if (v1?.expressions?.preset) {
    const { relaxed: rx, happy: hp } = v1.expressions.preset;
    warn(!rx || (!rx.isBinary && rx.overrideBlink !== 'block'), 'relaxed 是夸张表情，微笑自动改用 happy：到 look 拼图里确认好不好看');
    warn(!hp || (hp.overrideMouth && hp.overrideMouth !== 'none'), 'happy 不带张嘴，大笑会和 aa 叠加：到 look 拼图里确认嘴没穿模');
  }
  const tri = (j.meshes || []).flatMap((x) => x.primitives).reduce((s, p) => s + (p.indices !== undefined ? j.accessors[p.indices].count / 3 : 0), 0);
  console.log(`  三角面 ${Math.round(tri)}`); warn(tri < 100000, '超过 10 万面，常驻桌面会比较费电');
}

function inspectLive2d(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8')), r = j.FileReferences, dir = path.dirname(file);
  const files = [r.Moc, ...r.Textures, r.Physics, r.Pose, r.DisplayInfo, ...Object.values(r.Motions || {}).flat().map((x) => x.File)].filter(Boolean);
  const lost = files.filter((f) => !fs.existsSync(path.join(dir, f)));
  ok(!lost.length, `引用的 ${files.length} 个文件${lost.length ? ` 缺 ${lost.join('、')}` : '都在'}`);
  if (!r.DisplayInfo || lost.includes(r.DisplayInfo)) { console.log('! 没有 cdi3.json，参数名要在 probe-params 页面里看'); return; }
  const ids = JSON.parse(fs.readFileSync(path.join(dir, r.DisplayInfo), 'utf8')).Parameters.map((p) => p.Id);
  const rig = require('../renderer/rigs.js').detectRig(ids).name;
  const covered = rig === 'mao' ? ['ParamA', 'ParamMouthUp', 'ParamArmLA01', 'ParamArmLB01'] : ['ParamMouthOpenY', 'ParamMouthForm', 'ParamArmLA', 'ParamArmRA'];
  console.log(`  自动选中的适配：${rig}`);
  for (const n of ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamBodyAngleX', 'ParamBodyAngleZ', 'ParamEyeLOpen', 'ParamEyeROpen', 'ParamEyeBallX']) ok(ids.includes(n), n);
  for (const n of covered) warn(ids.includes(n), `适配要用的 ${n} 这个模型没有：在 renderer/rigs.js 加一个适配`);
  console.log(`  手臂、手、嘴参数：${ids.filter((i) => /arm|hand|mouth|^Param[AIUEO]$/i.test(i)).join(' ')}`);
  console.log('  授权：Live2D 模型文件不带授权信息，到下载页查');
}

async function withServer(fn) {
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => r(p)); }); });
  const srv = spawn(process.execPath, [path.join(ROOT, 'scripts/dev-server.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  try { await new Promise((r, j) => { srv.stdout.once('data', r); srv.once('exit', () => j(new Error('本地服务器没起来'))); }); return await fn(`http://127.0.0.1:${port}`); } finally { srv.kill(); }
}
function page(url, expr, secs) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const p = spawn(require('electron'), [path.join(ROOT, 'scripts/run-page.cjs'), '--', url, expr, String(secs)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; p.stdout.on('data', (d) => { out += d; });
    p.on('exit', (c) => { const m = out.match(/^RESULT:(.*)$/m); if (c === 0 && m) resolve(JSON.parse(m[1])); else reject(new Error(`页面没跑完：${url}`)); });
  });
}
const vrmOf = (n) => path.join(ROOT, `models/vrm/${n}.vrm`);

async function check(name) {
  if (!fs.existsSync(vrmOf(name))) { ok(false, `没有 models/vrm/${name}.vrm（check 只支持 3D，2D 用 demo/tools/probe-params.html?model=${name}）`); return; }
  const r = await withServer((base) => page(`${base}/demo/tools/photo-check.html?model=${encodeURIComponent(name)}`, 'window.report', 90));
  ok(r.pose.bones >= 12, `弓步照：身体、手臂、腿都有结果（${r.pose.bones} 根骨骼）`);
  const w = r.woman_hands.names, has = (n) => w.includes(n);
  ok(!has('hips') && !has('spine') && !has('leftUpperLeg'), '双手挡脸照：识别模型会认错人体，躯干和腿应停在待机');
  ok(['leftUpperArm', 'leftLowerArm', 'rightUpperArm', 'rightLowerArm'].every(has), '双手挡脸照：两条手臂从手反推，应该都跟上（看图核对一上一下）');
  const want = { victory: [0, 0, 1, 1], pointing_up: [0, 1, 1, 1], fist: [1, 1, 1, 1], thumb_up: [1, 1, 1, 1] };
  for (const [k, w] of Object.entries(want)) {
    const c = Object.values(r[k].curl);
    ok(c.every((a, i) => (w[i] ? a > 140 : a < 90)), `${k}：食中无名小指弯曲 ${c.join('/')}°，应为 ${w.map((x) => (x ? '弯' : '直')).join('/')}`);
  }
  console.log(`看图确认：demo/out/${name}-photo.jpg、demo/out/${name}-look.jpg`);
}

async function looks() {
  const names = arg ? arg.split(',') : ['face', 'body', 'wear', 'style', 'soft', 'show', 'pose', 'act', 'combo', 'mix'];
  const all = await withServer((base) => Promise.all([['face', 'body'], ['wear', 'combo'], ['style', 'soft', 'mix'], ['show', 'pose', 'act']].map((g) => g.filter((n) => names.includes(n))).filter((g) => g.length).map((g) => page(`${base}/demo/tools/look-check.html?only=${g}`, 'window.report', 90))));
  const r = { liveMs: Math.min(...all.map((x) => x.liveMs)), fullMs: Math.max(...all.map((x) => x.fullMs)), shots: all.reduce((a, x) => a + x.shots, 0) };
  ok(r.liveMs < 33, `拖滑杆每次 ${r.liveMs} ms，松手 ${r.fullMs} ms，共 ${r.shots} 格`);
  const swap = Math.max(...all.map((x) => x.swap)); ok(swap < 1, `画风切走再切回来，画面差 ${swap}%`);
  const jump = Math.max(...all.map((x) => x.hiccup)); ok(jump <= 1.2, `时间差是负数或特别大时表情不乱跳，最大 ${+jump.toFixed(2)}`);
  const e = all.map((x) => x.eyes); ok(e.every((x) => x.stare < 0.05 && x.mid > 0.4 && x.wake < 0.05), `固定姿势不眨眼，拍照不会拍到半闭眼（${JSON.stringify(e[0])}）`);
  const n = await withServer((base) => page(`${base}/studio/index.html`, 'window.__studio && document.querySelectorAll(".card img").length', 20));
  ok(n > 0, `捏脸网页能打开，风格小图 ${n} 张`);
  console.log('看图确认：demo/out/look-*.jpg（脸、体型、衣服、风格、画风对比、实际样子、姿势、小动作、配饰和随机）');
}

/** 把 demo/out/frames 里的帧合成视频，再抽几帧拼成一张图：每格宽 w，cols × rows 格 */
function encode(total, name, t0, [w, cols, rows] = [640, 4, 4], { sound = null, fps = 30, speed = 1 } = {}) {
  const frames = fs.readdirSync(path.join(OUT, 'frames')).filter((f) => f.endsWith('.jpg')).length;
  ok(frames === total, `${frames}/${total} 帧`);
  const mp4 = path.join(OUT, `${name}.mp4`), sheet = path.join(OUT, `${name}-frames.jpg`);
  const ff = (...a) => spawnSync('ffmpeg', ['-loglevel', 'error', '-y', ...a], { stdio: 'inherit' }).status === 0;
  ok(ff('-framerate', String(fps), '-i', path.join(OUT, 'frames/%05d.jpg'), ...(sound ? ['-i', sound, '-map', '0:v', '-map', '1:a?', '-c:a', 'aac', ...(speed === 1 ? [] : ['-af', speed < 0.5 ? `atempo=0.5,atempo=${speed / 0.5}` : `atempo=${speed}`]), '-shortest'] : []), '-c:v', 'libx264', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', mp4), `视频 demo/out/${name}.mp4（${(total / fps).toFixed(1)} 秒，用时 ${Math.round((Date.now() - t0) / 1000)} 秒）`);
  ok(ff('-i', mp4, '-vf', `fps=${cols * rows}/${(total / fps).toFixed(2)},scale=${w}:-1,tile=${cols}x${rows}`, '-frames:v', '1', sheet), `看图确认：demo/out/${name}-frames.jpg`);
}

async function record(name) {
  const t0 = Date.now();
  const rec = await withServer((base) => page(`${base}/demo/index.html?record=1&model=${encodeURIComponent(name)}`, 'window.__rec && window.__rec.finished && window.__rec', 600));
  encode(rec.total, name, t0);
}

async function dance(args) {
  const [src, name = 'Pixiv', ...more] = args.filter((a) => a !== '--mirror' && !/^--speed=/.test(a)), t0 = Date.now(), bad0 = args.filter((a) => a.startsWith('--') && a !== '--mirror' && !/^--speed=/.test(a))[0], fast = args.find((a) => /^--speed=/.test(a)), speed = fast ? Number(fast.slice(8)) : 1;
  if (bad0 || more.length) { ok(false, `看不懂 ${bad0 || more[0]}：用法是 dance <视频> [模型名] [--mirror] [--speed=1.5]`); return; }
  if (!(speed >= 0.25 && speed <= 3)) { ok(false, `速度要在 0.25 到 3 之间，现在是 ${fast.slice(8)}`); return; }
  if (!fs.existsSync(src)) { ok(false, `找不到视频 ${src}`); return; }
  if (!fs.existsSync(vrmOf(name))) { ok(false, `没有 models/vrm/${name}.vrm，跳舞只支持 3D 角色`); return; }
  fs.mkdirSync(OUT, { recursive: true }); const copy = path.join(OUT, `dance-src${path.extname(src).toLowerCase()}`); fs.copyFileSync(src, copy); // 本地服务器只读得到项目里的文件
  try {
    const r = await withServer((base) => page(`${base}/demo/tools/dance.html?src=/demo/out/${path.basename(copy)}&model=${encodeURIComponent(name)}${args.includes('--mirror') ? '&mirror=1' : ''}&speed=${speed}`, 'window.report', 1800));
    ok(r.认到人 > 0.5 * r.total, `${r.total} 帧里认到人 ${r.认到人}、脸 ${r.认到脸}、手 ${r.认到手}`); warn(r.认到人 > 0.9 * r.total, '有一段没认到人，角色那时会站着不动：看看人是不是出了画面');
    encode(r.pics, `跳舞-${path.basename(src, path.extname(src))}-${name}${speed === 1 ? '' : `-${speed}倍速`}`, t0, [1200, 2, 6], { sound: copy, fps: r.每秒几帧, speed });
  } finally { fs.rmSync(copy, { force: true }); }
}

async function compare(args) {
  const { errors, list, video } = parseCast(args, ROOT); for (const e of errors) ok(false, e); if (errors.length) return;
  const t0 = Date.now(), who = encodeURIComponent(JSON.stringify(list));
  await withServer(async (base) => {
    const r = await page(`${base}/demo/tools/cast.html?who=${who}`, 'window.report', 120);
    ok(r.shots === list.length * 4, `${list.length} 个角色各拍 4 格，用时 ${Math.round((Date.now() - t0) / 1000)} 秒`); warn(!r.cut.length, `有东西伸出画面外：${r.cut.join('、')}`);
    console.log('看图确认：demo/out/对比-全身.jpg、demo/out/对比-脸.jpg');
    if (video) { const t1 = Date.now(), v = await page(`${base}/demo/tools/cast.html?who=${who}&video=1`, 'window.report', 300); encode(v.total, '对比-动作', t1, [1200, 2, 6]); }
  });
}

if (cmd === 'inspect' && arg) { if (/\.model3\.json$/.test(arg)) inspectLive2d(arg); else await inspectVrm(arg); }
else if (cmd === 'check' && arg) await check(arg);
else if (cmd === 'looks') await looks();
else if (cmd === 'record' && arg) await record(arg);
else if (cmd === 'dance' && arg) await dance(process.argv.slice(3));
else if (cmd === 'compare' && arg) await compare(process.argv.slice(3));
else { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 8).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(2); }
process.exit(bad ? 1 : 0);
