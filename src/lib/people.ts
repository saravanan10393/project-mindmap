import { create } from 'zustand';

/** What is known about a person. Name and photo exist only once they have signed in. */
export interface Profile {
  email: string;
  name: string | null;
  picture: string | null;
}

/** Everyone this browser has learned about, from the session, project lists and teams. */
export const usePeople = create<{ byEmail: Record<string, Profile> }>(() => ({ byEmail: {} }));

export function remember(profiles: (Profile | null | undefined)[]) {
  const known = usePeople.getState().byEmail;
  const next = { ...known };
  let changed = false;
  for (const p of profiles) {
    if (!p?.email) continue;
    const old = known[p.email];
    // A listing that knows less (no name yet) never erases what another one supplied.
    const merged = { email: p.email, name: p.name ?? old?.name ?? null, picture: p.picture ?? old?.picture ?? null };
    if (!old || old.name !== merged.name || old.picture !== merged.picture) {
      next[p.email] = merged;
      changed = true;
    }
  }
  if (changed) usePeople.setState({ byEmail: next });
}

export const useProfile = (email: string): Profile =>
  usePeople((s) => s.byEmail[email]) ?? { email, name: null, picture: null };

const localPart = (email: string) => email.split('@')[0] || email;

/** Their Google name if they have signed in, otherwise the part of the address before the @. */
export const personName = (email: string) => usePeople.getState().byEmail[email]?.name || localPart(email);

export function initials(email: string, name?: string | null): string {
  const parts = (name || localPart(email)).split(/[\s._\-+]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0]![0]! + parts[1]![0]! : (parts[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

/** A stable colour slot (0–7) per person, so the same face is the same colour everywhere. */
export function personHue(email: string): number {
  let h = 0;
  for (let i = 0; i < email.length; i++) h = (h * 31 + email.charCodeAt(i)) >>> 0;
  return h % 8;
}
