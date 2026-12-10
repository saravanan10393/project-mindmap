/**
 * Combining filters over a project.
 *
 * Choices inside one facet are alternatives (Ravi or Mira); facets combine
 * (assigned to Ravi and tagged backend and overdue). Tasks are what match.
 * A tag, an assignee or a title on a branch counts for every task inside it
 * unless the task has an assignee of its own; status and due date are the
 * task's own. Branches appear only as the path to a matching task.
 *
 * The filtered result is itself a valid project, so the one rollup produces
 * every figure for exactly the matching work.
 */
import { isLeaf, isValidEmail, STATUSES, subtreeIds, cleanTags, type ProjectDoc, type Status, type TaskNode } from './model.ts';
import { addDays } from './sample.ts';

export const DUE_FILTERS = ['overdue', 'week', 'none'] as const;
export type DueFilter = (typeof DUE_FILTERS)[number];

export interface Filter {
  /** Words that must all appear in the title of the task or of a branch above it. */
  q: string;
  /** Emails; '' stands for "nobody". */
  assignees: string[];
  tags: string[];
  /** Whether a task needs any one of `tags`, or all of them. */
  tagMode: 'any' | 'all';
  statuses: Status[];
  due: DueFilter | '';
}

export const NO_FILTER: Filter = { q: '', assignees: [], tags: [], tagMode: 'any', statuses: [], due: '' };

export const isFiltering = (f: Filter) =>
  f.q.trim() !== '' || f.assignees.length > 0 || f.tags.length > 0 || f.statuses.length > 0 || f.due !== '';

/** What a node takes from the branches above it. */
export interface Inherited {
  /** Lower-cased tags of the node and every ancestor. */
  tags: Set<string>;
  /** The node's own assignee, else the nearest ancestor's, else ''. */
  assignee: string;
  /** Lower-cased titles of the node and every ancestor. */
  text: string;
}

export function inherit(doc: ProjectDoc): Map<string, Inherited> {
  const out = new Map<string, Inherited>();
  const stack: [string, Inherited | null][] = [[doc.rootId, null]];
  while (stack.length) {
    const [id, up] = stack.pop()!;
    const n = doc.nodes[id];
    if (!n) continue;
    const tags = n.tags.length ? new Set([...(up?.tags ?? []), ...n.tags.map((t) => t.toLowerCase())]) : up?.tags ?? new Set<string>();
    const mine: Inherited = { tags, assignee: n.assignee ?? up?.assignee ?? '', text: `${up?.text ?? ''}\n${n.title.toLowerCase()}` };
    out.set(id, mine);
    for (const c of n.children) stack.push([c, mine]);
  }
  return out;
}

export const isOverdue = (n: TaskNode, today: string) => !!n.due && n.due < today && n.status !== 'done';
const isDueSoon = (n: TaskNode, today: string, weekEnd: string) => !!n.due && n.due >= today && n.due <= weekEnd && n.status !== 'done';

interface Verdict { q: boolean; assignee: boolean; tags: boolean; status: boolean; due: boolean }

function judge(n: TaskNode, inh: Inherited, f: Filter, lower: { tags: string[]; words: string[] }, today: string, weekEnd: string): Verdict {
  return {
    q: lower.words.every((w) => inh.text.includes(w)),
    assignee: f.assignees.length === 0 || f.assignees.includes(inh.assignee),
    tags: lower.tags.length === 0 || (f.tagMode === 'all' ? lower.tags.every((t) => inh.tags.has(t)) : lower.tags.some((t) => inh.tags.has(t))),
    status: f.statuses.length === 0 || f.statuses.includes(n.status),
    due: f.due === '' || (f.due === 'overdue' ? isOverdue(n, today) : f.due === 'week' ? isDueSoon(n, today, weekEnd) : n.due === null),
  };
}

const lowered = (f: Filter) => ({
  tags: f.tags.map((t) => t.toLowerCase()),
  words: f.q.toLowerCase().split(/\s+/).filter(Boolean),
});

export interface Filtered {
  /** The project narrowed to matching tasks and the branches above them; null when nothing is left. */
  doc: ProjectDoc | null;
  /** Tasks kept only because they are under `keepId`, although they do not match. */
  offFilter: Set<string>;
}

/**
 * `keepId` (the item being edited or selected) stays, with everything inside
 * it, even when it does not match, so changing an item never makes it vanish
 * from under the cursor. Those tasks are reported in `offFilter`.
 */
