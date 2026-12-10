import { create } from 'zustand';
import {
  addChild, moveNode, newId, removeNode, subtreeIds, updateNode, validateDoc, type ProjectDoc,
} from '../../shared/model.ts';
import { applyFilter, inherit, isFiltering, NO_FILTER, type Filter } from '../../shared/filter.ts';
import { localDate } from './dates.ts';
import { api, ApiError, useAuth, type Role, type Stored, type Team } from './api.ts';
import { navigate, projectUrl, useRoute } from './router.ts';
import { toast } from './ui.ts';

/**
 * saved    – the server has exactly what is on screen
 * pending  – edits are waiting to be sent
 * saving   – a save is in flight
 * offline  – the server cannot be reached; edits are kept in this browser and retried
 * conflict – the server holds a newer version than the one these edits started from
 * deleted  – the project no longer exists on the server
 * error    – the server refused the document
 */
export type SyncState = 'saved' | 'pending' | 'saving' | 'offline' | 'conflict' | 'deleted' | 'error';

// ------------------------------------------------------------ local cache

interface Cached {
  doc: ProjectDoc;
  baseVersion: number;
  dirty: boolean;
  owner?: string;
}
const cacheKey = (id: string) => `pm:doc:${id}`;

function readCache(id: string): Cached | null {
  try {
    const raw = JSON.parse(localStorage.getItem(cacheKey(id)) ?? 'null') as Cached | null;
    if (!raw || !Number.isInteger(raw.baseVersion)) return null;
    const checked = validateDoc(raw.doc);
    return checked.ok && checked.doc.id === id
      ? { doc: checked.doc, baseVersion: raw.baseVersion, dirty: !!raw.dirty, owner: typeof raw.owner === 'string' ? raw.owner : undefined }
      : null;
  } catch {
    return null;
  }
}

function writeCache(id: string, c: Cached): boolean {
  try {
    localStorage.setItem(cacheKey(id), JSON.stringify(c));
    return true;
  } catch {
    return false;
  }
}

export const dropCache = (id: string) => localStorage.removeItem(cacheKey(id));

// ------------------------------------------------------------ sync engine

/** Owns saving one open project. Outlives the screen long enough to finish a save. */
class Sync {
  state: SyncState;
  message = '';
  conflict: Stored | null = null;
  dirty: boolean;
  private inFlight = false;
  private pushTimer: ReturnType<typeof setTimeout> | undefined;
  private cacheTimer: ReturnType<typeof setTimeout> | undefined;
  private retryMs = 2000;
  private id: string;
  owner = '';
  doc: ProjectDoc;
  baseVersion: number;
  listener: (() => void) | null;

  constructor(id: string, doc: ProjectDoc, baseVersion: number, dirty: boolean, listener: () => void) {
    this.id = id;
    this.doc = doc;
    this.baseVersion = baseVersion;
    this.dirty = dirty;
    this.listener = listener;
    this.state = dirty ? 'pending' : 'saved';
  }

  private set(state: SyncState, message = '') {
    this.state = state;
    this.message = message;
    this.listener?.();
  }

  private persist = () => {
    clearTimeout(this.cacheTimer);
    this.cacheTimer = undefined;
    const ok = writeCache(this.id, { doc: this.doc, baseVersion: this.baseVersion, dirty: this.dirty, owner: this.owner });
    if (!ok && this.dirty && this.state === 'offline') {
      this.set('offline', 'This browser is out of storage, so unsaved edits will be lost if you close the tab.');
    }
  };

  /** Writes any waiting edits to this browser now. Safe to call on page hide. */
  flushCache() {
    if (this.cacheTimer !== undefined) this.persist();
  }

  update(doc: ProjectDoc) {
    this.doc = doc;
    this.dirty = true;
    if (this.state === 'saved' || this.state === 'error') this.set('pending');
    clearTimeout(this.cacheTimer);
    this.cacheTimer = setTimeout(this.persist, 300);
    this.schedule(800);
  }

