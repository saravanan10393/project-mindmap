/** "ravi.kumar@kissflow.com" → "ravi.kumar". Emails are the only thing known about teammates. */
export const personName = (email: string) => email.split('@')[0] || email;

export function initials(email: string): string {
  const parts = personName(email).split(/[._\-+]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0]![0]! + parts[1]![0]! : (parts[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

/** A stable colour slot (0–7) per person, so the same face is the same colour everywhere. */
export function personHue(email: string): number {
  let h = 0;
  for (let i = 0; i < email.length; i++) h = (h * 31 + email.charCodeAt(i)) >>> 0;
  return h % 8;
}
