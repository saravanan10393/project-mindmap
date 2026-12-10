import { useEffect, useRef } from 'react';
import { loadSession, signInUrl, useAuth } from '../lib/api.ts';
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

const SIGN_IN_ERRORS: Record<string, (domain: string) => string> = {
  domain: (d) => `That Google account is not a ${d || 'work'} account. Choose your ${d || 'work'} account and try again.`,
  unverified: () => 'That Google account has no verified email address, so it cannot be used here.',
  cancelled: () => 'Sign-in was cancelled.',
  invalid: () => 'Sign-in did not complete. Try again.',
};

export function SignIn() {
  const domain = useAuth((s) => s.domain);
  const code = new URLSearchParams(window.location.search).get('auth_error');
  const error = code ? (SIGN_IN_ERRORS[code] ?? SIGN_IN_ERRORS.invalid!)(domain) : '';
  return (
    <main className="unlock">
      <div className="signin">
        <h1>Mindmap</h1>
        <p>Sign in with your {domain ? `${domain} ` : ''}Google account to open your projects.</p>
        {error && <p className="late" role="alert">{error}</p>}
        <a className="btn btn-primary" href={signInUrl()}>Sign in with Google</a>
      </div>
    </main>
  );
}

export function Unavailable() {
  const message = useAuth((s) => s.message);
  return (
    <main className="blank">
      <h1>Mindmap could not start</h1>
      <p>{message}</p>
      <p><button type="button" className="btn" onClick={() => void loadSession()}>Try again</button></p>
    </main>
  );
}
