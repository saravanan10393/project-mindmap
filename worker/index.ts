import { Hono } from 'hono';
import { isValidId, LIMITS, summarize, validateDoc } from '../shared/model.ts';
import {
  checkIdClaims, checkMemberEmail, cleanPicture, cookie, createSession, decodeJwtPayload, randomToken, readCookie, readSession, safeNext, sign, unsign,
  SESSION_TTL_S, type User,
} from './auth.ts';

type Bindings = Env & { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; SESSION_SECRET?: string };
const app = new Hono<{ Bindings: Bindings; Variables: { user: User } }>().basePath('/api');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const DEV_USER: User = { email: 'dev@localhost', name: 'Local developer', picture: null };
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

  const u = checked.user;
  await c.env.DB.prepare(
    'INSERT INTO users (email, name, picture, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (email) DO UPDATE SET name = excluded.name, picture = excluded.picture, updated_at = excluded.updated_at',
  ).bind(u.email, u.name, u.picture, Date.now()).run();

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
  owner: string;
  name: string;
  doc: string;
  summary: string;
  version: number;
  created_at: number;
  updated_at: number;
}

const MAX_MEMBERS = 50;
/** True for the owner and for anyone the project is shared with. `?1` is the signed-in email. */
const CAN_ACCESS = '(p.owner = ?1 OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.email = ?1))';
const role = (row: Pick<Row, 'owner'>, user: User) => (row.owner === user.email ? 'owner' : 'member');

