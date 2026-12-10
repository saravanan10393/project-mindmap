import { describe, expect, it } from 'vitest';
import {
  addChild, allTags, cleanTags, computeRollups, filterByTags, hasTagInPath, createDoc, moveNode, percent, removeNode, setProgress, setStatus, setSubtreeDone,
  STATUSES, subtreeIds, summarize, updateNode, validateDoc, isLeaf, type ProjectDoc,
} from './model.ts';
import { sampleDoc } from './sample.ts';

const NOW = 1_800_000_000_000;
const valid = (doc: ProjectDoc) => {
  const v = validateDoc(JSON.parse(JSON.stringify(doc)));
  if (!v.ok) throw new Error(v.error);
};

function tree() {
  let d = createDoc('p1', 'Root', NOW, 'root');
  d = addChild(d, 'root', 'A', NOW, undefined, 'a');
  d = addChild(d, 'root', 'B', NOW, undefined, 'b');
  d = addChild(d, 'a', 'A1', NOW, undefined, 'a1');
  d = addChild(d, 'a', 'A2', NOW, undefined, 'a2');
  return d;
}

describe('rollups', () => {
  it('weights progress by leaf effort at every level', () => {
    let d = tree();
    d = updateNode(d, 'a1', { effort: 3 });
    d = setStatus(d, 'a1', 'done', NOW);
    d = setProgress(d, 'b', 50, NOW);
    const r = computeRollups(d, '');
    expect(r.get('a')!.progress).toBeCloseTo(3 / 4);
    expect(r.get('root')!.effort).toBe(5);
    expect(r.get('root')!.progress).toBeCloseTo((3 + 0.5) / 5);
    expect(r.get('root')!.counts).toEqual({ todo: 1, doing: 1, blocked: 0, done: 1 });
    expect(r.get('a')!.status).toBe('doing');
    expect(r.get('root')!.leaves).toBe(3);
  });

  it('is complete only when every leaf is done, and percent never rounds to a lie', () => {
    let d = createDoc('p', 'R', NOW, 'root');
    for (let i = 0; i < 300; i++) d = addChild(d, 'root', `t${i}`, NOW, undefined, `t${i}`);
    d = setSubtreeDone(d, 'root', true, NOW);
    d = setStatus(d, 't0', 'todo', NOW);
    let r = computeRollups(d, '').get('root')!;
    expect(r.complete).toBe(false);
    expect(percent(r)).toBe(99);
    d = setSubtreeDone(d, 'root', false, NOW);
    d = setProgress(d, 't0', 1, NOW);
    r = computeRollups(d, '').get('root')!;
    expect(percent(r)).toBe(1);
    d = setSubtreeDone(d, 'root', true, NOW);
    r = computeRollups(d, '').get('root')!;
    expect(r.complete).toBe(true);
    expect(percent(r)).toBe(100);
    expect(r.status).toBe('done');
  });

  it('counts overdue items and spans dates upward', () => {
    let d = tree();
    d = updateNode(d, 'a1', { start: '2026-01-01', due: '2026-01-10' });
    d = updateNode(d, 'b', { due: '2026-03-01' });
    d = updateNode(d, 'a', { due: '2026-01-05' });
    let r = computeRollups(d, '2026-02-01');
    expect(r.get('root')!.overdue).toBe(2); // a1 and the branch deadline on a
    expect(r.get('root')!.spanStart).toBe('2026-01-01');
    expect(r.get('root')!.spanEnd).toBe('2026-03-01');
    d = setSubtreeDone(d, 'a', true, NOW);
    r = computeRollups(d, '2026-02-01');
    expect(r.get('root')!.overdue).toBe(0);
  });
});

