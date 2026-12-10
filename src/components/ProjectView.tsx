import { useEffect, useMemo, useRef, useState } from 'react';
import { ShareDialog } from './ShareDialog.tsx';
import { applyFilter, facetCounts, isFiltering } from '../../shared/filter.ts';
import { isInSubtree, pathTo, percent } from '../../shared/model.ts';
import { useAuth } from '../lib/api.ts';
import { describeFilter, FilterBar } from './FilterBar.tsx';
import { formatDate, localDate } from '../lib/dates.ts';
import {
  clearFilter, closeProject, focusOn, openProject, redo, resolveConflict, restoreDeleted, retrySave, select, startRename, undo, useProject,
} from '../lib/project.ts';
import { navigate, projectUrl, VIEWS, type Route, type ViewName } from '../lib/router.ts';
import { toggleTheme, useUi } from '../lib/ui.ts';
import { derive, handleNodeKey, ViewContext, type ViewCtx } from '../lib/view.ts';
import { BoardView } from '../views/BoardView.tsx';
import { MapView } from '../views/MapView.tsx';
import { OutlineView } from '../views/OutlineView.tsx';
import { TimelineView } from '../views/TimelineView.tsx';
import { TrendsView } from '../views/TrendsView.tsx';
import { Avatar, displayTitle, Icon, Ring, StatusBar, StatusLegend } from './bits.tsx';
import { Inspector } from './Inspector.tsx';
import { Modal } from './Overlays.tsx';

const NONE = new Set<string>();
const VIEW_LABEL: Record<ViewName, string> = {
  map: 'Map', outline: 'Outline', board: 'Board', timeline: 'Timeline', trends: 'Trends',
};
const VIEW: Record<ViewName, () => React.ReactNode> = {
  map: MapView, outline: OutlineView, board: BoardView, timeline: TimelineView, trends: TrendsView,
};

function useToday() {
  const [today, setToday] = useState(() => localDate());
  useEffect(() => {
    const t = setInterval(() => setToday(localDate()), 60_000);
    return () => clearInterval(t);
  }, []);
  return today;
}

function goHome(e: React.MouseEvent) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  navigate('/');
}

function SyncStatus() {
  const sync = useProject((s) => s.sync);
  const message = useProject((s) => s.syncMessage);
  if (sync === 'saved') return <span className="sync"><Icon name="check" size={12} /> Saved</span>;
  if (sync === 'pending' || sync === 'saving') return <span className="sync">Saving…</span>;
  if (sync === 'offline') {
    return <span className="sync sync-warn" title={message || 'Changes are kept in this browser and sent when the connection returns.'}>Offline, changes kept here</span>;
  }
  if (sync === 'error') {
    return <span className="sync sync-bad" role="alert">Not saved. {message} <button type="button" className="link" onClick={retrySave}>Try again</button></span>;
  }
  return <span className="sync sync-bad">Not saved</span>;
}

