import { useLayoutEffect, useState, type RefObject } from 'react';
import type { ProjectDoc } from '../../shared/model.ts';
import { displayTitle } from '../components/bits.tsx';

export interface Row {
  id: string;
  depth: number;
}

/** The focused subtree in reading order. Folded branches hide their contents unless `all`. */
export function rowsUnder(doc: ProjectDoc, focusId: string, all = false): Row[] {
  const out: Row[] = [];
  const walk = (id: string, depth: number) => {
    out.push({ id, depth });
    const n = doc.nodes[id]!;
    if (all || id === focusId || !n.collapsed) for (const c of n.children) walk(c, depth + 1);
  };
  walk(focusId, 0);
  return out;
}

/** "Build › API" – where an item sits beneath the focused node. */
export function trail(doc: ProjectDoc, id: string, focusId: string): string {
  const parts: string[] = [];
  let cur = doc.nodes[id]?.parentId;
  while (cur && cur !== focusId) {
    parts.push(displayTitle(doc.nodes[cur]!.title));
    cur = doc.nodes[cur]!.parentId;
  }
  return parts.reverse().join(' › ');
}

export function useSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}
