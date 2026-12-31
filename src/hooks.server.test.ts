import { expect, mock, test } from 'bun:test';
import type { RequestEvent } from '@sveltejs/kit';

mock.module('$app/env', () => ({ dev: true }));
const { handle } = await import('./hooks.server');

async function request(path: string, id: string | null, validated: boolean, status = 200) {
  const url = new URL(path, 'http://localhost:9595');
  const event = {
    url, route: { id }, isDataRequest: path.endsWith('/__data.json'),
    request: new Request(url, { headers: { host: validated ? 'proxy.invalid' : url.host } }),
    platform: validated ? { req: { [Symbol.for('livmo.validated')]: true } } : undefined
  } as unknown as RequestEvent;
  return handle({
    event,
    resolve: async () => new Response('original', {
      status, headers: { 'cache-control': 'public, max-age=3600', 'x-test': 'kept' }
    })
  });
}

for (const validated of [true, false]) {
  test(`dynamic responses prevent storage (launcher validated: ${validated})`, async () => {
    for (const path of ['/', '/new', '/label/1', '/template/1', '/api/labels', '/api/templates', '/api/history']) {
      const response = await request(path, path, validated);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('x-test')).toBe('kept');
      expect(await response.text()).toBe('original');
    }
    for (const path of ['/label/1/__data.json', '/api/missing']) {
      const response = await request(path, null, validated, 404);
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
    }
    for (const path of ['/favicon.svg', '/_app/immutable/app.js']) {
      const response = await request(path, null, validated);
      expect(response.headers.get('cache-control')).toBe('public, max-age=3600');
    }
  });
}
