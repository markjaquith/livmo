import { join } from 'node:path';
import { buildDir } from './config';

export type TailnetStatus = { state: string; url?: string; authURL?: string };

export function tailnetStatus(dataDir: string, action: 'status' | 'login'): TailnetStatus {
  const helper = join(buildDir(), 'livmo-tailnet');
  let result;
  try {
    result = Bun.spawnSync([helper, action, '--state-dir', join(dataDir, 'tailscale')], {
      stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: 8000
    });
  } catch {
    throw new Error(`Cannot run ${helper}. Check that it is installed and executable.`);
  }
  if (result.exitCode !== 0) {
    throw new Error('Cannot query livmo-tailnet. Check the helper installation and restart livmo serve.');
  }
  // Never forward raw helper output, including JSON parser diagnostics.
  const invalid = new Error('Invalid response from livmo-tailnet.');
  let reply;
  try {
    reply = JSON.parse(result.stdout.toString());
  } catch {
    throw invalid;
  }
  const state = reply?.state;
  if (typeof state !== 'string' || !/^[A-Za-z]+$/.test(state)) throw invalid;
  if (state === 'Running') {
    if (typeof reply.url !== 'string' || !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(reply.url)) {
      throw invalid;
    }
    return { state, url: reply.url };
  }
  if (action === 'login' && (state === 'NeedsLogin' || state === 'NoState') && reply.authURL) {
    if (typeof reply.authURL !== 'string' || !/^https:\/\/login\.tailscale\.com\/\S+$/.test(reply.authURL)) {
      throw invalid;
    }
    return { state, authURL: reply.authURL };
  }
  return { state };
}

export function describeTailnet({ state, url, authURL }: TailnetStatus) {
  if (authURL) return `Tailscale: ${state} — Open this private link: ${authURL}`;
  const hints: Record<string, string> = {
    Running: url ?? '',
    NeedsLogin: 'Run livmo tailscale login (retry if the link is pending).',
    NoState: 'Retry livmo tailscale login while the node starts.',
    NeedsMachineAuth: 'Ask your tailnet administrator to approve this device.',
    NeedsOwner: 'Enroll with an untagged user identity.',
    NeedsMagicDNS: 'Enable MagicDNS in your tailnet.',
    NeedsHTTPS: 'Enable HTTPS certificates in your tailnet.',
    Unavailable: 'Check livmo serve and retry.'
  };
  return `Tailscale: ${state} — ${Object.hasOwn(hints, state) ? hints[state] : 'Retry livmo tailscale status.'}`;
}
