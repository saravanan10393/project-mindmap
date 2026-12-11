import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DUE_FILTERS, isFiltering, type DueFilter, type FacetCounts, type Filter } from '../../shared/filter.ts';
import { STATUSES, type Status } from '../../shared/model.ts';
import { personName } from '../lib/people.ts';
import { clearFilter, setFilter } from '../lib/project.ts';
import { STATUS_LABEL } from '../lib/view.ts';
import { Avatar, Icon, Tag } from './bits.tsx';

const DUE_LABEL: Record<DueFilter, string> = { overdue: 'Overdue', week: 'Due in the next 7 days', none: 'No due date' };
const DUE_SHORT: Record<DueFilter, string> = { overdue: 'Overdue', week: 'Next 7 days', none: 'No date' };
const who = (email: string, me: string) => (email === '' ? 'Unassigned' : email === me ? `${personName(email)} (you)` : personName(email));

/** Plain words for the active filter, e.g. "assigned to Ravi, tagged backend, overdue". */
export function describeFilter(f: Filter, me: string): string {
  const parts: string[] = [];
  if (f.q.trim()) parts.push(`matching “${f.q.trim()}”`);
  if (f.assignees.length) {
    const named = f.assignees.filter((a) => a !== '').map((a) => (a === me ? 'you' : personName(a)));
    const all = [...(named.length ? [`assigned to ${named.join(' or ')}`] : []), ...(f.assignees.includes('') ? ['unassigned'] : [])];
    parts.push(all.join(' or '));
  }
  if (f.tags.length) parts.push(`tagged ${f.tags.join(f.tagMode === 'all' ? ' and ' : ' or ')}`);
  if (f.statuses.length) parts.push(f.statuses.map((s) => STATUS_LABEL[s].toLowerCase()).join(' or '));
  if (f.due) parts.push(DUE_LABEL[f.due].toLowerCase());
  return parts.join(', ');
}

function toggle<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

/** One facet: a button that says what is chosen, and a menu to change it. */
function Facet({ name, summary, open, onOpen, onClear, children }: {
  name: string; summary: string; open: boolean; onOpen: (open: boolean) => void; onClear: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onOpen(false); ref.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc, true); };
  }, [open, onOpen]);
  return (
    <div className={`facet ${summary ? 'is-on' : ''}`} ref={ref}>
      <button type="button" className="facet-button" aria-haspopup="true" aria-expanded={open} onClick={() => onOpen(!open)}>
        {name}{summary && <b>{summary}</b>}
        {!summary && <Icon name="chevron" size={10} />}
      </button>
      {summary && (
        <button type="button" className="facet-clear" aria-label={`Clear ${name.toLowerCase()} filter`} onClick={() => { onClear(); onOpen(false); }}>
          <Icon name="close" size={10} />
        </button>
      )}
      {open && <div className="facet-menu" role="group" aria-label={name}>{children}</div>}
    </div>
  );
}

function Option({ checked, count, onChange, children }: { checked: boolean; count: number; onChange: () => void; children: ReactNode }) {
  return (
    <label className={`facet-option ${count === 0 && !checked ? 'is-empty' : ''}`}>
      <input type="checkbox" checked={checked} onChange={onChange} />
      <span className="facet-option-label">{children}</span>
      <span className="num">{count}</span>
    </label>
  );
}

