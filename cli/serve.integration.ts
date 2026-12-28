// Run after `bun run build` with `bun test ./cli/serve.integration.ts`.
import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const mode of ['local', 'proxy', 'legacy', 'legacy-default-host']) {
  test(`${mode}: built SvelteKit handler, host checks and shutdown`, async () => {
    const root = mkdtempSync(join(tmpdir(), 'livmo-serve-'));
    const socket = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
    const port = socket.port;
    socket.stop();
    const url = `http://127.0.0.1:${port}`;
    const config = join(root, 'config.toml');
    writeFileSync(config, `[server]\nport=${port}\n[tailscale]\nenabled=${mode === 'proxy'}`);
    symlinkSync(join(import.meta.dir, '../build/handler.js'), join(root, 'handler.js'));
    writeFileSync(join(root, 'livmo-tailnet'), `#!${process.execPath}
      process.on('SIGTERM', () => { console.log('child stopped'); process.exit(0); });
      console.log(JSON.stringify([process.env.LIVMO_PROXY_TOKEN, ...process.argv.slice(2)]));
      setInterval(() => {}, 10000);
    `, { mode: 0o700 });
    const legacy = mode.startsWith('legacy');
    const proc = Bun.spawn([process.execPath, '--no-env-file', legacy ? 'build/index.js' : 'cli/serve.ts'], {
      cwd: join(import.meta.dir, '..'), stdout: 'pipe', stderr: 'inherit',
      env: {
        PATH: process.env.PATH, LIVMO_CONFIG: config, LIVMO_DATA_DIR: root, LIVMO_BUILD_DIR: root,
        LIVMO_USB_OFFLINE: '1', LABEL_DB_PATH: ':memory:',
        HOST: mode === 'legacy-default-host' ? undefined : legacy ? '127.0.0.1' : 'ignored',
        PORT: String(port), SHUTDOWN_TIMEOUT: '1'
      }
    });
    const reader = proc.stdout.getReader();
    let output = '';
    async function until(text: string) {
      while (!output.includes(text)) {
        const { done, value } = await reader.read();
        if (done) throw new Error(`Unexpected exit: ${output}`);
        output += new TextDecoder().decode(value);
      }
    }
    const timeout = setTimeout(() => proc.kill('SIGKILL'), 6000);
    try {
      await until(legacy ? 'Listening' : 'Livmo listening');
      if (legacy) expect(output).toContain(`127.0.0.1:${port}`);
      const health = (headers: Record<string, string>) => fetch(`${url}/api/health`, { headers, keepalive: false });
      expect(await (await health({ Origin: url })).json()).toEqual({ ok: true });
      expect((await health({ Host: 'attacker.invalid' })).status).toBe(403);
      expect((await health({ Origin: 'https://attacker.invalid' })).status).toBe(403);
      expect((await fetch(url, { keepalive: false })).status).toBe(200);
      if (!legacy) expect(existsSync(join(root, 'labels.sqlite'))).toBe(true);
      if (mode === 'proxy') {
        await until('--upstream');
        const [token, ...args] = JSON.parse(output.split('\n').find(line => line.startsWith('['))!);
        expect(args).toEqual(['serve', '--hostname', 'livmo', '--state-dir', join(root, 'tailscale'),
          '--upstream', url]);
        const headers = { 'X-Forwarded-Host': 'livmo.example.ts.net', 'X-Forwarded-Proto': 'https',
          Origin: 'https://livmo.example.ts.net' };
        expect((await health(headers)).status).toBe(403);
        expect((await health({ ...headers, 'X-Livmo-Proxy-Token': token })).status).toBe(200);
      }
    } finally {
      proc.kill('SIGTERM');
      const code = await proc.exited;
      clearTimeout(timeout);
      rmSync(root, { recursive: true, force: true });
      expect(code).toBe(0);
      if (mode === 'proxy') await until('child stopped');
    }
  }, 8000);
}
