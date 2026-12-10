import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isInSubtree, moveNode, percent, type ProjectDoc, type Rollup } from '../../shared/model.ts';
import { Avatar, displayTitle, Icon, Mark, Tags, TitleInput } from '../components/bits.tsx';
import { measureText, resetMeasurements } from '../lib/measure.ts';
import { addChildTo, edit, focusOn, select, startRename } from '../lib/project.ts';
import { toggleCollapsed, cycleStatus, useView } from '../lib/view.ts';

const FONT = '500 14px "Geist Variable", system-ui, sans-serif';
const TAG_FONT = '500 11px "Geist Variable", system-ui, sans-serif';
const ROOT_FONT = '600 21px "Fraunces Variable", Georgia, serif';
const H = 36;
const ROOT_H = 60;
const HGAP = 56;
const VGAP = 10;

interface Placed {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 1: grows to the right of the centre, -1: to the left, 0: the centre itself. */
  side: -1 | 0 | 1;
  depth: number;
  parent: string | null;
}

function layout(doc: ProjectDoc, rollups: Map<string, Rollup>, focusId: string, editingId: string | null) {
  const placed = new Map<string, Placed>();
  const width = (id: string, root: boolean) => {
    const n = doc.nodes[id]!;
    const r = rollups.get(id)!;
    const text = measureText(displayTitle(n.title), root ? ROOT_FONT : FONT);
    const shownTags = n.tags.slice(0, 2);
    const tagW = shownTags.reduce((sum, t) => sum + Math.min(96, Math.ceil(measureText(t, TAG_FONT)) + 14) + 4, 0)
      + (n.tags.length > 2 ? 30 : 0) + (n.tags.length ? 4 : 0);
    const extras = tagW + (n.assignee ? 26 : 0) + (r.leaf ? 0 : 40) + (r.overdue > 0 ? 20 : 0) + (!r.leaf && r.counts.blocked > 0 ? 20 : 0);
    const w = Math.ceil(text) + (root ? 104 : 50) + extras;
    const min = id === editingId ? 200 : root ? 160 : 80;
    return Math.max(min, Math.min((root ? 460 : 320) + tagW, w));
  };
  const kids = (id: string) => (id === focusId || !doc.nodes[id]!.collapsed ? doc.nodes[id]!.children : []);
  const heights = new Map<string, number>();
  const block = (ids: string[]) => ids.reduce((s, c) => s + heights.get(c)!, 0) + VGAP * Math.max(0, ids.length - 1);
  const measure = (id: string): number => {
    const ch = kids(id);
    for (const c of ch) measure(c);
    const h = Math.max(H, block(ch));
    heights.set(id, h);
    return h;
  };
  const place = (id: string, parent: string, edge: number, top: number, side: 1 | -1, depth: number) => {
    const w = width(id, false);
    const sub = heights.get(id)!;
    const x = side === 1 ? edge : edge - w;
    placed.set(id, { id, x, y: top + sub / 2 - H / 2, w, h: H, side, depth, parent });
    const ch = kids(id);
    let y = top + (sub - block(ch)) / 2;
    for (const c of ch) {
      place(c, id, side === 1 ? x + w + HGAP : x - HGAP, y, side, depth + 1);
      y += heights.get(c)! + VGAP;
    }
  };

  const rootW = width(focusId, true);
  placed.set(focusId, { id: focusId, x: -rootW / 2, y: -ROOT_H / 2, w: rootW, h: ROOT_H, side: 0, depth: 0, parent: null });
  const top = kids(focusId);
  for (const c of top) measure(c);
  // Fill the right side until it holds half the height, then the left.
  const total = block(top);
  let split = top.length;
  if (top.length > 3) {
    let acc = 0;
    split = top.findIndex((c) => {
      acc += heights.get(c)! + VGAP;
      return acc >= total / 2;
    }) + 1;
  }
  const sides: [string[], 1 | -1][] = [[top.slice(0, split), 1], [top.slice(split), -1]];
  for (const [ids, side] of sides) {
    let y = -block(ids) / 2;
    for (const c of ids) {
      place(c, focusId, side * (rootW / 2 + HGAP + 8), y, side, 1);
      y += heights.get(c)! + VGAP;
    }
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of placed.values()) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x + p.w);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y + p.h);
  }
  return { placed, bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } };
}

