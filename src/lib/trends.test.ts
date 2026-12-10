import { describe, expect, it } from 'vitest';
import { addChild, computeRollups, createDoc, setStatus, updateNode } from '../../shared/model.ts';
import { computeTrend } from './trends.ts';

const at = (date: string) => new Date(`${date}T12:00:00`).getTime();

describe('computeTrend', () => {
  it('rebuilds scope and completion by day and projects a finish date', () => {
    let d = createDoc('p', 'R', at('2026-03-01'), 'root');
    d = addChild(d, 'root', 'a', at('2026-03-01'), undefined, 'a');
    d = addChild(d, 'root', 'b', at('2026-03-01'), undefined, 'b');
    d = addChild(d, 'root', 'c', at('2026-03-05'), undefined, 'c');
    d = updateNode(d, 'a', { effort: 2 });
    d = updateNode(d, 'c', { effort: 4 });
    d = setStatus(d, 'a', 'done', at('2026-03-08'));
    const r = computeRollups(d, '2026-03-11').get('root')!;
    const t = computeTrend(d, 'root', r, '2026-03-11');
    expect(t.points[0]).toEqual({ date: '2026-03-01', scope: 3, done: 0 });
    expect(t.points.at(-1)).toEqual({ date: '2026-03-11', scope: 7, done: 2 });
    expect(t.points.find((p) => p.date === '2026-03-07')!.done).toBe(0);
    expect(t.velocity).toBeCloseTo(0.2); // 2 effort over 10 days
    expect(t.remaining).toBe(5);
    expect(t.forecast).toBe('2026-04-05'); // 25 more days
  });

  it('gives no forecast without recent completions or when finished', () => {
    let d = createDoc('p', 'R', at('2026-03-01'), 'root');
    d = addChild(d, 'root', 'a', at('2026-03-01'), undefined, 'a');
    let r = computeRollups(d, '2026-03-11').get('root')!;
    expect(computeTrend(d, 'root', r, '2026-03-11').forecast).toBeNull();
    d = setStatus(d, 'a', 'done', at('2026-03-02'));
    r = computeRollups(d, '2026-03-11').get('root')!;
    expect(computeTrend(d, 'root', r, '2026-03-11').forecast).toBeNull();
  });
});
