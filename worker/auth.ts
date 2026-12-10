/**
 * Google sign-in for one Google Workspace domain, and the session cookie
 * that follows it. Pure helpers here; the routes live in index.ts.
 */

export interface User {
  email: string;
  name: string;
  /** Google profile photo URL, when the account has one. */
  picture: string | null;
}

/** Bumped when the session's contents change, so older cookies sign in again and pick up the new fields. */
const SESSION_VERSION = 2;

/** Only Google-hosted photo URLs are kept; anything else is dropped rather than rendered. */
export function cleanPicture(url: unknown): string | null {
  return typeof url === 'string' && url.length < 600 && /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\//.test(url) ? url : null;
}

export const SESSION_TTL_S = 7 * 24 * 60 * 60;

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64url(data: ArrayBuffer | Uint8Array | string): string {
  const bytes = typeof data === 'string' ? enc.encode(data) : new Uint8Array(data);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(24)));

const hmacKey = (secret: string) =>
  crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

/** `payload.signature`, both base64url. The payload is readable; only the signature is secret-dependent. */
export async function sign(secret: string, value: unknown): Promise<string> {
  const payload = b64url(JSON.stringify(value));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(payload));
  return `${payload}.${b64url(sig)}`;
}

/** Returns the signed value, or null if the token is malformed or was not signed with `secret`. */
export async function unsign<T>(secret: string, token: string | undefined): Promise<T | null> {
  const [payload, sig, extra] = (token ?? '').split('.');
  if (!payload || !sig || extra !== undefined) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), unb64url(sig), enc.encode(payload));
    return ok ? (JSON.parse(dec.decode(unb64url(payload))) as T) : null;
  } catch {
    return null;
  }
}

interface SessionData extends User {
  exp: number;
  v: number;
}

export const createSession = (secret: string, user: User, nowS: number) =>
  sign(secret, { email: user.email, name: user.name, picture: user.picture, exp: nowS + SESSION_TTL_S, v: SESSION_VERSION } satisfies SessionData);

export async function readSession(secret: string, token: string | undefined, nowS: number): Promise<User | null> {
  const s = await unsign<SessionData>(secret, token);
  if (!s || s.v !== SESSION_VERSION || typeof s.email !== 'string' || typeof s.exp !== 'number' || s.exp <= nowS) return null;
  return { email: s.email, name: typeof s.name === 'string' ? s.name : s.email, picture: cleanPicture(s.picture) };
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export const cookie = (name: string, value: string, maxAgeS: number) =>
  `${name}=${value}; Path=/; Max-Age=${maxAgeS}; HttpOnly; Secure; SameSite=Lax`;

/** Only same-site paths are allowed as a post-login destination. */
export const safeNext = (next: string | undefined | null) =>
  next && /^\/(?![/\\])/.test(next) && next.length < 500 ? next : '/';

export type IdCheck = { ok: true; user: User } | { ok: false; reason: 'invalid' | 'domain' | 'unverified' };

/**
 * Checks the claims of a Google ID token. The caller must have received the
 * token straight from Google's token endpoint over TLS, which is what stands
 * in for verifying its signature (OpenID Connect Core §3.1.3.7).
 */
export function checkIdClaims(
  claims: Record<string, unknown>,
  expect: { clientId: string; nonce: string; domain: string; nowS: number },
): IdCheck {
  const iss = claims.iss;
  if (iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') return { ok: false, reason: 'invalid' };
  if (claims.aud !== expect.clientId) return { ok: false, reason: 'invalid' };
  if (typeof claims.exp !== 'number' || claims.exp <= expect.nowS) return { ok: false, reason: 'invalid' };
  if (typeof claims.nonce !== 'string' || claims.nonce !== expect.nonce) return { ok: false, reason: 'invalid' };
  const email = typeof claims.email === 'string' ? claims.email.toLowerCase() : '';
  const domain = expect.domain.toLowerCase();
  // `hd` is set by Google only for accounts managed by that Workspace domain.
  // Checking the address alone would also admit a consumer account that merely uses such an address.
  if (claims.hd !== domain || !email.endsWith(`@${domain}`)) return { ok: false, reason: 'domain' };
  if (claims.email_verified !== true) return { ok: false, reason: 'unverified' };
  return {
    ok: true,
    user: { email, name: typeof claims.name === 'string' && claims.name ? claims.name.slice(0, 120) : email, picture: cleanPicture(claims.picture) },
  };
}

export function decodeJwtPayload(jwt: unknown): Record<string, unknown> | null {
  if (typeof jwt !== 'string') return null;
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  try {
    const v = JSON.parse(dec.decode(unb64url(parts[1]!))) as unknown;
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export type EmailCheck = { ok: true; email: string } | { ok: false; error: string };

/** A teammate's address: well-formed and inside the allowed domain. */
export function checkMemberEmail(input: unknown, domain: string): EmailCheck {
  const email = typeof input === 'string' ? input.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[a-z0-9._%+-]+@[a-z0-9.-]+$/.test(email)) return { ok: false, error: 'Enter a full email address' };
  if (!email.endsWith(`@${domain.toLowerCase()}`)) return { ok: false, error: `Only ${domain} addresses can be added` };
  return { ok: true, email };
}
