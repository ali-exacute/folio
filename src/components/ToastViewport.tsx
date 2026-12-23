import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useApp } from '../store/app';

export function ToastViewport() {
  const toasts = useApp((state) => state.toasts);
  const dismiss = useApp((state) => state.dismissToast);
  return (
    <div className="toast-viewport" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => {
        const Icon = toast.tone === 'error' ? AlertCircle : toast.tone === 'success' ? CheckCircle2 : Info;
        return (
          <div key={toast.id} className={'toast toast-' + toast.tone} role={toast.tone === 'error' ? 'alert' : 'status'}>
            <Icon size={17} className="toast-icon" />
            <span className="toast-text">{toast.message}</span>
            <button type="button" className="toast-close" aria-label="Dismiss message" onClick={() => dismiss(toast.id)}>
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
