import { useMemo, useRef } from 'react';
import { inherit } from '../../shared/filter.ts';
import { isLeaf, percent, STATUSES, subtreeIds, type Status } from '../../shared/model.ts';
import { personName } from '../lib/people.ts';
import { Avatar, displayTitle, Mark, StatusBar } from '../components/bits.tsx';
import { addDays, daysBetween, formatDate, formatEffort, relativeDay } from '../lib/dates.ts';
import { focusOn, select } from '../lib/project.ts';
import { computeTrend, type Trend } from '../lib/trends.ts';
import { trail, useSize } from '../lib/tree.ts';
import { useView } from '../lib/view.ts';

function BurnUp({ trend, today }: { trend: Trend; today: string }) {
  const host = useRef<HTMLDivElement>(null);
  const { w } = useSize(host);
  const H = 240, m = { l: 40, r: 16, t: 14, b: 26 };
  const { points } = trend;
  const first = points[0]!.date;
  const span = points.length - 1;
  const scopeNow = points.at(-1)!.scope;
  const doneNow = points.at(-1)!.done;
  const ahead = trend.forecast ? Math.min(daysBetween(today, trend.forecast), Math.max(21, span)) : 0;
  const total = Math.max(1, span + ahead);
  const top = Math.max(1, scopeNow);
  const iw = Math.max(0, w - m.l - m.r), ih = H - m.t - m.b;
  const X = (i: number) => m.l + (i / total) * iw;
  const Y = (v: number) => m.t + ih - (v / top) * ih;
  const step = (key: 'scope' | 'done') => points.map((p, i) => `${i ? 'H' : 'M'}${X(i)}${i ? '' : `,${Y(p[key])}`}V${Y(p[key])}`).join('');
  const projected = Math.min(scopeNow, doneNow + trend.velocity * ahead);
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * total));
  const yTicks = [0, 0.5, 1].map((f) => f * top);

  return (
    <div ref={host} className="chart">
      {w > 0 && (
        <svg width={w} height={H} role="img"
          aria-label={`Burn-up chart. ${formatEffort(doneNow)} of ${formatEffort(scopeNow)} effort completed.`}>
          {yTicks.map((v) => (
            <g key={v}>
              <line className="chart-grid" x1={m.l} x2={w - m.r} y1={Y(v)} y2={Y(v)} />
              <text className="chart-tick" x={m.l - 8} y={Y(v)} textAnchor="end" dominantBaseline="central">{formatEffort(v)}</text>
            </g>
          ))}
          {[...new Set(xTicks)].map((i) => (
            <text key={i} className="chart-tick" x={X(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === total ? 'end' : 'middle'}>
              {formatDate(addDays(first, i), today)}
            </text>
          ))}
          <path className="chart-done-area" d={`${step('done')}V${Y(0)}H${X(0)}Z`} />
          <path className="chart-done" d={step('done')} />
          <path className="chart-scope" d={step('scope')} />
          {ahead > 0 && (
            <>
              <line className="chart-scope chart-ahead" x1={X(span)} x2={X(total)} y1={Y(scopeNow)} y2={Y(scopeNow)} />
              <line className="chart-forecast" x1={X(span)} y1={Y(doneNow)} x2={X(total)} y2={Y(projected)} />
            </>
          )}
          <line className="chart-today" x1={X(span)} x2={X(span)} y1={m.t} y2={m.t + ih} />
          <text className="chart-tick" x={X(span) - 6} y={m.t + 4} textAnchor="end" dominantBaseline="hanging">Today</text>
        </svg>
      )}
      <p className="chart-key">
        <span><i className="key-line key-scope" />Planned effort</span>
        <span><i className="key-line key-done" />Completed tasks</span>
        {ahead > 0 && <span><i className="key-line key-forecast" />At the recent pace</span>}
      </p>
    </div>
  );
}

