import { useState, type FormEvent } from 'react';
import { useAuth } from '../lib/api.ts';
import { usePeople } from '../lib/people.ts';
import { addMember, loadTeam, removeMember, useProject } from '../lib/project.ts';
import { navigate } from '../lib/router.ts';
import { toast } from '../lib/ui.ts';
import { Avatar } from './bits.tsx';
import { Modal } from './Overlays.tsx';

export function ShareDialog({ name, onClose }: { name: string; onClose: () => void }) {
  const team = useProject((s) => s.team);
  const role = useProject((s) => s.role);
  const me = useAuth((s) => s.user?.email ?? '');
  const domain = useAuth((s) => s.domain);
  const known = usePeople((s) => s.byEmail);
  const personName = (email: string) => known[email]?.name || email.split('@')[0];
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const email = String(new FormData(form).get('email') ?? '').trim();
    if (!email) return;
    void run(async () => {
      await addMember(email);
      form.reset();
    });
  };

  const leave = () => run(async () => {
    await removeMember(me);
    onClose();
    navigate('/');
    toast(`You left “${name}”`);
  });

  return (
    <Modal title={`Share “${name}”`} onCancel={onClose}>
      <p>People you add can open and edit this project, and can be assigned tasks in it.</p>

      {role === 'owner' && (
        <form className="share-add" onSubmit={submit}>
          <label htmlFor="share-email" className="sr-only">Teammate's email</label>
          <input id="share-email" name="email" type="email" required autoComplete="off" autoFocus
            placeholder={domain ? `name@${domain}` : 'Email address'} />
          <button type="submit" className="btn btn-primary" disabled={busy}>Add</button>
        </form>
      )}
      {error && <p className="late" role="alert">{error}</p>}

      {team === null ? (
        <p className="muted">Loading the team… <button type="button" className="link" onClick={() => void loadTeam()}>Try again</button></p>
      ) : (
        <ul className="share-list">
          <li>
            <Avatar email={team.owner} size={28} />
            <span className="share-who"><b>{personName(team.owner)}{team.owner === me && ' (you)'}</b><small>{team.owner}</small></span>
            <span className="muted">Owner</span>
          </li>
          {team.members.map((m) => (
            <li key={m.email}>
              <Avatar email={m.email} size={28} />
              <span className="share-who"><b>{personName(m.email)}{m.email === me && ' (you)'}</b><small>{m.email}{!m.name && ', has not signed in yet'}</small></span>
              {role === 'owner' && (
                <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run(() => removeMember(m.email))}>Remove</button>
              )}
              {role !== 'owner' && m.email === me && (
                <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void leave()}>Leave</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {role !== 'owner' && <p className="hint">Only the owner can add or remove people.</p>}

      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>Done</button>
      </div>
    </Modal>
  );
}
