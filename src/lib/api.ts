import { create } from 'zustand';
import type { ProjectDoc, ProjectSummary } from '../../shared/model.ts';

const KEY = 'pm:key';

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

interface AuthState {
  locked: boolean;
  rejected: boolean;
  unlock: (key: string) => Promise<boolean>;
}

export const useAuth = create<AuthState>((set) => ({
  locked: false,
  rejected: false,
  unlock: async (key) => {
    const res = await fetch('/api/session', { headers: { Authorization: `Bearer ${key}` } }).catch(() => null);
    if (res?.ok) {
      localStorage.setItem(KEY, key);
      set({ locked: false, rejected: false });
      return true;
    }
    set({ rejected: true });
    return false;
  },
}));

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const key = localStorage.getItem(KEY);
  if (key) headers.Authorization = `Bearer ${key}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'Cannot reach the server');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401) useAuth.setState({ locked: true });
  if (!res.ok) throw new ApiError(res.status, typeof data.error === 'string' ? data.error : `Request failed (${res.status})`, data);
  return data as T;
}

export interface ProjectListItem {
  id: string;
  name: string;
  summary: ProjectSummary;
  version: number;
  createdAt: number;
  updatedAt: number;
}

export interface Stored {
  doc: ProjectDoc;
  version: number;
  updatedAt: number;
}

export const api = {
  list: () => request<{ projects: ProjectListItem[] }>('GET', '/projects').then((r) => r.projects),
  get: (id: string) => request<Stored>('GET', `/projects/${id}`),
  save: (id: string, doc: ProjectDoc, baseVersion: number) =>
    request<{ version: number; updatedAt: number }>('PUT', `/projects/${id}`, { doc, baseVersion }),
  remove: (id: string) => request<{ ok: true }>('DELETE', `/projects/${id}`),
};