function linkPath(a: Placed, b: Placed): string {
  const side = b.side || 1;
  const x1 = side === 1 ? a.x + a.w : a.x;
  const x2 = side === 1 ? b.x : b.x + b.w;
  const y1 = a.y + a.h / 2;
  const y2 = b.y + b.h / 2;
  const mx = (x1 + x2) / 2;
  return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
}

interface Camera { x: number; y: number; k: number }
const clampK = (k: number) => Math.max(0.25, Math.min(2, k));

export function MapView() {
  const ctx = useView();
  const { doc, rollups, focusId, selectedId, editing, branchOf, filterKey, offFilter } = ctx;
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, k: 1 });
  const [fontEpoch, setFontEpoch] = useState(0);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; target: string | null } | null>(null);
  const [showKeys, setShowKeys] = useState(false);

  useEffect(() => {
    let live = true;
    void document.fonts.ready.then(() => {
      if (!live) return;
      resetMeasurements();
      setFontEpoch(1);
    });
    return () => { live = false; };
  }, []);

  const { placed, bounds } = useMemo(
    () => layout(doc, rollups, focusId, editing?.id ?? null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, rollups, focusId, editing?.id, fontEpoch],
  );
  const latest = useRef({ placed, bounds, size, cam });
  latest.current = { placed, bounds, size, cam };

  useLayoutEffect(() => {
    const el = host.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = useCallback(() => {
    const { bounds: b, size: s } = latest.current;
    if (!s.w || !s.h) return;
    const k = clampK(Math.min(1, (s.w - 96) / b.w, (s.h - 96) / b.h));
    setCam({ k, x: s.w / 2 - k * (b.x + b.w / 2), y: s.h / 2 - k * (b.y + b.h / 2) });
  }, []);

  // Re-frame whenever the centre of the map changes or the canvas first gets a size.
  const ready = size.w > 0 && size.h > 0;
  useLayoutEffect(() => {
    if (ready) fit();
  }, [focusId, filterKey, ready, fontEpoch, fit]);

  // Keep the selected node on screen (keyboard navigation, new nodes).
  useEffect(() => {
    const { placed: pl, size: s, cam: c } = latest.current;
    const p = selectedId ? pl.get(selectedId) : undefined;
    if (!p || !s.w) return;
    const pad = 48;
    const left = c.x + p.x * c.k, right = c.x + (p.x + p.w) * c.k;
    const top = c.y + p.y * c.k, bottom = c.y + (p.y + p.h) * c.k;
    let dx = 0, dy = 0;
    if (left < pad) dx = pad - left; else if (right > s.w - pad) dx = s.w - pad - right;
    if (top < pad) dy = pad - top; else if (bottom > s.h - pad) dy = s.h - pad - bottom;
    if (dx || dy) setCam({ ...c, x: c.x + dx, y: c.y + dy });
  }, [selectedId, placed]);

  useEffect(() => {
    const el = host.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      setCam((c) => {
        if (!e.ctrlKey && !e.metaKey) return { ...c, x: c.x - e.deltaX, y: c.y - e.deltaY };
        const k = clampK(c.k * Math.exp(-e.deltaY * 0.01));
        const px = e.clientX - rect.left, py = e.clientY - rect.top;
        return { k, x: px - ((px - c.x) / c.k) * k, y: py - ((py - c.y) / c.k) * k };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const zoomBy = (f: number) => setCam((c) => {
    const k = clampK(c.k * f);
    const px = size.w / 2, py = size.h / 2;
    return { k, x: px - ((px - c.x) / c.k) * k, y: py - ((py - c.y) / c.k) * k };
  });

  // Arrow keys follow what is on screen: towards the centre is the parent, away is the first child.
  ctx.nav.current = (key) => {
    const p = selectedId ? placed.get(selectedId) : undefined;
    if (!p) return select(focusId);
    const all = [...placed.values()];
    const firstChild = (side?: number) =>
      all.find((q) => q.parent === p.id && (side === undefined || q.side === side))?.id;
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const dir = key === 'ArrowRight' ? 1 : -1;
      if (p.side === 0) return select(firstChild(dir) ?? p.id);
      if (dir !== p.side) return select(p.parent);
      const n = doc.nodes[p.id]!;
      if (n.children.length && n.collapsed) return void toggleCollapsed(p.id);
      return select(firstChild() ?? p.id);
    }
    const dir = key === 'ArrowDown' ? 1 : -1;
    const lane = all.filter((q) => q.side === p.side && q.depth === p.depth).sort((a, b) => a.y - b.y);
    const next = lane[lane.findIndex((q) => q.id === p.id) + dir];
    if (next) select(next.id);
  };
  useEffect(() => () => { ctx.nav.current = null; }, [ctx.nav]);

  const onBackgroundDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.map-node, .map-controls, .map-keys')) return;
    const start = { x: e.clientX, y: e.clientY, cam: latest.current.cam };
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      setCam({ ...start.cam, x: start.cam.x + dx, y: start.cam.y + dy });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!moved) select(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const onNodeDown = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    select(id);
    if (id === focusId || editing?.id === id) return;
    const start = { x: e.clientX, y: e.clientY };
    let active = false;
    let target: string | null = null;
    const move = (ev: PointerEvent) => {
      if (!active && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return;
      active = true;
      const over = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)
        ?.closest<HTMLElement>('[data-node]')?.dataset.node ?? null;
      target = over && !isInSubtree(doc, id, over) && doc.nodes[id]?.parentId !== over ? over : null;
      setDrag({ id, x: ev.clientX, y: ev.clientY, target });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setDrag(null);
      const dest = target;
      if (active && dest && ev.type === 'pointerup') edit((d) => moveNode(d, id, dest));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const nodes = [...placed.values()];
  const hostRect = drag ? host.current?.getBoundingClientRect() : null;
  const alone = nodes.length === 1;

  return (
    <div ref={host} className={`map ${drag ? 'is-dragging' : ''}`} onPointerDown={onBackgroundDown}>
      <div className="map-world" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})` }}>
        <svg className="map-links" aria-hidden="true">
          {nodes.map((p) => {
            const parent = p.parent ? placed.get(p.parent) : undefined;
            if (!parent) return null;
            const r = rollups.get(p.id)!;
            return (
              <path key={p.id} d={linkPath(parent, p)} className={r.complete ? 'is-done' : ''}
                style={{ stroke: `var(--b${Math.max(0, branchOf(p.id))})`, strokeWidth: p.depth === 1 ? 2.5 : 1.75 }} />
            );
          })}
        </svg>
        {nodes.map((p) => {
          const n = doc.nodes[p.id]!;
          const r = rollups.get(p.id)!;
          const isRoot = p.side === 0;
          const isEditing = editing?.id === p.id;
          const hidden = n.collapsed && !isRoot ? r.descendants : 0;
          const cls = [
            'map-node', isRoot ? 'is-root' : '', p.side === -1 ? 'is-left' : '',
            selectedId === p.id ? 'is-selected' : '', r.complete ? 'is-complete' : '',
            drag?.target === p.id ? 'is-target' : '', drag?.id === p.id ? 'is-lifted' : '', offFilter.has(p.id) ? 'is-off-filter' : '',
          ].join(' ');
          return (
            <div key={p.id} data-node={p.id} className={cls}
              style={{ left: p.x, top: p.y, width: p.w, height: p.h }}
              onPointerDown={(e) => onNodeDown(e, p.id)}
              onDoubleClick={() => startRename(p.id)}>
              <Mark r={r} size={isRoot ? 32 : 18} onToggle={() => { select(p.id); cycleStatus(p.id); }} />
              {isEditing
                ? <TitleInput id={p.id} initial={n.title} className="map-title" />
                : <span className="map-title" title={n.title}>{displayTitle(n.title)}</span>}
              <Tags tags={n.tags} />
              {n.assignee && <Avatar email={n.assignee} size={18} />}
              {!r.leaf && <span className="map-pct">{percent(r)}%</span>}
              {!r.leaf && r.counts.blocked > 0 && (
                <span className="flag flag-blocked" title={`${r.counts.blocked} blocked`}><Icon name="minus" size={10} /></span>
              )}
              {r.overdue > 0 && (
                <span className="flag flag-overdue" title={r.leaf ? 'Overdue' : `${r.overdue} overdue`}><Icon name="clock" size={12} /></span>
              )}
              {!isEditing && (
                <span className="map-node-tools">
                  {!r.leaf && !isRoot && (
                    <button type="button" className={`map-fold ${hidden ? 'is-folded' : ''}`}
                      title={hidden ? `Show ${hidden} hidden` : 'Fold'} aria-label={hidden ? `Show ${hidden} hidden items` : 'Fold branch'}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => toggleCollapsed(p.id)}>
                      {hidden || <Icon name="minus" size={10} />}
                    </button>
                  )}
                  {selectedId === p.id && (
                    <button type="button" className="map-add" title="Add inside (Tab)" aria-label="Add an item inside"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => addChildTo(p.id)}>
                      <Icon name="plus" size={12} />
                    </button>
                  )}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {alone && !editing && (
        <p className="map-hint">
          Select the centre and press <kbd>Tab</kbd> to add the first branch.
        </p>
      )}

      {drag && hostRect && (
        <div className="map-ghost" style={{ left: drag.x - hostRect.left + 12, top: drag.y - hostRect.top + 12 }}>
          {displayTitle(doc.nodes[drag.id]?.title ?? '')}
          <small>{drag.target ? `Move into “${displayTitle(doc.nodes[drag.target]!.title)}”` : 'Drop on an item to move it there'}</small>
        </div>
      )}

      <div className="map-controls">
        {doc.nodes[focusId]!.parentId && (
          <button type="button" className="btn btn-quiet" onClick={() => focusOn(doc.nodes[focusId]!.parentId)}>
            <Icon name="up" size={14} /> Up a level
          </button>
        )}
        <button type="button" className="btn btn-quiet btn-icon" onClick={() => zoomBy(1 / 1.25)} aria-label="Zoom out"><Icon name="minus" /></button>
        <button type="button" className="btn btn-quiet map-zoom" onClick={fit} title="Fit everything on screen">{Math.round(cam.k * 100)}%</button>
        <button type="button" className="btn btn-quiet btn-icon" onClick={() => zoomBy(1.25)} aria-label="Zoom in"><Icon name="plus" /></button>
        <button type="button" className="btn btn-quiet btn-icon" onClick={() => setShowKeys((v) => !v)} aria-label="Keyboard shortcuts" aria-expanded={showKeys}><Icon name="help" /></button>
      </div>

      {showKeys && (
        <dl className="map-keys">
          <div><dt><kbd>Tab</kbd></dt><dd>Add inside</dd></div>
          <div><dt><kbd>Enter</kbd></dt><dd>Add below</dd></div>
          <div><dt><kbd>F2</kbd></dt><dd>Rename (or double-click)</dd></div>
          <div><dt>Click the circle</dt><dd>Start, then done</dd></div>
          <div><dt><kbd>Space</kbd></dt><dd>Done / fold</dd></div>
          <div><dt><kbd>1</kbd>–<kbd>4</kbd></dt><dd>To do, in progress, blocked, done</dd></div>
          <div><dt><kbd>⌘ Enter</kbd></dt><dd>Zoom into item</dd></div>
          <div><dt><kbd>Esc</kbd></dt><dd>Up a level</dd></div>
          <div><dt><kbd>⌥ ↑ ↓</kbd></dt><dd>Reorder</dd></div>
          <div><dt><kbd>⌫</kbd></dt><dd>Delete</dd></div>
          <div><dt><kbd>⌘ Z</kbd></dt><dd>Undo</dd></div>
          <div><dt>Drag</dt><dd>Move into another item</dd></div>
        </dl>
      )}
    </div>
  );
}