export function applyFilter(doc: ProjectDoc, f: Filter, today: string, keepId?: string | null): Filtered {
  const offFilter = new Set<string>();
  if (!isFiltering(f)) return { doc, offFilter };
  const inh = inherit(doc);
  const lower = lowered(f);
  const weekEnd = today ? addDays(today, 7) : '';
  const kept: Record<string, TaskNode> = {};
  const visit = (id: string, pinned: boolean): boolean => {
    const n = doc.nodes[id]!;
    pinned ||= id === keepId;
    if (isLeaf(n)) {
      const v = judge(n, inh.get(id)!, f, lower, today, weekEnd);
      const pass = v.q && v.assignee && v.tags && v.status && v.due;
      if (!pass && !pinned) return false;
      if (!pass) offFilter.add(id);
      kept[id] = n;
      return true;
    }
    const children = n.children.filter((c) => visit(c, pinned));
    if (children.length === 0) return false;
    kept[id] = children.length === n.children.length ? n : { ...n, children };
    return true;
  };
  return { doc: visit(doc.rootId, false) ? { ...doc, nodes: kept } : null, offFilter };
}

/** Whether one task matches, for deciding if a selection survives a filter change. */
export function matchesFilter(doc: ProjectDoc, id: string, f: Filter, today: string): boolean {
  const r = applyFilter(doc, f, today);
  return !!r.doc?.nodes[id];
}

export interface FacetCounts {
  /** Tasks under the focus, before any filtering. */
  total: number;
  assignees: Map<string, number>;
  /** Keyed by lower-cased tag. */
  tags: Map<string, number>;
  statuses: Record<Status, number>;
  due: Record<DueFilter, number>;
}

/**
 * For every option of every facet: how many tasks under `focusId` would show
 * if that option were chosen, with the other facets left as they are. This is
 * what lets a menu say "Ravi 4" before you click it.
 */
export function facetCounts(doc: ProjectDoc, focusId: string, f: Filter, today: string): FacetCounts {
  const inh = inherit(doc);
  const lower = lowered(f);
  const weekEnd = today ? addDays(today, 7) : '';
  const out: FacetCounts = {
    total: 0,
    assignees: new Map(),
    tags: new Map(),
    statuses: { todo: 0, doing: 0, blocked: 0, done: 0 },
    due: { overdue: 0, week: 0, none: 0 },
  };
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const id of subtreeIds(doc, focusId)) {
    const n = doc.nodes[id]!;
    if (!isLeaf(n)) continue;
    out.total += 1;
    const i = inh.get(id)!;
    const v = judge(n, i, f, lower, today, weekEnd);
    if (v.q && v.tags && v.status && v.due) bump(out.assignees, i.assignee);
    if (v.q && v.assignee && v.status && v.due) {
      // In "all" mode a further tag only narrows, so it must join the ones already chosen.
      const base = f.tagMode === 'all' ? lower.tags.every((t) => i.tags.has(t)) : true;
      if (base) for (const t of i.tags) bump(out.tags, t);
    }
    if (v.q && v.assignee && v.tags && v.due) out.statuses[n.status] += 1;
    if (v.q && v.assignee && v.tags && v.status) {
      if (isOverdue(n, today)) out.due.overdue += 1;
      if (isDueSoon(n, today, weekEnd)) out.due.week += 1;
      if (n.due === null) out.due.none += 1;
    }
  }
  return out;
}

// ------------------------------------------------------------ URL form

const list = (s: string | null) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);

/** Reads a filter from query parameters, dropping anything malformed. */
export function filterFromQuery(q: URLSearchParams): Filter {
  const due = q.get('due') ?? '';
  return {
    q: (q.get('q') ?? '').slice(0, 100),
    assignees: [...new Set(list(q.get('assignee')).map((x) => (x === 'none' ? '' : x.toLowerCase())).filter((x) => x === '' || isValidEmail(x)))],
    tags: cleanTags(list(q.get('tags'))),
    tagMode: q.get('match') === 'all' ? 'all' : 'any',
    statuses: STATUSES.filter((s) => list(q.get('status')).includes(s)),
    due: (DUE_FILTERS as readonly string[]).includes(due) ? (due as DueFilter) : '',
  };
}

export function filterToQuery(f: Filter, q: URLSearchParams) {
  if (f.q.trim()) q.set('q', f.q);
  if (f.assignees.length) q.set('assignee', f.assignees.map((a) => a || 'none').join(','));
  if (f.tags.length) q.set('tags', f.tags.join(','));
  if (f.tags.length > 1 && f.tagMode === 'all') q.set('match', 'all');
  if (f.statuses.length) q.set('status', f.statuses.join(','));
  if (f.due) q.set('due', f.due);
}