  private schedule(ms: number) {
    clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => void this.push(), ms);
  }

  /** Try again now, e.g. when the network or the access key comes back. */
  kick() {
    if (this.dirty) this.schedule(0);
  }

  markOffline() {
    this.set('offline');
  }

  async push(): Promise<void> {
    if (this.inFlight || !this.dirty || this.state === 'conflict' || this.state === 'deleted') return;
    this.inFlight = true;
    const sent = this.doc;
    this.set('saving');
    try {
      const r = await api.save(this.id, sent, this.baseVersion);
      this.baseVersion = r.version;
      this.retryMs = 2000;
      if (this.doc === sent) {
        this.dirty = false;
        this.set('saved');
      } else {
        this.set('pending');
        this.schedule(300);
      }
      this.persist();
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(0, 'Cannot reach the server');
      const theirs = err.status === 409 ? validateDoc(err.body.doc) : null;
      if (theirs?.ok && typeof err.body.version === 'number') {
        this.conflict = {
          doc: theirs.doc, version: err.body.version, updatedAt: Number(err.body.updatedAt) || 0,
          owner: this.owner, role: this.owner === useAuth.getState().user?.email ? 'owner' : 'member',
        };
        this.set('conflict');
      } else if (err.status === 404) {
        this.set('deleted');
      } else if (err.status === 400 || err.status === 403 || err.status === 413) {
        this.set('error', err.message);
      } else {
        this.set('offline');
        if (this.listener) {
          this.schedule(this.retryMs);
          this.retryMs = Math.min(this.retryMs * 2, 30_000);
        }
      }
      this.persist();
    } finally {
      this.inFlight = false;
    }
  }

  startConflict(server: Stored) {
    this.conflict = server;
    this.set('conflict');
  }

  keepMine() {
    if (!this.conflict) return;
    this.baseVersion = this.conflict.version;
    this.conflict = null;
    this.set('pending');
    void this.push();
  }

  takeTheirs(): ProjectDoc | null {
    if (!this.conflict) return null;
    this.adopt(this.conflict.doc, this.conflict.version);
    return this.doc;
  }

  /** Replace everything with a server copy. Only for when there are no local edits to lose. */
  adopt(doc: ProjectDoc, version: number) {
    this.doc = doc;
    this.baseVersion = version;
    this.dirty = false;
    this.conflict = null;
    this.set('saved');
    this.persist();
  }

  restore() {
    this.baseVersion = 0;
    this.dirty = true;
    this.set('pending');
    void this.push();
  }

  detach() {
    this.listener = null;
    clearTimeout(this.pushTimer);
    this.persist();
    void this.push();
  }
}

// ------------------------------------------------------------------ store

interface ProjectState {
  id: string | null;
  status: 'idle' | 'loading' | 'ready' | 'missing' | 'error';
  error: string;
  doc: ProjectDoc | null;
  past: ProjectDoc[];
  future: ProjectDoc[];
  selectedId: string | null;
  /** The node whose title is being typed. `isNew` nodes vanish if left empty. */
  editing: { id: string; isNew: boolean; from?: string | null } | null;
  sync: SyncState;
  syncMessage: string;
  /** Email of the project's owner, and what the signed-in person is on it. */
  owner: string;
  role: Role;
  /** Everyone with access. Null until loaded. */
  team: Team | null;
}

const blank: ProjectState = {
  id: null, status: 'idle', error: '', doc: null, past: [], future: [],
  selectedId: null, editing: null, sync: 'saved', syncMessage: '',
  owner: '', role: 'member', team: null,
};

export const useProject = create<ProjectState>(() => blank);
const get = useProject.getState;
const set = useProject.setState;

let sync: Sync | null = null;
let lastKey: string | null = null;
let lastAt = 0;
/** Bumped on every open and close so a slow load can tell it has been superseded. */
let openSeq = 0;

function start(id: string, doc: ProjectDoc, baseVersion: number, dirty: boolean, owner: string | undefined) {
  const s = new Sync(id, doc, baseVersion, dirty, () => {
    if (sync === s) set({ sync: s.state, syncMessage: s.message });
  });
  // A project created in this browser and not yet saved belongs to whoever is signed in.
  const me = useAuth.getState().user?.email ?? '';
  s.owner = owner ?? (baseVersion === 0 ? me : '');
  sync = s;
  set({
    status: 'ready', doc, past: [], future: [], selectedId: null, editing: null, sync: s.state, syncMessage: '',
    owner: s.owner, role: s.owner === me ? 'owner' : 'member', team: null,
  });
  void loadTeam();
  return s;
}

export async function loadTeam() {
  const id = get().id;
  if (!id) return;
  try {
    const team = await api.team(id);
    if (get().id === id) set({ team });
  } catch {
    /* the share dialog offers a retry */
  }
}

export async function addMember(email: string) {
  const id = get().id;
  if (!id) return;
  const team = await api.addMember(id, email);
  if (get().id === id) set({ team });
}

export async function removeMember(email: string) {
  const id = get().id;
  if (!id) return;
  const team = await api.removeMember(id, email);
  if (team && get().id === id) set({ team });
}

export function closeProject() {
  openSeq++;
  sync?.detach();
  sync = null;
  lastKey = null;
  set(blank);
}

