import { describe, expect, it } from 'vitest';
import { addChild, computeRollups, createDoc, setStatus, updateNode, validateDoc, type ProjectDoc } from './model.ts';
import { applyFilter, facetCounts, filterFromQuery, filterToQuery, inherit, matchesFilter, NO_FILTER, type Filter } from './filter.ts';

const NOW = 1_800_000_000_000;
const TODAY = '2026-06-10';
const f = (p: Partial<Filter>): Filter => ({ ...NO_FILTER, ...p });
const ids = (d: ProjectDoc | null) => (d ? Object.keys(d.nodes).sort() : null);

/**
 * root
 * ├─ api   [backend] → ravi
 * │   ├─ auth      done
 * │   ├─ pay       doing, due 06-05 (overdue), [risky]
 * │   └─ limits    → mira, due 06-12
 * ├─ app
 * │   ├─ screens   → mira, [mobile], due 06-30
 * │   └─ offline   [mobile, risky]
 * └─ docs          (unassigned, no date)
 */
function project() {
  let d = createDoc('p', 'Launch', NOW, 'root');
  const add = (parent: string, id: string) => { d = addChild(d, parent, id, NOW, undefined, id); };
  add('root', 'api'); add('root', 'app'); add('root', 'docs');
  add('api', 'auth'); add('api', 'pay'); add('api', 'limits');
  add('app', 'screens'); add('app', 'offline');
  d = updateNode(d, 'api', { tags: ['Backend'], assignee: 'ravi@kissflow.com' });
  d = setStatus(d, 'auth', 'done', NOW);
  d = setStatus(d, 'pay', 'doing', NOW);
  d = updateNode(d, 'pay', { due: '2026-06-05', tags: ['risky'] });
  d = updateNode(d, 'limits', { assignee: 'mira@kissflow.com', due: '2026-06-12' });
  d = updateNode(d, 'screens', { assignee: 'mira@kissflow.com', tags: ['mobile'], due: '2026-06-30' });
  d = updateNode(d, 'offline', { tags: ['mobile', 'risky'] });
  return d;
}

describe('inheritance', () => {
  it('passes tags down, and assignees down until a task names its own', () => {
    const i = inherit(project());
    expect([...i.get('pay')!.tags].sort()).toEqual(['backend', 'risky']);
    expect(i.get('auth')!.assignee).toBe('ravi@kissflow.com');
    expect(i.get('limits')!.assignee).toBe('mira@kissflow.com');
    expect(i.get('docs')!.assignee).toBe('');
  });
});

