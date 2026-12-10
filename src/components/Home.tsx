import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createDoc, newId, percent, validateDoc, type ProjectDoc } from '../../shared/model.ts';
import { sampleDoc } from '../../shared/sample.ts';
import { api, signOut, useAuth, type ProjectListItem } from '../lib/api.ts';
import { formatDate, localDate, timeAgo } from '../lib/dates.ts';
import { personName } from '../lib/people.ts';
import { dropCache } from '../lib/project.ts';
import { navigate, projectUrl } from '../lib/router.ts';
import { confirmDialog, toast, toggleTheme, useUi } from '../lib/ui.ts';
import { Avatar, Icon, Ring, StatusBar } from './bits.tsx';

export function Home() {
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const theme = useUi((s) => s.theme);
  const user = useAuth((s) => s.user);
  const file = useRef<HTMLInputElement>(null);
  const today = localDate();

  const load = useCallback(() => {
    setError('');
    api.list().then(setProjects, (e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    document.title = 'Mindmap';
    load();
  }, [load]);

  const create = async (doc: ProjectDoc) => {
    setBusy(true);
    try {
      await api.save(doc.id, doc, 0);
      navigate(projectUrl(doc.id));
    } catch (e) {
      toast(`Could not create the project. ${(e as Error).message}`);
      setBusy(false);
    }
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
    if (name) void create(createDoc(newId(), name, Date.now()));
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const checked = validateDoc(JSON.parse(await f.text()));
      if (!checked.ok) return toast(`That file is not a Mindmap project. ${checked.error}.`);
      await create({ ...checked.doc, id: newId() });
    } catch {
      toast('That file could not be read as a Mindmap project.');
    } finally {
      if (file.current) file.current.value = '';
    }
  };

  const remove = async (p: ProjectListItem) => {
    const ok = await confirmDialog({
      title: `Delete “${p.name}”?`,
      body: `This removes the project and its ${p.summary.leaves} ${p.summary.leaves === 1 ? 'task' : 'tasks'} for good. Export it first if you might want it back.`,
      confirmLabel: 'Delete project',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.remove(p.id);
      dropCache(p.id);
      setProjects((list) => list?.filter((x) => x.id !== p.id) ?? null);
      toast(`Deleted “${p.name}”`);
    } catch (e) {
      toast(`Could not delete the project. ${(e as Error).message}`);
    }
  };

  return (
    <main className="home">
      <header className="home-top">
        <span className="wordmark">Mindmap</span>
        <span className="home-account">
          {user && <Avatar email={user.email} size={26} />}
          {user && <span className="muted" title={user.email}>{user.name}</span>}
          {user && <button type="button" className="btn btn-quiet" onClick={() => void signOut()}>Sign out</button>}
          <button type="button" className="btn btn-quiet btn-icon" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Use light theme' : 'Use dark theme'}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
        </span>
      </header>

      <section className="home-start">
        <h1>Plan it as a map. Watch it fill in.</h1>
        <p>Break a project into branches and tasks. Every branch shows how far along it is, worked out from the tasks inside it.</p>
        <form onSubmit={submit} className="home-new">
          <label htmlFor="new-name" className="sr-only">Project name</label>
          <input id="new-name" name="name" maxLength={200} placeholder="Name a new project" required autoComplete="off" />
          <button type="submit" className="btn btn-primary" disabled={busy}>Create project</button>
        </form>
        <p className="home-alt">
          <button type="button" className="link" disabled={busy} onClick={() => void create(sampleDoc(newId(), today, Date.now()))}>Open a sample project</button>
          <button type="button" className="link" disabled={busy} onClick={() => file.current?.click()}>Import from a file</button>
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => void importFile(e.target.files?.[0])} />
        </p>
      </section>

      <section aria-label="Your projects">
        {error && (
          <div className="notice" role="alert">
            <p>Your projects could not be loaded. {error}</p>
            <button type="button" className="btn" onClick={load}>Try again</button>
          </div>
        )}
        {!error && projects === null && <p className="muted">Loading projects…</p>}
        {projects?.length === 0 && <p className="muted">No projects yet. Create one above, or open the sample to see a half-finished project in every view.</p>}
        {projects && projects.length > 0 && (
          <ul className="project-list">
            {projects.map((p) => {
              const s = p.summary;
              const url = projectUrl(p.id);
              return (
                <li key={p.id}>
                  <a href={url} className="project" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate(url); }}>
                    <Ring size={64} stroke={7} value={s.progress} status={s.complete ? 'done' : s.progress > 0 ? 'doing' : 'todo'}>
                      <b>{percent(s)}%</b>
                    </Ring>
                    <span className="project-body">
                      <span className="project-name">{p.name}</span>
                      <span className="muted">
                        {s.counts.done} of {s.leaves} {s.leaves === 1 ? 'task' : 'tasks'} done
                        {s.counts.blocked > 0 && <span className="late">, {s.counts.blocked} blocked</span>}
                        {s.due && !s.complete && `, last due date ${formatDate(s.due, today)}`}
                      </span>
                      <StatusBar r={s} height={6} />
                      <span className="project-meta">
                        Edited {timeAgo(p.updatedAt)}
                        {p.role === 'member' ? `, shared by ${p.ownerProfile.name || personName(p.owner)}` : p.members > 0 ? `, shared with ${p.members} ${p.members === 1 ? 'person' : 'people'}` : ''}
                      </span>
                    </span>
                  </a>
                  {p.role === 'owner' && (
                    <button type="button" className="btn btn-quiet btn-icon project-delete" onClick={() => void remove(p)} aria-label={`Delete ${p.name}`}>
                      <Icon name="trash" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
