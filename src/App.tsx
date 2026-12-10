import { ConfirmHost, Toasts, Unlock } from './components/Overlays.tsx';
import { Home } from './components/Home.tsx';
import { ProjectView } from './components/ProjectView.tsx';
import { useAuth } from './lib/api.ts';
import { useRoute } from './lib/router.ts';

export function App() {
  const locked = useAuth((s) => s.locked);
  const route = useRoute((s) => s.route);
  return (
    <>
      {locked ? <Unlock /> : route.name === 'home' ? <Home /> : <ProjectView key={route.id} route={route} />}
      <ConfirmHost />
      <Toasts />
    </>
  );
}
