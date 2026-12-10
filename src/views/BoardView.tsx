import { useMemo, useState } from 'react';
import { isLeaf, setStatus, STATUSES, type Status } from '../../shared/model.ts';
import { Avatar, displayTitle, Icon, Tags, TitleInput } from '../components/bits.tsx';
import { personName } from '../lib/people.ts';
import { formatDate, formatEffort } from '../lib/dates.ts';
import { addChildTo, edit, select, startRename } from '../lib/project.ts';
import { rowsUnder, trail } from '../lib/tree.ts';
import { STATUS_LABEL, useView } from '../lib/view.ts';

export function BoardView() {
  const { doc, focusId, selectedId, editing, today, offFilter } = useView();
  const [over, setOver] = useState<Status | null>(null);
  const columns = useMemo(() => {
    const cols: Record<Status, string[]> = { todo: [], doing: [], blocked: [], done: [] };
    for (const { id } of rowsUnder(doc, focusId, true)) {
      const n = doc.nodes[id]!;
      if (isLeaf(n)) cols[n.status].push(id);
    }
    return cols;
  }, [doc, focusId]);

  return (
    <div className="board">
      {STATUSES.map((status) => {
        const ids = columns[status];
        const effort = ids.reduce((s, id) => s + doc.nodes[id]!.effort, 0);
        return (
          <section key={status} className={`board-col ${over === status ? 'is-over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(status); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const id = e.dataTransfer.getData('text/plain');
              edit((d, now) => setStatus(d, id, status, now));
            }}>
            <header className="board-head">
              <h2><i className={`dot s-${status}`} />{STATUS_LABEL[status]}</h2>
              <span className="muted">{ids.length} {ids.length === 1 ? 'task' : 'tasks'}, {formatEffort(effort)} effort</span>
            </header>
            <div className="board-cards">
              {ids.map((id) => {
                const n = doc.nodes[id]!;
                const path = trail(doc, id, focusId);
                const late = !!n.due && n.due < today && status !== 'done';
                return (
                  <article key={id} draggable={editing?.id !== id} tabIndex={0}
                    className={`card ${selectedId === id ? 'is-selected' : ''} ${offFilter.has(id) ? 'is-off-filter' : ''}`}
                    onDragStart={(e) => { e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; select(id); }}
                    onClick={() => select(id)} onFocus={() => select(id)} onDoubleClick={() => startRename(id)}>
                    {editing?.id === id
                      ? <TitleInput id={id} initial={n.title} />
                      : <h3>{displayTitle(n.title)}</h3>}
                    {path && <p className="card-path">{path}</p>}
                    <Tags tags={n.tags} max={4} />
                    {n.assignee && <p className="card-who"><Avatar email={n.assignee} size={18} />{personName(n.assignee)}</p>}
                    {(status === 'doing' || status === 'blocked') && n.progress > 0 && (
                      <span className="meter"><span className={`meter-fill s-${status}`} style={{ width: `${n.progress}%` }} /></span>
                    )}
                    <footer>
                      <span className={late ? 'late' : 'muted'}>{n.due ? `Due ${formatDate(n.due, today)}` : 'No due date'}</span>
                      <span className="muted">{formatEffort(n.effort)} effort</span>
                    </footer>
                  </article>
                );
              })}
              {ids.length === 0 && <p className="board-empty">{status === 'blocked' ? 'Nothing is blocked.' : 'Drop a task here.'}</p>}
              {status === 'todo' && (
                <button type="button" className="btn btn-quiet board-add" onClick={() => addChildTo(focusId)}>
                  <Icon name="plus" size={14} /> Add a task
                </button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
