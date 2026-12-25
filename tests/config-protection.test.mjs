import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createConfigProtection } from '../lib/dsh-fileguard-config-paths.js';

// 所有状态都隔离在新临时目录，绝不读取或修改运行实例的 token 和台账。
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-fileguard-0211-'));
process.env.DSH_FILEGUARD_STATE = path.join(fixture, 'state');
process.env.DSH_FILEGUARD_LOG = path.join(fixture, 'guard.log');
process.env.DSH_PROFILE_DIR = path.join(fixture, 'profile');
process.env.DSH_HOME = path.join(fixture, 'home');
const { apply, Config } = await import('../lib/index.js');
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ownPatch = path.join(root, 'dsh-fileguard.patch.yml');
const ownPackage = path.join(root, 'package.json');
const other = path.join(fixture, 'other-plugin');
fs.mkdirSync(other, { recursive: true });

function harness(raw = {}, dynamic = false, save) {
  const values = { enabled: true, policy: 'default', devMode: false, ...raw };
  const config = Config(values);
  if (dynamic) {
    for (const key of Object.keys(values)) config[key] = { get: () => values[key] };
  }
  const commands = new Map();
  let guard;
  let lastPatch;
  let result;
  let lastExec;
  const entry = { options: { id: 'dsh-fileguard' } };
  const editor = {
    entries: () => [],
    async edit(target, change) {
      assert.equal(target, entry);
      const patch = change(values);
      if (save) await save(patch);
      Object.assign(values, patch);
      lastPatch = patch;
    },
  };
  const ctx = {
    fiber: { entry },
    on: (event, fn) => { assert.equal(event, 'tools/result'); result = fn; },
    tools: { guard: (fn) => { guard = fn; } },
    get: (name) => name === 'commands' ? { register: (def) => commands.set(def.name, def) } : name === 'configEditor' ? editor : undefined,
    effect: (fn) => fn(),
  };
  apply(ctx, config);
  return {
    values, commands,
    call: (name, args, cwd = root) => guard(lastExec = { name, arguments: args, token: Symbol(), host: { cwd } }),
    finish: (isError = false, value = {}) => result(lastExec, { isError, value }),
    patch: () => lastPatch,
  };
}
const shell = (h, command, workdir = root) => h.call('pwsh', { command, workdir });
const configDenied = (result) => assert.match(result ?? '', /要改守卫自己的配置/);
const passed = (result) => assert.equal(result, undefined);

