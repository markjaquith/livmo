import { timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

export function requestOrigin(headers: IncomingHttpHeaders, port: number, token?: string, hostname = 'livmo') {
  const { host, origin, 'x-forwarded-host': forwarded, 'x-forwarded-proto': proto,
    'x-livmo-proxy-token': supplied } = headers;
  const suffix = port === 80 ? '' : `:${port}`;
  const local = host === `127.0.0.1${suffix}` || host === `localhost${suffix}`;
  let expected: string;
  if (forwarded !== undefined || proto !== undefined || supplied !== undefined) {
    if (!token || typeof supplied !== 'string' || Buffer.byteLength(supplied) !== token.length ||
        !timingSafeEqual(Buffer.from(supplied), Buffer.from(token))) return;
    // tsnet may assign a numeric suffix when the requested machine name is taken.
    if (proto !== 'https' || typeof forwarded !== 'string' ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2}ts\.net$/.test(forwarded) ||
        (!local && host !== forwarded)) return;
    const machine = forwarded.split('.')[0];
    if (machine !== hostname &&
        !(machine.startsWith(`${hostname}-`) && /^\d+$/.test(machine.slice(hostname.length + 1)))) return;
    expected = `https://${forwarded}`;
  } else {
    if (!local) return;
    expected = `http://${host}`;
  }
  if (origin !== undefined && origin !== expected) return;
  return new URL(expected);
}
