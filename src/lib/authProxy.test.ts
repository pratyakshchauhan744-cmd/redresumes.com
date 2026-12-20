import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler from '../../api/auth/[...path]';

function outgoing() {
  const headers = new Map<string, unknown>();
  const res = {
    status: 0, body: '', headers,
    setHeader(name: string, value: unknown) { headers.set(name, value); return res; },
    writeHead(status: number) { res.status = status; return res; },
    end(body?: unknown) { res.body = String(body ?? ''); return res; },
  };
  return res;
}
const request = (path: string, origin = 'https://redresumes.com') => ({
  url: `/api/auth/${path}`, method: 'POST',
  headers: { host: 'redresumes.com', origin, cookie: 'other_cookie=private; rr_refresh_token=session-value', 'x-forwarded-for': '203.0.113.1' },
  body: { email: 'student@example.com', password: 'test-password' },
});

beforeEach(() => vi.stubEnv('VITE_API_BASE_URL', 'https://backend.example.com'));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('first-party authentication proxy', () => {
  it('forwards login and only the session cookie, and preserves persistent HttpOnly cookie attributes', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"accessToken":"access"}', { headers: {
      'Content-Type': 'application/json',
      'Set-Cookie': 'rr_refresh_token=new-session; Max-Age=34560000; Path=/api/auth; HttpOnly; Secure; SameSite=None',
    } }));
    const res = outgoing();
    await handler(request('login') as any, res as any);
    expect(res.status).toBe(200);
    expect(res.body).toBe('{"accessToken":"access"}');
    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://backend.example.com/api/auth/login');
    expect(new Headers(options?.headers).get('Cookie')).toBe('rr_refresh_token=session-value');
    expect(JSON.parse(String(options?.body)).email).toBe('student@example.com');
    expect(res.headers.get('Set-Cookie')).toEqual(['rr_refresh_token=new-session; Max-Age=34560000; Path=/api/auth; HttpOnly; Secure; SameSite=Lax']);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('passes logout revocation and cookie clearing through to the same backend session', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204, headers: {
      'Set-Cookie': 'rr_refresh_token=; Path=/api/auth; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=None',
    } }));
    const res = outgoing();
    await handler(request('logout') as any, res as any);
    expect(res.status).toBe(204);
    expect(String(res.headers.get('Set-Cookie'))).toContain('Expires=Thu, 01 Jan 1970');
  });

  it.each(['https://unrelated.example', 'null'])('rejects a foreign or opaque origin: %s', async origin => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const res = outgoing();
    await handler(request('refresh', origin) as any, res as any);
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves the browser session when the backend is unreachable', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const res = outgoing();
    await handler(request('refresh') as any, res as any);
    expect(res.status).toBe(502);
    expect(res.headers.has('Set-Cookie')).toBe(false);
  });
});
