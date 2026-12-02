import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repository = dirname(dirname(fileURLToPath(import.meta.url)));

function fixture(t) {
  const temporary = mkdtempSync(join(tmpdir(), 'remote mac receiver build '));
  t.after(() => rmSync(temporary, { recursive: true, force: true }));
  const commands = join(temporary, 'commands');
  const log = join(temporary, 'swift-arguments.jsonl');
  mkdirSync(commands);
  // Compile/sign operations are replaced at the process boundary; the actual
  // wrapper, packaging, file copying, and test runner scripts still execute.
  writeFileSync(join(commands, 'swift'), `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.SWIFT_ARGV_LOG, JSON.stringify(args) + '\\n');
function option(name, fallback) {
  let value = fallback;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name) value = args[++i];
    else if (args[i].startsWith(name + '=')) value = args[i].slice(name.length + 1);
  }
  return value;
}
if (args.includes('--show-bin-path')) {
  const packagePath = option('--package-path', process.cwd());
  const output = path.join(option('--scratch-path', path.join(packagePath, '.build')), 'release');
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'RemoteMacReceiver'), 'fixture receiver executable');
  process.stdout.write(output + '\\n');
}
`, { mode: 0o755 });
  writeFileSync(join(commands, 'codesign'), '#!/bin/bash\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(commands, 'xcode-select'), '#!/bin/bash\nprintf "%s\\n" "/Applications/Xcode.app/Contents/Developer"\n', { mode: 0o755 });

  function checkout(name) {
    const root = join(temporary, name);
    const scripts = join(root, 'receiver/scripts');
    mkdirSync(scripts, { recursive: true });
    for (const script of ['swift.sh', 'package.sh', 'test.sh']) {
      const source = join(repository, 'receiver/scripts', script);
      if (existsSync(source)) copyFileSync(source, join(scripts, script));
    }
    mkdirSync(join(root, 'receiver/Resources'));
    mkdirSync(join(root, 'receiver/.build'));
    writeFileSync(join(root, 'receiver/Info.plist'), 'fixture plist');
    writeFileSync(join(root, 'receiver/Resources/AppIcon.icns'), 'fixture icon');
    writeFileSync(join(root, 'receiver/.build/copied-cache'), 'preserve this old cache');
    return root;
  }

  function run(root, script, args = []) {
    const result = spawnSync('/bin/bash', [join(root, 'receiver/scripts', script), ...args], {
      cwd: temporary,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${commands}:${process.env.PATH}`, SWIFT_ARGV_LOG: log },
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const calls = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    writeFileSync(log, '');
    return calls;
  }

  return { checkout, run, temporary };
}

function option(args, name) {
  const index = args.indexOf(name);
  if (index >= 0) return args[index + 1];
  return args.find(arg => arg.startsWith(`${name}=`))?.slice(name.length + 1);
}

test('packaging uses the same isolated cache for compilation and binary lookup', t => {
  const f = fixture(t);
  const root = f.checkout('RemoteControl combined');
  const calls = f.run(root, 'package.sh');
  assert.equal(calls.length, 2);
  const scratch = option(calls[0], '--scratch-path');
  assert.ok(scratch, 'the build must bypass the copied default cache');
  assert.equal(option(calls[1], '--scratch-path'), scratch);
  assert.ok(calls[0].includes('--product'));
  assert.ok(calls[1].includes('--show-bin-path'));
  assert.equal(readFileSync(join(root, 'dist/Remote Mac Control.app/Contents/MacOS/RemoteMacReceiver'), 'utf8'), 'fixture receiver executable');
  assert.equal(readFileSync(join(root, 'receiver/.build/copied-cache'), 'utf8'), 'preserve this old cache');
});

test('the same physical checkout reuses its cache even through a symlink', t => {
  const f = fixture(t);
  const root = f.checkout('RemoteControl combined');
  const first = option(f.run(root, 'package.sh')[0], '--scratch-path');
  const second = option(f.run(root, 'package.sh')[0], '--scratch-path');
  const alias = join(f.temporary, 'checkout alias');
  symlinkSync(root, alias, 'dir');
  const throughAlias = option(f.run(alias, 'package.sh')[0], '--scratch-path');
  assert.ok(first, 'the build must select a checkout-specific cache');
  assert.equal(first, second);
  assert.equal(first, throughAlias);
});

test('copied checkout locations get different cache identities', t => {
  const f = fixture(t);
  const original = f.checkout('RemoteControl');
  const copy = f.checkout('RemoteControl combined');
  const first = option(f.run(original, 'package.sh')[0], '--scratch-path');
  const second = option(f.run(copy, 'package.sh')[0], '--scratch-path');
  assert.ok(first && second, 'both builds must use isolated caches');
  assert.notEqual(basename(first), basename(second), 'copied cached artifacts must not be reused under a new path');
});

test('paths containing spaces are forwarded intact', t => {
  const f = fixture(t);
  const root = f.checkout('RemoteControl combined');
  const receiverRoot = realpathSync(join(root, 'receiver'));
  const calls = f.run(root, 'package.sh');
  for (const call of calls) {
    assert.equal(option(call, '--package-path'), receiverRoot);
    const scratch = option(call, '--scratch-path');
    assert.ok(scratch?.startsWith(`${receiverRoot}/.build/locations/`));
  }
});

test('receiver tests share the default build cache and preserve explicit overrides', t => {
  const f = fixture(t);
  const root = f.checkout('RemoteControl combined');
  const buildCache = option(f.run(root, 'package.sh')[0], '--scratch-path');
  const defaultTest = f.run(root, 'test.sh')[0];
  assert.ok(buildCache, 'packaging must select a checkout-specific cache');
  assert.equal(defaultTest[0], 'test');
  assert.equal(option(defaultTest, '--scratch-path'), buildCache);
  const override = join(f.temporary, 'explicit test cache');
  for (const args of [['--scratch-path', override], [`--scratch-path=${override}`]]) {
    const call = f.run(root, 'test.sh', [...args, '--filter', 'ReceiverCoreTests'])[0];
    assert.equal(option(call, '--scratch-path'), override);
    assert.equal(call.filter(arg => arg === '--scratch-path' || arg.startsWith('--scratch-path=')).length, 1);
    assert.equal(option(call, '--filter'), 'ReceiverCoreTests');
  }
});
