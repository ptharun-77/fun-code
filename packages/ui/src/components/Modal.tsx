import { type ReactElement, type ReactNode, useEffect, useId, useRef } from 'react';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  maxWidthClassName?: string;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  maxWidthClassName = 'max-w-lg',
}: ModalProps): ReactElement | null {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const previousActiveElementRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const previousActive =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    previousActiveElementRef.current = previousActive;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const dialog = dialogRef.current;
    if (dialog) {
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) {
          dialog.showModal();
        }
      } else {
        dialog.setAttribute('open', '');
      }
    }

    closeButtonRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      if (dialog) {
        if (typeof dialog.close === 'function' && dialog.open) {
          dialog.close();
        } else {
          dialog.removeAttribute('open');
        }
      }
      const returnTarget = previousActiveElementRef.current;
      previousActiveElementRef.current = null;
      if (returnTarget && returnTarget.isConnected) {
        queueMicrotask(() => {
          returnTarget.focus();
        });
      }
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          onClose();
        }
      }}
      className={`m-auto flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col overflow-hidden ${maxWidthClassName} rounded-2xl border border-fc-border bg-fc-card p-0 text-fc-ink shadow-fc-elevated backdrop:bg-slate-950/40 backdrop:backdrop-blur-[2px]`}
    >
      <div className="flex shrink-0 items-start justify-between gap-4 border-b border-fc-border px-6 py-4">
        <div className="min-w-0 space-y-1">
          <h2 id={titleId} className="font-display text-lg font-bold text-fc-ink">
            {title}
          </h2>
          {description ? (
            <p id={descriptionId} className="text-xs text-fc-ink-secondary">
              {description}
            </p>
          ) : null}
        </div>
        <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fc-ink-muted transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            className="h-4 w-4"
          >
            <path
              d="M5 5l10 10M15 5L5 15"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {children}
      </div>

      {footer ? (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 border-t border-fc-border bg-fc-canvas-warm px-6 py-3.5">
          {footer}
        </div>
      ) : null}
    </dialog>
  );
}