app.get('/projects', async (c) => {
  const me = c.var.user;
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.owner, p.name, p.summary, p.version, p.created_at, p.updated_at,
            u.name AS owner_name, u.picture AS owner_picture,
            (SELECT COUNT(*) FROM project_members m WHERE m.project_id = p.id) AS members
       FROM projects p LEFT JOIN users u ON u.email = p.owner
      WHERE ${CAN_ACCESS} ORDER BY p.updated_at DESC`,
  ).bind(me.email).all<Omit<Row, 'doc'> & { members: number; owner_name: string | null; owner_picture: string | null }>();
  return c.json({
    projects: results.map((r) => ({
      id: r.id,
      name: r.name,
      summary: JSON.parse(r.summary),
      version: r.version,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      owner: r.owner,
      ownerProfile: { email: r.owner, name: r.owner_name, picture: cleanPicture(r.owner_picture) },
      role: role(r, me),
      members: r.members,
    })),
  });
});

type DocRow = Pick<Row, 'doc' | 'version' | 'updated_at' | 'owner'>;
/** Stored documents pass back through validation so older ones gain any fields added since. */
function storedDoc(json: string): unknown {
  const raw: unknown = JSON.parse(json);
  const checked = validateDoc(raw);
  return checked.ok ? checked.doc : raw;
}

const current = (r: DocRow, user: User) => ({
  doc: storedDoc(r.doc),
  version: r.version,
  updatedAt: r.updated_at,
  owner: r.owner,
  role: role(r, user),
});

const findProject = (db: D1Database, id: string, user: User) =>
  db.prepare(`SELECT p.doc, p.version, p.updated_at, p.owner FROM projects p WHERE p.id = ?2 AND ${CAN_ACCESS}`)
    .bind(user.email, id).first<DocRow>();

app.get('/projects/:id', async (c) => {
  const id = c.req.param('id');
  if (!isValidId(id)) return c.json({ error: 'Project not found' }, 404);
  const row = await findProject(c.env.DB, id, c.var.user);
  if (!row) return c.json({ error: 'Project not found' }, 404);
  // Lets an open project check cheaply whether a teammate has saved since.
  if (c.req.query('ifNewerThan') === String(row.version)) return c.json({ unchanged: true, version: row.version });
  return c.json(current(row, c.var.user));
});

/**
 * Saves a whole project. `baseVersion` is the version the client last saw
 * (0 to create). The write only lands if that is still the stored version,
 * so two people or devices can never silently overwrite each other.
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
  const me = c.var.user;

  const result =
    base === 0
      ? await c.env.DB.prepare(
          'INSERT INTO projects (id, owner, name, doc, summary, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT (id) DO NOTHING',
        ).bind(id, me.email, name, json, summary, now, now).run()
      : await c.env.DB.prepare(
          `UPDATE projects AS p SET name = ?2, doc = ?3, summary = ?4, version = version + 1, updated_at = ?5
            WHERE p.id = ?6 AND p.version = ?7 AND ${CAN_ACCESS}`,
        ).bind(me.email, name, json, summary, now, id, base).run();

  if (result.meta.changes === 1) return c.json({ version: base + 1, updatedAt: now });

  const row = await findProject(c.env.DB, id, me);
  if (row) return c.json({ error: 'A newer version of this project exists', ...current(row, me) }, 409);
  const exists = await c.env.DB.prepare('SELECT 1 FROM projects WHERE id = ?').bind(id).first();
  return exists
    ? c.json({ error: 'You no longer have access to this project' }, 403)
    : c.json({ error: 'This project was deleted' }, 404);
});

app.delete('/projects/:id', async (c) => {
  const id = c.req.param('id');
  if (!isValidId(id)) return c.json({ error: 'Project not found' }, 404);
  const row = await findProject(c.env.DB, id, c.var.user);
  if (!row) return c.json({ ok: true });
  if (row.owner !== c.var.user.email) return c.json({ error: 'Only the owner can delete this project' }, 403);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM project_members WHERE project_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM projects WHERE id = ? AND owner = ?').bind(id, c.var.user.email),
  ]);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- team

/** The team, with the name and photo of each person who has signed in at least once. */
const listMembers = async (db: D1Database, id: string, owner: string) => {
  const [members, ownerRow] = await Promise.all([
    db.prepare(
      `SELECT m.email, m.added_at, u.name, u.picture FROM project_members m
         LEFT JOIN users u ON u.email = m.email WHERE m.project_id = ? ORDER BY m.added_at`,
    ).bind(id).all<{ email: string; added_at: number; name: string | null; picture: string | null }>(),
    db.prepare('SELECT name, picture FROM users WHERE email = ?').bind(owner).first<{ name: string; picture: string | null }>(),
  ]);
  return {
    owner,
    ownerProfile: { email: owner, name: ownerRow?.name ?? null, picture: cleanPicture(ownerRow?.picture) },
    members: members.results.map((m) => ({ email: m.email, addedAt: m.added_at, name: m.name, picture: cleanPicture(m.picture) })),
  };
};

app.get('/projects/:id/members', async (c) => {
  const id = c.req.param('id');
  const row = isValidId(id) ? await findProject(c.env.DB, id, c.var.user) : null;
  if (!row) return c.json({ error: 'Project not found' }, 404);
  return c.json(await listMembers(c.env.DB, id, row.owner));
});

app.post('/projects/:id/members', async (c) => {
  const id = c.req.param('id');
  const row = isValidId(id) ? await findProject(c.env.DB, id, c.var.user) : null;
  if (!row) return c.json({ error: 'Project not found' }, 404);
  if (row.owner !== c.var.user.email) return c.json({ error: 'Only the owner can add people' }, 403);
  const body = (await c.req.json().catch(() => ({}))) as { email?: unknown };
  const checked = checkMemberEmail(body.email, c.env.ALLOWED_DOMAIN);
  if (!checked.ok) return c.json({ error: checked.error }, 400);
  if (checked.email === row.owner) return c.json({ error: 'You already own this project' }, 400);
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM project_members WHERE project_id = ?').bind(id).first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_MEMBERS) return c.json({ error: `A project can be shared with at most ${MAX_MEMBERS} people` }, 400);
  await c.env.DB.prepare('INSERT INTO project_members (project_id, email, added_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
    .bind(id, checked.email, Date.now()).run();
  return c.json(await listMembers(c.env.DB, id, row.owner));
});

/** The owner can remove anyone; a member can remove only themselves (leave). */
app.delete('/projects/:id/members/:email', async (c) => {
  const id = c.req.param('id');
  const email = c.req.param('email').toLowerCase();
  const me = c.var.user.email;
  const row = isValidId(id) ? await findProject(c.env.DB, id, c.var.user) : null;
  if (!row) return c.json({ error: 'Project not found' }, 404);
  if (row.owner !== me && email !== me) return c.json({ error: 'Only the owner can remove other people' }, 403);
  await c.env.DB.prepare('DELETE FROM project_members WHERE project_id = ? AND email = ?').bind(id, email).run();
  return c.json(email === me ? { ok: true } : await listMembers(c.env.DB, id, row.owner));
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'Something went wrong on the server' }, 500);
});

export default app;
