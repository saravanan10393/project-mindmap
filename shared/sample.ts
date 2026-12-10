import { addChild, createDoc, newId, setProgress, setStatus, updateNode, type ProjectDoc, type Status } from './model.ts';

const DAY = 86_400_000;

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

type Spec = [title: string, items?: Spec[] | null, opts?: { s?: Status; p?: number; e?: number; from?: number; to?: number; ago?: number }];

const PLAN: Spec[] = [
  ['Discovery', [
    ['Interview eight customers', null, { s: 'done', e: 3, from: -40, to: -31, ago: 30 }],
    ['Map the current booking flow', null, { s: 'done', e: 2, from: -34, to: -28, ago: 27 }],
    ['Write the problem brief', null, { s: 'done', e: 1, from: -28, to: -25, ago: 24 }],
  ]],
  ['Design', [
    ['Booking flow', [
      ['Wireframes', null, { s: 'done', e: 3, from: -24, to: -17, ago: 16 }],
      ['Visual design', null, { s: 'done', e: 3, from: -17, to: -9, ago: 8 }],
      ['Prototype and test with five users', null, { p: 60, e: 2, from: -8, to: 2 }],
    ]],
    ['Design system updates', [
      ['Date picker', null, { s: 'done', e: 2, from: -15, to: -10, ago: 11 }],
      ['Empty states', null, { p: 30, e: 1, from: -6, to: 4 }],
    ]],
  ]],
  ['Build', [
    ['App', [
      ['Booking screens', null, { p: 45, e: 5, from: -7, to: 9 }],
      ['Offline drafts', null, { e: 3, from: 4, to: 14 }],
      ['Push reminders', null, { s: 'blocked', p: 20, e: 2, from: -3, to: -1 }],
    ]],
    ['API', [
      ['Availability endpoint', null, { s: 'done', e: 3, from: -12, to: -4, ago: 5 }],
      ['Payments integration', null, { p: 25, e: 5, from: -4, to: 12 }],
      ['Rate limiting', null, { e: 1, from: 10, to: 13 }],
    ]],
  ]],
  ['Quality', [
    ['Test plan', null, { s: 'done', e: 1, from: -10, to: -6, ago: 6 }],
    ['Regression pass on three devices', null, { e: 3, from: 14, to: 19 }],
    ['Accessibility audit', null, { e: 2, from: 12, to: 18 }],
  ]],
  ['Launch', [
    ['Store listing and screenshots', null, { e: 2, from: 15, to: 20 }],
    ['Release notes', null, { e: 1, from: 18, to: 21 }],
    ['Staged rollout to 10%', null, { e: 1, from: 22, to: 24 }],
  ]],
];

/** A half-finished project, dated around `today`, for a first look at the views. */
export function sampleDoc(id: string, today: string, now: number): ProjectDoc {
  let doc = createDoc(id, 'Booking app relaunch', now - 42 * DAY);
  const build = (parentId: string, specs: Spec[]) => {
    for (const [title, items, o = {}] of specs) {
      const nid = newId();
      const created = now - (o.from !== undefined ? Math.max(1, -o.from + 3) : 20) * DAY;
      doc = addChild(doc, parentId, title, Math.min(created, now), undefined, nid);
      if (items) {
        build(nid, items);
        continue;
      }
      doc = updateNode(doc, nid, {
        effort: o.e ?? 1,
        start: o.from === undefined ? null : addDays(today, o.from),
        due: o.to === undefined ? null : addDays(today, o.to),
      });
      if (o.p) doc = setProgress(doc, nid, o.p, now);
      if (o.s) doc = setStatus(doc, nid, o.s, now - (o.ago ?? 0) * DAY);
    }
  };
  build(doc.rootId, PLAN);
  return doc;
}
