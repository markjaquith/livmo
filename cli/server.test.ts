import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requestOrigin } from './request';

test('configuration is local by default, independent of legacy variables, and validates TOML', () => {
  const root = mkdtempSync(join(tmpdir(), 'livmo-config-'));
  const configPath = join(root, 'livmo/config.toml');
  function read(extra: Record<string, string> = {}) {
    return Bun.spawnSync([process.execPath, '--no-env-file', '-e',
      `import { loadConfig } from './config'; console.log(JSON.stringify(loadConfig()))`], {
      cwd: import.meta.dir,
      env: { HOST: '0.0.0.0', PORT: '5555', XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, ...extra }
    });
  }
  try {
    expect(JSON.parse(read().stdout.toString())).toEqual({
      configPath, host: '127.0.0.1', port: 9595, dataDir: join(root, 'livmo'),
      dbPath: join(root, 'livmo/labels.sqlite'), tailscale: { enabled: false, hostname: 'livmo' }
    });
    const path = join(root, 'custom.toml');
    const env = { LIVMO_CONFIG: path, LIVMO_DATA_DIR: join(root, 'custom') };
    expect(read(env).exitCode).not.toBe(0);
    writeFileSync(path, '[server]\nport=18420\n[tailscale]\nenabled=true\nhostname="my-labels"');
    expect(JSON.parse(read(env).stdout.toString())).toMatchObject({
      configPath: path, dataDir: env.LIVMO_DATA_DIR, port: 18420,
      tailscale: { enabled: true, hostname: 'my-labels' }
    });
    for (const invalid of ['[server]\nhost="0.0.0.0"', '[server]\nport=65536',
      '[server]\nport=1.5', '[tailscale]\nenabled="false"', '[tailscale]\nhostname="../bad"', '[']) {
      writeFileSync(path, invalid);
      expect(read(env).exitCode).not.toBe(0);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('only the local authority and matching browser Origin are accepted', () => {
  const host = '127.0.0.1:18420';
  expect(requestOrigin({ host }, 18420)?.origin).toBe(`http://${host}`);
  expect(requestOrigin({ host: 'localhost:18420', origin: 'http://localhost:18420' }, 18420)).toBeDefined();
  for (const headers of [{}, { host: 'attack.test:18420' }, { host: 'localhost:1234' },
    { host, origin: 'null' }, { host, origin: 'https://attack.test' },
    { host, origin: 'http://localhost:18420' }, { host, 'x-forwarded-proto': 'https' }]) {
    expect(requestOrigin(headers, 18420)).toBeUndefined();
  }
});

test('HTTPS needs a private token, valid tailnet name and exact origin', () => {
  const token = 'a'.repeat(64);
  const proxy = {
    host: '127.0.0.1:18420', 'x-forwarded-host': 'livmo-1.example.ts.net',
    'x-forwarded-proto': 'https', 'x-livmo-proxy-token': token,
    origin: 'https://livmo-1.example.ts.net'
  };
  expect(requestOrigin(proxy, 18420, token)?.origin).toBe(proxy.origin);
  expect(requestOrigin(proxy, 18420, token, 'another')).toBeUndefined();
  expect(requestOrigin(proxy, 18420)).toBeUndefined();
  for (const change of [{ 'x-livmo-proxy-token': 'b'.repeat(64) }, { 'x-forwarded-proto': 'http' },
    { 'x-forwarded-host': 'a.b.ts.net.evil', origin: undefined }, { origin: 'https://other.example.ts.net' },
    { 'x-forwarded-host': 'livmo.example.ts.net,attack.test', origin: undefined }]) {
    expect(requestOrigin({ ...proxy, ...change }, 18420, token)).toBeUndefined();
  }
});
