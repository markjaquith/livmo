#!/usr/bin/env bun
import { accessSync, constants, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { version } from '../package.json';
import { buildDir, loadConfig, resolveConfigPath } from './config';
import { printRequest } from './print';
import { describeTailnet, tailnetStatus, type TailnetStatus } from './tailscale';

const help = `Usage: livmo COMMAND [options]
  help, -h, --help             Show this help
  version, -v, --version       Show installed version
  serve                        Start Livmo in the foreground
  status                       Show server URL and printer status
  printers                     Show the connected printer and rolls
  doctor                       Check build, data, printer, server and enabled Tailscale
  tailscale status             Show node state and assigned HTTPS URL
  tailscale login              Show a private login link when available (keep output secret)
  open                         Open Livmo in the browser
  config [show|path|edit]      Show settings, locate file or open in $VISUAL/$EDITOR
  backup [FILE]                Snapshot SQLite (default: dataDir/backups/)
  print "CR1220"               Submit text (also: print text "CR1220")
  print label NAME_OR_ID       Print a saved label or template; repeat --set key=value for variables
  print template NAME_OR_ID    Alias for print label
                               or --values '{"key":"value"}'
Print options: --roll left|right (alias --slot, default left), --quantity 1–99 (default 1),
               --stock SKU (verify the assigned label size),
               --dry-run (render without printing or recording history)
Add --json for machine-readable output.`;

const configExample = `# Uncomment settings to override the defaults.
# [server]
# host = "127.0.0.1"
# port = 9595

# [tailscale]
# enabled = false
# hostname = "livmo"
`;

const [command = 'help', ...args] = process.argv.slice(2);
const json = args.includes('--json');
function show(data: unknown, text: string) {
  console.log(json ? JSON.stringify(data) : text);
}

async function request(url: string, body?: object) {
  let response;
  try {
    response = await fetch(url, {
      redirect: 'error',
      ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : { signal: AbortSignal.timeout(10000) })
    });
  } catch {
    throw new Error(`Cannot reach ${url}. ${body ? 'Check output before retrying.' : 'Is livmo serve running?'}`);
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || (body && result.ok !== true)) {
    const missing = result?.missing?.length ? ` Missing: ${result.missing.join(', ')}` : '';
    throw new Error(`${result?.error || result?.message || `Unexpected response from ${url} (HTTP ${response.status})`}${missing}`);
  }
  return result;
}

