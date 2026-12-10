import { Hono } from 'hono';
import { isValidId, LIMITS, summarize, validateDoc } from '../shared/model.ts';

type Bindings = Env & { AUTH_TOKEN?: string };
const app = new Hono<{ Bindings: Bindings }>().basePath('/api');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(da, db);
}

app.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  const expected = c.env.AUTH_TOKEN;
  if (!expected) {
    // No key configured: open on a developer's machine, closed everywhere else.
    if (LOCAL_HOSTS.has(new URL(c.req.url).hostname)) return next();
    return c.json({ error: 'This deployment has no access key yet. Set one with `wrangler secret put AUTH_TOKEN`.' }, 503);
  }
  const header = c.req.header('Authorization') ?? '';
  const given = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!given || !(await sameSecret(given, expected))) return c.json({ error: 'Access key required' }, 401);
  return next();
});

app.get('/session', (c) => c.json({ ok: true }));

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
    'SELECT id, name, summary, version, created_at, updated_at FROM projects ORDER BY updated_at DESC',
  ).all<Omit<Row, 'doc'>>();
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
  const row = await c.env.DB.prepare('SELECT doc, version, updated_at FROM projects WHERE id = ?').bind(id).first<Row>();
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

  const result =
    base === 0
      ? await c.env.DB.prepare(
          'INSERT INTO projects (id, name, doc, summary, version, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?) ON CONFLICT (id) DO NOTHING',
        ).bind(id, name, json, summary, now, now).run()
      : await c.env.DB.prepare(
          'UPDATE projects SET name = ?, doc = ?, summary = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?',
        ).bind(name, json, summary, now, id, base).run();

  if (result.meta.changes === 1) return c.json({ version: base + 1, updatedAt: now });

  const row = await c.env.DB.prepare('SELECT doc, version, updated_at FROM projects WHERE id = ?').bind(id).first<Row>();
  if (!row) return c.json({ error: 'This project was deleted' }, 404);
  return c.json({ error: 'A newer version of this project exists', ...current(row) }, 409);
});

app.delete('/projects/:id', async (c) => {
  const id = c.req.param('id');
  if (!isValidId(id)) return c.json({ error: 'Project not found' }, 404);
  await c.env.DB.prepare('DELETE FROM projects WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'Something went wrong on the server' }, 500);
});

export default app;
