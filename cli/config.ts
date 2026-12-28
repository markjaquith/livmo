import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

type Table = Record<string, unknown>;

function table(value: unknown, name: string): Table {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof Date) {
    throw new Error(`${name} must be a TOML table`);
  }
  return value as Table;
}

function readConfig(path: string) {
  try {
    return Bun.TOML.parse(readFileSync(path, 'utf8')) as Table;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !process.env.LIVMO_CONFIG) return {};
    throw new Error(`Cannot read ${path}: ${error}`, { cause: error });
  }
}

export function buildDir() {
  return resolve(process.env.LIVMO_BUILD_DIR || join(import.meta.dir, '../build'));
}

export function resolveConfigPath() {
  return resolve(process.env.LIVMO_CONFIG ||
    join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'livmo/config.toml'));
}

export function loadConfig() {
  const configPath = resolveConfigPath();
  const config = readConfig(configPath);
  const server = table(config.server, 'server');
  const tailscale = table(config.tailscale, 'tailscale');
  const host = server.host ?? '127.0.0.1';
  const port = server.port ?? 9595;
  const enabled = tailscale.enabled ?? false;
  const hostname = tailscale.hostname ?? 'livmo';
  const data = process.env.LIVMO_DATA_DIR || config.dataDir ||
    join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'livmo');

  if (host !== '127.0.0.1') throw new Error('server.host must be 127.0.0.1');
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('server.port must be an integer from 1 to 65535');
  }
  if (typeof enabled !== 'boolean') throw new Error('tailscale.enabled must be a boolean');
  if (typeof hostname !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname)) {
    throw new Error('tailscale.hostname must be a lowercase DNS label');
  }
  if (typeof data !== 'string' || !data.trim()) throw new Error('dataDir must be a directory path');
  const dataDir = process.env.LIVMO_DATA_DIR ? resolve(data) : resolve(dirname(configPath), data);
  return { host, port, dataDir, dbPath: join(dataDir, 'labels.sqlite'), configPath,
    tailscale: { enabled, hostname } };
}
