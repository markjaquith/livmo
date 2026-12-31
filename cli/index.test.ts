import { afterAll, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Run the entry point in isolation, with no production config, server, editor or USB access.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'livmo-cli-')));
const requests: { path: string; body: unknown }[] = [];
let printerInfo = {};
const server = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === '/api/printer/status') {
      return Response.json({ ok: true, printer: 'test', status: 'Idle', jobCount: 0, ...printerInfo });
    }
    if (req.method !== 'POST') return new Response(null, { status: 405 });
    const body = await req.json() as Record<string, unknown>;
    requests.push({ path, body });
    if (body.name === 'incomplete') {
      return Response.json({ error: 'Missing template values.', missing: ['size'] }, { status: 400 });
    }
    return Response.json({ ok: true, ...body, pdfPath: 'mock.pdf', historyWarning: 'Do not retry.' });
  }
});
afterAll(() => {
  server.stop(true);
  rmSync(root, { recursive: true, force: true });
});

const config = {
  host: '127.0.0.1', port: server.port, dataDir: root,
  dbPath: join(root, 'labels.sqlite'), configPath: join(root, 'settings file.toml'),
  tailscale: { enabled: false, hostname: 'livmo' }
};
mkdirSync(join(root, 'cli'));
for (const file of ['index.ts', 'backup.ts', 'print.ts', 'config.ts', 'tailscale.ts', 'serve.ts', 'request.ts']) {
  copyFileSync(join(import.meta.dir, file), join(root, 'cli', file));
}
writeFileSync(join(root, 'package.json'), '{"version":"9.9.9"}');
const settings = `dataDir = "."\n[server]\nport = ${server.port}\n`;
writeFileSync(config.configPath, settings);
for (const name of ['edit', 'open', 'rsvg-convert', 'livmo-usb']) {
  const file = join(root, name);
  writeFileSync(file, '#!/bin/sh\nprintf "%s" "$1" > "$0.args"\n');
  chmodSync(file, 0o700);
}

const run = (...args: string[]) => invoke({}, ...args);
async function invoke(extra: Record<string, string>, ...args: string[]) {
  const proc = Bun.spawn([process.execPath, '--no-env-file', 'cli/index.ts', ...args], {
    cwd: root, env: { PATH: root, HOME: root, EDITOR: join(root, 'edit'), LIVMO_BUILD_DIR: root,
      LIVMO_CONFIG: config.configPath, ...extra },
    stdout: 'pipe', stderr: 'pipe'
  });
  const [code, out, err] = await Promise.all([
    proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()
  ]);
  return { code, out: out.trim(), err: err.trim() };
}

test('help, version and invalid commands', async () => {
  expect((await run()).out).toContain('print template');
  expect((await run('tailscale', '--help')).out).toContain('tailscale login');
  expect((await run('--version')).out).toBe('9.9.9');
  expect((await run('unknown')).code).toBe(1);
});

test('serve loads the sibling build or a configured override independently of dataDir', async () => {
  const path = join(root, 'serve.toml');
  for (const override of ['', 'alternate']) {
    const build = join(root, override || 'build');
    mkdirSync(build, { recursive: true });
    writeFileSync(join(build, 'handler.js'), `export function handler(req, res) {
      res.end(${JSON.stringify(build)});
    }`);
    const listener = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
    const port = listener.port;
    listener.stop();
    writeFileSync(path, `dataDir = "isolated"\n[server]\nport = ${port}`);
    const proc = Bun.spawn([process.execPath, '--no-env-file', 'cli/index.ts', 'serve'], {
      cwd: root, env: { HOME: root, LIVMO_CONFIG: path, LIVMO_BUILD_DIR: override },
      stdout: 'pipe', stderr: 'inherit'
    });
    const timeout = setTimeout(() => proc.kill('SIGKILL'), 3000);
    try {
      const { value } = await proc.stdout.getReader().read();
      expect(new TextDecoder().decode(value)).toContain('Livmo listening');
      const res = await fetch(`http://127.0.0.1:${port}`, { keepalive: false });
      expect(await res.text()).toBe(build);
    } finally {
      proc.kill('SIGTERM');
      const code = await proc.exited;
      clearTimeout(timeout);
      expect(code).toBe(0);
    }
  }
});

