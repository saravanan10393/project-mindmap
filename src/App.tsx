import { useEffect } from 'react';
import { ConfirmHost, SignIn, Toasts, Unavailable } from './components/Overlays.tsx';
import { Home } from './components/Home.tsx';
import { ProjectView } from './components/ProjectView.tsx';
import { loadSession, useAuth } from './lib/api.ts';
import { useRoute } from './lib/router.ts';

export function App() {
  const status = useAuth((s) => s.status);
  const route = useRoute((s) => s.route);
  useEffect(() => {
    void loadSession();
  }, []);
  return (
    <>
      {status === 'checking' ? <main className="blank"><p className="muted">Opening Mindmap…</p></main>
        : status === 'out' ? <SignIn />
        : status === 'unavailable' ? <Unavailable />
        : route.name === 'home' ? <Home /> : <ProjectView key={route.id} route={route} />}
      <ConfirmHost />
      <Toasts />
    </>
  );
}
