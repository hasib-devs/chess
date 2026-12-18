// test/task-02-auth-helpers.test.ts
import { describe, it, expect, vi } from 'vitest';

describe('Task 2: JWT & Session Helpers', () => {
  const secret = 'dGVzdC1zZWNyZXQtYmFzZTY0LWVuY29kZWQtMzItYnl0ZXMtbG9uZyE='; // 32 bytes base64

  beforeEach(() => {
    vi.stubEnv('AUTH_SECRET', secret);
  });

  it('signs and verifies session payload', async () => {
    // Import auth helpers
    const module = await import('../app/lib/auth');
    const { signSession, verifySession } = module;
    
    const payload = { sub: '1', email: 'test@google.com', name: 'Test User', avatar: 'http://avatar' };
    const token = await signSession(payload, secret);
    const verified = await verifySession(token, secret);
    expect(verified).toMatchObject(payload);
  });

  it('creates token with default 30-day expiry', async () => {
    const module = await import('../app/lib/auth');
    const { signSession, verifySession } = module;
    const payload = { sub: '1', email: 'test@google.com', name: 'Test User', avatar: 'http://avatar' };
    const token = await signSession(payload, secret);
    const verified = await verifySession(token, secret);
    // Default exp should be now + 30 days
    expect(verified.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(verified.exp).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60 + 1);
  });

  it('rejects tampered token', async () => {
    const module = await import('../app/lib/auth');
    const { signSession, verifySession } = module;
    const payload = { sub: '1', email: 'test@google.com', name: 'Test User', avatar: 'http://avatar' };
    const token = await signSession(payload, secret);
    // Tamper with the signature part of the token
    const parts = token.split('.');
    const tampered = parts[0] + '.' + parts[1] + '.xxxxxx';
    await expect(verifySession(tampered, secret)).rejects.toThrow();
  });

  it('creates and clears session cookie headers', async () => {
    const module = await import('../app/lib/auth');
    const { setSessionCookie, clearSessionCookie } = module;
    const headers = new Headers();
    await setSessionCookie(headers, { sub: '1', email: 'test@google.com', name: 'Test User', avatar: 'http://avatar' }, secret);
    expect(headers.get('Set-Cookie')).toContain('session=');
    expect(headers.get('Set-Cookie')).toContain('HttpOnly');
    expect(headers.get('Set-Cookie')).toContain('Secure');
    expect(headers.get('Set-Cookie')).toContain('SameSite=Lax');

    const headers2 = new Headers();
    clearSessionCookie(headers2);
    expect(headers2.get('Set-Cookie')).toContain('session=;');
    expect(headers2.get('Set-Cookie')).toContain('Max-Age=0');
  });

  it('extracts session from cookie header', async () => {
    const module = await import('../app/lib/auth');
    const { getSessionFromCookie } = module;
    const cookie = 'session=abc123; other=value';
    expect(getSessionFromCookie(cookie)).toBe('abc123');
    expect(getSessionFromCookie('other=value')).toBeNull();
    expect(getSessionFromCookie(null)).toBeNull();
  });
});