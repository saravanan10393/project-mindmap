import { create } from 'zustand';

export interface Toast {
  id: number;
  message: string;
  action?: { label: string; run: () => void };
}

interface ConfirmRequest {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

interface UiState {
  toasts: Toast[];
  confirm: ConfirmRequest | null;
  theme: 'light' | 'dark';
}

const systemTheme = () => (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
const savedTheme = localStorage.getItem('pm:theme');

export const useUi = create<UiState>(() => ({
  toasts: [],
  confirm: null,
  theme: savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : systemTheme(),
}));

document.documentElement.dataset.theme = useUi.getState().theme;

export function toggleTheme() {
  const theme = useUi.getState().theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('pm:theme', theme);
  document.documentElement.dataset.theme = theme;
  useUi.setState({ theme });
}

let nextToast = 1;
export function toast(message: string, action?: Toast['action']) {
  const id = nextToast++;
  useUi.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, message, action }] }));
  setTimeout(() => dismissToast(id), action ? 7000 : 4000);
}
export const dismissToast = (id: number) => useUi.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

export function confirmDialog(req: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => {
    useUi.setState({
      confirm: {
        ...req,
        resolve: (ok) => {
          useUi.setState({ confirm: null });
          resolve(ok);
        },
      },
    });
  });
}
