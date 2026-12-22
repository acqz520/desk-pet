// 对比命令的参数：认出每个角色是哪个文件、标题写什么。默认女孩总在第一列，当参照。
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'models/vrm/Pixiv.vrm', MAX = 6; // 再多一列，手机上就看不清脸了

export function parseCast(args, root) {
  const errors = [], video = args.includes('--video'), base = path.join(root, BASE), list = [{ file: base, name: '默认女孩', base: true }];
  const isFile = (f) => fs.existsSync(f) && fs.statSync(f).isFile();
  for (const arg of args) {
    if (arg === '--video') continue;
    if (arg.startsWith('--')) { errors.push(`不认识的选项 ${arg}，只有 --video`); continue; }
    const at = arg.indexOf('='), who = at < 0 ? arg : arg.slice(0, at), title = at < 0 ? '' : arg.slice(at + 1).trim();
    const file = (/\.vrm$/i.test(who) ? [path.resolve(root, who)] : [`models/vrm/${who}.vrm`, `demo/out/trial/${who}/${who}.vrm`, `demo/out/trial/${who}.vrm`].map((f) => path.join(root, f))).find(isFile);
    if (!file) { errors.push(fs.existsSync(path.join(root, `models/${who}/${who}.model3.json`)) ? `${who} 是 2D 角色，对比只支持 3D` : `找不到 ${who}：models/vrm/ 和 demo/out/trial/ 里都没有，也可以直接写 .vrm 文件的路径`); continue; }
    if (!file.startsWith(root + path.sep)) { errors.push(`${who} 要放在项目里才读得到，比如 demo/out/trial/`); continue; }
    const seen = list.find((c) => c.file === file);
    if (!seen) list.push({ file, name: title || path.basename(file).replace(/\.vrm$/i, ''), base: false }); else if (title) seen.name = title;
  }
  if (!errors.length && !isFile(base)) errors.push(`没有默认女孩 ${BASE}，先跑 npm run setup`);
  if (!errors.length && list.length < 2) errors.push('至少写一个要和默认女孩比的角色');
  if (list.length > MAX) errors.push(`一次最多比 ${MAX - 1} 个，现在写了 ${list.length - 1} 个`);
  return { errors, video, list: list.map(({ file, name, base: b }) => ({ url: `/${path.relative(root, file).split(path.sep).map(encodeURIComponent).join('/')}`, name, base: b })) };
}
