import { useAppStore } from '../store/useAppStore';

export function ToastHost() {
  const toasts = useAppStore((s) => s.toasts);

  return (
    <div aria-live="polite" className="visually-hidden">
      {toasts.length > 0 ? toasts[toasts.length - 1].text : ''}
    </div>
  );
}