describe('applyFilter', () => {
  const d = project();
  const run = (p: Partial<Filter>, keep?: string) => applyFilter(d, f(p), TODAY, keep);

  it('returns the project untouched when nothing is chosen', () => {
    expect(run({}).doc).toBe(d);
  });

  it('treats choices in one facet as alternatives', () => {
    expect(ids(run({ assignees: ['mira@kissflow.com'] }).doc)).toEqual(['api', 'app', 'limits', 'root', 'screens']);
    expect(ids(run({ assignees: ['mira@kissflow.com', ''] }).doc)).toEqual(['api', 'app', 'docs', 'limits', 'offline', 'root', 'screens']);
    expect(ids(run({ statuses: ['done', 'doing'] }).doc)).toEqual(['api', 'auth', 'pay', 'root']);
  });

  it('combines facets', () => {
    expect(ids(run({ assignees: ['ravi@kissflow.com'], tags: ['backend'] }).doc)).toEqual(['api', 'auth', 'pay', 'root']);
    expect(ids(run({ assignees: ['ravi@kissflow.com'], tags: ['backend'], due: 'overdue' }).doc)).toEqual(['api', 'pay', 'root']);
    expect(ids(run({ assignees: ['mira@kissflow.com'], tags: ['BACKEND'] }).doc)).toEqual(['api', 'limits', 'root']);
    expect(run({ assignees: ['ravi@kissflow.com'], tags: ['mobile'] }).doc).toBeNull();
  });

  it('matches any tag or all tags as asked', () => {
    expect(ids(run({ tags: ['mobile', 'risky'] }).doc)).toEqual(['api', 'app', 'offline', 'pay', 'root', 'screens']);
    expect(ids(run({ tags: ['mobile', 'risky'], tagMode: 'all' }).doc)).toEqual(['app', 'offline', 'root']);
    expect(ids(run({ tags: ['backend', 'risky'], tagMode: 'all' }).doc)).toEqual(['api', 'pay', 'root']);
  });

  it('filters by due date and by words in the title or a branch above', () => {
    expect(ids(run({ due: 'week' }).doc)).toEqual(['api', 'limits', 'root']);
    expect(ids(run({ due: 'none' }).doc)).toEqual(['api', 'app', 'auth', 'docs', 'offline', 'root']);
    expect(ids(run({ q: 'APP' }).doc)).toEqual(['app', 'offline', 'root', 'screens']);
    expect(ids(run({ q: 'api pay' }).doc)).toEqual(['api', 'pay', 'root']);
  });

  it('always yields a valid project whose figures count only matching tasks', () => {
    const r = run({ assignees: ['ravi@kissflow.com'] });
    expect(validateDoc(JSON.parse(JSON.stringify(r.doc))).ok).toBe(true);
    const roll = computeRollups(r.doc!, TODAY).get('root')!;
    expect(roll.leaves).toBe(2);
    expect(roll.counts).toEqual({ todo: 0, doing: 1, blocked: 0, done: 1 });
    expect(roll.overdue).toBe(1);
  });

  it('keeps the item in hand even when it stops matching, and says so', () => {
    const r = run({ statuses: ['done'] }, 'docs');
    expect(ids(r.doc)).toEqual(['api', 'auth', 'docs', 'root']);
    expect([...r.offFilter]).toEqual(['docs']);
    const branch = run({ statuses: ['done'] }, 'app');
    expect([...branch.offFilter].sort()).toEqual(['offline', 'screens']);
    expect(run({ statuses: ['done'] }, 'auth').offFilter.size).toBe(0);
    expect(matchesFilter(d, 'docs', f({ statuses: ['done'] }), TODAY)).toBe(false);
    expect(matchesFilter(d, 'auth', f({ statuses: ['done'] }), TODAY)).toBe(true);
  });
});

describe('facetCounts', () => {
  const d = project();
  it('counts each option against the other facets, not its own', () => {
    const c = facetCounts(d, 'root', f({ assignees: ['mira@kissflow.com'] }), TODAY);
    expect(c.total).toBe(6);
    // Choosing Mira does not shrink the assignee menu itself.
    expect(Object.fromEntries(c.assignees)).toEqual({ 'ravi@kissflow.com': 2, 'mira@kissflow.com': 2, '': 2 });
    // The other menus show what is left for Mira.
    expect(Object.fromEntries(c.tags)).toEqual({ backend: 1, mobile: 1 });
    expect(c.statuses).toEqual({ todo: 2, doing: 0, blocked: 0, done: 0 });
    expect(c.due).toEqual({ overdue: 0, week: 1, none: 0 });
  });
  it('agrees with what applying that option would show', () => {
    for (const base of [f({}), f({ tags: ['risky'] }), f({ statuses: ['todo'], due: 'none' })]) {
      const c = facetCounts(d, 'root', base, TODAY);
      for (const [who, n] of c.assignees) {
        const shown = applyFilter(d, { ...base, assignees: [who] }, TODAY).doc;
        expect(shown ? computeRollups(shown, TODAY).get('root')!.leaves : 0).toBe(n);
      }
    }
  });
  it('counts within the focused branch only', () => {
    expect(facetCounts(d, 'app', f({}), TODAY).total).toBe(2);
  });
});

describe('filter in the URL', () => {
  it('round-trips', () => {
    const filter = f({ q: 'pay now', assignees: ['ravi@kissflow.com', ''], tags: ['backend', 'risky'], tagMode: 'all', statuses: ['todo', 'blocked'], due: 'overdue' });
    const q = new URLSearchParams();
    filterToQuery(filter, q);
    expect(filterFromQuery(new URLSearchParams(q.toString()))).toEqual(filter);
    const none = new URLSearchParams();
    filterToQuery(NO_FILTER, none);
    expect(none.toString()).toBe('');
    expect(filterFromQuery(none)).toEqual(NO_FILTER);
  });
  it('drops what it cannot understand', () => {
    expect(filterFromQuery(new URLSearchParams('assignee=nonsense,none&status=todo,bogus&due=someday&match=maybe&tags=a,A,,b')))
      .toEqual(f({ assignees: [''], statuses: ['todo'], tags: ['a', 'b'] }));
  });
});