export async function openProject(id: string) {
  closeProject();
  const seq = openSeq;
  set({ id, status: 'loading' });
  const cached = readCache(id);
  try {
    const server = await api.get(id);
    if (seq !== openSeq) return;
    if (cached?.dirty && cached.baseVersion === server.version) start(id, cached.doc, server.version, true, server.owner).kick();
    else if (cached?.dirty) start(id, cached.doc, cached.baseVersion, true, server.owner).startConflict(server);
    else start(id, server.doc, server.version, false, server.owner);
  } catch (e) {
    if (seq !== openSeq) return;
    const err = e instanceof ApiError ? e : new ApiError(0, 'Cannot reach the server');
    if (err.status === 404) {
      if (cached?.dirty && cached.baseVersion === 0) start(id, cached.doc, 0, true, undefined).kick();
      else {
        dropCache(id);
        set({ status: 'missing' });
      }
    } else if (cached && (err.status === 0 || err.status >= 500)) {
      const s = start(id, cached.doc, cached.baseVersion, cached.dirty, cached.owner);
      s.markOffline();
      s.kick();
    } else {
      set({ status: 'error', error: err.message });
    }
  }
}

/**
 * With nothing waiting to be sent, pick up whatever teammates (or another
 * device) have saved since. Runs on a timer, on return to the tab, and on reconnect.
 */
async function refresh() {
  const s = sync;
  const id = get().id;
  if (!s || !id || s.dirty || (s.state !== 'saved' && s.state !== 'offline') || s.baseVersion === 0) return;
  try {
    const server = await api.getIfNewer(id, s.baseVersion);
    if (sync !== s || s.dirty) return;
    if ('unchanged' in server) {
      if (s.state === 'offline') s.adopt(s.doc, s.baseVersion);
      return;
    }
    s.adopt(server.doc, server.version);
    // Undo history describes a document that no longer exists; replaying it would erase their work.
    set({ doc: server.doc, past: [], future: [] });
    fixSelection();
  } catch (e) {
    if (e instanceof ApiError && e.status === 404 && sync === s) set({ status: 'missing' });
  }
}
setInterval(() => {
  if (document.visibilityState === 'visible') void refresh();
}, 12_000);

function reconnect() {
  sync?.kick();
  void refresh();
}
window.addEventListener('online', reconnect);
window.addEventListener('pagehide', () => sync?.flushCache());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') sync?.flushCache();
  else reconnect();
});

export function resolveConflict(choice: 'mine' | 'theirs') {
  if (!sync) return;
  if (choice === 'mine') return sync.keepMine();
  const doc = sync.takeTheirs();
  if (doc) set({ doc, past: [], future: [], editing: null });
  fixSelection();
}

export const restoreDeleted = () => sync?.restore();
export const retrySave = () => sync?.kick();

// ---------------------------------------------------------------- editing

function fixSelection() {
  const { doc, selectedId, editing } = get();
  if (!doc) return;
  set({
    selectedId: selectedId && doc.nodes[selectedId] ? selectedId : null,
    editing: editing && doc.nodes[editing.id] ? editing : null,
  });
}

/**
 * Applies a change as one undo step. Changes sharing a `key` in quick
 * succession (typing in a field, dragging a slider) merge into one step.
 */
export function edit(fn: (doc: ProjectDoc, now: number) => ProjectDoc, key?: string): boolean {
  const s = get();
  if (!s.doc || !sync) return false;
  const next = fn(s.doc, Date.now());
  if (next === s.doc) return false;
  const t = performance.now();
  const merge = !!key && key === lastKey && s.past.length > 0 && (key.startsWith('new:') || t - lastAt < 1500);
  lastKey = key ?? null;
  lastAt = t;
  set({ doc: next, past: merge ? s.past : [...s.past.slice(-199), s.doc], future: [] });
  sync.update(next);
  return true;
}

export function undo() {
  const s = get();
  const prev = s.past.at(-1);
  if (!prev || !s.doc || !sync) return;
  lastKey = null;
  set({ doc: prev, past: s.past.slice(0, -1), future: [s.doc, ...s.future] });
  sync.update(prev);
  fixSelection();
}

export function redo() {
  const s = get();
  const next = s.future[0];
  if (!next || !s.doc || !sync) return;
  lastKey = null;
  set({ doc: next, past: [...s.past, s.doc], future: s.future.slice(1) });
  sync.update(next);
  fixSelection();
}

function currentFilter(): Filter {
  const route = useRoute.getState().route;
  return route.name === 'project' ? route.filter : NO_FILTER;
}

/** Changes the filter (kept in the URL) and lets go of a selection the new filter hides. */
export function setFilter(next: Filter) {
  const route = useRoute.getState().route;
  const { doc, selectedId } = get();
  if (route.name !== 'project') return;
  navigate(projectUrl(route.id, route.view, route.focus, next), true);
  if (doc && selectedId && isFiltering(next) && !applyFilter(doc, next, localDate()).doc?.nodes[selectedId]) {
    set({ selectedId: null, editing: null });
  }
}
export const clearFilter = () => setFilter(NO_FILTER);

