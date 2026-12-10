import { describe, expect, it } from 'vitest';
import { checkIdClaims, checkMemberEmail, createSession, readCookie, readSession, safeNext, sign, unsign, SESSION_TTL_S } from './auth.ts';

const NOW = 1_800_000_000;
const expectOpts = { clientId: 'client-1', nonce: 'n-1', domain: 'kissflow.com', nowS: NOW };
const good = {
  iss: 'https://accounts.google.com', aud: 'client-1', exp: NOW + 600, nonce: 'n-1',
  email: 'Asha@Kissflow.com', email_verified: true, hd: 'kissflow.com', name: 'Asha',
};

describe('ID token claims', () => {
  it('accepts a verified account of the allowed Workspace domain', () => {
    expect(checkIdClaims(good, expectOpts)).toEqual({ ok: true, user: { email: 'asha@kissflow.com', name: 'Asha', picture: null } });
    const pic = 'https://lh3.googleusercontent.com/a/abc=s96-c';
    const withPic = checkIdClaims({ ...good, picture: pic }, expectOpts);
    expect(withPic.ok && withPic.user.picture).toBe(pic);
    for (const bad of ['http://lh3.googleusercontent.com/a', 'https://evil.example/a.png', 'https://googleusercontent.com.evil.io/a', 'javascript:alert(1)', 42]) {
      const r = checkIdClaims({ ...good, picture: bad }, expectOpts);
      expect(r.ok && r.user.picture).toBe(null);
    }
  });
  it('rejects other domains, including look-alikes and consumer accounts', () => {
    const reason = (c: object) => { const r = checkIdClaims({ ...good, ...c }, expectOpts); return r.ok ? 'ok' : r.reason; };
    expect(reason({ hd: 'gmail.com', email: 'a@gmail.com' })).toBe('domain');
    expect(reason({ hd: undefined, email: 'a@gmail.com' })).toBe('domain');
    expect(reason({ hd: undefined })).toBe('domain'); // kissflow.com address on a non-Workspace account
    expect(reason({ hd: 'evilkissflow.com', email: 'a@evilkissflow.com' })).toBe('domain');
    expect(reason({ hd: 'kissflow.com', email: 'a@kissflow.com.evil.io' })).toBe('domain');
    expect(reason({ email_verified: false })).toBe('unverified');
  });
  it('rejects tokens meant for someone else, replayed, expired or from another issuer', () => {
    const ok = (c: object) => checkIdClaims({ ...good, ...c }, expectOpts).ok;
    expect(ok({ aud: 'other-client' })).toBe(false);
    expect(ok({ nonce: 'n-2' })).toBe(false);
    expect(ok({ exp: NOW - 1 })).toBe(false);
    expect(ok({ iss: 'https://evil.example' })).toBe(false);
  });
});

describe('sessions', () => {
  it('round-trips and expires', async () => {
    const t = await createSession('secret', { email: 'a@kissflow.com', name: 'A', picture: null }, NOW);
    expect(await readSession('secret', t, NOW + 10)).toEqual({ email: 'a@kissflow.com', name: 'A', picture: null });
    // A cookie from before photos were stored is refused, so its owner signs in again and gains one.
    expect(await readSession('secret', await sign('secret', { email: 'a@kissflow.com', name: 'A', exp: NOW + 999 }), NOW)).toBeNull();
    expect(await readSession('secret', t, NOW + SESSION_TTL_S)).toBeNull();
  });
  it('rejects forged, tampered and malformed tokens', async () => {
    const t = await createSession('secret', { email: 'a@kissflow.com', name: 'A', picture: null }, NOW);
    expect(await readSession('other-secret', t, NOW)).toBeNull();
    const [, sig] = t.split('.');
    const forged = `${btoa(JSON.stringify({ email: 'ceo@kissflow.com', name: 'x', exp: NOW + 999, v: 2 })).replace(/=+$/, '')}.${sig}`;
    expect(await readSession('secret', forged, NOW)).toBeNull();
    for (const bad of [undefined, '', 'abc', 'a.b.c', '.', `${t}.x`]) expect(await readSession('secret', bad, NOW)).toBeNull();
    expect(await unsign('secret', await sign('secret', { a: 1 }))).toEqual({ a: 1 });
  });
});

describe('helpers', () => {
  it('reads one cookie among several', () => {
    expect(readCookie('a=1; __Host-pm_session=x.y; b=2', '__Host-pm_session')).toBe('x.y');
    expect(readCookie(undefined, 'a')).toBeUndefined();
  });
  it('only allows same-site destinations after login', () => {
    expect(safeNext('/p/abc?view=board')).toBe('/p/abc?view=board');
    for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', '', null, undefined]) expect(safeNext(bad)).toBe('/');
  });
});

describe('teammate addresses', () => {
  it('normalises and keeps to the allowed domain', () => {
    expect(checkMemberEmail('  Ravi.K@Kissflow.com ', 'kissflow.com')).toEqual({ ok: true, email: 'ravi.k@kissflow.com' });
    for (const bad of ['ravi', 'ravi@gmail.com', 'ravi@kissflow.com.evil.io', 'a b@kissflow.com', '', null, 42]) {
      expect(checkMemberEmail(bad, 'kissflow.com').ok).toBe(false);
    }
  });
});
