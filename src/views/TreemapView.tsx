import { hierarchy, treemap, treemapSquarify } from 'd3-hierarchy';
import { useMemo, useRef } from 'react';
import { percent } from '../../shared/model.ts';
import { displayTitle } from '../components/bits.tsx';
import { focusOn, select } from '../lib/project.ts';
import { useSize } from '../lib/tree.ts';
import { STATUS_LABEL, useView } from '../lib/view.ts';

interface Datum { id: string; children?: Datum[]; value: number }

export function TreemapView() {
  const { doc, rollups, focusId, selectedId } = useView();
  const host = useRef<HTMLDivElement>(null);
  const size = useSize(host);

  const cells = useMemo(() => {
    if (size.w < 40 || size.h < 40) return [];
    const build = (id: string): Datum => {
      const n = doc.nodes[id]!;
      return n.children.length ? { id, value: 0, children: n.children.map(build) } : { id, value: n.effort };
    };
    const root = hierarchy(build(focusId)).sum((d) => d.value);
    treemap<Datum>().tile(treemapSquarify.ratio(1.4)).size([size.w, size.h]).round(true)
      .paddingInner(4).paddingOuter((d) => (d.depth === 0 ? 0 : 4))
      .paddingTop((d) => (d.depth === 0 ? 0 : 24))(root); // after paddingOuter, which would reset it
    return root.descendants().filter((d) => d.depth > 0) as unknown as
      { data: Datum; depth: number; x0: number; x1: number; y0: number; y1: number; children?: unknown[] }[];
  }, [doc, focusId, size.w, size.h]);

  return (
    <div className="treemap-wrap">
      <div className="treemap" ref={host}>
        {cells.map((c) => {
          const r = rollups.get(c.data.id)!;
          const n = doc.nodes[c.data.id]!;
          const w = c.x1 - c.x0, h = c.y1 - c.y0;
          const branch = !!c.children;
          const title = displayTitle(n.title);
          return (
            <div key={c.data.id}
              className={`tm-cell ${branch ? 'tm-branch' : `tm-leaf s-${r.status}`} ${selectedId === c.data.id ? 'is-selected' : ''}`}
              style={{ left: c.x0, top: c.y0, width: w, height: h }}
              title={branch ? `${title}: ${percent(r)}% of ${r.leaves} tasks` : `${title}: ${STATUS_LABEL[r.status]}${r.status === 'doing' || r.status === 'blocked' ? `, ${n.progress}%` : ''}`}
              onClick={(e) => { e.stopPropagation(); select(c.data.id); }}
              onDoubleClick={(e) => { e.stopPropagation(); if (branch) focusOn(c.data.id); }}>
              {branch ? (
                w > 60 && <span className="tm-head"><b>{title}</b><span>{percent(r)}%</span></span>
              ) : (
                <>
                  {r.status !== 'done' && n.progress > 0 && <span className="tm-progress" style={{ width: `${n.progress}%` }} />}
                  {w > 54 && h > 22 && <span className="tm-label">{title}</span>}
                </>
              )}
            </div>
          );
        })}
        {cells.length === 0 && size.w > 0 && <p className="view-empty">Nothing inside this item yet.</p>}
      </div>
      <p className="view-note">Each tile is a task, sized by effort and coloured by status. Double-click a group to zoom in.</p>
    </div>
  );
}