for (const filename of ['cordis.patch.yml', 'dsh-fileguard.patch.yml', 'package.json']) {
  test(`其他插件的 ${filename} 不被自保护误拦`, () => {
    passed(harness().call('edit', { file_path: path.join(other, filename), old_string: 'a', new_string: 'b' }));
  });
}
for (const filename of ['dsh-fileguard.patch.yml', 'cordis.patch.yml', 'package.json']) {
  test(`本插件的 ${filename} 仍被精确保护`, () => {
    configDenied(harness().call('edit', { file_path: path.join(root, filename) }));
  });
}
for (const name of ['read', 'grep', 'glob']) {
  test(`只读工具 ${name} 可以查看自身配置`, () => {
    passed(harness().call(name, { file_path: ownPatch, path: root, pattern: 'dsh-fileguard.patch.yml' }));
  });
}
test('正文提到配置名不会让编辑无关文档被拦', () => {
  passed(harness().call('edit', { file_path: path.join(other, 'README.md'), new_string: ownPatch + ' cordis.patch.yml dsh-fileguard package.json' }));
});
test('同名目录与近似路径不误判', () => {
  passed(harness().call('write', { file_path: ownPackage + '.bak' }));
  passed(harness().call('write', { file_path: path.join(root, 'examples', 'package.json') }));
});
test('当前 profile 和 home 配置精确保护，其他 profile 不误拦', () => {
  const h = harness();
  configDenied(h.call('edit', { file_path: path.join(process.env.DSH_PROFILE_DIR, 'cordis.patch.yml') }));
  configDenied(h.call('edit', { file_path: path.join(process.env.DSH_HOME, 'cordis.patch.yml') }));
  passed(h.call('edit', { file_path: path.join(fixture, 'other-profile', 'cordis.patch.yml') }));
});
test('相对路径按工具 workdir 解析', () => {
  configDenied(harness().call('edit', { file_path: './lib/../package.json', workdir: root }));
  passed(harness().call('edit', { file_path: 'package.json', workdir: other }));
});
test('shell 绝对路径、相对路径和 cd 后写入均受保护', () => {
  const h = harness();
  configDenied(shell(h, `Set-Content -LiteralPath '${ownPatch}' -Value x`));
  configDenied(shell(h, 'Set-Content ./package.json -Value x'));
  configDenied(shell(h, `cd '${root}'; Set-Content dsh-fileguard.patch.yml -Value x`, fixture));
  configDenied(shell(h, `Set-Location -LiteralPath '${root}'; Set-Content package.json -Value x`, fixture));
});
test('shell 编辑其他插件 patch 不再因文件名误拦', () => {
  passed(shell(harness(), 'Set-Content cordis.patch.yml -Value x', other));
});
test('shell 字面量路径参数、逗号列表和只读来源按实际写入目标保护', () => {
  const h = harness();
  configDenied(shell(h, 'Set-Content -LiteralPath:package.json -Value x'));
  configDenied(shell(h, 'Set-Content -Path package.json,notes.txt -Value x'));
  configDenied(shell(h, 'Remove-Item -LiteralPath:package.json'));
  passed(shell(h, "Set-Content notes.txt -Value 'package.json'", root));
  passed(shell(h, 'Get-Content package.json; Set-Content notes.txt -Value x', root));
  passed(shell(h, 'Set-Content -Path notes.txt,other.txt -Value package.json', root));
  passed(shell(h, 'Set-Content -LiteralPath:cordis.patch.yml -Value x', other));
});
test('shell 复制检查目标，移动检查源与目标', () => {
  const h = harness();
  passed(shell(h, 'Copy-Item package.json backup.json'));
  configDenied(shell(h, 'Copy-Item notes.txt package.json'));
  configDenied(shell(h, 'Move-Item package.json backup.json'));
  configDenied(shell(h, 'Move-Item notes.txt package.json'));
});
test('重定向写自身配置被拦，只读 Get-Content 放行', () => {
  const h = harness();
  configDenied(shell(h, 'Write-Output x > dsh-fileguard.patch.yml'));
  passed(shell(h, 'Get-Content dsh-fileguard.patch.yml'));
});
test('大小写与 MSYS 路径仍对应同一个具体文件', { skip: process.platform !== 'win32' }, () => {
  const h = harness();
  configDenied(h.call('edit', { file_path: ownPackage.toUpperCase() }));
  const msys = '/' + ownPackage[0].toLowerCase() + ownPackage.slice(2).replaceAll('\\', '/');
  configDenied(shell(h, `rm -f '${msys}'`));
});
test('junction 路径与真实路径匹配，尚未创建的补丁也匹配', { skip: process.platform !== 'win32' }, () => {
  const actual = path.join(fixture, 'actual plugin');
  const link = path.join(fixture, 'linked-plugin');
  fs.mkdirSync(actual);
  fs.symlinkSync(actual, link, 'junction');
  const protect = createConfigProtection({ pluginDir: actual });
  assert.equal(protect([path.join(link, 'dsh-fileguard.patch.yml')]), path.join(actual, 'dsh-fileguard.patch.yml'));
});
for (const name of ['ops_write_file', 'ops_edit_file', 'ops_remove', 'ops_move', 'ops_new_write']) {
  test(`${name} 不能改自身配置`, () => {
    configDenied(harness().call(name, { path: ownPackage }));
  });
}
test('ops_copy 只按目标自保护，ops_move 同时保护源和目标', () => {
  const h = harness();
  passed(h.call('ops_copy', { path: ownPackage, to: path.join(other, 'package.json') }));
  configDenied(h.call('ops_copy', { path: path.join(other, 'source.json'), to: ownPackage }));
  configDenied(h.call('ops_move', { path: ownPackage, to: path.join(other, 'moved.json') }));
  configDenied(h.call('ops_move', { path: path.join(other, 'source.json'), to: ownPackage }));
});
test('ops_batch 写自身配置被拦，plan 与 dryRun 不误拦', () => {
  const h = harness();
  const operations = [{ op: 'write', path: 'package.json', content: 'x' }];
  configDenied(h.call('ops_batch', { root, action: 'run', operations }));
  passed(h.call('ops_batch', { root, action: 'plan', operations }));
  passed(h.call('ops_write_file', { path: ownPackage, dryRun: true }));
});
test('实际 schema 生成的 volatile devMode 允许编辑自身配置和测试状态', () => {
  const h = harness({ devMode: true });
  passed(h.call('edit', { file_path: ownPatch }));
  passed(h.call('read', { file_path: path.join(process.env.DSH_FILEGUARD_STATE, 'tokens.json') }));
});
test('开发者模式仍拦盘根删除和系统目录修改', () => {
  const h = harness({ devMode: true });
  assert.match(shell(h, "Remove-Item 'C:\\' -Recurse") ?? '', /【dsh-fileguard 拦截】/);
  assert.match(h.call('edit', { file_path: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'x.txt') }) ?? '', /【dsh-fileguard 拦截】/);
});
test('不重新 apply，动态切换 devMode 即生效', () => {
  const h = harness({}, true);
  configDenied(h.call('edit', { file_path: ownPackage }));
  h.values.devMode = true;
  passed(h.call('edit', { file_path: ownPackage }));
  h.values.devMode = false;
  configDenied(h.call('edit', { file_path: ownPackage }));
});
test('普通关闭开关读取 volatile 值，自保护仍保留', () => {
  const h = harness({ enabled: false });
  passed(shell(h, `Remove-Item '${path.join(other, 'user.txt')}'`));
  configDenied(h.call('edit', { file_path: ownPackage }));
  assert.match(h.call('read', { file_path: path.join(process.env.DSH_FILEGUARD_STATE, 'tokens.json') }) ?? '', /状态目录/);
});
test('动态档位、旧只读字段和自定义系统目录读取当前值', () => {
  const custom = path.join(fixture, 'protected');
  const h = harness({ policy: 'low', readOnlyMode: false, protectedDirs: [custom] }, true);
  passed(shell(h, "Remove-Item 'D:\\work\\ordinary.txt'"));
  h.values.policy = 'readonly';
  assert.match(shell(h, "Set-Content 'D:\\work\\ordinary.txt' x") ?? '', /只读模式/);
  h.values.policy = 'low';
  h.values.readOnlyMode = true;
  assert.match(shell(h, "Set-Content 'D:\\work\\ordinary.txt' x") ?? '', /只读模式/);
  h.values.readOnlyMode = false;
  assert.match(shell(h, `Remove-Item '${path.join(custom, 'user.txt')}'`) ?? '', /【dsh-fileguard 拦截】/);
});
test('guard-dev 等待持久化完成后才返回成功', async () => {
  let release;
  const saving = new Promise((resolve) => { release = resolve; });
  const h = harness({ devMode: false }, false, () => saving);
  let settled = false;
  const pending = h.commands.get('guard-dev').handler({ rawInput: 'on' }).then((result) => {
    settled = true;
    return result;
  });
  await Promise.resolve();
  assert.equal(settled, false);
  release();
  const result = await pending;
  assert.equal(result.kind, 'success');
  assert.equal(h.values.devMode, true);
});
test('guard-dev 保存被拒时不得报告已开启', async () => {
  const logPath = process.env.DSH_FILEGUARD_LOG;
  const before = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').length : 0;
  const h = harness({ devMode: false }, false, async () => { throw new Error('模拟宿主拒绝保存'); });
  const result = await h.commands.get('guard-dev').handler({ rawInput: 'on' });
  assert.equal(result.kind, 'error');
  assert.match(result.text, /写配置失败/);
  assert.equal(h.values.devMode, false);
  assert.doesNotMatch(fs.readFileSync(logPath, 'utf8').slice(before), /DEV_MODE=true/);
});
test('普通旧版配置对象仍可用', () => {
  let guard;
  apply({ tools: { guard: (fn) => { guard = fn; } }, get: () => ({ register: () => {} }), effect: (fn) => fn() }, { enabled: true, devMode: true });
  passed(guard({ name: 'edit', arguments: { file_path: ownPackage } }));
});
test('台账所有权不回退：修改用户文件后仍需确认删除', () => {
  const userFile = path.join(other, 'user-owned.tmp');
  fs.writeFileSync(userFile, '用户已有文件');
  const h = harness();
  passed(h.call('edit', { file_path: userFile }));
  assert.match(shell(h, `Remove-Item '${userFile}'`) ?? '', /【dsh-fileguard 拦截】/);
});
test('AI 新建临时文件仍可免审，窗口为零时禁用', () => {
  const aiFile = path.join(other, '.tmp-new.txt');
  const h = harness();
  passed(h.call('write', { file_path: aiFile }));
  fs.writeFileSync(aiFile, 'AI 新建文件');
  h.finish();
  passed(shell(h, `Remove-Item '${aiFile}'`));
  const disabled = harness({ tempHours: 0 });
  assert.match(shell(disabled, `Remove-Item '${aiFile}'`) ?? '', /【dsh-fileguard 拦截】/);
});
test('多批 token 独立，清空后旧授权失效', () => {
  const h = harness();
  const cmd = `Remove-Item '${path.join(other, 'unknown-user.txt')}'`;
  assert.match(shell(h, cmd) ?? '', /【dsh-fileguard 拦截】/);
  assert.match(shell(h, `Remove-Item '${path.join(other, 'another-user.txt')}'`) ?? '', /【dsh-fileguard 拦截】/);
  const text = JSON.stringify(h.commands.get('guard-gettoken').handler());
  assert.match(text, /时间/);
  assert.match(text, /unknown-user/);
  assert.match(text, /another-user/);
  h.commands.get('guard-cleantoken').handler();
  assert.match(shell(h, cmd) ?? '', /【dsh-fileguard 拦截】/);
});

