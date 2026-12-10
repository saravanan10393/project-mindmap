import { useEffect, useMemo, useRef } from 'react';
import { percent } from '../../shared/model.ts';
import { Avatar, displayTitle, Icon, Mark, Tags, TitleInput } from '../components/bits.tsx';
import { formatDate, formatEffort } from '../lib/dates.ts';
import { addChildTo, select, startRename } from '../lib/project.ts';
import { rowsUnder } from '../lib/tree.ts';
import { STATUS_LABEL, toggleCollapsed, cycleStatus, useView } from '../lib/view.ts';

export function OutlineView() {
  const ctx = useView();
  const { doc, rollups, focusId, selectedId, editing, today, offFilter } = ctx;
  const rows = useMemo(() => rowsUnder(doc, focusId), [doc, focusId]);
  const list = useRef<HTMLDivElement>(null);

  ctx.nav.current = (key) => {
    const i = rows.findIndex((r) => r.id === selectedId);
    if (i < 0) return select(rows[0]!.id);
    const n = doc.nodes[rows[i]!.id]!;
    const open = n.children.length > 0 && (!n.collapsed || n.id === focusId);
    if (key === 'ArrowDown') select(rows[i + 1]?.id ?? n.id);
    else if (key === 'ArrowUp') select(rows[i - 1]?.id ?? n.id);
    else if (key === 'ArrowRight') {
      if (n.children.length && !open) toggleCollapsed(n.id);
      else if (open) select(n.children[0]!);
    } else if (key === 'ArrowLeft') {
      if (open && n.id !== focusId) toggleCollapsed(n.id);
      else if (n.parentId && n.id !== focusId) select(n.parentId);
    }
  };
  useEffect(() => () => { ctx.nav.current = null; }, [ctx.nav]);

  useEffect(() => {
    list.current?.querySelector('.is-selected')?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);

  return (
    <div className="outline" ref={list}>
      <div className="outline-head" aria-hidden="true">
        <span>Item</span><span>Status</span><span>Progress</span><span className="num">Effort</span><span>Due</span>
      </div>
      <div role="tree" aria-label="Project outline">
        {rows.map(({ id, depth }) => {
          const n = doc.nodes[id]!;
          const r = rollups.get(id)!;
          const late = !!n.due && n.due < today && !r.complete;
          const due = n.due ?? (r.leaf ? null : r.spanEnd);
          return (
            <div key={id} role="treeitem" aria-level={depth + 1} aria-selected={selectedId === id}
              aria-expanded={r.leaf ? undefined : !n.collapsed || id === focusId}
              className={`outline-row ${selectedId === id ? 'is-selected' : ''} ${r.complete ? 'is-complete' : ''} ${offFilter.has(id) ? 'is-off-filter' : ''}`}
              onClick={() => select(id)} onDoubleClick={() => startRename(id)}>
              <span className="outline-item" style={{ paddingLeft: depth * 22 }}>
                {r.leaf || id === focusId ? <span className="caret-space" /> : (
                  <button type="button" className={`caret ${n.collapsed ? '' : 'is-open'}`}
                    aria-label={n.collapsed ? 'Unfold' : 'Fold'}
                    onClick={(e) => { e.stopPropagation(); toggleCollapsed(id); }}>
                    <Icon name="chevron" size={12} />
                  </button>
                )}
                <Mark r={r} onToggle={() => { select(id); cycleStatus(id); }} />
                {editing?.id === id
                  ? <TitleInput id={id} initial={n.title} />
                  : <span className={`outline-title ${depth === 0 ? 'is-focus' : ''}`}>{displayTitle(n.title)}</span>}
                {n.collapsed && id !== focusId && r.descendants > 0 && <span className="count">{r.descendants}</span>}
                <Tags tags={n.tags} max={3} />
                {n.assignee && <Avatar email={n.assignee} size={18} />}
              </span>
              <span className="outline-status">
                {r.leaf ? <span className={`chip s-${r.status}`}>{STATUS_LABEL[r.status]}</span>
                  : <span className="muted">{r.counts.done} of {r.leaves} done</span>}
              </span>
              <span className="outline-progress">
                <span className="meter"><span className={`meter-fill s-${r.status}`} style={{ width: `${r.progress * 100}%` }} /></span>
                <span className="num">{percent(r)}%</span>
              </span>
              <span className="num">{formatEffort(r.effort)}</span>
              <span className={late ? 'late' : n.due ? '' : 'muted'} title={!n.due && due ? 'Latest date inside this branch' : undefined}>
                {due ? formatDate(due, today) : '–'}
              </span>
            </div>
          );
        })}
      </div>
      <button type="button" className="btn btn-quiet outline-add" onClick={() => addChildTo(selectedId ?? focusId)}>
        <Icon name="plus" size={14} /> Add inside “{displayTitle(doc.nodes[selectedId ?? focusId]!.title)}”
      </button>
    </div>
  );
}
