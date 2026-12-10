import { create } from 'zustand';
import { filterFromQuery, filterToQuery, NO_FILTER, type Filter } from '../../shared/filter.ts';

export const VIEWS = ['map', 'outline', 'board', 'timeline', 'trends'] as const;
export type ViewName = (typeof VIEWS)[number];

export type Route = { name: 'home' } | { name: 'project'; id: string; view: ViewName; focus: string | null; filter: Filter };

function parse(loc: Location): Route {
  const m = /^\/p\/([A-Za-z0-9_-]+)\/?$/.exec(loc.pathname);
  if (!m) return { name: 'home' };
  const q = new URLSearchParams(loc.search);
  const view = q.get('view') as ViewName | null;
  return { name: 'project', id: m[1]!, view: view && VIEWS.includes(view) ? view : 'map', focus: q.get('focus'), filter: filterFromQuery(q) };
}

export const useRoute = create<{ route: Route }>(() => ({ route: parse(window.location) }));

window.addEventListener('popstate', () => useRoute.setState({ route: parse(window.location) }));

export function navigate(url: string, replace = false) {
  if (url !== window.location.pathname + window.location.search) {
    window.history[replace ? 'replaceState' : 'pushState'](null, '', url);
  }
  useRoute.setState({ route: parse(window.location) });
}

export function projectUrl(id: string, view: ViewName = 'map', focus: string | null = null, filter: Filter = NO_FILTER) {
  const q = new URLSearchParams();
  if (view !== 'map') q.set('view', view);
  if (focus) q.set('focus', focus);
  filterToQuery(filter, q);
  const s = q.toString();
  return `/p/${id}${s ? `?${s}` : ''}`;
}
