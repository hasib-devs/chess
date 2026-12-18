// app/lib/auth.ts

const SESSION_COOKIE_NAME = 'session';
const SESSION_MAX_AGE = 30 * 24 * 60 * 60; // 30 days

// Base64 utilities using native atob/btoa
function base64ToArrayBuffer(base64: string): ArrayBuffer {
  // Clean the base64 string: remove whitespace, replace URL-safe chars, ensure proper padding
  const raw = base64.replace(/\s/g, '');
  let cleaned = raw.replace(/-/g, '+').replace(/_/g, '/');
  while (cleaned.length % 4) cleaned += '=';
  const binaryString = atob(cleaned);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
  return bytes.buffer;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64UrlEncode(str: string): string {
  return str.replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str: string): string {
  return str.replace(/-/g, '+').replace(/_/g, '/');
}

async function getKey(secret: string): Promise<CryptoKey> {
  const keyData = base64ToArrayBuffer(secret);
  return crypto.subtle.importKey('raw', keyData, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signSession(payload: { sub: string; email: string; name: string; avatar: string }, secret: string): Promise<string> {
  const key = await getKey(secret);
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = {
    sub: payload.sub,
    email: payload.email,
    name: payload.name,
    avatar: payload.avatar,
    iat: now,
    exp: now + SESSION_MAX_AGE,
  };
  const encoder = new TextEncoder();
  const header = { alg: 'HS256', typ: 'JWT' };
  const headerB64 = base64UrlEncode(btoa(JSON.stringify(header)));
  const payloadB64 = base64UrlEncode(btoa(JSON.stringify(fullPayload)));
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${headerB64}.${payloadB64}`));
  const signatureB64 = base64UrlEncode(btoa(String.fromCharCode(...new Uint8Array(signature))));
  return `${headerB64}.${payloadB64}.${signatureB64}`;
}

export async function verifySession(token: string, secret: string): Promise<{ sub: string; email: string; name: string; avatar: string; iat: number; exp: number }> {
  const key = await getKey(secret);
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid token format');
  const [headerB64, payloadB64, signatureB64] = parts;

  const encoder = new TextEncoder();
  const expectedSignature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${headerB64}.${payloadB64}`));
  const expectedSignatureB64 = base64UrlEncode(btoa(String.fromCharCode(...new Uint8Array(expectedSignature))));
  if (signatureB64 !== expectedSignatureB64) throw new Error('Invalid signature');

  const payloadJson = JSON.parse(atob(base64UrlDecode(payloadB64))) as { sub: string; email: string; name: string; avatar: string; iat: number; exp: number };
  if (payloadJson.exp < Math.floor(Date.now() / 1000)) throw new Error('Token expired');

  return payloadJson;
}

export async function setSessionCookie(headers: Headers, payload: { sub: string; email: string; name: string; avatar: string }, secret: string): Promise<void> {
  const token = await signSession(payload, secret);
  headers.append('Set-Cookie', `${SESSION_COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE}`);
}

export function clearSessionCookie(headers: Headers): void {
  headers.append('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
}

export function getSessionFromCookie(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  const cookies = cookieHeader.split(';').map(c => c.trim());
  const sessionCookie = cookies.find(c => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  return sessionCookie?.split('=')[1] || null;
}

/** Resolves the signed-in user id from the request's session cookie, or null. */
export async function getUserIdFromRequest(request: Request, secret: string): Promise<number | null> {
  const token = getSessionFromCookie(request.headers.get('Cookie'));
  if (!token) return null;
  try {
    const payload = await verifySession(token, secret);
    const id = Number(payload.sub);
    return Number.isInteger(id) ? id : null;
  } catch {
    return null; // expired or tampered token
  }
}