export function TrendsView() {
  const { doc, rollups, focusId, today } = useView();
  const r = rollups.get(focusId)!;
  const trend = useMemo(() => computeTrend(doc, focusId, r, today), [doc, focusId, r, today]);
  const children = doc.nodes[focusId]!.children;

  const { overdue, blocked } = useMemo(() => {
    const ids = subtreeIds(doc, focusId);
    return {
      overdue: ids.filter((id) => { const n = doc.nodes[id]!; return n.due && n.due < today && !rollups.get(id)!.complete; })
        .sort((a, b) => doc.nodes[a]!.due!.localeCompare(doc.nodes[b]!.due!)),
      blocked: ids.filter((id) => { const x = rollups.get(id)!; return x.leaf && x.status === 'blocked'; }),
    };
  }, [doc, rollups, focusId, today]);

  // The same effort-weighted sums as the rollups, grouped by assignee instead of by branch.
  const byPerson = useMemo(() => {
    const groups = new Map<string, { effort: number; done: number; leaves: number; counts: Record<Status, number>; effortBy: Record<Status, number> }>();
    const inherited = inherit(doc);
    for (const id of subtreeIds(doc, focusId)) {
      const n = doc.nodes[id]!;
      if (!isLeaf(n)) continue;
      // The same rule as the assignee filter: a branch's assignee covers tasks without their own.
      const key = inherited.get(id)?.assignee ?? '';
      const g = groups.get(key) ?? { effort: 0, done: 0, leaves: 0, counts: { todo: 0, doing: 0, blocked: 0, done: 0 }, effortBy: { todo: 0, doing: 0, blocked: 0, done: 0 } };
      g.effort += n.effort;
      g.done += (n.effort * n.progress) / 100;
      g.leaves += 1;
      g.counts[n.status] += 1;
      g.effortBy[n.status] += n.effort;
      groups.set(key, g);
    }
    return [...groups].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  }, [doc, focusId]);
  const anyAssigned = byPerson.some(([who]) => who !== '');

  const lastDue = r.spanEnd;
  const slip = trend.forecast && lastDue ? daysBetween(lastDue, trend.forecast) : null;
  const perWeek = trend.velocity * 7;

  const item = (id: string, note: string) => (
    <li key={id}>
      <button type="button" className="attention-item" onClick={() => select(id)}>
        <Mark r={rollups.get(id)!} size={16} />
        <span><b>{displayTitle(doc.nodes[id]!.title)}</b><small>{[trail(doc, id, focusId), note].filter(Boolean).join(', ')}</small></span>
      </button>
    </li>
  );

  return (
    <div className="trends">
      <section className="trends-main">
        <h2>Progress over time</h2>
        <p className="trends-summary">
          {r.complete ? 'Everything here is done.'
            : trend.forecast
              ? <>At the pace of the last {trend.windowDays} days ({formatEffort(perWeek)} effort a week), the remaining {formatEffort(trend.remaining)} effort finishes around <b>{formatDate(trend.forecast, today)}</b>{slip === null ? '.' : slip > 0 ? <>, <span className="late">{slip} {slip === 1 ? 'day' : 'days'} after</span> the last due date.</> : slip < 0 ? <>, {-slip} {slip === -1 ? 'day' : 'days'} ahead of the last due date.</> : ', right on the last due date.'}</>
              : <>No tasks were completed in the last {trend.windowDays} days, so there is no pace to project from. {formatEffort(trend.remaining)} effort remains.</>}
        </p>
        <BurnUp trend={trend} today={today} />
      </section>

      {children.length > 0 && (
        <section>
          <h2>Where the work is</h2>
          <ul className="breakdown">
            {children.map((id) => {
              const c = rollups.get(id)!;
              return (
                <li key={id}>
                  <button type="button" onClick={() => (c.leaf ? select(id) : focusOn(id))} title={c.leaf ? 'Select' : 'Zoom in'}>
                    <span className="breakdown-name">{displayTitle(doc.nodes[id]!.title)}</span>
                    <StatusBar r={c} height={10} />
                    <span className="num">{percent(c)}%</span>
                    <span className="muted num">{c.counts.done}/{c.leaves}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {anyAssigned && (
        <section className="trends-people">
          <h2>Who has the work</h2>
          <ul className="breakdown">
            {byPerson.map(([who, g]) => {
              const complete = g.counts.done === g.leaves;
              const pct = percent({ complete, progress: g.effort > 0 ? g.done / g.effort : 0 });
              const open = STATUSES.filter((s) => s !== 'done').reduce((sum, s) => sum + g.counts[s], 0);
              return (
                <li key={who || 'unassigned'}>
                  <div className="breakdown-row">
                    <span className="breakdown-name">{who ? <><Avatar email={who} size={20} />{personName(who)}</> : <span className="muted">Unassigned</span>}</span>
                    <StatusBar r={g} height={10} />
                    <span className="num">{pct}%</span>
                    <span className="muted num" title={`${open} open of ${g.leaves} tasks`}>{g.counts.done}/{g.leaves}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="attention">
        <h2>Needs attention</h2>
        {overdue.length === 0 && blocked.length === 0 && <p className="muted">Nothing is overdue or blocked.</p>}
        {overdue.length > 0 && (<><h3>Overdue</h3><ul>{overdue.map((id) => item(id, `due ${relativeDay(doc.nodes[id]!.due!, today)}`))}</ul></>)}
        {blocked.length > 0 && (<><h3>Blocked</h3><ul>{blocked.map((id) => item(id, ''))}</ul></>)}
      </section>
    </div>
  );
}
