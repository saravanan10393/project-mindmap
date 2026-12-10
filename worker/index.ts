import { Hono } from 'hono';
import { isValidId, LIMITS, summarize, validateDoc } from '../shared/model.ts';
import {
  checkIdClaims, cookie, createSession, decodeJwtPayload, randomToken, readCookie, readSession, safeNext, sign, unsign,
  SESSION_TTL_S, type User,
} from './auth.ts';

type Bindings = Env & { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; SESSION_SECRET?: string };
const app = new Hono<{ Bindings: Bindings; Variables: { user: User } }>().basePath('/api');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const DEV_USER: User = { email: 'dev@localhost', name: 'Local developer' };
const SESSION_COOKIE = '__Host-pm_session';
const OAUTH_COOKIE = '__Host-pm_oauth';

interface Google { clientId: string; clientSecret: string; sessionSecret: string }
function google(env: Bindings): Google | null {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, SESSION_SECRET: sessionSecret } = env;
  return clientId && clientSecret && sessionSecret ? { clientId, clientSecret, sessionSecret } : null;
}
const isLocal = (url: string) => LOCAL_HOSTS.has(new URL(url).hostname);
const NOT_CONFIGURED = 'Sign-in is not set up for this deployment yet. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and SESSION_SECRET with `wrangler secret put`.';
const nowS = () => Math.floor(Date.now() / 1000);

app.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  // The session is a cookie, so refuse writes that did not come from our own pages.
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const origin = c.req.header('Origin');
    if (origin && origin !== new URL(c.req.url).origin) return c.json({ error: 'Cross-site request refused' }, 403);
  }
  return next();
});

// ------------------------------------------------------------- sign-in