test('config, editor and browser use configured paths and reachable URLs', async () => {
  expect(JSON.parse((await run('config', '--json')).out)).toEqual(config);
  const path = join(root, 'missing', 'custom file.toml');
  const repair = (...args: string[]) => invoke({ LIVMO_CONFIG: path }, 'config', ...args);
  expect((await repair('show')).code).toBe(1);
  expect((await repair('path')).out).toBe(path);
  expect((await repair('edit')).code).toBe(0);
  expect(readFileSync(join(root, 'edit.args'), 'utf8')).toBe(path);
  const example = readFileSync(path, 'utf8');
  expect(Bun.TOML.parse(example)).toEqual({});
  expect(Bun.TOML.parse(example.replace(/^# (?=\[|\w+ =)/gm, ''))).toEqual({
    server: { host: '127.0.0.1', port: 9595 },
    tailscale: { enabled: false, hostname: 'livmo' }
  });
  writeFileSync(path, '[broken');
  expect((await repair('show')).code).toBe(1);
  expect(JSON.parse((await repair('path', '--json')).out)).toEqual({ configPath: path });
  expect((await repair('edit')).code).toBe(0);
  expect(readFileSync(path, 'utf8')).toBe('[broken');
  expect((await run('open')).code).toBe(0);
  expect(readFileSync(join(root, 'open.args'), 'utf8')).toBe(`http://127.0.0.1:${server.port}`);
});

test('status, printers and doctor use the mock server and build', async () => {
  expect((await run('status')).out).toContain('test: Idle');
  expect(JSON.parse((await run('printers', '--json')).out).printers[0].slots).toEqual(['Left', 'Right']);
  expect((await run('doctor')).code).toBe(1);
  writeFileSync(join(root, 'handler.js'), '');
  new Database(config.dbPath).close();
  expect((await run('doctor')).code).toBe(0);
});

test('printers labels a single roll and preserves reported slots, including unknown', async () => {
  try {
    printerInfo = { model: 'DYMO LabelWriter 450 Turbo', rollCount: 1, slots: ['Left'] };
    const text = (await run('printers')).out;
    expect(text).toContain('DYMO LabelWriter 450 Turbo: Idle');
    expect(text).toContain('Single roll');
    expect(text).not.toContain('Right');
    expect(JSON.parse((await run('printers', '--json')).out).printers[0]).toMatchObject(printerInfo);
    printerInfo = { model: null, printer: null, rollCount: null, slots: [], status: 'Disconnected' };
    expect(JSON.parse((await run('printers', '--json')).out).printers[0]).toMatchObject(printerInfo);
  } finally {
    printerInfo = {};
  }
});

test('Tailscale uses the private state directory and only login reveals a link', async () => {
  const build = join(root, 'build');
  mkdirSync(build, { recursive: true });
  const path = join(root, 'tailnet.toml');
  writeFileSync(path, `dataDir = "private data"\n[server]\nport = ${server.port}\n[tailscale]\nenabled = true\n`);
  const env = { LIVMO_CONFIG: path, LIVMO_BUILD_DIR: '' };
  const query = (...args: string[]) => invoke(env, ...args);
  const doctor = () => query('doctor', '--json');
  for (const file of ['handler.js', 'livmo-usb']) writeFileSync(join(build, file), '', { mode: 0o700 });
  const data = join(root, 'private data');
  mkdirSync(data);
  new Database(join(data, 'labels.sqlite')).close();
  const helper = join(build, 'livmo-tailnet');
  expect(JSON.parse((await doctor()).out).checks[helper]).toBe(false);
  const authURL = 'https://login.tailscale.com/a/private';
  const url = 'https://livmo-2.example.ts.net';
  writeFileSync(helper, `#!/bin/sh
printf '%s\\n' "$@" > "$0.args"
echo '${authURL}' >&2
/bin/cat "$0.reply"
`, { mode: 0o700 });
  const reply = (state: string) => writeFileSync(helper + '.reply', JSON.stringify({ state, authURL, url }));
  reply('NeedsLogin');
  expect((await run('tailscale', 'status', '--json')).out).toBe('{"state":"Disabled"}');
  expect((await run('tailscale', 'login')).code).toBe(1);
  expect((await query('tailscale', 'login', 'extra')).code).toBe(1);
  expect(await query('tailscale', 'status', '--json')).toEqual({ code: 0, out: '{"state":"NeedsLogin"}', err: '' });
  const pending = await doctor();
  expect(pending.code).toBe(1);
  expect(JSON.parse(pending.out).tailscale).toEqual({ state: 'NeedsLogin' });
  expect(pending.out + pending.err).not.toContain(authURL);
  expect(readFileSync(helper + '.args', 'utf8')).toBe(`status\n--state-dir\n${data}/tailscale\n`);
  expect((await query('doctor')).out).toContain('livmo tailscale login');
  expect((await query('tailscale', 'login')).out).toContain(authURL);
  expect(readFileSync(helper + '.args', 'utf8')).toBe(`login\n--state-dir\n${data}/tailscale\n`);
  writeFileSync(helper + '.reply', '{"state":"NeedsLogin"}');
  expect((await query('tailscale', 'login')).out).toContain('retry');
  for (const [state, hint] of [['NeedsMachineAuth', 'administrator'], ['NeedsOwner', 'untagged'],
    ['NeedsMagicDNS', 'Enable MagicDNS'], ['NeedsHTTPS', 'Enable HTTPS']]) {
    reply(state);
    const result = await query('tailscale', 'status');
    expect(result.out).toContain(hint);
    expect(result.out + result.err).not.toContain(authURL);
  }
  reply('NoState');
  expect(JSON.parse((await query('tailscale', 'login', '--json')).out)).toEqual({ state: 'NoState', authURL });
  reply('Running');
  const ready = await doctor();
  expect(ready.code).toBe(0);
  expect(JSON.parse(ready.out).tailscale).toEqual({ state: 'Running', url });
  expect((await query('tailscale', 'status')).out).toContain(url);
  expect((await invoke({ LIVMO_CONFIG: path }, 'tailscale', 'status')).code).toBe(1);
  writeFileSync(helper + '.reply', authURL);
  const invalid = await query('tailscale', 'status');
  expect(invalid.code).toBe(1);
  expect(invalid.out + invalid.err).not.toContain(authURL);
});

test('text dry run and template submissions use the HTTP contracts', async () => {
  const text = await run('print', 'text', 'Hi', '--slot', 'right', '-q', '2', '--dry-run', '--json');
  expect(JSON.parse(text.out).dryRun).toBe(true);
  expect(requests.at(-1)).toEqual({ path: '/api/print', body: { text: 'Hi', quantity: 2, slot: 'Right', dryRun: true } });
  await run('print', 'label', 'Fragile', '--dry-run');
  expect(requests.at(-1)).toEqual({ path: '/api/templates/print', body: {
    name: 'Fragile', values: {}, quantity: 1, slot: 'Left', dryRun: true
  } });
  const template = await run('print', 'template', '42', '--value', 'code=a=b', '--values', '{"count":3}');
  expect(template.out).toContain('Do not retry.');
  expect(requests.at(-1)).toEqual({ path: '/api/templates/print', body: {
    id: 42, values: { code: 'a=b', count: 3 }, quantity: 1, slot: 'Left', dryRun: false
  } });
  const error = await run('print', '--template', 'incomplete', '--dry-run', '--json');
  expect(error.code).toBe(1);
  expect(JSON.parse(error.err).error).toContain('size');
});

test('print shorthand, roll and set aliases preserve quantity and dry-run', async () => {
  expect((await run('print', 'CR1220', '--quantity', '3', '--roll', 'left', '--dry-run')).code).toBe(0);
  expect(requests.at(-1)).toEqual({ path: '/api/print', body: {
    text: 'CR1220', quantity: 3, slot: 'Left', dryRun: true
  } });
  expect((await run('print', '--dry-run', '--template', 'Parts', '--set', 'code=a=b',
    '--set', 'size=3', '--value', 'type=battery', '--roll=right')).code).toBe(0);
  expect(requests.at(-1)).toEqual({ path: '/api/templates/print', body: {
    name: 'Parts', values: { code: 'a=b', size: '3', type: 'battery' }, quantity: 1, slot: 'Right', dryRun: true
  } });
});

test('conflicting inputs and ambiguous dry runs never reach the server', async () => {
  const count = requests.length;
  for (const args of [
    ['Hi', '--roll', 'right', '--slot', 'Left'], ['Hi', '-q', '3', '--quantity', '1'],
    ['Hi', '--set', 'x=1'], ['Hi', '--template', 'Parts'], ['--text', 'x', '--text', 'y'],
    ['template', 'Parts', '--value', 'x=1', '--set', 'x=2'],
    ['template', 'Parts', '--values', '{"x":1}', '--set', 'x=2'],
    ['--', '--dry-run'], ['--text', '--dry-run'], ['Hi', '--dry-run=false']
  ]) {
    expect((await run('print', ...args)).code).toBe(1);
  }
  expect(requests.length).toBe(count);
});

test('invalid print options fail before contacting the server', async () => {
  const count = requests.length;
  for (const args of [['--slot', 'both'], ['-q', '100'], ['-q', '0'], ['--dryrun'], ['--template', '1']]) {
    expect((await run('print', 'text', 'Hi', ...args)).code).toBe(1);
  }
  expect(requests.length).toBe(count);
});

test('backup includes committed WAL data, excludes pending changes and refuses overwrite', async () => {
  const db = new Database(config.dbPath);
  try {
    db.run('PRAGMA journal_mode=WAL');
    db.run('CREATE TABLE labels (name TEXT)');
    db.run("INSERT INTO labels VALUES ('saved')");
    db.run('BEGIN');
    db.run("INSERT INTO labels VALUES ('pending')");
    const result = await run('backup', "copy's.db");
    expect(result.code).toBe(0);
    expect((await run('backup', result.out)).code).toBe(1);
    const copy = new Database(result.out, { readonly: true });
    try {
      expect(copy.query('SELECT * FROM labels').all()).toEqual([{ name: 'saved' }]);
    } finally {
      copy.close();
    }
  } finally {
    db.close();
  }
});
