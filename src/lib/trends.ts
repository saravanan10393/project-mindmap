import { isLeaf, subtreeIds, type ProjectDoc, type Rollup } from '../../shared/model.ts';
import { addDays, daysBetween, localDate } from './dates.ts';

export interface BurnPoint {
  date: string;
  /** Effort of every task that existed by the end of this day. */
  scope: number;
  /** Effort of tasks completed by the end of this day. */
  done: number;
}

export interface Trend {
  points: BurnPoint[];
  /** Effort completed per day over the recent window. */
  velocity: number;
  windowDays: number;
  remaining: number;
  /** Projected finish date at the recent pace; null when nothing was completed recently. */
  forecast: string | null;
}

const MAX_DAYS = 180;
const WINDOW = 14;

/**
 * Rebuilds the history of a subtree from each task's created and completed
 * times, so it works at any level without stored snapshots.
 */
export function computeTrend(doc: ProjectDoc, rootId: string, rollup: Rollup, today: string): Trend {
  const leaves = subtreeIds(doc, rootId).map((id) => doc.nodes[id]!).filter(isLeaf);
  let first = today;
  for (const n of leaves) {
    const d = localDate(n.createdAt);
    if (d < first) first = d;
  }
  const span = Math.min(daysBetween(first, today), MAX_DAYS);
  const start = addDays(today, -span);
  const scope = new Array<number>(span + 1).fill(0);
  const done = new Array<number>(span + 1).fill(0);
  const slot = (ms: number) => Math.max(0, Math.min(span, daysBetween(start, localDate(ms))));
  for (const n of leaves) {
    scope[slot(n.createdAt)]! += n.effort;
    if (n.completedAt !== null) done[slot(n.completedAt)]! += n.effort;
  }
  const points: BurnPoint[] = [];
  let s = 0;
  let d = 0;
  for (let i = 0; i <= span; i++) {
    s += scope[i]!;
    d += done[i]!;
    points.push({ date: addDays(start, i), scope: s, done: d });
  }
  const windowDays = Math.max(1, Math.min(WINDOW, span));
  const then = points[Math.max(0, span - windowDays)]!.done;
  const gained = span === 0 ? 0 : d - then;
  const velocity = gained / windowDays;
  const remaining = Math.max(0, rollup.effort - rollup.doneEffort);
  const forecast = rollup.complete || velocity <= 0 ? null : addDays(today, Math.ceil(remaining / velocity));
  return { points, velocity, windowDays, remaining, forecast };
}
