import { hierarchy, partition, type HierarchyRectangularNode } from 'd3-hierarchy';
import { arc as d3arc } from 'd3-shape';
import { useMemo, useRef, useState } from 'react';
import { percent } from '../../shared/model.ts';
import { displayTitle } from '../components/bits.tsx';
import { focusOn, select } from '../lib/project.ts';
import { useSize } from '../lib/tree.ts';
import { useView } from '../lib/view.ts';

interface Datum { id: string; children?: Datum[]; value: number }
type Arc = HierarchyRectangularNode<Datum>;
const MAX_DEPTH = 5;

export function SunburstView() {
  const { doc, rollups, focusId, selectedId } = useView();
  const host = useRef<HTMLDivElement>(null);
  const size = useSize(host);
  const [hover, setHover] = useState<string | null>(null);

  const root = useMemo(() => {
    const build = (id: string, depth: number): Datum => {
      const n = doc.nodes[id]!;
      const open = depth < MAX_DEPTH && n.children.length > 0;
      return open
        ? { id, value: 0, children: n.children.map((c) => build(c, depth + 1)) }
        : { id, value: rollups.get(id)!.effort };
    };
    const h = hierarchy(build(focusId, 0)).sum((d) => d.value);
    return partition<Datum>().size([2 * Math.PI, 1])(h);
  }, [doc, rollups, focusId]);

  const R = Math.max(0, Math.min(size.w, size.h) / 2 - 16);
  const hole = Math.max(64, R * 0.3);
  const band = root.height ? (R - hole) / root.height : 0;
  const arcs = root.descendants().filter((d) => d.depth > 0);
  const shape = d3arc<{ a0: number; a1: number; depth: number }>()
    .startAngle((d) => d.a0).endAngle((d) => d.a1)
    .innerRadius((d) => hole + (d.depth - 1) * band + 1.5)
    .outerRadius((d) => hole + d.depth * band - 1.5)
    .padAngle(0.008).padRadius(hole).cornerRadius(3);

  const shownId = hover ?? (selectedId && doc.nodes[selectedId] ? selectedId : focusId);
  const shown = rollups.get(shownId)!;
  const parentId = doc.nodes[focusId]!.parentId;

  const label = (d: Arc) => {
    const mid = (d.x0 + d.x1) / 2;
    const r = hole + (d.depth - 0.5) * band;
    const room = (d.x1 - d.x0) * r - 10;
    const text = displayTitle(doc.nodes[d.data.id]!.title);
    if (band < 22 || room < 36) return null;
    const fit = Math.floor(room / 6.6);
    const deg = (mid * 180) / Math.PI;
    const flip = deg > 90 && deg < 270;
    return (
      <text className="sb-label" transform={`translate(${Math.sin(mid) * r},${-Math.cos(mid) * r}) rotate(${flip ? deg + 180 : deg})`}
        textAnchor="middle" dominantBaseline="central">
        {text.length > fit ? `${text.slice(0, Math.max(1, fit - 1))}…` : text}
      </text>
    );
  };

  return (
    <div className="sunburst" ref={host}>
      {R > 80 && (
        <svg width={size.w} height={size.h} viewBox={`${-size.w / 2} ${-size.h / 2} ${size.w} ${size.h}`}
          role="img" aria-label="Sunburst of the focused branch. Arc width is effort; the filled part is progress.">
          {arcs.map((d) => {
            const r = rollups.get(d.data.id)!;
            const geo = { a0: d.x0, a1: d.x1, depth: d.depth };
            return (
              <g key={d.data.id} className={`sb-arc ${r.leaf ? '' : 'is-branch'} ${selectedId === d.data.id ? 'is-selected' : ''} ${r.leaf && r.status === 'blocked' ? 'is-blocked' : ''}`}
                onPointerEnter={() => setHover(d.data.id)} onPointerLeave={() => setHover(null)}
                onClick={() => select(d.data.id)} onDoubleClick={() => !r.leaf && focusOn(d.data.id)}>
                <path className="sb-track" d={shape(geo) ?? ''} />
                {r.progress > 0 && (
                  <path className={`sb-fill s-${r.status}`} d={shape({ ...geo, a1: d.x0 + (d.x1 - d.x0) * r.progress }) ?? ''} />
                )}
                <path className="sb-outline" d={shape(geo) ?? ''} />
                {label(d)}
              </g>
            );
          })}
          <g className={`sb-centre ${parentId ? 'is-link' : ''}`} onClick={() => (parentId ? focusOn(parentId) : select(focusId))}>
            <circle r={hole - 6} />
            <text className="sb-pct" y={-12} textAnchor="middle" dominantBaseline="central">{percent(shown)}%</text>
            <text className="sb-name" y={20} textAnchor="middle">
              {(() => { const t = displayTitle(doc.nodes[shownId]!.title); const fit = Math.floor((hole * 1.5) / 6.4); return t.length > fit ? `${t.slice(0, fit - 1)}…` : t; })()}
            </text>
            <text className="sb-sub" y={38} textAnchor="middle">
              {shown.leaf ? `${Math.round(shown.effort * 100) / 100} effort` : `${shown.counts.done} of ${shown.leaves} tasks done`}
            </text>
          </g>
        </svg>
      )}
      <p className="view-note">
        {arcs.length === 0
          ? 'Nothing inside this item yet. Add items in the map and they appear here as rings.'
          : `Each ring is one level down. Wider arcs hold more effort; the filled part is done. Double-click an arc to zoom in${parentId ? ', click the centre to go up' : ''}.`}
      </p>
    </div>
  );
}
