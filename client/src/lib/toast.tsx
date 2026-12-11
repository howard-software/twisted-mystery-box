import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../components/ui/Icon";

type ToastKind = "info" | "success" | "error";

interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  title?: string;
  leaving: boolean;
}

interface ToastOptions {
  /** Bold first line; `message` becomes the detail under it. */
  title?: string;
}

interface ToastContextValue {
  push: (message: string, kind?: ToastKind, options?: ToastOptions) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

/** How long a toast stays; the bar along its bottom drains over this time. */
const TOAST_MS = 6500;
/** Matches the exit animation in index.css. */
const EXIT_MS = 220;

const ICONS: Record<ToastKind, IconName> = {
  success: "check",
  error: "alert",
  info: "info",
};

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.map((toast) => (toast.id === id ? { ...toast, leaving: true } : toast)));
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, EXIT_MS);
  }, []);

  const push = useCallback(
    (message: string, kind: ToastKind = "info", options: ToastOptions = {}) => {
      const id = nextId++;
      setToasts((current) => [...current.slice(-3), { id, kind, message, title: options.title, leaving: false }]);
      window.setTimeout(() => dismiss(id), TOAST_MS);
    },
    [dismiss],
  );

  const value = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`toast toast--${toast.kind}${toast.leaving ? " toast--leaving" : ""}`}
              style={{ ["--toast-ms" as string]: `${TOAST_MS}ms` }}
            >
              <span className="toast__icon" aria-hidden>
                <Icon name={ICONS[toast.kind]} size={14} strokeWidth={2.4} />
              </span>
              <span className="toast__text">
                {toast.title ? <strong>{toast.title}</strong> : null}
                <span>{toast.message}</span>
              </span>
              <button type="button" className="toast__close" aria-label="Dismiss" onClick={() => dismiss(toast.id)}>
                ×
              </button>
              <span className="toast__timer" aria-hidden />
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside <ToastProvider>");
  return context;
}
