import { useLocale } from "./i18n";
import { t } from "../shared/i18n/index";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

export function ConfirmActionDialog({ title, description, action, busy, error, destructive = true, confirmDisabled, children, onCancel, onConfirm }: {
  title: string;
  description: string;
  action: string;
  destructive?: boolean;
  busy: boolean;
  confirmDisabled?: boolean;
  children?: ReactNode;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useLocale();
  const titleID = useId();
  const descriptionID = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    const opener = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      // Reopening after a forced close loses the browser's original focus target.
      if (opener instanceof window.HTMLElement && (node.contains(document.activeElement) || document.activeElement === document.body)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);
  useLayoutEffect(() => {
    // Both buttons are disabled during submission. Restore a safe focus on failure.
    if (busy) dialog.current?.focus();
    else cancel.current?.focus();
  }, [busy]);

  return (
    <dialog
      ref={dialog}
      className="create-project-dialog confirm-action-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleID}
      aria-describedby={descriptionID}
      closedby={busy ? "none" : "closerequest"}
      onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}
      onClose={event => {
        // Browsers without closedby can force a non-cancelable close on repeated Escape.
        const node = event.currentTarget;
        // Intentional dismissal unmounts the dialog. A failure may arrive before this event.
        if (node.isConnected && !node.open) node.showModal();
      }}
      onMouseDown={event => {
        if (event.target !== event.currentTarget || busy) return;
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onCancel();
      }}
    >
      <header><h2 id={titleID}>{title}</h2></header>
      <p id={descriptionID} className="archive-workspace-copy">{description}</p>
      {children}
      {error && <p role="alert" className="dialog-error">{error}</p>}
      <footer>
        <button ref={cancel} type="button" className="dialog-cancel" disabled={busy} onClick={onCancel}>{t("app.cancel")}</button>
        <button type="button" className={destructive ? "dialog-submit destructive" : "dialog-submit"} disabled={busy || confirmDisabled} onClick={onConfirm}>{busy ? t("confirmActionDialog.working") : action}</button>
      </footer>
    </dialog>
  );
}