export function FilterBar({ filter, counts, people, tags, me, shown, offFilter }: {
  filter: Filter; counts: FacetCounts; people: string[]; tags: string[]; me: string;
  /** Tasks under the focus that match. */
  shown: number;
  /** Tasks on screen that do not match (the item in hand). */
  offFilter: number;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [text, setText] = useState(filter.q);
  useEffect(() => setText(filter.q), [filter.q]);
  const patch = (p: Partial<Filter>) => setFilter({ ...filter, ...p });
  const opener = (name: string) => (o: boolean) => setOpen(o ? name : null);
  const active = isFiltering(filter);

  // Offer everyone on the team, anyone who still has work here, and whoever is already chosen.
  const others = [...new Set([...people, ...counts.assignees.keys(), ...filter.assignees])].filter((e) => e !== '' && e !== me);
  const assignees = [...(me ? [me] : []), ...others, ''];
  const tagChoices = [...tags, ...filter.tags.filter((t) => !tags.some((k) => k.toLowerCase() === t.toLowerCase()))];
  const tagOn = (t: string) => filter.tags.some((x) => x.toLowerCase() === t.toLowerCase());
  const onlyMine = filter.assignees.length === 1 && filter.assignees[0] === me;

  const summaryOf = (items: string[]) => (items.length === 0 ? '' : items.length === 1 ? items[0]! : `${items.length} chosen`);

  return (
    <div className="filterbar" role="search" aria-label="Filter items">
      <label className="filter-search">
        <Icon name="search" size={14} />
        <span className="sr-only">Search items</span>
        <input id="filter-q" type="search" value={text} placeholder="Search" maxLength={100} autoComplete="off" spellCheck={false}
          onChange={(e) => { setText(e.target.value); patch({ q: e.target.value }); }}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); if (text) patch({ q: '' }); else e.currentTarget.blur(); } }} />
      </label>

      {me && (
        <button type="button" className={`facet-button facet-quick ${onlyMine ? 'is-on' : ''}`} aria-pressed={onlyMine}
          title="Only what is assigned to you" onClick={() => patch({ assignees: onlyMine ? [] : [me] })}>
          Mine
        </button>
      )}

      <Facet name="Assignee" open={open === 'assignee'} onOpen={opener('assignee')} onClear={() => patch({ assignees: [] })}
        summary={summaryOf(filter.assignees.map((a) => who(a, me)))}>
        {assignees.map((a) => (
          <Option key={a || 'none'} checked={filter.assignees.includes(a)} count={counts.assignees.get(a) ?? 0}
            onChange={() => patch({ assignees: toggle(filter.assignees, a) })}>
            {a ? <Avatar email={a} size={20} /> : <span className="avatar avatar-none" />}{who(a, me)}
          </Option>
        ))}
        <p className="facet-note">Assigning a branch covers everything inside it without an assignee of its own.</p>
      </Facet>

      {(
        <Facet name="Tags" open={open === 'tags'} onOpen={opener('tags')} onClear={() => patch({ tags: [] })}
          summary={filter.tags.length > 1 ? `${filter.tags.length}, ${filter.tagMode === 'all' ? 'all' : 'any'}` : summaryOf(filter.tags)}>
          {tagChoices.length === 0 && (
            <p className="facet-none">No tags in this project yet. Select an item and add tags in its details panel; they will appear here to filter by.</p>
          )}
          {tagChoices.map((t) => (
            <Option key={t} checked={tagOn(t)} count={counts.tags.get(t.toLowerCase()) ?? 0}
              onChange={() => patch({ tags: tagOn(t) ? filter.tags.filter((x) => x.toLowerCase() !== t.toLowerCase()) : [...filter.tags, t] })}>
              <Tag tag={t} />
            </Option>
          ))}
          {tagChoices.length > 1 && <fieldset className="facet-mode">
            <legend>When several are chosen, show items with</legend>
            <label><input type="radio" name="tagmode" checked={filter.tagMode === 'any'} onChange={() => patch({ tagMode: 'any' })} /> any of them</label>
            <label><input type="radio" name="tagmode" checked={filter.tagMode === 'all'} onChange={() => patch({ tagMode: 'all' })} /> all of them</label>
          </fieldset>}
        </Facet>
      )}

      <Facet name="Status" open={open === 'status'} onOpen={opener('status')} onClear={() => patch({ statuses: [] })}
        summary={summaryOf(filter.statuses.map((s) => STATUS_LABEL[s]))}>
        {STATUSES.map((s: Status) => (
          <Option key={s} checked={filter.statuses.includes(s)} count={counts.statuses[s]}
            onChange={() => patch({ statuses: STATUSES.filter((x) => (x === s ? !filter.statuses.includes(s) : filter.statuses.includes(x))) })}>
            <i className={`dot s-${s}`} />{STATUS_LABEL[s]}
          </Option>
        ))}
      </Facet>

      <Facet name="Due" open={open === 'due'} onOpen={opener('due')} onClear={() => patch({ due: '' })}
        summary={filter.due ? DUE_SHORT[filter.due] : ''}>
        {DUE_FILTERS.map((d) => (
          <Option key={d} checked={filter.due === d} count={counts.due[d]} onChange={() => patch({ due: filter.due === d ? '' : d })}>
            {DUE_LABEL[d]}
          </Option>
        ))}
      </Facet>

      {active && (
        <p className="filter-result" role="status">
          <span>
            <b>{shown}</b> of {counts.total} {counts.total === 1 ? 'task' : 'tasks'}
            {offFilter > 0 && <span className="muted" title="The item you are working on stays in view. It leaves when you select something else.">, plus {offFilter} in hand that no longer {offFilter === 1 ? 'matches' : 'match'}</span>}
          </span>
          <button type="button" className="link" onClick={clearFilter}>Clear all</button>
        </p>
      )}
    </div>
  );
}