export const select = (id: string | null) => {
  if (get().selectedId !== id) set({ selectedId: id });
};
export const startRename = (id: string) => set({ selectedId: id, editing: { id, isNew: false } });

function addNode(parentId: string, index?: number) {
  const id = newId();
  const filter = currentFilter();
  const add = (d: ProjectDoc, now: number) => {
    const next = addChild(d, parentId, '', now, index, id);
    if (next === d || !isFiltering(filter)) return next;
    // Make the new item match the filter where a field can do it, so it belongs
    // in the view it was created in: missing tags, and the person being filtered on.
    const mine = inherit(next).get(id)!;
    const lacking = filter.tags.filter((t) => !mine.tags.has(t.toLowerCase()));
    const tags = filter.tagMode === 'all' ? lacking : lacking.length === filter.tags.length ? lacking.slice(0, 1) : [];
    const person = filter.assignees.length && !filter.assignees.includes(mine.assignee) ? filter.assignees.find((a) => a !== '') : undefined;
    return updateNode(next, id, { ...(tags.length ? { tags } : {}), ...(person ? { assignee: person } : {}) });
  };
  if (!edit(add, `new:${id}`)) {
    toast('This project has reached its item limit.');
    return;
  }
  set({ selectedId: id, editing: { id, isNew: true, from: get().selectedId } });
}

export const addChildTo = (parentId: string) => addNode(parentId);

export function addSiblingOf(id: string) {
  const doc = get().doc;
  const n = doc?.nodes[id];
  if (!doc || !n) return;
  if (n.parentId === null) return addNode(id);
  addNode(n.parentId, doc.nodes[n.parentId]!.children.indexOf(id) + 1);
}

/** Finish typing a title. An untouched new node is discarded as if it never existed. */
export function commitTitle(title: string) {
  const s = get();
  const e = s.editing;
  if (!e || !s.doc) return;
  set({ editing: null });
  const clean = title.trim();
  if (e.isNew && !clean) return discardNew(e.id, e.from);
  edit((d) => updateNode(d, e.id, { title: clean }), e.isNew ? `new:${e.id}` : undefined);
}

export function cancelTitle() {
  const e = get().editing;
  if (!e) return;
  set({ editing: null });
  if (e.isNew) discardNew(e.id, e.from);
}

function discardNew(id: string, from?: string | null) {
  const s = get();
  const parentId = (from && from !== id && s.doc?.nodes[from] ? from : s.doc?.nodes[id]?.parentId) ?? null;
  const prev = s.past.at(-1);
  if (lastKey === `new:${id}` && prev && sync) {
    lastKey = null;
    set({ doc: prev, past: s.past.slice(0, -1), selectedId: parentId });
    sync.update(prev);
  } else {
    edit((d) => removeNode(d, id));
    set({ selectedId: parentId });
  }
}

export function removeNodeById(id: string) {
  const { doc } = get();
  const n = doc?.nodes[id];
  if (!doc || !n || n.parentId === null) return;
  const siblings = doc.nodes[n.parentId]!.children;
  const i = siblings.indexOf(id);
  const inside = subtreeIds(doc, id).length - 1;
  const route = useRoute.getState().route;
  if (route.name === 'project' && route.focus && subtreeIds(doc, id).includes(route.focus)) {
    navigate(projectUrl(route.id, route.view, n.parentId === doc.rootId ? null : n.parentId, route.filter), true);
  }
  edit((d) => removeNode(d, id));
  set({ selectedId: siblings[i + 1] ?? siblings[i - 1] ?? n.parentId, editing: null });
  const name = n.title.trim() || 'Untitled';
  toast(inside ? `Deleted “${name}” and ${inside} ${inside === 1 ? 'item' : 'items'} inside it` : `Deleted “${name}”`, {
    label: 'Undo',
    run: undo,
  });
}

/** Moves a node one place up or down among its siblings. */
export function nudge(id: string, delta: -1 | 1) {
  const doc = get().doc;
  const n = doc?.nodes[id];
  if (!doc || !n || n.parentId === null) return;
  const i = doc.nodes[n.parentId]!.children.indexOf(id);
  edit((d) => moveNode(d, id, n.parentId!, i + delta));
}

export function focusOn(id: string | null) {
  const route = useRoute.getState().route;
  const doc = get().doc;
  if (route.name !== 'project' || !doc) return;
  navigate(projectUrl(route.id, route.view, id && id !== doc.rootId && doc.nodes[id] ? id : null, route.filter));
}
