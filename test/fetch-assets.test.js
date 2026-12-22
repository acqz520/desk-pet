// 模型不进 git，换电脑全靠 npm run setup。这里用假的 curl 跑真的下载脚本，不联网。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const CURL = `#!/bin/bash
while [ $# -gt 0 ]; do case $1 in -o) out=$2; shift 2;; -*) shift;; *) url=$1; shift;; esac; done
if [ -n "$CUT" ] && [[ $url == *"$CUT"* ]]; then printf half > "$out"; exit 18; fi
case $url in *.model3.json) echo '{"FileReferences":{"Moc":"a.moc3","Textures":["t.png"]}}' > "$out";; *) printf whole > "$out";; esac
`;
const NODE = `#!/bin/bash
case "$*" in *make-human.mjs*) printf whole > "\${@: -1}";; *) exec "${process.execPath}" "$@";; esac
`;
function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-pet-setup-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'bin')); fs.mkdirSync(path.join(dir, 'scripts'));
  fs.writeFileSync(path.join(dir, 'bin/curl'), CURL, { mode: 0o755 }); fs.writeFileSync(path.join(dir, 'bin/node'), NODE, { mode: 0o755 });
  fs.copyFileSync(path.join(ROOT, 'scripts/fetch-assets.sh'), path.join(dir, 'scripts/fetch-assets.sh'));
  const setup = (CUT = '') => spawnSync('bash', [path.join(dir, 'scripts/fetch-assets.sh')], { env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, CUT }, encoding: 'utf8' });
  return { setup, read: (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return null; } } };
}

test('换电脑后跑一次 setup，菜单里的每个角色都有模型文件', (t) => {
  const { setup, read } = sandbox(t), r = setup(); assert.equal(r.status, 0, r.stderr);
  const files = [...fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8').matchAll(/^ {2}\['[^']+', '[^']+', '(models\/[^']+)'\],$/gm)].map((m) => m[1]);
  assert.ok(files.length >= 6, `菜单里只找到 ${files.length} 个角色`);
  for (const f of files) assert.ok(read(f), `${f} 没有下载地址`);
});

test('下载到一半断了：脚本报错停下，重跑时重新下，不把半个文件当成下好了', (t) => {
  const { setup, read } = sandbox(t);
  assert.notEqual(setup('Seed-san').status, 0);
  assert.equal(setup().status, 0);
  assert.equal(read('models/vrm/Seed-san.vrm'), 'whole');
});
