import { createContext, useContext } from 'react';
import { computeRollups, setStatus, updateNode, type ProjectDoc, type Rollup, type Status } from '../../shared/model.ts';
import { addChildTo, addSiblingOf, edit, focusOn, nudge, removeNodeById, startRename } from './project.ts';

/** Everything a view needs to draw the focused part of a project. */
export interface ViewCtx {
  doc: ProjectDoc;
  rollups: Map<string, Rollup>;
  today: string;
  /** The node the views are zoomed into. Always exists. */
  focusId: string;
  selectedId: string | null;
  editing: { id: string; isNew: boolean; from?: string | null } | null;
  /** Index of the top-level branch a node belongs to, or -1 for the project root. */
  branchOf: (id: string) => number;
  /** Emails of everyone on the project, owner first. */
  people: string[];
  /** Views register how arrow keys move the selection. */
  nav: { current: ((key: string) => void) | null };
}

export const ViewContext = createContext<ViewCtx | null>(null);
export function useView(): ViewCtx {
  const ctx = useContext(ViewContext);
  if (!ctx) throw new Error('View rendered outside a project');
  return ctx;
}

let memo: { doc: ProjectDoc; today: string; rollups: Map<string, Rollup>; branch: Map<string, number> } | null = null;

export function derive(doc: ProjectDoc, today: string) {
  if (memo && memo.doc === doc && memo.today === today) return memo;
  const branch = new Map<string, number>([[doc.rootId, -1]]);
  doc.nodes[doc.rootId]!.children.forEach((top, i) => {
    const stack = [top];
    while (stack.length) {
      const id = stack.pop()!;
      branch.set(id, i % 8);
      stack.push(...doc.nodes[id]!.children);
    }
  });
  memo = { doc, today, rollups: computeRollups(doc, today), branch };
  return memo;
}

export const STATUS_LABEL: Record<Status, string> = { todo: 'To do', doing: 'In progress', blocked: 'Blocked', done: 'Done' };
const STATUS_KEYS: Record<string, Status> = { '1': 'todo', '2': 'doing', '3': 'blocked', '4': 'done' };

export const toggleDone = (id: string) =>
  edit((d, now) => setStatus(d, id, d.nodes[id]?.status === 'done' ? 'todo' : 'done', now));
const NEXT_STATUS: Record<Status, Status> = { todo: 'doing', doing: 'done', done: 'todo', blocked: 'doing' };
/** What a click on a task's mark does next. */
export const NEXT_LABEL: Record<Status, string> = { todo: 'Start', doing: 'Mark done', done: 'Reopen', blocked: 'Unblock' };
/** Steps a task through to do → in progress → done → to do. A blocked task resumes. */
export const cycleStatus = (id: string) =>
  edit((d, now) => {
    const n = d.nodes[id];
    return n ? setStatus(d, id, NEXT_STATUS[n.status], now) : d;
  });
export const toggleCollapsed = (id: string) =>
  edit((d) => updateNode(d, id, { collapsed: !d.nodes[id]?.collapsed }));

/** Keys that mean the same thing in every tree-shaped view. Returns true if handled. */
export function handleNodeKey(e: KeyboardEvent, ctx: ViewCtx): boolean {
  const id = ctx.selectedId;
  const n = id ? ctx.doc.nodes[id] : undefined;
  if (!id || !n) return false;
  const leaf = n.children.length === 0;
  const mod = e.metaKey || e.ctrlKey;
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return nudge(id, e.key === 'ArrowUp' ? -1 : 1), true;
  if (e.key.startsWith('Arrow') && !mod && !e.altKey) {
    if (!ctx.nav.current) return false;
    return ctx.nav.current(e.key), true;
  }
  if (mod || e.altKey) {
    if (mod && e.key === 'Enter') return focusOn(id), true;
    return false;
  }
  switch (e.key) {
    case 'Tab':
      if (e.shiftKey) return false;
      return addChildTo(id), true;
    case 'Enter':
      return addSiblingOf(id), true;
    case 'F2':
      return startRename(id), true;
    case 'Delete':
    case 'Backspace':
      return removeNodeById(id), true;
    case ' ':
      return leaf ? toggleDone(id) : id !== ctx.focusId && toggleCollapsed(id), true;
    case 'Escape': {
      const parent = ctx.doc.nodes[ctx.focusId]?.parentId;
      if (parent) focusOn(parent);
      return true;
    }
    default: {
      const status = STATUS_KEYS[e.key];
      if (status && leaf) return edit((d, now) => setStatus(d, id, status, now)), true;
      return false;
    }
  }
}
