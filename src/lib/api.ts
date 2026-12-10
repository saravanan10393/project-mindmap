import { create } from 'zustand';
import type { ProjectDoc, ProjectSummary } from '../../shared/model.ts';
import { remember, type Profile } from './people.ts';

localStorage.removeItem('pm:key'); // left over from the access-key sign-in this replaced

export class ApiError extends Error {
  /** 0 means the request never reached the server. */
  status: number;
  body: Record<string, unknown>;
  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export interface User {
  email: string;
  name: string;
  picture: string | null;
}

interface AuthState {
  /** checking: not asked yet. unavailable: the server could not say. */
  status: 'checking' | 'in' | 'out' | 'unavailable';
  user: User | null;
  /** The Google Workspace domain whose accounts may sign in. */
  domain: string;
  message: string;
}

export const useAuth = create<AuthState>(() => ({ status: 'checking', user: null, domain: '', message: '' }));

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the server');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401) {
    useAuth.setState((s) => ({ status: 'out', user: null, domain: typeof data.domain === 'string' ? data.domain : s.domain }));
  }
  if (!res.ok) throw new ApiError(res.status, typeof data.error === 'string' ? data.error : `Request failed (${res.status})`, data);
  return data as T;
}

export async function loadSession() {
  useAuth.setState({ status: 'checking', message: '' });
  try {
    const r = await request<{ user: User; domain: string }>('GET', '/session');
    remember([r.user]);
    useAuth.setState({ status: 'in', user: r.user, domain: r.domain });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return; // request() already recorded it
    useAuth.setState({ status: 'unavailable', message: (e as Error).message });
  }
}

/** Where the "Sign in with Google" button goes; returns to the current page afterwards. */
export function signInUrl() {
  const q = new URLSearchParams(window.location.search);
  q.delete('auth_error');
  const here = window.location.pathname + (q.size ? `?${q}` : '');
  return `/api/auth/login?next=${encodeURIComponent(here)}`;
}

export async function signOut() {
  await request('POST', '/auth/logout').catch(() => undefined);
  // Unsent edits cached in this browser belong to the person signing out.
  for (const key of Object.keys(localStorage)) if (key.startsWith('pm:doc:')) localStorage.removeItem(key);
  useAuth.setState({ status: 'out', user: null });
}

export type Role = 'owner' | 'member';

export interface ProjectListItem {
  id: string;
  name: string;
  summary: ProjectSummary;
  version: number;
  createdAt: number;
  updatedAt: number;
  owner: string;
  ownerProfile: Profile;
  role: Role;
  /** How many people it is shared with, not counting the owner. */
  members: number;
}

export interface Stored {
  doc: ProjectDoc;
  version: number;
  updatedAt: number;
  owner: string;
  role: Role;
}

export interface Team {
  owner: string;
  ownerProfile: Profile;
  members: (Profile & { addedAt: number })[];
}

const learn = (team: Team) => {
  remember([team.ownerProfile, ...team.members]);
  return team;
};

export const api = {
  list: () =>
    request<{ projects: ProjectListItem[] }>('GET', '/projects').then((r) => {
      remember(r.projects.map((p) => p.ownerProfile));
      return r.projects;
    }),
  get: (id: string) => request<Stored>('GET', `/projects/${id}`),
  /** The stored project, or `unchanged` when the server still holds `version`. */
  getIfNewer: (id: string, version: number) =>
    request<Stored | { unchanged: true }>('GET', `/projects/${id}?ifNewerThan=${version}`),
  save: (id: string, doc: ProjectDoc, baseVersion: number) =>
    request<{ version: number; updatedAt: number }>('PUT', `/projects/${id}`, { doc, baseVersion }),
  remove: (id: string) => request<{ ok: true }>('DELETE', `/projects/${id}`),
  team: (id: string) => request<Team>('GET', `/projects/${id}/members`).then(learn),
  addMember: (id: string, email: string) => request<Team>('POST', `/projects/${id}/members`, { email }).then(learn),
  /** Returns the remaining team, or null when you removed yourself and can no longer see it. */
  removeMember: (id: string, email: string) =>
    request<Team | { ok: true }>('DELETE', `/projects/${id}/members/${encodeURIComponent(email)}`)
      .then((r) => ('members' in r ? learn(r) : null)),
};
