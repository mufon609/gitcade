import { env } from 'node:process';
import type { Handle } from '@sveltejs/kit/hooks';

// Keep redirects and each Set-Cookie intact, including during the OAuth round trip.
export const handle: Handle = async ({ event, resolve }) => {
  const { request, url } = event;
  if (!url.pathname.startsWith('/api/') && url.pathname !== '/player.js') {
    // The local game host permits localhost as a frame ancestor and OAuth callback.
    const local = !env.ORIGIN || env.ORIGIN === 'http://localhost:3100';
    if (local && request.headers.get('host') === '127.0.0.1:3100' && request.headers.get('sec-fetch-dest') === 'document') {
      return Response.redirect('http://localhost:3100' + url.pathname + url.search, 307);
    }
    return resolve(event);
  }

  const origin = new URL(env.BACKEND_URL || 'http://localhost:3032').origin;
  const headers = new Headers(request.headers);
  for (const name of ['host', 'connection', 'transfer-encoding', 'content-length']) {
    headers.delete(name);
  }
  headers.set('accept-encoding', 'identity');
  headers.set('x-forwarded-host', url.host);
  headers.set('x-forwarded-proto', url.protocol.slice(0, -1));

  try {
    return await fetch(origin + url.pathname + url.search, {
      method: request.method,
      headers,
      body: request.body ? await request.arrayBuffer() : undefined,
      redirect: 'manual',
      signal: request.signal
    });
  } catch {
    return Response.json({ ok: false, error: 'The arcade is offline. Try again in a moment.' },
      { status: 502 });
  }
};
