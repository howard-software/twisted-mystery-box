import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** `lg` is for modals that carry a form plus detail (the create flow). */
  size?: "md" | "lg";
}

export function Modal({ open, onClose, title, children, footer, size = "md" }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  // Callers pass an inline closure; keeping it in a ref means the focus effect
  // only depends on `open`. Otherwise every keystroke in a form re-ran it and
  // the timer below moved the caret to the close button mid-typing.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previouslyFocused.current = document.activeElement as HTMLElement | null;
    const onKeyDown = (event: KeyboardEvent) => {
      // Stacked dialogs (a confirmation over a form) are portaled in order, so
      // only the last one is on top: let it own Escape and the Tab trap.
      const panels = document.querySelectorAll<HTMLElement>(".modal");
      if (panels.length > 1 && panels[panels.length - 1] !== panelRef.current) return;

      if (event.key === "Escape") {
        event.stopPropagation();
        onCloseRef.current();
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    // Focus the first form control if there is one; the close button is the
    // last resort, never the first thing to receive the caret.
    const timer = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const target =
        panel.querySelector<HTMLElement>("input:not([type=hidden]), textarea, select") ??
        panel.querySelector<HTMLElement>('button:not([aria-label="Close dialog"])');
      target?.focus();
    }, 30);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
      previouslyFocused.current?.focus();
    };
  }, [open]);

  if (!open) return null;

  // Portal to <body>: the backdrop is `position: fixed`, but the modal is often
  // rendered from inside the sticky topbar, which carries a `backdrop-filter`.
  // That makes the header the containing block for fixed descendants, so the
  // dialog would centre on the 118px-tall bar and hang off the top of the screen.
  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`modal${size === "lg" ? " modal--lg" : ""}`}
        role="dialog"
        aria-modal="true" aria-label={typeof title === "string" ? title : "Dialog"} ref={panelRef}>
        <div className="modal__header">
          <h2 className="modal__title">{title}</h2>
          <button className="btn btn--ghost btn--sm" onClick={onClose} aria-label="Close dialog">
            ✕
          </button>
        </div>
        <div className="modal__body">{children}</div>
        {footer ? <div className="card__footer">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