describe('operations', () => {
  it('keeps status and progress in step', () => {
    let d = tree();
    d = setProgress(d, 'a1', 100, NOW);
    expect(d.nodes.a1).toMatchObject({ status: 'done', completedAt: NOW });
    d = setProgress(d, 'a1', 40, NOW);
    expect(d.nodes.a1).toMatchObject({ status: 'doing', progress: 40, completedAt: null });
    d = setStatus(d, 'a1', 'blocked', NOW);
    expect(d.nodes.a1).toMatchObject({ status: 'blocked', progress: 40 });
    d = setProgress(d, 'a1', 0, NOW);
    expect(d.nodes.a1!.status).toBe('blocked');
    d = setStatus(d, 'a1', 'done', NOW);
    d = setStatus(d, 'a1', 'doing', NOW);
    expect(d.nodes.a1).toMatchObject({ progress: 0, completedAt: null });
    valid(d);
  });

  it('ignores status changes on branches and resets a task that gains children', () => {
    let d = tree();
    expect(setStatus(d, 'a', 'done', NOW)).toBe(d);
    d = setStatus(d, 'b', 'done', NOW);
    d = addChild(d, 'b', 'B1', NOW, undefined, 'b1');
    expect(d.nodes.b).toMatchObject({ status: 'todo', progress: 0, completedAt: null });
    expect(computeRollups(d, '').get('b')!.progress).toBe(0);
    valid(d);
  });

  it('refuses to move a node into itself and keeps order on moves', () => {
    let d = tree();
    expect(moveNode(d, 'a', 'a1')).toBe(d);
    expect(moveNode(d, 'root', 'a')).toBe(d);
    d = moveNode(d, 'b', 'root', 0);
    expect(d.nodes.root!.children).toEqual(['b', 'a']);
    d = moveNode(d, 'a2', 'b');
    expect(d.nodes.b!.children).toEqual(['a2']);
    expect(d.nodes.a2!.parentId).toBe('b');
    valid(d);
  });

  it('removes whole subtrees and never the root', () => {
    let d = tree();
    expect(removeNode(d, 'root')).toBe(d);
    d = removeNode(d, 'a');
    expect(Object.keys(d.nodes).sort()).toEqual(['b', 'root']);
    valid(d);
  });

  it('keeps dates ordered', () => {
    let d = tree();
    d = updateNode(d, 'b', { start: '2026-05-10', due: '2026-05-01' });
    expect(d.nodes.b).toMatchObject({ start: '2026-05-01', due: '2026-05-01' });
    d = updateNode(d, 'b', { start: '2026-06-01' });
    expect(d.nodes.b!.due).toBe('2026-06-01');
    expect(updateNode(d, 'b', { due: 'nope' })).toBe(d);
    valid(d);
  });

  it('stays valid and consistent under a long random sequence of edits', () => {
    let seed = 42;
    const rnd = (n: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    let d = createDoc('p', 'R', NOW, 'root');
    let counter = 0;
    for (let i = 0; i < 4000; i++) {
      const ids = Object.keys(d.nodes);
      const id = ids[rnd(ids.length)]!;
      const other = ids[rnd(ids.length)]!;
      switch (rnd(8)) {
        case 0: case 1: d = addChild(d, id, `n${counter}`, NOW + i, rnd(4), `n${counter++}`); break;
        case 2: d = setStatus(d, id, STATUSES[rnd(4)]!, NOW + i); break;
        case 3: d = setProgress(d, id, rnd(120) - 10, NOW + i); break;
        case 4: d = moveNode(d, id, other, rnd(5)); break;
        case 5: if (rnd(4) === 0) d = removeNode(d, id); break;
        case 6: d = updateNode(d, id, { effort: rnd(900) / 100, due: `2026-0${1 + rnd(9)}-1${rnd(10)}`, start: rnd(2) ? `2026-0${1 + rnd(9)}-0${1 + rnd(9)}` : null }); break;
        case 7: d = setSubtreeDone(d, id, rnd(2) === 0, NOW + i); break;
      }
      if (i % 50 === 0) {
        valid(d);
        const r = computeRollups(d, '2026-05-05');
        const leaves = subtreeIds(d, d.rootId).map((x) => d.nodes[x]!).filter(isLeaf);
        const effort = leaves.reduce((s, n) => s + n.effort, 0);
        const done = leaves.reduce((s, n) => s + (n.effort * n.progress) / 100, 0);
        const root = r.get(d.rootId)!;
        expect(root.effort).toBeCloseTo(effort, 6);
        expect(root.doneEffort).toBeCloseTo(done, 6);
        expect(root.leaves).toBe(leaves.length);
        expect(root.counts.todo + root.counts.doing + root.counts.blocked + root.counts.done).toBe(leaves.length);
        for (const [nid, x] of r) {
          expect(x.progress).toBeGreaterThanOrEqual(0);
          expect(x.progress).toBeLessThanOrEqual(1);
          expect(percent(x) === 100).toBe(x.complete);
          expect(x.complete).toBe(subtreeIds(d, nid).map((y) => d.nodes[y]!).filter(isLeaf).every((n) => n.status === 'done'));
        }
      }
    }
    valid(d);
    expect(Object.keys(d.nodes).length).toBeGreaterThan(50);
  });
});

describe('validation', () => {
  it('accepts the sample project and summarises it', () => {
    const d = sampleDoc('demo', '2026-12-10', NOW);
    valid(d);
    const s = summarize(d);
    expect(s.leaves).toBe(20);
    expect(s.progress).toBeGreaterThan(0.3);
    expect(s.progress).toBeLessThan(0.7);
  });

  it('rejects broken structure and inconsistent fields', () => {
    const base = () => JSON.parse(JSON.stringify(tree()));
    const bad = (mutate: (d: any) => void) => {
      const d = base();
      mutate(d);
      return validateDoc(d).ok;
    };
    expect(validateDoc(base()).ok).toBe(true);
    expect(bad((d) => { d.nodes.a1.parentId = 'b'; })).toBe(false);
    expect(bad((d) => { d.nodes.a.children.push('a1'); })).toBe(false);
    expect(bad((d) => { d.nodes.root.children = ['a']; })).toBe(false); // b orphaned
    expect(bad((d) => { d.nodes.a1.status = 'done'; })).toBe(false);
    expect(bad((d) => { d.nodes.a1.progress = 50; })).toBe(false);
    expect(bad((d) => { d.nodes.a.status = 'doing'; })).toBe(false);
    expect(bad((d) => { d.nodes.a1.effort = 0; })).toBe(false);
    expect(bad((d) => { d.nodes.a1.due = '2026-02-30'; })).toBe(false);
    expect(bad((d) => { d.nodes.x = { ...d.nodes.a1, id: 'x', parentId: 'y', children: ['y'] }; d.nodes.y = { ...d.nodes.a1, id: 'y', parentId: 'x', children: ['x'] }; })).toBe(false);
    expect(bad((d) => { d.schema = 2; })).toBe(false);
    expect(validateDoc(null).ok).toBe(false);
  });

  it('reads documents saved before assignees existed and checks new ones', () => {
    const old = JSON.parse(JSON.stringify(tree()));
    for (const n of Object.values<any>(old.nodes)) delete n.assignee;
    const v = validateDoc(old);
    expect(v.ok && v.doc.nodes.a1!.assignee).toBe(null);
    let d = updateNode(tree(), 'a1', { assignee: 'Ravi@Kissflow.com' });
    expect(d.nodes.a1!.assignee).toBe('ravi@kissflow.com');
    expect(updateNode(d, 'a1', { assignee: 'not an email' })).toBe(d);
    d = updateNode(d, 'a1', { assignee: null });
    expect(d.nodes.a1!.assignee).toBe(null);
    const bad = JSON.parse(JSON.stringify(d));
    bad.nodes.a1.assignee = 'x';
    expect(validateDoc(bad).ok).toBe(false);
  });
});

describe('tags', () => {
  it('cleans, dedupes without regard to case, and bounds tags', () => {
    expect(cleanTags(['  Front   end ', 'front end', 'a,b', '', 'x'.repeat(50)])).toEqual(['Front end', 'a b', 'x'.repeat(30)]);
    expect(cleanTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(10);
    let d = updateNode(tree(), 'a1', { tags: ['v2', 'V2', ' urgent '] });
    expect(d.nodes.a1!.tags).toEqual(['v2', 'urgent']);
    expect(updateNode(d, 'a1', { tags: ['v2', 'urgent'] })).toBe(d);
    valid(d);
    const old = JSON.parse(JSON.stringify(d));
    delete old.nodes.b.tags;
    const v = validateDoc(old);
    expect(v.ok && v.doc.nodes.b!.tags).toEqual([]);
    for (const bad of [['a', 'A'], [' a'], [''], 'a', [1], Array.from({ length: 11 }, (_, i) => `t${i}`)]) {
      const x = JSON.parse(JSON.stringify(d));
      x.nodes.a1.tags = bad;
      expect(validateDoc(x).ok).toBe(false);
    }
  });

  it('filters to tagged items, what is inside them, and the path above them', () => {
    let d = tree(); // root > a > (a1, a2), b
    d = addChild(d, 'a1', 'deep', NOW, undefined, 'a1x');
    d = updateNode(d, 'a1', { tags: ['v2'] });
    d = updateNode(d, 'b', { tags: ['Ops'] });
    d = updateNode(d, 'a2', { effort: 5 });
    const f = filterByTags(d, ['V2'])!;
    expect(Object.keys(f.nodes).sort()).toEqual(['a', 'a1', 'a1x', 'root']);
    expect(f.nodes.a!.children).toEqual(['a1']);
    valid(f);
    expect(filterByTags(d, ['v2', 'ops'])!.nodes.b).toBeDefined();
    expect(filterByTags(d, ['nope'])).toBeNull();
    expect(filterByTags(d, [])).toBe(d);
    // Figures describe only the filtered work: a2 (effort 5, not tagged) no longer counts.
    d = setStatus(d, 'a1x', 'done', NOW);
    expect(computeRollups(d, '').get('root')!.progress).toBeCloseTo(1 / 7);
    const r = computeRollups(filterByTags(d, ['v2'])!, '').get('root')!;
    expect(r.leaves).toBe(1);
    expect(r.complete).toBe(true);
    expect(hasTagInPath(d, 'a1x', ['v2'])).toBe(true);
    expect(hasTagInPath(d, 'a2', ['v2'])).toBe(false);
    expect(allTags(d)).toEqual([{ tag: 'Ops', count: 1 }, { tag: 'v2', count: 1 }]);
  });
});
