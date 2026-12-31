import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  accessSync, constants, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync,
  symlinkSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'livmo-package-'));
const keg = join(root, 'Cellar/livmo/1');
const opt = join(root, 'opt/livmo');
const build = join(opt, 'libexec/build');
const config = join(root, 'config.toml');
const data = join(root, 'data');
const cli = [process.execPath, '--no-env-file', join(opt, 'libexec/cli/index.ts')];
const options = {
  cwd: root,
  env: {
    HOME: root, TMPDIR: root, PATH: process.env.PATH, LIVMO_CONFIG: config,
    LIVMO_DATA_DIR: data, LIVMO_BUILD_DIR: build, LIVMO_USB_OFFLINE: '1'
  }
};

function install() {
  const libexec = join(keg, 'libexec');
  mkdirSync(libexec, { recursive: true });
  mkdirSync(dirname(opt));
  symlinkSync(keg, opt);
  execFileSync('/bin/cp', ['-Rc', 'cli', 'build', 'node_modules', 'package.json', libexec], {
    cwd: join(import.meta.dir, '../..')
  });

  for (const name of ['livmo-usb', 'livmo-tailnet']) {
    const helper = join(build, name);
    accessSync(helper, constants.X_OK);
    const links = execFileSync('otool', ['-L', helper], { encoding: 'utf8' })
      .trimEnd().split('\n').slice(1).map(line => line.trim().split(' (')[0]);
    assert(links.length > 0, name);
    for (const link of links) {
      assert.match(link, /^(\/usr\/lib\/|\/System\/Library\/|\/[^ ]+\/opt\/libusb\/lib\/)/);
      assert(!link.includes('/Cellar/'), link);
    }
    if (name === 'livmo-usb') assert(links.some(link => link.includes('/opt/libusb/lib/')));
    console.log(name, links);
  }

  // Fail closed even if a regression ignores the offline flag or enables Tailscale.
  const usb = join(build, 'livmo-usb');
  renameSync(usb, `${usb}.real`);
  writeFileSync(usb, '#!/bin/sh\n[ "$1" = encode ] || exit 1\nexec "$0.real" "$@"\n', { mode: 0o755 });
  const tailnet = join(build, 'livmo-tailnet');
  renameSync(tailnet, `${tailnet}.real`);
  writeFileSync(tailnet, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
}

function run(command: string) {
  const [bun, ...args] = cli;
  return JSON.parse(execFileSync(bun, [...args, command, '--json'], {
    ...options, encoding: 'utf8', timeout: 15_000
  }));
}

async function serve<T>(check: (url: string) => Promise<T>, productId?: string) {
  const socket = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  const port = socket.port;
  socket.stop();
  const url = `http://127.0.0.1:${port}`;
  writeFileSync(config, `[server]\nhost="127.0.0.1"\nport=${port}\n[tailscale]\nenabled=false\n`);
  const env = { ...options.env, LIVMO_USB_OFFLINE_PRODUCT_ID: productId };
  const proc = Bun.spawn([...cli, 'serve'], { ...options, env, stdout: 'pipe', stderr: 'inherit' });
  const timeout = setTimeout(() => proc.kill('SIGKILL'), 45_000);
  try {
    // Require our own child's successful bind before contacting the port.
    const reader = proc.stdout.getReader();
    let output = '';
    while (!output.includes(`Livmo listening at ${url}\n`)) {
      const { done, value } = await reader.read();
      assert(!done, `Server exited during startup: ${output}`);
      output += new TextDecoder().decode(value);
    }
    assert.deepEqual(await api(url, '/health'), { ok: true });
    // The first page load initializes SQLite on a fresh install.
    const page = await fetch(url, { keepalive: false, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<!doctype html>/i);
    return await check(url);
  } finally {
    proc.kill('SIGTERM');
    const code = await proc.exited;
    clearTimeout(timeout);
    assert.equal(code, 0, `Unclean shutdown at ${url}`);
    console.log(`Clean shutdown at ${url}`);
  }
}

async function api(url: string, path: string, body?: object, expectedStatus?: number) {
  const response = await fetch(`${url}/api${path}`, {
    keepalive: false, redirect: 'error', signal: AbortSignal.timeout(10_000),
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  const result = await response.json();
  if (expectedStatus !== undefined) assert.equal(response.status, expectedStatus, path);
  else assert(response.ok, `${path}: ${JSON.stringify(result)}`);
  return result;
}

async function print(url: string, path: string, body: object) {
  const result = await api(url, path, body);
  assert.equal(result.ok, true);
  assert.equal(result.stdout, 'Offline USB simulation');
  assert.equal(result.command[0], join(realpathSync(build), 'livmo-usb'));
  assert(result.historyId > 0);
  return result.historyId;
}

try {
  install();
  const text = 'Package smoke test';
  const { id, repeat } = await serve(async url => {
    const status = run('status');
    assert.equal(status.url, url);
    assert.equal(status.printer.status, 'Idle');
    const doctor = run('doctor');
    assert.equal(doctor.ok, true);
    assert.equal(doctor.checks[join(data, 'labels.sqlite')], true);
    assert.deepEqual((await api(url, '/history')).entries, []);
    const id = await print(url, '/print', { text, slot: 'Left' });
    const repeat = await print(url, `/history/${id}/print`, { slot: 'Right' });
    assert.notEqual(repeat, id);
    const { path } = run('backup');
    assert.equal(dirname(path), join(data, 'backups'));
    const snapshot = new Database(path, { readonly: true });
    try {
      assert.deepEqual(snapshot.query("SELECT id FROM print_history WHERE status='submitted' ORDER BY id").all(),
        [{ id }, { id: repeat }]);
    } finally {
      snapshot.close();
    }
    console.log(`Status, doctor, offline jobs ${id}/${repeat} and SQLite backup passed`);
    return { id, repeat };
  });
  await serve(async url => {
    assert.equal((await api(url, `/history/${id}`)).entry.text, text);
    assert.equal((await api(url, `/history/${repeat}`)).entry.reprintOfId, id);
    const assign = async (previous: string, stockId: string) => {
      const saved = await fetch(`${url}/api/printer/rolls`, {
        method: 'PUT', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({slot:'Right',previous,stockId})
      });
      assert.equal(saved.status, 200);
    };
    await assign('30252','30256');
    assert.equal(run('printers').printers[0].rolls.Right, '30256');
    await print(url, '/print', { text, slot:'Right', stockId:'30256', quantity:99 });
    await api(url, `/history/${id}/print`, {slot:'Right'}, 400);
    await assign('30256','30252');
    console.log('Restart preserved the original and linked reprint');
  });
  for (const pid of ['32', '33']) {
    await serve(async url => {
      assert.deepEqual(run('status').printer.slots, ['Left']);
      const original = await print(url, '/print', { text });
      const name = `Single roll ${pid}`;
      const template = await api(url, '/labels', { kind: 'template', name, text });
      const paths = ['/print', `/history/${original}/print`, '/templates/print', `/templates/${template.id}/print`];
      const error = 'This printer has no Right roll. Use Left or omit the roll selection.';
      const before = (await api(url, '/history')).entries;
      for (const path of paths) {
        assert.deepEqual(await api(url, path, { text, name, slot: 'Right' }, 400), { error });
      }
      for (const args of [[text], ['template', name]]) {
        const result = Bun.spawnSync([...cli, 'print', ...args, '--roll', 'right'], { ...options, timeout: 15_000 });
        assert.equal(result.exitCode, 1);
        assert.equal(result.stderr.toString().trim(), `livmo: ${error}`);
      }
      assert.deepEqual((await api(url, '/history')).entries, before);
      await print(url, `/history/${original}/print`, { slot: 'Left' });
      await print(url, '/templates/print', { name, slot: 'Left' });
      console.log(`PID ${pid}: default and Left succeeded; Right rejected by API and CLI`);
    }, pid);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
