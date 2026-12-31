import { dev } from '$app/env';
import type { Handle } from '@sveltejs/kit/hooks';

const validateAndResolve: Handle = ({ event, resolve }) => {
  // The launcher checks every request (including static files) before adapter-node.
  const platform = event.platform as { req?: Record<symbol, boolean> } | undefined;
  if (platform?.req?.[Symbol.for('livmo.validated')]) return resolve(event);

  // Vite and installations that run adapter-node's build/index.js directly.
  const { headers } = event.request;
  const host = headers.get('host');
  const origin = headers.get('origin');
  const vite = dev || !platform?.req;
  const port = vite ? event.url.port : (process.env.PORT || '3000');
  const suffix = port && port !== '80' ? `:${port}` : '';
  const bind = vite ? '127.0.0.1' : (process.env.HOST || '127.0.0.1');
  const names = bind === '127.0.0.1' ? [bind, 'localhost'] : [bind];
  const configured = !vite && process.env.ORIGIN ? new URL(process.env.ORIGIN) : undefined;
  const expected = configured?.origin ?? `http://${host}`;
  if (!(names.some(name => host === name + suffix) || host === configured?.host) ||
      (origin !== null && origin !== expected)) {
    return new Response('Forbidden', { status: 403 });
  }
  return resolve(event);
};

export const handle: Handle = async (input) => {
  const response = await validateAndResolve(input);
  const { route, isDataRequest, url } = input.event;
  // Leave static assets alone, but cover unmatched API and page data requests.
  if (route.id !== null || isDataRequest || url.pathname.startsWith('/api/')) {
    response.headers.set('cache-control', 'private, no-store');
  }
  return response;
};
