/**
 * The project document and every rule about it.
 *
 * A project is one tree. Leaves are tasks: they carry a status and a progress
 * percentage. Branches carry nothing of their own; everything shown for a
 * branch is derived from the leaves beneath it by `computeRollups`. That is
 * the single source of every number in the app, on the client and the server.
 *
 * Progress of any node = completed effort / total effort of the leaf tasks
 * under it, where a leaf's completed effort is effort × progress%.
 */

export const STATUSES = ['todo', 'doing', 'blocked', 'done'] as const;
export type Status = (typeof STATUSES)[number];

export interface TaskNode {
  id: string;
  parentId: string | null;
  children: string[];
  title: string;
  notes: string;
  /** Meaningful on leaves only. Branches always hold 'todo' / 0 / null. */
  status: Status;
  /** Whole percent, 0–100. 100 exactly when status is 'done'. */
  progress: number;
  completedAt: number | null;
  /** Relative size of a leaf task. Branch effort is the sum of its leaves. */
  effort: number;
  /** Local calendar dates, YYYY-MM-DD. */
  start: string | null;
  due: string | null;
  collapsed: boolean;
  createdAt: number;
  /** Email of the team member responsible, or null. */
  assignee: string | null;
  /** Free-form labels. A tag on a branch applies to everything inside it. */
  tags: string[];
}

export interface ProjectDoc {
  schema: 1;
  id: string;
  rootId: string;
  nodes: Record<string, TaskNode>;
}

export const LIMITS = {
  title: 200,
  notes: 10_000,
  nodes: 5_000,
  effort: 10_000,
  docBytes: 1_500_000,
  tagsPerItem: 10,
  tagLength: 30,
} as const;

// ---------------------------------------------------------------- helpers

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  let out = '';
  for (const b of bytes) out += b.toString(36).padStart(2, '0');
  return out.slice(0, 14);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isValidDate(s: unknown): s is string {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
export const isValidId = (s: unknown): s is string => typeof s === 'string' && ID_RE.test(s);

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+$/;
export const isValidEmail = (s: unknown): s is string => typeof s === 'string' && s.length <= 254 && EMAIL_RE.test(s);

/** One tag as stored: single-spaced, no commas or control characters, bounded length. */
export function cleanTag(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f,]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LIMITS.tagLength).trim();
}

/** Tags compare without regard to case; the first spelling wins. */
export function cleanTags(tags: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const t = typeof raw === 'string' ? cleanTag(raw) : '';
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
    if (out.length === LIMITS.tagsPerItem) break;
  }
  return out;
}

export function cleanTitle(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, LIMITS.title);
}

export function cleanEffort(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(LIMITS.effort, Math.max(0.01, Math.round(n * 100) / 100));
}

function makeNode(id: string, parentId: string | null, title: string, now: number): TaskNode {
  return {
    id,
    parentId,
    children: [],
    title: cleanTitle(title),
    notes: '',
    status: 'todo',
    progress: 0,
    completedAt: null,
    effort: 1,
    start: null,
    due: null,
    collapsed: false,
    createdAt: now,
    assignee: null,
    tags: [],
  };
}

function patchNodes(doc: ProjectDoc, patch: Record<string, TaskNode>): ProjectDoc {
  return { ...doc, nodes: { ...doc.nodes, ...patch } };
}

const asBranch = (n: TaskNode): TaskNode =>
  n.status === 'todo' && n.progress === 0 && n.completedAt === null
    ? n
    : { ...n, status: 'todo', progress: 0, completedAt: null };

export const isLeaf = (n: TaskNode) => n.children.length === 0;

/** Ids of `id` and everything beneath it, parents before children. */
export function subtreeIds(doc: ProjectDoc, id: string): string[] {
  const out: string[] = [];
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    const n = doc.nodes[cur];
    if (!n) continue;
    out.push(cur);
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]!);
  }
  return out;
}

