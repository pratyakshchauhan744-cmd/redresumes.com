import type { IncomingMessage, ServerResponse } from 'node:http';

export const config = { maxDuration: 30 };

// Keep the refresh cookie on the frontend origin. Cross-site cookies from a
// separately hosted API are blocked by several browsers and privacy settings.
export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const configured = process.env.VITE_API_BASE_URL?.trim();
  if (!configured) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'Authentication service is not configured.' }));
    return;
  }
  const host = req.headers.host;
  if (req.headers.origin) {
    try {
      if (new URL(req.headers.origin).host !== host) throw new Error('Cross-origin auth request');
    } catch {
      res.writeHead(403).end();
      return;
    }
  }
  const path = new URL(req.url || '/', 'https://localhost').pathname;
  if (!path.startsWith('/api/auth/') || !['GET', 'POST'].includes(req.method || '')) {
    res.writeHead(405).end();
    return;
  }
  try {
    const base = new URL(/^https?:\/\//i.test(configured) ? configured : `https://${configured}`);
    if (base.host === host) throw new Error('Recursive auth proxy');
    const headers = new Headers({ 'Content-Type': 'application/json' });
    const cookie = req.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith('rr_refresh_token='));
    if (cookie) headers.set('Cookie', cookie);
    if (req.headers.authorization) headers.set('Authorization', req.headers.authorization);
    if (req.headers.origin) headers.set('Origin', req.headers.origin);
    if (req.headers['x-forwarded-for']) headers.set('X-Forwarded-For', String(req.headers['x-forwarded-for']));
    const response = await fetch(new URL(path, base), {
      method: req.method, headers,
      body: req.method === 'POST' ? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {})) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(25_000),
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) res.setHeader('Set-Cookie', cookies.map(value => value.replace(/;\s*SameSite=None/ig, '; SameSite=Lax')));
    res.setHeader('Content-Type', response.headers.get('Content-Type') || 'application/json');
    const retryAfter = response.headers.get('Retry-After');
    if (retryAfter) res.setHeader('Retry-After', retryAfter);
    res.writeHead(response.status);
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'Authentication service is temporarily unavailable. Please try again.' }));
  }
}