app.get('/auth/login', async (c) => {
  const next = safeNext(c.req.query('next'));
  const g = google(c.env);
  if (!g) return isLocal(c.req.url) ? c.redirect(next) : c.json({ error: NOT_CONFIGURED }, 503);
  const state = randomToken();
  const nonce = randomToken();
  c.header('Set-Cookie', cookie(OAUTH_COOKIE, await sign(g.sessionSecret, { state, nonce, next }), 600));
  const q = new URLSearchParams({
    client_id: g.clientId,
    redirect_uri: `${new URL(c.req.url).origin}/api/auth/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    hd: c.env.ALLOWED_DOMAIN, // a hint for Google's account chooser; the real check is in the callback
    prompt: 'select_account',
  });
  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
});

app.get('/auth/callback', async (c) => {
  const g = google(c.env);
  if (!g) return c.json({ error: NOT_CONFIGURED }, 503);
  const fail = (reason: string) => {
    c.header('Set-Cookie', cookie(OAUTH_COOKIE, '', 0));
    return c.redirect(`/?auth_error=${reason}`);
  };
  const pending = await unsign<{ state: string; nonce: string; next: string }>(
    g.sessionSecret, readCookie(c.req.header('Cookie'), OAUTH_COOKIE));
  const code = c.req.query('code');
  if (c.req.query('error')) return fail('cancelled');
  if (!pending || !code || c.req.query('state') !== pending.state) return fail('invalid');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: g.clientId,
      client_secret: g.clientSecret,
      redirect_uri: `${new URL(c.req.url).origin}/api/auth/callback`,
      grant_type: 'authorization_code',
    }),
  });
  if (!res.ok) {
    console.error('Google token exchange failed', res.status, await res.text());
    return fail('invalid');
  }
  const claims = decodeJwtPayload(((await res.json()) as { id_token?: unknown }).id_token);
  const checked = claims
    ? checkIdClaims(claims, { clientId: g.clientId, nonce: pending.nonce, domain: c.env.ALLOWED_DOMAIN, nowS: nowS() })
    : ({ ok: false, reason: 'invalid' } as const);
  if (!checked.ok) return fail(checked.reason);

  c.header('Set-Cookie', cookie(OAUTH_COOKIE, '', 0));
  c.header('Set-Cookie', cookie(SESSION_COOKIE, await createSession(g.sessionSecret, checked.user, nowS()), SESSION_TTL_S), { append: true });
  return c.redirect(safeNext(pending.next));
});

app.post('/auth/logout', (c) => {
  c.header('Set-Cookie', cookie(SESSION_COOKIE, '', 0));
  return c.json({ ok: true });
});

// Everything below needs a signed-in person.
app.use('*', async (c, next) => {
  const g = google(c.env);
  if (!g) {
    // No sign-in configured: open on a developer's machine, closed everywhere else.
    if (!isLocal(c.req.url)) return c.json({ error: NOT_CONFIGURED }, 503);
    c.set('user', DEV_USER);
    return next();
  }
  const user = await readSession(g.sessionSecret, readCookie(c.req.header('Cookie'), SESSION_COOKIE), nowS());
  if (!user) return c.json({ error: 'Sign in to continue', domain: c.env.ALLOWED_DOMAIN }, 401);
  c.set('user', user);
  return next();
});

app.get('/session', (c) => c.json({ user: c.var.user, domain: c.env.ALLOWED_DOMAIN }));

interface Row {
  id: string;
  name: string;
  doc: string;
  summary: string;
  version: number;
  created_at: number;
  updated_at: number;
}

app.get('/projects', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, name, summary, version, created_at, updated_at FROM projects WHERE owner = ? ORDER BY updated_at DESC',
  ).bind(c.var.user.email).all<Omit<Row, 'doc'>>();
  return c.json({
    projects: results.map((r) => ({
      id: r.id,
      name: r.name,
      summary: JSON.parse(r.summary),
      version: r.version,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

const current = (r: Pick<Row, 'doc' | 'version' | 'updated_at'>) => ({
  doc: JSON.parse(r.doc),
  version: r.version,
  updatedAt: r.updated_at,
});

app.get('/projects/:id', async (c) => {
  const id = c.req.param('id');
  if (!isValidId(id)) return c.json({ error: 'Project not found' }, 404);
  const row = await c.env.DB.prepare('SELECT doc, version, updated_at FROM projects WHERE id = ? AND owner = ?')
    .bind(id, c.var.user.email).first<Row>();
  return row ? c.json(current(row)) : c.json({ error: 'Project not found' }, 404);
});

/**
 * Saves a whole project. `baseVersion` is the version the client last saw
 * (0 to create). The write only lands if that is still the stored version,
 * so two devices can never silently overwrite each other.
 */
app.put('/projects/:id', async (c) => {
  const id = c.req.param('id');
  if (!isValidId(id)) return c.json({ error: 'Invalid project id' }, 400);
  const text = await c.req.text();
  if (text.length > LIMITS.docBytes) return c.json({ error: 'This project is too large to save' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return c.json({ error: 'Request is not valid JSON' }, 400);
  }
  const { doc: rawDoc, baseVersion } = (body ?? {}) as { doc?: unknown; baseVersion?: unknown };
  if (!Number.isInteger(baseVersion) || (baseVersion as number) < 0) return c.json({ error: 'Missing baseVersion' }, 400);
  const checked = validateDoc(rawDoc);
  if (!checked.ok) return c.json({ error: checked.error }, 400);
  const doc = checked.doc;
  if (doc.id !== id) return c.json({ error: 'Document id does not match the URL' }, 400);

  const name = doc.nodes[doc.rootId]!.title.trim() || 'Untitled project';
  const json = JSON.stringify(doc);
  const summary = JSON.stringify(summarize(doc));
  const now = Date.now();
  const base = baseVersion as number;
  const owner = c.var.user.email;

  const result =
    base === 0
      ? await c.env.DB.prepare(
          'INSERT INTO projects (id, owner, name, doc, summary, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT (id) DO NOTHING',
        ).bind(id, owner, name, json, summary, now, now).run()
      : await c.env.DB.prepare(
          'UPDATE projects SET name = ?, doc = ?, summary = ?, version = version + 1, updated_at = ? WHERE id = ? AND owner = ? AND version = ?',
        ).bind(name, json, summary, now, id, owner, base).run();

  if (result.meta.changes === 1) return c.json({ version: base + 1, updatedAt: now });

  const row = await c.env.DB.prepare('SELECT doc, version, updated_at FROM projects WHERE id = ? AND owner = ?')
    .bind(id, owner).first<Row>();
  if (!row) return c.json({ error: 'This project was deleted' }, 404);
  return c.json({ error: 'A newer version of this project exists', ...current(row) }, 409);
});

app.delete('/projects/:id', async (c) => {
  const id = c.req.param('id');
  if (!isValidId(id)) return c.json({ error: 'Project not found' }, 404);
  await c.env.DB.prepare('DELETE FROM projects WHERE id = ? AND owner = ?').bind(id, c.var.user.email).run();
  return c.json({ ok: true });
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'Something went wrong on the server' }, 500);
});

export default app;
