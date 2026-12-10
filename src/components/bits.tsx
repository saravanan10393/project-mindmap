import { useEffect, useRef, useState, type ReactNode } from 'react';
import { percent, STATUSES, type Rollup, type Status } from '../../shared/model.ts';
import { cancelTitle, commitTitle, addChildTo } from '../lib/project.ts';
import { NEXT_LABEL, STATUS_LABEL } from '../lib/view.ts';
import { formatEffort } from '../lib/dates.ts';
import { initials, personHue, useProfile } from '../lib/people.ts';

const PATHS: Record<string, ReactNode> = {
  plus: <path d="M8 3v10M3 8h10" />,
  minus: <path d="M3 8h10" />,
  check: <path d="M3.5 8.5l3 3 6-7" />,
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  back: <path d="M10 3L5 8l5 5" />,
  chevron: <path d="M6 3l5 5-5 5" />,
  undo: <path d="M6 3L3 6l3 3M3 6h6a4 4 0 010 8H7" />,
  redo: <path d="M10 3l3 3-3 3M13 6H7a4 4 0 000 8h2" />,
  trash: <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />,
  target: <><circle cx="8" cy="8" r="5.5" /><circle cx="8" cy="8" r="1.5" /></>,
  up: <path d="M8 13V3M4 7l4-4 4 4" />,
  sun: <><circle cx="8" cy="8" r="3" /><path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M3 13l1-1M12 4l1-1" /></>,
  moon: <path d="M13 9.5A5.5 5.5 0 016.5 3 5.5 5.5 0 1013 9.5z" />,
  more: <><circle cx="3.5" cy="8" r=".8" /><circle cx="8" cy="8" r=".8" /><circle cx="12.5" cy="8" r=".8" /></>,
  clock: <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3.2l2 1.3" /></>,
  search: <><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></>,
  help: <><circle cx="8" cy="8" r="6" /><path d="M6.3 6.3a1.8 1.8 0 113 1.4c-.7.5-1.3.9-1.3 1.8M8 11.6v.2" /></>,
};

export function Icon({ name, size = 16 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

/** A progress ring. The arc is drawn from 12 o'clock; colour follows status. */
export function Ring({ size, stroke, value, status, children }: {
  size: number; stroke: number; value: number; status: Status; children?: ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none" />
        {value > 0 && (
          <circle className={`ring-arc s-${status}`} cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none"
            strokeDasharray={`${Math.max(c * value, 0.01)} ${c}`} strokeLinecap={value >= 1 ? 'butt' : 'round'}
            transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        )}
      </svg>
      {children}
    </span>
  );
}

/**
 * The small mark in front of every item. Tasks show their status (and act as
 * the status stepper when `onToggle` is given); branches show a progress ring.
 */
export function Mark({ r, size = 18, onToggle }: { r: Rollup; size?: number; onToggle?: () => void }) {
  const label = r.leaf ? STATUS_LABEL[r.status] : `${percent(r)}% complete`;
  const inner = r.leaf ? (
    <span className={`mark mark-leaf s-${r.status}`} style={{ width: size, height: size }}>
      {r.status === 'done' && <Icon name="check" size={size - 6} />}
      {r.status === 'blocked' && <Icon name="minus" size={size - 6} />}
      {r.status === 'doing' && <Ring size={size} stroke={2.5} value={Math.max(r.progress, 0.08)} status="doing" />}
    </span>
  ) : (
    <Ring size={size} stroke={size >= 28 ? 4 : 3} value={r.progress} status={r.status} />
  );
  if (!onToggle || !r.leaf) return <span className="mark-wrap" title={label} role="img" aria-label={label}>{inner}</span>;
  return (
    <button type="button" className="mark-wrap mark-button" title={`${label}. Click to ${NEXT_LABEL[r.status].toLowerCase()}`}
      aria-label={`${label}. ${NEXT_LABEL[r.status]}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}>
      {inner}
    </button>
  );
}

/** Effort split by task status. Segment widths are exact shares of total effort. */
export function StatusBar({ r, height = 8 }: { r: Rollup | { effort: number; effortBy: Record<Status, number> }; height?: number }) {
  const order: Status[] = ['done', 'doing', 'blocked', 'todo'];
  const total = r.effort || 1;
  return (
    <span className="statusbar" style={{ height }} role="img"
      aria-label={order.map((s) => `${STATUS_LABEL[s]} ${formatEffort(r.effortBy[s])}`).join(', ')}>
      {order.map((s) => r.effortBy[s] > 0 && (
        <span key={s} className={`seg s-${s}`} style={{ flexGrow: r.effortBy[s] / total }}
          title={`${STATUS_LABEL[s]}: ${formatEffort(r.effortBy[s])} effort`} />
      ))}
    </span>
  );
}

export function StatusLegend({ r }: { r: Rollup }) {
  return (
    <span className="legend">
      {STATUSES.map((s) => r.counts[s] > 0 && (
        <span key={s} className="legend-item"><i className={`dot s-${s}`} />{r.counts[s]} {STATUS_LABEL[s].toLowerCase()}</span>
      ))}
    </span>
  );
}

/**
 * A person: their Google photo once they have signed in, otherwise initials
 * on their own colour. Falls back to initials if the photo fails to load.
 */
export function Avatar({ email, size = 20 }: { email: string; size?: number }) {
  const profile = useProfile(email);
  const [broken, setBroken] = useState<string | null>(null);
  const label = profile.name ? `${profile.name} (${email})` : email;
  if (profile.picture && broken !== profile.picture) {
    return (
      <img className="avatar" src={profile.picture} alt={label} title={label} width={size} height={size}
        referrerPolicy="no-referrer" draggable={false} onError={() => setBroken(profile.picture)} />
    );
  }
  return (
    <span className="avatar" title={label} role="img" aria-label={label}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42), background: `var(--b${personHue(email)})` }}>
      {initials(email, profile.name)}
    </span>
  );
}

/** A tag, tinted by its own colour so the same tag looks the same everywhere. */
export function Tag({ tag, onRemove }: { tag: string; onRemove?: () => void }) {
  return (
    <span className="tag" style={{ '--tag': `var(--b${personHue(tag.toLowerCase())})` } as React.CSSProperties}>
      <span className="tag-text">{tag}</span>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove tag ${tag}`}><Icon name="close" size={10} /></button>
      )}
    </span>
  );
}

/** Up to `max` tags, then a count of the rest. */
export function Tags({ tags, max = 2 }: { tags: string[]; max?: number }) {
  if (tags.length === 0) return null;
  return (
    <span className="tags" title={tags.join(', ')}>
      {tags.slice(0, max).map((t) => <Tag key={t} tag={t} />)}
      {tags.length > max && <span className="tag tag-more">+{tags.length - max}</span>}
    </span>
  );
}

/** Inline title editor shared by the map and the outline. */
export function TitleInput({ id, initial, className }: { id: string; initial: string; className?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <input ref={ref} className={`title-input ${className ?? ''}`} defaultValue={initial} maxLength={200}
      placeholder="Name this item" aria-label="Item name" spellCheck={false}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => commitTitle(e.currentTarget.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') { e.preventDefault(); commitTitle(e.currentTarget.value); }
        else if (e.key === 'Escape') { e.preventDefault(); cancelTitle(); }
        else if (e.key === 'Tab' && !e.shiftKey) {
          e.preventDefault();
          const keep = e.currentTarget.value.trim() !== '';
          commitTitle(e.currentTarget.value);
          if (keep) addChildTo(id);
        }
      }} />
  );
}

export const displayTitle = (title: string) => title.trim() || 'Untitled';
