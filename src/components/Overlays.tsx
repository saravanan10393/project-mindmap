import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../lib/api.ts';
import { dismissToast, useUi } from '../lib/ui.ts';

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.message}</span>
          {t.action && (
            <button type="button" onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>
          )}
        </div>
      ))}
    </div>
  );
}

export function Modal({ title, children, onCancel }: { title: string; children: React.ReactNode; onCancel?: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog ref={ref} className="modal" aria-labelledby="modal-title"
      onCancel={(e) => { e.preventDefault(); onCancel?.(); }}
      onKeyDown={(e) => e.stopPropagation()}>
      <h2 id="modal-title">{title}</h2>
      {children}
    </dialog>
  );
}

export function ConfirmHost() {
  const req = useUi((s) => s.confirm);
  if (!req) return null;
  return (
    <Modal title={req.title} onCancel={() => req.resolve(false)}>
      <p>{req.body}</p>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={() => req.resolve(false)}>Cancel</button>
        <button type="button" className={`btn ${req.danger ? 'btn-danger-solid' : 'btn-primary'}`} autoFocus onClick={() => req.resolve(true)}>
          {req.confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function Unlock() {
  const { unlock, rejected } = useAuth();
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const key = new FormData(e.currentTarget).get('key');
    if (typeof key !== 'string' || !key) return;
    setBusy(true);
    await unlock(key);
    setBusy(false);
  };
  return (
    <main className="unlock">
      <form onSubmit={submit}>
        <h1>Mindmap</h1>
        <p>This workspace is private. Enter the access key that was set when it was deployed.</p>
        <label htmlFor="key">Access key</label>
        <input id="key" name="key" type="password" autoComplete="current-password" autoFocus required />
        {rejected && <p className="late" role="alert">That key was not accepted. Check it and try again.</p>}
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Checking…' : 'Unlock'}</button>
      </form>
    </main>
  );
}