/** Root → … → node. Empty if the node does not exist. */
export function pathTo(doc: ProjectDoc, id: string): TaskNode[] {
  const out: TaskNode[] = [];
  let cur = doc.nodes[id];
  while (cur) {
    out.push(cur);
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return out.reverse();
}

export function isInSubtree(doc: ProjectDoc, ancestorId: string, id: string): boolean {
  let cur: TaskNode | undefined = doc.nodes[id];
  while (cur) {
    if (cur.id === ancestorId) return true;
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return false;
}

// ------------------------------------------------------------- operations
// Every operation is pure, returns the same object when nothing changed, and
// leaves the document valid under `validateDoc`.

export function createDoc(id: string, title: string, now: number, rootId = newId()): ProjectDoc {
  return { schema: 1, id, rootId, nodes: { [rootId]: makeNode(rootId, null, title, now) } };
}

export function addChild(
  doc: ProjectDoc,
  parentId: string,
  title: string,
  now: number,
  index?: number,
  id = newId(),
): ProjectDoc {
  const parent = doc.nodes[parentId];
  if (!parent || doc.nodes[id] || Object.keys(doc.nodes).length >= LIMITS.nodes) return doc;
  const at = index === undefined ? parent.children.length : Math.max(0, Math.min(index, parent.children.length));
  const children = [...parent.children.slice(0, at), id, ...parent.children.slice(at)];
  return patchNodes(doc, {
    [parentId]: { ...asBranch(parent), children, collapsed: false },
    [id]: makeNode(id, parentId, title, now),
  });
}

export interface NodePatch {
  title?: string;
  notes?: string;
  effort?: number;
  start?: string | null;
  due?: string | null;
  collapsed?: boolean;
  assignee?: string | null;
  tags?: string[];
}

export function updateNode(doc: ProjectDoc, id: string, patch: NodePatch): ProjectDoc {
  const n = doc.nodes[id];
  if (!n) return doc;
  const next = { ...n };
  if (patch.title !== undefined) next.title = cleanTitle(patch.title);
  if (patch.notes !== undefined) next.notes = patch.notes.slice(0, LIMITS.notes);
  if (patch.effort !== undefined) next.effort = cleanEffort(patch.effort);
  if (patch.collapsed !== undefined) next.collapsed = patch.collapsed;
  if (patch.assignee !== undefined && (patch.assignee === null || isValidEmail(patch.assignee.toLowerCase()))) {
    next.assignee = patch.assignee?.toLowerCase() ?? null;
  }
  if (patch.start !== undefined && (patch.start === null || isValidDate(patch.start))) {
    next.start = patch.start;
    if (next.start && next.due && next.due < next.start) next.due = next.start;
  }
  if (patch.due !== undefined && (patch.due === null || isValidDate(patch.due))) {
    next.due = patch.due;
    if (next.start && next.due && next.due < next.start) next.start = next.due;
  }
  if (patch.tags !== undefined) {
    const tags = cleanTags(patch.tags);
    if (tags.length !== n.tags.length || tags.some((t, i) => t !== n.tags[i])) next.tags = tags;
  }
  const same = (Object.keys(next) as (keyof TaskNode)[]).every((k) => next[k] === n[k]);
  return same ? doc : patchNodes(doc, { [id]: next });
}

function withStatus(n: TaskNode, status: Status, now: number): TaskNode {
  if (n.status === status) return n;
  if (status === 'done') return { ...n, status, progress: 100, completedAt: now };
  if (status === 'todo') return { ...n, status, progress: 0, completedAt: null };
  return { ...n, status, progress: n.progress === 100 ? 0 : n.progress, completedAt: null };
}

/** Sets a leaf's status. Branches have no status of their own; no-op. */
export function setStatus(doc: ProjectDoc, id: string, status: Status, now: number): ProjectDoc {
  const n = doc.nodes[id];
  if (!n || !isLeaf(n)) return doc;
  const next = withStatus(n, status, now);
  return next === n ? doc : patchNodes(doc, { [id]: next });
}

/** Sets a leaf's progress and moves its status to match. */
export function setProgress(doc: ProjectDoc, id: string, percent: number, now: number): ProjectDoc {
  const n = doc.nodes[id];
  if (!n || !isLeaf(n) || !Number.isFinite(percent)) return doc;
  const p = Math.max(0, Math.min(100, Math.round(percent)));
  if (p === n.progress) return doc;
  let next: TaskNode;
  if (p === 100) next = withStatus(n, 'done', now);
  else if (p === 0) next = n.status === 'blocked' ? { ...n, progress: 0 } : withStatus(n, 'todo', now);
  else next = { ...n, progress: p, completedAt: null, status: n.status === 'blocked' ? 'blocked' : 'doing' };
  return patchNodes(doc, { [id]: next });
}

/** Marks every leaf under `id` done, or reopens them all as to-do. */
export function setSubtreeDone(doc: ProjectDoc, id: string, done: boolean, now: number): ProjectDoc {
  const patch: Record<string, TaskNode> = {};
  for (const nid of subtreeIds(doc, id)) {
    const n = doc.nodes[nid]!;
    if (!isLeaf(n)) continue;
    const next = withStatus(n, done ? 'done' : 'todo', now);
    if (next !== n) patch[nid] = next;
  }
  return Object.keys(patch).length ? patchNodes(doc, patch) : doc;
}

export function removeNode(doc: ProjectDoc, id: string): ProjectDoc {
  const n = doc.nodes[id];
  if (!n || n.parentId === null) return doc;
  const parent = doc.nodes[n.parentId]!;
  const nodes = { ...doc.nodes };
  for (const nid of subtreeIds(doc, id)) delete nodes[nid];
  nodes[parent.id] = { ...parent, children: parent.children.filter((c) => c !== id) };
  return { ...doc, nodes };
}

/** Moves `id` under `newParentId` at `index` (index counted after removal). */
export function moveNode(doc: ProjectDoc, id: string, newParentId: string, index?: number): ProjectDoc {
  const n = doc.nodes[id];
  const target = doc.nodes[newParentId];
  if (!n || !target || n.parentId === null || isInSubtree(doc, id, newParentId)) return doc;
  const oldParent = doc.nodes[n.parentId]!;
  const oldIndex = oldParent.children.indexOf(id);
  const without = oldParent.children.filter((c) => c !== id);
  const base = oldParent.id === newParentId ? without : target.children;
  const at = index === undefined ? base.length : Math.max(0, Math.min(index, base.length));
  if (oldParent.id === newParentId && at === oldIndex) return doc;
  const children = [...base.slice(0, at), id, ...base.slice(at)];
  if (oldParent.id === newParentId) return patchNodes(doc, { [oldParent.id]: { ...oldParent, children } });
  return patchNodes(doc, {
    [oldParent.id]: { ...oldParent, children: without },
    [newParentId]: { ...asBranch(target), children, collapsed: false },
    [id]: { ...n, parentId: newParentId },
  });
}

// -------------------------------------------------------------- rollups

export interface Rollup {
  leaf: boolean;
  depth: number;
  /** Total effort of leaf tasks in this subtree. */
  effort: number;
  /** Σ effort × progress over those leaves. */
  doneEffort: number;
  /** doneEffort / effort, 0–1. */
  progress: number;
  /** True only when every leaf is done. Never inferred from rounding. */
  complete: boolean;
  /** Leaf: its own status. Branch: done if complete, doing if anything has moved, else todo. */
  status: Status;
  leaves: number;
  counts: Record<Status, number>;
  effortBy: Record<Status, number>;
  /** Nodes in this subtree (inclusive) that are past due and not complete. */
  overdue: number;
  /** Earliest and latest date anywhere in this subtree. */
  spanStart: string | null;
  spanEnd: string | null;
  descendants: number;
}

const zero = (): Record<Status, number> => ({ todo: 0, doing: 0, blocked: 0, done: 0 });
const minDate = (a: string | null, b: string | null) => (a && b ? (a < b ? a : b) : a ?? b);
const maxDate = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : a ?? b);

/** `today` is a local YYYY-MM-DD; pass '' to skip overdue detection. */
export function computeRollups(doc: ProjectDoc, today: string): Map<string, Rollup> {
  const out = new Map<string, Rollup>();
  const order = subtreeIds(doc, doc.rootId);
  const depth = new Map<string, number>([[doc.rootId, 0]]);
  for (const id of order) {
    const d = depth.get(id)!;
    for (const c of doc.nodes[id]!.children) depth.set(c, d + 1);
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const n = doc.nodes[order[i]!]!;
    const r: Rollup = {
      leaf: isLeaf(n),
      depth: depth.get(n.id)!,
      effort: 0,
      doneEffort: 0,
      progress: 0,
      complete: false,
      status: 'todo',
      leaves: 0,
      counts: zero(),
      effortBy: zero(),
      overdue: 0,
      spanStart: minDate(n.start, n.due),
      spanEnd: maxDate(n.start, n.due),
      descendants: 0,
    };
    if (r.leaf) {
      r.effort = n.effort;
      r.doneEffort = (n.effort * n.progress) / 100;
      r.leaves = 1;
      r.counts[n.status] = 1;
      r.effortBy[n.status] = n.effort;
      r.status = n.status;
    } else {
      for (const cid of n.children) {
        const c = out.get(cid)!;
        r.effort += c.effort;
        r.doneEffort += c.doneEffort;
        r.leaves += c.leaves;
        r.overdue += c.overdue;
        r.descendants += c.descendants + 1;
        for (const s of STATUSES) {
          r.counts[s] += c.counts[s];
          r.effortBy[s] += c.effortBy[s];
        }
        r.spanStart = minDate(r.spanStart, c.spanStart);
        r.spanEnd = maxDate(r.spanEnd, c.spanEnd);
      }
    }
    r.complete = r.counts.done === r.leaves;
    r.progress = r.complete ? 1 : r.effort > 0 ? Math.min(r.doneEffort / r.effort, 1) : 0;
    if (!r.leaf) r.status = r.complete ? 'done' : r.doneEffort > 0 || r.counts.doing > 0 ? 'doing' : 'todo';
    if (today && n.due && n.due < today && !r.complete) r.overdue += 1;
    out.set(n.id, r);
  }
  return out;
}

/**
 * Whole percent for display. Shows 100 only when truly complete and 0 only
 * when nothing has moved, so a rounded figure never contradicts the status.
 */
export function percent(r: Pick<Rollup, 'progress' | 'complete'>): number {
  if (r.complete) return 100;
  if (r.progress <= 0) return 0;
  return Math.max(1, Math.min(99, Math.round(r.progress * 100)));
}

export interface ProjectSummary {
  progress: number;
  complete: boolean;
  leaves: number;
  counts: Record<Status, number>;
  effort: number;
  effortBy: Record<Status, number>;
  due: string | null;
}

export function summarize(doc: ProjectDoc): ProjectSummary {
  const r = computeRollups(doc, '').get(doc.rootId)!;
  return { progress: r.progress, complete: r.complete, leaves: r.leaves, counts: r.counts, effort: r.effort, effortBy: r.effortBy, due: r.spanEnd };
}

// ------------------------------------------------------------ validation

export type Validation = { ok: true; doc: ProjectDoc } | { ok: false; error: string };

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Full structural and field check. The server refuses anything that fails. */
export function validateDoc(x: unknown): Validation {
  const fail = (error: string): Validation => ({ ok: false, error });
  if (!isObj(x)) return fail('Document is not an object');
  if (x.schema !== 1) return fail('Unsupported document version');
  if (!isValidId(x.id) || !isValidId(x.rootId)) return fail('Invalid document or root id');
  if (!isObj(x.nodes)) return fail('Document has no nodes');
  const ids = Object.keys(x.nodes);
  if (ids.length > LIMITS.nodes) return fail(`A project can hold at most ${LIMITS.nodes} items`);
  const nodes = x.nodes as Record<string, unknown>;

  for (const id of ids) {
    const n = nodes[id];
    const where = `Item ${id}`;
    if (!isValidId(id) || !isObj(n) || n.id !== id) return fail(`${where}: bad id`);
    if (typeof n.title !== 'string' || n.title.length > LIMITS.title) return fail(`${where}: bad title`);
    if (typeof n.notes !== 'string' || n.notes.length > LIMITS.notes) return fail(`${where}: bad notes`);
    if (!STATUSES.includes(n.status as Status)) return fail(`${where}: bad status`);
    if (!Number.isInteger(n.progress) || (n.progress as number) < 0 || (n.progress as number) > 100)
      return fail(`${where}: bad progress`);
    if (typeof n.effort !== 'number' || !Number.isFinite(n.effort) || n.effort <= 0 || n.effort > LIMITS.effort)
      return fail(`${where}: bad effort`);
    if (n.start !== null && !isValidDate(n.start)) return fail(`${where}: bad start date`);
    if (n.due !== null && !isValidDate(n.due)) return fail(`${where}: bad due date`);
    if (n.start && n.due && (n.due as string) < (n.start as string)) return fail(`${where}: due is before start`);
    if (typeof n.collapsed !== 'boolean') return fail(`${where}: bad collapsed flag`);
    // Absent in documents saved before assignees existed; treated as unassigned.
    if (n.assignee !== undefined && n.assignee !== null && !isValidEmail(n.assignee)) return fail(`${where}: bad assignee`);
    if (typeof n.createdAt !== 'number' || !Number.isFinite(n.createdAt)) return fail(`${where}: bad created time`);
    if (n.completedAt !== null && (typeof n.completedAt !== 'number' || !Number.isFinite(n.completedAt)))
      return fail(`${where}: bad completed time`);
    if ((n.status === 'done') !== (n.progress === 100)) return fail(`${where}: status and progress disagree`);
    if (n.status === 'todo' && n.progress !== 0) return fail(`${where}: to-do item has progress`);
    if ((n.status === 'done') !== (n.completedAt !== null)) return fail(`${where}: completed time disagrees with status`);
    // Absent in documents saved before tags existed; treated as none.
    if (n.tags !== undefined) {
      const tags = n.tags;
      if (!Array.isArray(tags) || tags.length > LIMITS.tagsPerItem || tags.some((t) => typeof t !== 'string')) return fail(`${where}: bad tags`);
      const cleaned = cleanTags(tags as string[]);
      if (cleaned.length !== tags.length || cleaned.some((t, i) => t !== tags[i])) return fail(`${where}: bad tags`);
    }
    if (!Array.isArray(n.children)) return fail(`${where}: bad children`);
    if (n.children.length > 0 && n.status !== 'todo') return fail(`${where}: a branch cannot carry its own status`);
    if (new Set(n.children).size !== n.children.length) return fail(`${where}: duplicate child`);
    for (const c of n.children) {
      const child = typeof c === 'string' ? nodes[c] : undefined;
      if (!isObj(child) || child.parentId !== id) return fail(`${where}: child link is broken`);
    }
    if (id === x.rootId ? n.parentId !== null : typeof n.parentId !== 'string') return fail(`${where}: bad parent`);
  }
  if (!isObj(nodes[x.rootId])) return fail('Root item is missing');
  // Every child link was checked against its parent above, so each node has at
  // most one parent. Reaching all of them from the root rules out cycles and orphans.
  const raw = x as unknown as ProjectDoc;
  if (subtreeIds(raw, raw.rootId).length !== ids.length) return fail('Some items are not connected to the project');
  // Rebuild from known fields only, so nothing unexpected is ever stored.
  const clean: Record<string, TaskNode> = {};
  for (const id of ids) {
    const n = raw.nodes[id]!;
    clean[id] = {
      id, parentId: n.parentId, children: [...n.children], title: n.title, notes: n.notes, status: n.status,
      progress: n.progress, completedAt: n.completedAt, effort: n.effort, start: n.start, due: n.due,
      collapsed: n.collapsed, createdAt: n.createdAt, assignee: n.assignee ?? null, tags: n.tags ? [...n.tags] : [],
    };
  }
  return { ok: true, doc: { schema: 1, id: raw.id, rootId: raw.rootId, nodes: clean } };
}

// ------------------------------------------------------------------ tags

/** Every tag used in the project with how many items carry it, most used first. */
export function allTags(doc: ProjectDoc): { tag: string; count: number }[] {
  const byKey = new Map<string, { tag: string; count: number }>();
  for (const id of subtreeIds(doc, doc.rootId)) {
    for (const t of doc.nodes[id]!.tags) {
      const key = t.toLowerCase();
      const hit = byKey.get(key);
      if (hit) hit.count += 1;
      else byKey.set(key, { tag: t, count: 1 });
    }
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Whether an item, or any branch above it, carries one of `tags`. */
export function hasTagInPath(doc: ProjectDoc, id: string, tags: readonly string[]): boolean {
  const want = new Set(tags.map((t) => t.toLowerCase()));
  for (let n = doc.nodes[id]; n; n = n.parentId ? doc.nodes[n.parentId] : undefined) {
    if (n.tags.some((t) => want.has(t.toLowerCase()))) return true;
  }
  return false;
}

/**
 * The project narrowed to items carrying any of `tags`. A tagged branch
 * brings everything inside it; branches above a match stay as the path to it.
 * The result is itself a valid project, so rollups run on it unchanged and
 * every figure describes exactly the filtered work. Null when nothing matches.
 */
export function filterByTags(doc: ProjectDoc, tags: readonly string[]): ProjectDoc | null {
  const want = new Set(tags.map((t) => t.toLowerCase()));
  if (want.size === 0) return doc;
  const kept: Record<string, TaskNode> = {};
  const visit = (id: string, inherited: boolean): boolean => {
    const n = doc.nodes[id]!;
    const matched = inherited || n.tags.some((t) => want.has(t.toLowerCase()));
    const children = n.children.filter((c) => visit(c, matched));
    if (!matched && children.length === 0) return false;
    kept[id] = children.length === n.children.length ? n : { ...n, children };
    return true;
  };
  return visit(doc.rootId, false) ? { ...doc, nodes: kept } : null;
}
