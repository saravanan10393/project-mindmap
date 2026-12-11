import { useEffect, useRef, useState } from 'react';
import { LIMITS, percent, setProgress, setStatus, setSubtreeDone, STATUSES, updateNode, type NodePatch } from '../../shared/model.ts';
import { formatDate, formatEffort, localDate } from '../lib/dates.ts';
import { addChildTo, edit, focusOn, removeNodeById, select } from '../lib/project.ts';
import { personName } from '../lib/people.ts';
import { STATUS_LABEL, useView } from '../lib/view.ts';
import { Avatar, Icon, Ring, StatusBar, StatusLegend, Tag } from './bits.tsx';

function TagField({ id, tags, known }: { id: string; tags: string[]; known: string[] }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { setText(''); setOpen(false); }, [id]);
  const full = tags.length >= LIMITS.tagsPerItem;
  const has = (list: string[], t: string) => list.some((x) => x.toLowerCase() === t.toLowerCase());
  const add = (raw: string) => {
    const typed = raw.split(',').map((t) => t.trim()).filter(Boolean)
      // Reuse the project's existing spelling, so "Urgent" and "urgent" stay one tag.
      .map((t) => known.find((k) => k.toLowerCase() === t.toLowerCase()) ?? t);
    if (typed.length) edit((d) => updateNode(d, id, { tags: [...tags, ...typed] }));
    setText('');
    setAt(0);
  };
  // The project's tags this item does not have yet, narrowed by what is typed.
  const typed = text.trim();
  const needle = typed.toLowerCase();
  const starts = (k: string) => (k.toLowerCase().startsWith(needle) ? 0 : 1);
  const matches = known.filter((k) => !has(tags, k) && k.toLowerCase().includes(needle))
    .sort((x, y) => starts(x) - starts(y)); // tags beginning with what was typed come first
  const canCreate = typed !== '' && !has(known, typed) && !has(tags, typed);
  const choices = [...matches.map((t) => ({ tag: t, isNew: false })), ...(canCreate ? [{ tag: typed, isNew: true }] : [])];
  const cur = Math.min(at, Math.max(0, choices.length - 1));
  return (
    <div className="tag-box" ref={box}
      onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) { setOpen(false); setText(''); } }}>
      <div className="tag-field" onClick={() => document.getElementById('f-tags')?.focus()}>
        {tags.map((t) => <Tag key={t} tag={t} onRemove={() => edit((d) => updateNode(d, id, { tags: tags.filter((x) => x !== t) }))} />)}
        {!full && (
          <input id="f-tags" value={text} maxLength={LIMITS.tagLength} autoComplete="off" spellCheck={false}
            role="combobox" aria-expanded={open && choices.length > 0} aria-controls="tag-choices" aria-autocomplete="list"
            aria-activedescendant={open && choices.length ? `tag-choice-${cur}` : undefined}
            placeholder={tags.length ? 'Add another' : 'Add a tag'}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onChange={(e) => {
              setOpen(true); setAt(0);
              if (e.target.value.includes(',')) add(e.target.value); else setText(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault(); e.stopPropagation();
                if (!open) return setOpen(true);
                if (choices.length) setAt((cur + (e.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                // Enter takes the highlighted choice once you have typed or moved; otherwise it does nothing.
                if (open && choices.length && (typed || at > 0)) add(choices[cur]!.tag); else if (typed) add(typed);
              } else if (e.key === 'Escape' && open && (choices.length > 0 || text)) {
                e.preventDefault(); e.stopPropagation();
                setOpen(false); setText('');
              } else if (e.key === 'Backspace' && text === '' && tags.length) {
                edit((d) => updateNode(d, id, { tags: tags.slice(0, -1) }));
              }
            }} />
        )}
      </div>
      {open && !full && choices.length > 0 && (
        <ul className="tag-choices" id="tag-choices" role="listbox" aria-label="Tags in this project">
          {choices.map((c, i) => (
            <li key={c.tag + (c.isNew ? ':new' : '')} id={`tag-choice-${i}`} role="option" aria-selected={i === cur}
              className={i === cur ? 'is-current' : ''}
              // Keep focus in the input so several tags can be picked in a row.
              onPointerDown={(e) => e.preventDefault()}
              onPointerMove={() => setAt(i)}
              onClick={() => add(c.tag)}>
              {c.isNew ? <>Create <Tag tag={c.tag} /></> : <Tag tag={c.tag} />}
            </li>
          ))}
        </ul>
      )}
      {open && !full && choices.length === 0 && known.length === 0 && <p className="hint">Type a tag and press Enter.</p>}
      {full && <p className="hint">An item can have up to {LIMITS.tagsPerItem} tags.</p>}
    </div>
  );
}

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
  const { doc, rollups, selectedId, focusId, today, people, tags: knownTags } = useView();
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
        {!r.leaf && n.assignee && <p className="hint">Covers every task inside that has no assignee of its own.</p>}
      </div>

      <div className="field">
        <label htmlFor="f-tags">Tags</label>
        <TagField id={id} tags={n.tags} known={knownTags} />
        {!r.leaf && n.tags.length > 0 && <p className="hint">Filtering by a branch's tag shows everything inside it.</p>}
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