const ledgerFile = path.join(process.env.DSH_FILEGUARD_STATE, 'dsh-fileguard-ai-created.json');
const ledger = () => JSON.parse(fs.readFileSync(ledgerFile, 'utf8'));
const keyOf = (file) => path.win32.normalize(file).toLowerCase();
test('相对补丁按宿主工作目录匹配，正文和其他插件的同名配置不冲突', () => {
  const h = harness();
  const input = '*** Begin Patch\n*** Update File: dsh-fileguard.patch.yml\n@@\n+内容\n*** End Patch';
  configDenied(h.call('apply_patch', { input }));
  passed(h.call('apply_patch', { input }, other));
  passed(h.call('apply_patch', { input: input.replace('dsh-fileguard.patch.yml', 'notes.txt').replace('内容', ownPatch) }));
  configDenied(h.call('apply_patch', { input: '*** Begin Patch\n*** Update File: x\n*** Move to: package.json\n*** End Patch' }));
  passed(h.call('edit', { file_path: path.join(other, 'state', 'dsh-fileguard-tokens.json') }));
  assert.match(h.call('read', { file_path: 'state/dsh-fileguard-tokens.json' }, fixture), /状态目录/);
});
test('仅成功且实际创建的操作记账', () => {
  const h = harness();
  for (const mode of ['失败', '未创建', '非零退出']) {
    const file = path.join(other, `${mode}.tmp`);
    passed(h.call('write', { file_path: file }));
    assert.equal(ledger()[keyOf(file)], undefined);
    if (mode !== '未创建') fs.writeFileSync(file, '模拟内容');
    h.finish(mode === '失败', { exitCode: mode === '非零退出' ? 1 : 0 });
    assert.equal(ledger()[keyOf(file)], undefined);
  }
});
test('移动继承 AI 所有权，原路径失效，同名替换文件不继承', () => {
  const h = harness({ policy: 'low' });
  const src = path.join(other, 'before.tmp');
  const to = path.join(other, 'after.tmp');
  passed(h.call('write', { file_path: 'before.tmp' }, other));
  fs.writeFileSync(src, '新建');
  h.finish();
  passed(h.call('ops_move', { path: src, to }));
  fs.renameSync(src, to);
  h.finish();
  assert.equal(ledger()[keyOf(src)], undefined);
  assert.equal(ledger()[keyOf(to)].owner, 'ai');
  passed(shell(harness(), `Remove-Item '${to}'`));
  fs.renameSync(to, src);
  fs.writeFileSync(to, '替换');
  assert.match(shell(harness(), `Remove-Item '${to}'`), /拦截/);
});
test('Shell 相对路径按工具目录登记和确认', () => {
  const h = harness();
  passed(shell(h, 'Set-Content local.tmp -Value x', other));
  fs.writeFileSync(path.join(other, 'local.tmp'), 'x');
  h.finish();
  passed(shell(h, 'Remove-Item local.tmp', other));
  assert.match(shell(h, 'Remove-Item local.tmp', root), /拦截/);
});
test('授权保存失败时不报告成功，也不放行；恢复后只消费一次', () => {
  const h = harness();
  h.commands.get('guard-cleantoken').handler();
  const cmd = `Remove-Item '${path.join(other, 'approval.tmp')}'`;
  assert.match(shell(h, cmd), /拦截/);
  const get = () => h.commands.get('guard-gettoken').handler();
  const rename = fs.renameSync;
  const fail = () => { throw new Error('模拟保存失败'); };
  let approved;
  try {
    fs.renameSync = fail;
    assert.equal(get().kind, 'error');
    fs.renameSync = rename;
    approved = `${cmd} # fg:${get().text.match(/token:([A-Z0-9]{16})/)[1]}`;
    fs.renameSync = fail;
    assert.match(shell(h, approved), /保存失败/);
  } finally { fs.renameSync = rename; }
  passed(shell(h, approved));
  assert.match(shell(h, approved), /拦截/);
});
test('混合格式台账超过 5000 条按时间淘汰，保留最新记录', async () => {
  const rows = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`old${i}`, i % 2 ? i + 1 : { at: i + 1, owner: 'user' }]));
  fs.writeFileSync(ledgerFile, JSON.stringify(rows));
  const fresh = await import('../lib/index.js?capacity');
  let guard, result;
  fresh.apply({ tools: { guard: fn => { guard = fn; } }, on: (_, fn) => { result = fn; }, get: () => ({ register() {} }), effect: fn => fn() }, Config({ enabled: true }));
  const file = path.join(other, 'newest.tmp');
  const exec = { name: 'write', arguments: { file_path: file }, token: Symbol() };
  passed(guard(exec));
  fs.writeFileSync(file, '新建');
  result(exec, { isError: false });
  const map = ledger();
  assert.equal(Object.keys(map).length, 5000);
  assert.equal(map.old0, undefined);
  assert.equal(map[keyOf(file)].owner, 'ai');
});