export function ProjectView({ route }: { route: Extract<Route, { name: 'project' }> }) {
  const { status, error, doc, selectedId, editing, sync, past, future, owner, team } = useProject();
  const me = useAuth((s) => s.user?.email ?? '');
  const filter = route.filter;
  const filtering = isFiltering(filter);
  const [sharing, setSharing] = useState(false);
  const theme = useUi((s) => s.theme);
  const today = useToday();
  const nav = useRef<((key: string) => void) | null>(null);

  useEffect(() => {
    void openProject(route.id);
    return closeProject;
  }, [route.id]);

  const focusId = doc && route.focus && doc.nodes[route.focus] ? route.focus : doc?.rootId ?? '';
  // Under a filter the views draw a narrowed copy of the project. The item in hand is
  // kept in it even if it stops matching. If the focused branch has no matches at all,
  // the whole project is kept and the view says so.
  const inHand = editing?.id ?? selectedId;
  const result = useMemo(
    () => (doc && filtering ? applyFilter(doc, filter, today, inHand) : null),
    [doc, filtering, filter, today, inHand],
  );
  const narrowed = result?.doc && result.doc.nodes[focusId] ? result.doc : null;
  const noMatches = filtering && !narrowed;
  const counts = useMemo(() => (doc && focusId ? facetCounts(doc, focusId, filter, today) : null), [doc, focusId, filter, today]);
  const ctx = useMemo<ViewCtx | null>(() => {
    if (!doc) return null;
    const shown = narrowed ?? doc;
    const d = derive(shown, doc, today);
    const people = team ? [team.owner, ...team.members.map((m) => m.email)] : owner ? [owner] : [];
    return {
      doc: shown, rollups: d.rollups, today, focusId,
      selectedId: selectedId && shown.nodes[selectedId] ? selectedId : null,
      editing: editing && shown.nodes[editing.id] ? editing : null,
      branchOf: (id) => d.branch.get(id) ?? -1, people, tags: d.tags,
      filterKey: narrowed ? JSON.stringify(filter) : '',
      offFilter: (narrowed && result?.offFilter) || NONE,
      nav,
    };
  }, [doc, narrowed, result, filter, today, focusId, selectedId, editing, team, owner]);

  const name = doc ? displayTitle(doc.nodes[doc.rootId]!.title) : '';
  useEffect(() => {
    if (name) document.title = `${name} – Mindmap`;
  }, [name]);

  const live = useRef(ctx);
  live.current = ctx;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const c = live.current;
      if (!c || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      const t = e.target as HTMLElement;
      const typing = !!t.closest?.('input, textarea, select, [contenteditable="true"]');
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && !e.altKey && (k === 'z' || k === 'y')) {
        if (typing) return; // leave text fields their own undo
        e.preventDefault();
        return k === 'y' || e.shiftKey ? redo() : undo();
      }
      if (typing) return;
      if (e.key === '/' && !mod && !e.altKey) {
        e.preventDefault();
        document.getElementById('filter-q')?.focus();
        return;
      }
      // A focused control keeps the keys that operate it. Controls inside the view
      // (a node's mark, a fold toggle) give up everything else, so 1–4, arrows and
      // Delete still act on the selected item right after clicking one of them.
      const control = t.closest?.('button, a, summary');
      if (control && (!control.closest('.stage') || e.key === 'Enter' || e.key === ' ' || e.key === 'Tab')) return;
      if (!c.selectedId) {
        if (e.key.startsWith('Arrow') && !mod && !e.altKey) {
          e.preventDefault();
          select(c.focusId);
        }
        return;
      }
      if (handleNodeKey(e, c)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (status === 'missing' || status === 'error') {
    return (
      <main className="blank">
        <h1>{status === 'missing' ? 'This project does not exist' : 'This project could not be opened'}</h1>
        <p>{status === 'missing' ? 'It may have been deleted, you may no longer have access, or the link is incomplete.' : error}</p>
        <p>
          {status === 'error' && <button type="button" className="btn" onClick={() => void openProject(route.id)}>Try again</button>}
          <a className="btn" href="/" onClick={goHome}>All projects</a>
        </p>
      </main>
    );
  }
  if (!doc || !ctx) return <main className="blank"><p className="muted">Opening project…</p></main>;

  const r = ctx.rollups.get(focusId)!;
  const crumbs = pathTo(doc, focusId);
  const offInFocus = [...ctx.offFilter].filter((id) => isInSubtree(doc, focusId, id)).length;
  const matched = narrowed ? r.leaves - offInFocus : 0;
  const said = describeFilter(filter, me);
  const View = VIEW[route.view];
  const exportJson = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${name.replace(/[^\w-]+/g, '-').toLowerCase() || 'project'}.json` });
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <ViewContext.Provider value={ctx}>
      <div className="project-screen">
        <header className="topbar">
          <a href="/" className="btn btn-quiet" onClick={goHome}><Icon name="back" size={14} /> Projects</a>
          <nav className="crumbs" aria-label="Where you are">
            {crumbs.map((n, i) => (
              <span key={n.id}>
                {i > 0 && <Icon name="chevron" size={10} />}
                {i === crumbs.length - 1
                  ? <b aria-current="location">{displayTitle(n.title)}</b>
                  : <button type="button" className="link" onClick={() => focusOn(n.id)}>{displayTitle(n.title)}</button>}
              </span>
            ))}
          </nav>
          <SyncStatus />
          <button type="button" className="btn btn-quiet btn-icon" onClick={undo} disabled={!past.length} aria-label="Undo" title="Undo (⌘Z)"><Icon name="undo" /></button>
          <button type="button" className="btn btn-quiet btn-icon" onClick={redo} disabled={!future.length} aria-label="Redo" title="Redo (⇧⌘Z)"><Icon name="redo" /></button>
          <button type="button" className="btn btn-quiet share-button" onClick={() => setSharing(true)} title="See who has access, or add people">
            {team && team.members.length > 0 && (
              <span className="face-stack">
                {[team.owner, ...team.members.map((m) => m.email)].slice(0, 4).map((e) => <Avatar key={e} email={e} size={22} />)}
                {team.members.length + 1 > 4 && <span className="count">+{team.members.length - 3}</span>}
              </span>
            )}
            Share
          </button>
          <button type="button" className="btn btn-quiet" onClick={exportJson} title="Download this project as a file">Export</button>
          <button type="button" className="btn btn-quiet btn-icon" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Use light theme' : 'Use dark theme'}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
        </header>

        <section className="pulse" aria-label="Progress of what is in view">
          <Ring size={64} stroke={7} value={r.progress} status={r.status}><b>{percent(r)}%</b></Ring>
          <div className="pulse-main">
            <h1 onDoubleClick={() => startRename(focusId)} title={doc.nodes[focusId]!.title}>{displayTitle(doc.nodes[focusId]!.title)}</h1>
            <div className="pulse-bar"><StatusBar r={r} height={8} /></div>
            <p className="pulse-facts">
              <span><b>{r.counts.done} of {r.leaves}</b> {r.leaves === 1 ? 'task' : 'tasks'} done</span>
              <StatusLegend r={r} />
              {narrowed && <span className="filter-note" title={`Figures here cover only tasks ${said}`}>Filtered view</span>}
              {r.overdue > 0 && <span className="late">{r.overdue} overdue</span>}
              {r.spanEnd && !r.complete && <span className="muted">Last due date {formatDate(r.spanEnd, today)}</span>}
            </p>
          </div>
        </section>

        <div className="tabs-row">
          <nav className="tabs" aria-label="Views">
            {VIEWS.map((v) => (
              <button key={v} type="button" className={route.view === v ? 'is-on' : ''} aria-current={route.view === v ? 'page' : undefined}
                onClick={() => navigate(projectUrl(route.id, v, focusId === doc.rootId ? null : focusId, filter), true)}>
                {VIEW_LABEL[v]}
              </button>
            ))}
          </nav>
          {counts && (
            <FilterBar filter={filter} counts={counts} people={ctx.people} tags={ctx.tags} me={me} shown={matched} offFilter={offInFocus} />
          )}
        </div>

        <div className="workspace">
          <div className="stage">
            {noMatches ? (
              <div className="view-empty-wrap">
                <div className="view-empty">
                  <p>No tasks in “{displayTitle(doc.nodes[focusId]!.title)}” are {said}.</p>
                  <p><button type="button" className="btn" onClick={clearFilter}>Clear all filters</button></p>
                </div>
              </div>
            ) : <View />}
          </div>
          <Inspector />
        </div>
      </div>

      {sharing && <ShareDialog name={name} onClose={() => setSharing(false)} />}
      {sync === 'conflict' && (
        <Modal title="This project changed somewhere else">
          <p>A teammate, or you on another device, saved a newer version while you had unsaved edits here. Choose which one to keep. The other is discarded.</p>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => resolveConflict('theirs')}>Use the newer version</button>
            <button type="button" className="btn btn-primary" onClick={() => resolveConflict('mine')}>Keep my edits</button>
          </div>
        </Modal>
      )}
      {sync === 'deleted' && (
        <Modal title="This project was deleted">
          <p>It was deleted from another tab or device. Your copy is still here. Restore it to keep working, or leave it deleted.</p>
          <div className="modal-actions">
            <a className="btn" href="/" onClick={goHome}>Leave it deleted</a>
            <button type="button" className="btn btn-primary" onClick={restoreDeleted}>Restore project</button>
          </div>
        </Modal>
      )}
    </ViewContext.Provider>
  );
}
