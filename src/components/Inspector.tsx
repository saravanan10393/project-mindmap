import { useEffect, useState } from 'react';
import { percent, setProgress, setStatus, setSubtreeDone, STATUSES, updateNode, type NodePatch } from '../../shared/model.ts';
import { formatDate, formatEffort, localDate } from '../lib/dates.ts';
import { addChildTo, edit, focusOn, removeNodeById, select } from '../lib/project.ts';
import { personName } from '../lib/people.ts';
import { STATUS_LABEL, useView } from '../lib/view.ts';
import { Avatar, Icon, Ring, StatusBar, StatusLegend } from './bits.tsx';

function EffortField({ id, value }: { id: string; value: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [id, value]);
  return (
    <input id="f-effort" type="number" inputMode="decimal" min={0.25} max={10000} step={0.5} value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== '' && Number.isFinite(n) && n > 0) edit((d) => updateNode(d, id, { effort: n }), `effort:${id}`);
      }}
      onBlur={() => setText(String(value))} />
  );
}

export function Inspector() {
  const { doc, rollups, selectedId, focusId, today, people } = useView();
  const n = selectedId ? doc.nodes[selectedId] : undefined;
  const r = selectedId ? rollups.get(selectedId) : undefined;
  if (!n || !r) return null;
  const id = n.id;
  const patch = (p: NodePatch, key: string) => edit((d) => updateNode(d, id, p), `${key}:${id}`);
  const late = !!n.due && n.due < today && !r.complete;

  return (
    <aside className="inspector" aria-label="Item details">
      <header>
        <span className="inspector-kind">{n.parentId === null ? 'Project' : r.leaf ? 'Task' : 'Branch'}</span>
        <button type="button" className="btn btn-quiet btn-icon" onClick={() => select(null)} aria-label="Close details"><Icon name="close" /></button>
      </header>

      <textarea className="inspector-title" rows={2} maxLength={200} aria-label="Name" placeholder="Untitled" value={n.title}
        onChange={(e) => patch({ title: e.target.value }, 'title')}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />

      {r.leaf ? (
        <>
          <fieldset className="field">
            <legend>Status</legend>
            <div className="segmented">
              {STATUSES.map((s) => (
                <label key={s} className={`s-${s} ${n.status === s ? 'is-on' : ''}`}>
                  <input type="radio" name="status" checked={n.status === s} onChange={() => edit((d, now) => setStatus(d, id, s, now))} />
                  {STATUS_LABEL[s]}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="field">
            <label htmlFor="f-progress">Progress <output>{n.progress}%</output></label>
            <input id="f-progress" type="range" min={0} max={100} step={5} value={n.progress}
              onChange={(e) => edit((d, now) => setProgress(d, id, Number(e.target.value), now), `progress:${id}`)} />
          </div>
          <div className="field field-row">
            <label htmlFor="f-effort">Effort</label>
            <EffortField id={id} value={n.effort} />
            <p className="hint">Relative size. A task with effort 3 moves its branches three times as far as a task with effort 1.</p>
          </div>
        </>
      ) : (
        <div className="rollup">
          <Ring size={72} stroke={7} value={r.progress} status={r.status}><b>{percent(r)}%</b></Ring>
          <div>
            <p><b>{r.counts.done} of {r.leaves}</b> tasks done</p>
            <p className="muted">{formatEffort(r.doneEffort)} of {formatEffort(r.effort)} effort</p>
          </div>
          <StatusBar r={r} />
          <StatusLegend r={r} />
          {r.overdue > 0 && <p className="late">{r.overdue} overdue</p>}
          {r.spanStart && <p className="muted">Dates inside run {formatDate(r.spanStart, today)} to {formatDate(r.spanEnd!, today)}</p>}
          <div className="rollup-actions">
            {!r.complete && <button type="button" className="btn" onClick={() => edit((d, now) => setSubtreeDone(d, id, true, now))}>Mark all done</button>}
            {r.status !== 'todo' && <button type="button" className="btn" onClick={() => edit((d, now) => setSubtreeDone(d, id, false, now))}>Reopen all</button>}
          </div>
        </div>
      )}

      <div className="field">
        <label htmlFor="f-assignee">Assignee</label>
        <div className="assignee-pick">
          {n.assignee && <Avatar email={n.assignee} size={28} />}
        <select id="f-assignee" value={n.assignee ?? ''} onChange={(e) => edit((d) => updateNode(d, id, { assignee: e.target.value || null }))}>
          <option value="">Unassigned</option>
          {people.map((p) => <option key={p} value={p}>{personName(p)}</option>)}
          {n.assignee && !people.includes(n.assignee) && <option value={n.assignee}>{personName(n.assignee)} (not on the team)</option>}
        </select>
        </div>
        {people.length <= 1 && <p className="hint">Add teammates with Share to assign work to them.</p>}
      </div>

      <div className="field field-dates">
        <div>
          <label htmlFor="f-start">Start</label>
          <input id="f-start" type="date" value={n.start ?? ''} onChange={(e) => patch({ start: e.target.value || null }, 'start')} />
        </div>
        <div>
          <label htmlFor="f-due" className={late ? 'late' : ''}>{r.leaf ? 'Due' : 'Deadline'}{late ? ' (overdue)' : ''}</label>
          <input id="f-due" type="date" value={n.due ?? ''} onChange={(e) => patch({ due: e.target.value || null }, 'due')} />
        </div>
      </div>

      <div className="field">
        <label htmlFor="f-notes">Notes</label>
        <textarea id="f-notes" rows={5} maxLength={10000} value={n.notes} onChange={(e) => patch({ notes: e.target.value }, 'notes')} />
      </div>

      <div className="inspector-actions">
        <button type="button" className="btn" onClick={() => addChildTo(id)}><Icon name="plus" size={14} /> Add inside</button>
        {id !== focusId && <button type="button" className="btn" onClick={() => focusOn(id)}><Icon name="target" size={14} /> Zoom in</button>}
        {n.parentId !== null && (
          <button type="button" className="btn btn-danger" onClick={() => removeNodeById(id)}><Icon name="trash" size={14} /> Delete</button>
        )}
      </div>

      <p className="inspector-meta">
        Added {formatDate(localDate(n.createdAt), today)}
        {n.completedAt !== null && `, completed ${formatDate(localDate(n.completedAt), today)}`}
      </p>
    </aside>
  );
}
