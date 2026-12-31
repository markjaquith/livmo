import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, realpathSync, statSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildDir, loadConfig } from './config';
import { requestOrigin } from './request';

export function checkDataPermissions(dataDir: string, dbPath: string, warn = console.warn) {
  for (const path of [dataDir, dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`]) {
    try {
      // Follow custom symlinks and tolerate missing or transient SQLite files.
      const stat = statSync(path, { throwIfNoEntry: false });
      if (!stat || !(stat.mode & 0o077)) continue;
      const mode = (stat.mode & 0o7777).toString(8).padStart(4, '0');
      const recommended = path === dataDir ? '0700' : '0600';
      warn(`Livmo warning: ${JSON.stringify(path)} has group or other permissions (${mode}). ` +
        `Review sharing; recommended private mode: ${recommended}. Permissions unchanged.`);
    } catch (error) {
      warn(`Livmo warning: could not check permissions for ${JSON.stringify(path)} ` +
        `(${(error as NodeJS.ErrnoException).code}).`);
    }
  }
}

export async function serve(): Promise<void> {
  const { host, port, dataDir, dbPath, tailscale } = loadConfig();
  const build = realpathSync(buildDir());
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  checkDataPermissions(dataDir, dbPath);
  const upstream = `http://${host}:${port}`;
  const token = tailscale.enabled ? randomBytes(32).toString('hex') : undefined;

  // adapter-node reads these once, during module initialization.
  delete process.env.ORIGIN;
  delete process.env.HOST_HEADER;
  delete process.env.PORT_HEADER;
  delete process.env.ADDRESS_HEADER;
  delete process.env.LIVMO_PROXY_TOKEN;
  Object.assign(process.env, {
    HOST: host, PORT: String(port), LABEL_DB_PATH: dbPath, LIVMO_BUILD_DIR: build,
    PROTOCOL_HEADER: 'x-forwarded-proto'
  });
  if (token) process.env.LIVMO_PROXY_TOKEN = token;
  const { handler }: { handler: RequestListener } =
    await import(pathToFileURL(join(build, 'handler.js')).href);
  const server = createServer((req, res) => {
    const origin = requestOrigin(req.headers, port, token, tailscale.hostname);
    if (!origin) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    delete req.headers['x-livmo-proxy-token'];
    delete req.headers['x-forwarded-host'];
    req.headers.host = origin.host;
    req.headers['x-forwarded-proto'] = origin.protocol.slice(0, -1);
    Object.defineProperty(req, Symbol.for('livmo.validated'), { value: true });
    handler(req, res);
  });
  server.listen(port, host);
  await once(server, 'listening');
  let child: Bun.Subprocess | undefined;
  const stop = Promise.withResolvers<void>();
  process.once('SIGINT', stop.resolve);
  process.once('SIGTERM', stop.resolve);
  try {
    if (token) {
      const state = join(dataDir, 'tailscale');
      mkdirSync(state, { recursive: true, mode: 0o700 });
      child = Bun.spawn([join(build, 'livmo-tailnet'), 'serve', '--hostname', tailscale.hostname,
        '--state-dir', state, '--upstream', upstream], {
        env: process.env, stdout: 'inherit', stderr: 'inherit'
      });
      child.exited.then(code => stop.reject(new Error(`livmo-tailnet exited (${code})`)));
    }
    console.log(`Livmo listening at ${upstream}`);
    await stop.promise;
  } finally {
    const closed = new Promise<void>(resolve => server.close(() => resolve()));
    const force = setTimeout(() => {
      server.closeAllConnections();
      if (child?.exitCode === null) child.kill('SIGKILL');
    }, 30_000);
    if (child?.exitCode === null) child.kill('SIGTERM');
    await Promise.all([closed, child?.exited]);
    clearTimeout(force);
    process.off('SIGINT', stop.resolve);
    process.off('SIGTERM', stop.resolve);
  }
}

if (import.meta.main) await serve();