function launch(cmd: string[]) {
  const child = Bun.spawnSync(cmd, { stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' });
  if (child.exitCode !== 0) throw new Error(`${cmd[0]} failed (${child.exitCode}).`);
}

function accessible(path: string, mode: number) {
  try {
    accessSync(path, mode);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (['help', '-h', '--help'].includes(command) || args.includes('--help') || args.includes('-h')) {
    return show({ help }, help);
  }
  const job = command === 'print' ? printRequest(args) : undefined;
  const positionals = job ? [] : parseArgs({
    args, allowPositionals: true, options: { json: { type: 'boolean' } }
  }).positionals;
  if (positionals.length > (['config', 'backup', 'tailscale'].includes(command) ? 1 : 0)) {
    throw new Error('Unexpected arguments. See livmo help.');
  }
  const [arg] = positionals;
  if (['version', '-v', '--version'].includes(command)) return show({ version }, version);
  if (command === 'serve') return (await import('./serve')).serve();
  if (!['config', 'backup', 'open', 'print', 'status', 'printers', 'doctor', 'tailscale'].includes(command)) {
    throw new Error(`Unknown command: ${command}. See livmo help.`);
  }

  if (command === 'config' && (arg === 'edit' || arg === 'path')) {
    const configPath = resolveConfigPath();
    if (arg === 'edit') {
      mkdirSync(dirname(configPath), { recursive: true });
      if (!existsSync(configPath)) writeFileSync(configPath, configExample, { flag: 'wx', mode: 0o600 });
      const editor = process.env.VISUAL || process.env.EDITOR;
      launch(editor ? [...editor.trim().split(/\s+/), configPath] : ['open', '-t', configPath]);
    }
    return show({ configPath }, configPath);
  }
  const config = loadConfig();
  const { host, port, dataDir, dbPath, tailscale } = config;
  const url = `http://${host}:${port}`;
  if (command === 'config') {
    if (arg && arg !== 'show') throw new Error('Use config show, path or edit.');
    return show(config, JSON.stringify(config, null, 2));
  }
  if (command === 'tailscale') {
    if (arg !== 'status' && arg !== 'login') throw new Error('Use tailscale status or login.');
    if (!tailscale.enabled) {
      const message = 'Tailscale is disabled. Set enabled = true under [tailscale] and restart livmo serve.';
      if (arg === 'login') throw new Error(message);
      return show({ state: 'Disabled' }, message);
    }
    const status = tailnetStatus(dataDir, arg);
    return show(status, describeTailnet(status));
  }
  if (command === 'backup') {
    const path = (await import('./backup')).backup(dbPath, dataDir, arg);
    return show({ path }, path);
  }
  if (command === 'open') {
    launch(['open', url]);
    return show({ url }, url);
  }
  if (job) {
    const result = await request(url + job.path, job.body);
    const action = result.dryRun ? `Dry run: ${result.pdfPath}` : 'Submitted';
    return show(result, `${action} (${result.quantity} × ${result.slot})${result.historyWarning ? `\n${result.historyWarning}` : ''}`);
  }

  const printer = await request(`${url}/api/printer/status`).catch(error => {
    if (command !== 'doctor') throw error;
    return { ok: false, status: 'Unreachable', message: error.message };
  });
  if (command === 'doctor') {
    const build = buildDir();
    const checks: Record<string, boolean> = {
      [join(build, 'handler.js')]: accessible(join(build, 'handler.js'), constants.R_OK),
      [join(build, 'livmo-usb')]: accessible(join(build, 'livmo-usb'), constants.X_OK),
      'rsvg-convert': Boolean(Bun.which('rsvg-convert')),
      [dataDir]: accessible(dataDir, constants.W_OK),
      [dbPath]: accessible(dbPath, constants.R_OK | constants.W_OK),
      [url]: printer.status !== 'Unreachable',
      printer: printer.ok === true
    };
    let status: TailnetStatus | undefined;
    if (tailscale.enabled) {
      const helper = join(build, 'livmo-tailnet');
      checks[helper] = accessible(helper, constants.X_OK);
      try {
        status = tailnetStatus(dataDir, 'status');
      } catch {
        status = { state: 'Unavailable' };
      }
      checks.tailscale = status.state === 'Running';
    }
    const ok = Object.values(checks).every(Boolean);
    if (!ok) process.exitCode = 1;
    const lines = Object.entries(checks).map(([name, pass]) => `${pass ? 'OK' : 'FAIL'}  ${name}`);
    if (printer.message) lines.push(printer.message);
    if (status) lines.push(describeTailnet(status));
    return show({ ok, checks, printer, tailscale: status }, lines.join('\n'));
  }
  if (typeof printer.status !== 'string') throw new Error('Invalid printer status response.');
  const detail = printer.message && printer.message !== printer.status ? `\n${printer.message}` : '';
  const name = printer.model ?? printer.printer?.replaceAll('_', ' ') ?? 'Printer';
  const summary = `${name}: ${printer.status} (${printer.jobCount} jobs)${detail}`;
  if (command === 'printers') {
    // Older servers supported only the Twin and omitted slots.
    const slots = printer.slots ?? (printer.connected === false ? [] : ['Left', 'Right']);
    const rolls = slots.length === 1 ? 'Single roll' : slots.length ? `Slots: ${slots.join(', ')}` : 'Rolls: unavailable';
    const sizes = printer.rolls ? slots.map((s: string) => `\n${s}: ${printer.rolls[s]}`).join('') : '';
    return show({ printers: [{ ...printer, slots }] }, `${summary}\n${rolls}${sizes}`);
  }
  show({ url, printer }, `${url}\n${summary}`);
}

main().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(json ? JSON.stringify({ error: message }) : `livmo: ${message}`);
  process.exitCode = 1;
});
