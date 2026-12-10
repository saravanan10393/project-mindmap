import { useEffect, useMemo, useRef } from 'react';
import { percent } from '../../shared/model.ts';
import { displayTitle, Icon, Mark } from '../components/bits.tsx';
import { addDays, daysBetween, formatDate, monthLabel } from '../lib/dates.ts';
import { select } from '../lib/project.ts';
import { rowsUnder, useSize } from '../lib/tree.ts';
import { toggleCollapsed, cycleStatus, useView } from '../lib/view.ts';


export function TimelineView() {
  const { doc, rollups, focusId, selectedId, today } = useView();
  const host = useRef<HTMLDivElement>(null);
  const size = useSize(host);
  const LABEL_W = size.w < 700 ? 150 : 280;

  const { rows, undated, start, days } = useMemo(() => {
    const all = rowsUnder(doc, focusId);
    const dated = all.filter((r) => rollups.get(r.id)!.spanStart);
    let lo = today, hi = today;
    for (const r of dated) {
      const x = rollups.get(r.id)!;
      if (x.spanStart! < lo) lo = x.spanStart!;
      if (x.spanEnd! > hi) hi = x.spanEnd!;
    }
    const s = addDays(lo, -3);
    const whole = rowsUnder(doc, focusId, true);
    return {
      rows: dated,
      undated: whole.filter((r) => { const x = rollups.get(r.id)!; return x.leaf && !x.spanStart; }).length,
      start: s,
      days: daysBetween(s, hi) + 5,
    };
  }, [doc, rollups, focusId, today]);

  const px = Math.max(6, Math.min(34, (size.w - LABEL_W) / days));
  const x = (date: string) => daysBetween(start, date) * px;
  const todayX = x(today) + px / 2;

  useEffect(() => {
    const el = host.current;
    if (el && size.w) el.scrollLeft = Math.max(0, todayX - (size.w - LABEL_W) / 3);
    // Only when the range or the zoom changes, not on every edit.
  }, [focusId, size.w, start, px]); // eslint-disable-line react-hooks/exhaustive-deps

  const months: { label: string; x: number }[] = [];
  const weeks: { label: string; x: number }[] = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(start, i);
    if (d.endsWith('-01') || i === 0) months.push({ label: monthLabel(d), x: i * px });
    if (new Date(`${d}T00:00:00Z`).getUTCDay() === 1) weeks.push({ label: String(Number(d.slice(8))), x: i * px });
  }
  if (months.length > 1 && months[1]!.x - months[0]!.x < 70) months.shift();

  if (rows.length === 0) {
    return (
      <div className="view-empty-wrap">
        <p className="view-empty">
          Nothing here has dates yet. Select an item and set a start or due date in the details panel to see it on the timeline.
        </p>
      </div>
    );
  }

  return (
    <div className="timeline-wrap">
      <div className="timeline" ref={host}>
        <div className="tl-inner" style={{ width: LABEL_W + days * px }}>
          <div className="tl-head">
            <div className="tl-label tl-corner" style={{ width: LABEL_W }}>Item</div>
            <div className="tl-track">
              {months.map((m) => <span key={m.label} className="tl-month" style={{ left: m.x }}>{m.label}</span>)}
              {weeks.map((w) => <span key={w.x} className="tl-week" style={{ left: w.x }}>{px >= 9 ? w.label : ''}</span>)}
              <span className="tl-today-tag" style={{ left: todayX }}>Today</span>
            </div>
          </div>
          <div className="tl-body">
            <span className="tl-today" style={{ left: LABEL_W + todayX }} />
            {weeks.map((w) => <span key={w.x} className="tl-grid" style={{ left: LABEL_W + w.x }} />)}
            {rows.map(({ id, depth }) => {
              const n = doc.nodes[id]!;
              const r = rollups.get(id)!;
              const from = r.leaf ? n.start ?? n.due! : r.spanStart!;
              const to = r.leaf ? n.due ?? n.start! : r.spanEnd!;
              const late = !!n.due && n.due < today && !r.complete;
              const point = r.leaf && !(n.start && n.due);
              const range = `${formatDate(from, today)}${to !== from ? ` to ${formatDate(to, today)}` : ''}`;
              return (
                <div key={id} className={`tl-row ${selectedId === id ? 'is-selected' : ''}`} onClick={() => select(id)}>
                  <div className="tl-label" style={{ width: LABEL_W, paddingLeft: 12 + depth * (LABEL_W < 200 ? 8 : 16) }}>
                    {r.leaf || id === focusId ? <span className="caret-space" /> : (
                      <button type="button" className={`caret ${n.collapsed ? '' : 'is-open'}`} aria-label={n.collapsed ? 'Unfold' : 'Fold'}
                        onClick={(e) => { e.stopPropagation(); toggleCollapsed(id); }}>
                        <Icon name="chevron" size={12} />
                      </button>
                    )}
                    <Mark r={r} size={16} onToggle={() => { select(id); cycleStatus(id); }} />
                    <span className="tl-title">{displayTitle(n.title)}</span>
                  </div>
                  <div className="tl-track">
                    {point ? (
                      <span className={`tl-point s-${r.status} ${late ? 'is-late' : ''}`} style={{ left: x(from) + px / 2 }}
                        title={`${n.due ? 'Due' : 'Starts'} ${formatDate(from, today)}`} />
                    ) : (
                      <span className={`tl-bar ${r.leaf ? 'tl-task' : 'tl-span'} ${late ? 'is-late' : ''}`}
                        style={{ left: x(from), width: (daysBetween(from, to) + 1) * px }}
                        title={`${range}, ${percent(r)}%`}>
                        <span className={`tl-fill s-${r.status}`} style={{ width: `${r.progress * 100}%` }} />
                      </span>
                    )}
                    {!r.leaf && n.due && (
                      <span className={`tl-deadline ${late ? 'is-late' : ''}`} style={{ left: x(n.due) + px }} title={`Deadline ${formatDate(n.due, today)}`} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <p className="view-note">
        Branch bars span the earliest and latest dates inside them.
        {undated > 0 && ` ${undated} ${undated === 1 ? 'task has' : 'tasks have'} no dates and ${undated === 1 ? 'is' : 'are'} not shown.`}
      </p>
    </div>
  );
}
