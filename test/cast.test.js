// 对比命令认角色：还没接进菜单的试拍文件也要能直接比，认错或漏掉一个，图就白拍了。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const parse = async (...a) => (await import('../scripts/cast.mjs')).parseCast(...a);
function project(t, ...files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-pet-cast-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const f of ['models/vrm/Pixiv.vrm', ...files]) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), 'x'); }
  return root;
}

test('菜单里的、试拍目录里的、直接给路径的都认得，默认女孩总排第一个当参照', async (t) => {
  const root = project(t, 'models/vrm/Seed-san.vrm', 'demo/out/trial/B/B.vrm', 'demo/out/trial/新 角色.vrm');
  const r = await parse(['Seed-san', 'B=街头双马尾', path.join(root, 'demo/out/trial/新 角色.vrm')], root);
  assert.deepEqual(r.errors, []); assert.equal(r.video, false);
  assert.deepEqual(r.list, [
    { url: '/models/vrm/Pixiv.vrm', name: '默认女孩', base: true },
    { url: '/models/vrm/Seed-san.vrm', name: 'Seed-san', base: false },
    { url: '/demo/out/trial/B/B.vrm', name: '街头双马尾', base: false },
    { url: '/demo/out/trial/%E6%96%B0%20%E8%A7%92%E8%89%B2.vrm', name: '新 角色', base: false },
  ]);
});

test('同一个角色写两遍、又写了默认女孩，都只出现一次；--video 放哪都行', async (t) => {
  const root = project(t, 'models/vrm/Seed-san.vrm');
  const r = await parse(['Seed-san', '--video', 'Pixiv=原来的', 'models/vrm/Seed-san.vrm'], root);
  assert.deepEqual(r.errors, []); assert.equal(r.video, true);
  assert.deepEqual(r.list.map((c) => c.name), ['原来的', 'Seed-san']);
});

test('拍不了的要说清原因：找不到、2D、项目外的文件、写错的选项、没给角色、太多', async (t) => {
  const many = ['a', 'b', 'c', 'd', 'e', 'f'], root = project(t, 'models/Mao/Mao.model3.json', ...many.map((n) => `models/vrm/${n}.vrm`));
  const other = path.join(project(t), 'models/vrm/Pixiv.vrm'), why = async (...a) => (await parse(a, root)).errors.join('\n');
  assert.match(await why('没这个'), /没这个.*models\/vrm.*demo\/out\/trial/);
  assert.match(await why('Mao'), /Mao.*2D/);
  assert.match(await why(other), /要放在项目里/);
  assert.match(await why('a', '--vidoe'), /--vidoe/);
  assert.match(await why('--video'), /至少.*一个/);
  assert.match(await why('Pixiv'), /至少.*一个/);
  assert.match(await why(...many), /最多/);
  assert.equal(await why(...many.slice(0, 5)), '');
});

test('命令行：有一个角色不对就停下，不会先花时间拍其它的', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '../scripts/character.mjs'), 'compare', '绝对没有的角色'], { encoding: 'utf8', timeout: 5000 });
  assert.equal(r.status, 1, r.stdout + r.stderr); assert.match(r.stdout, /✗ .*绝对没有的角色/);
});
