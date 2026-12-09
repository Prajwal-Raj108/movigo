// Shared states every page needs: loading, error with retry, sign-in gate, confirm dialog, toast.
import { useEffect } from "react";
import { friendly } from "../lib/api.js";
import { useStore } from "../store.jsx";
import { Icon, Popcorn } from "./Cinema.jsx";

export function Loading({ label = "Loading…" }) {
  return (
    <div className="state" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span className="muted">{label}</span>
    </div>
  );
}

export function ErrorState({ error, onRetry, title = "Something went wrong" }) {
  return (
    <div className="state" role="alert">
      <span className="state-icon"><Icon name="alert" size={26} /></span>
      <h3>{error?.status === 404 ? "Not found" : title}</h3>
      <p className="muted">{friendly(error)}</p>
      {onRetry && error?.status !== 404 && (
        <button className="btn btn-glass btn-sm" onClick={onRetry}><Icon name="refresh" size={16} /> Try again</button>
      )}
    </div>
  );
}

/** Wrap pages that need a signed-in user. Shows a prompt instead of bouncing to another page,
 *  so after signing in the user is exactly where they were. */
export function RequireAuth({ children, what = "see your tickets" }) {
  const { user, authReady, openLogin } = useStore();
  if (!authReady) return <Loading />;
  if (!user) {
    return (
      <div className="state container">
        <Popcorn animate={false} label="HI!" size={0.7} glow={false} />
        <h3>Sign in to {what}</h3>
        <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
          <button className="btn btn-red btn-sm" onClick={() => openLogin()}>Sign in</button>
          <button className="btn btn-glass btn-sm" onClick={() => openLogin({ mode: "register" })}>Create account</button>
        </div>
      </div>
    );
  }
  return children;
}

export function ConfirmDialog({ title, children, confirmLabel, cancelLabel = "Keep it", busy, onConfirm, onClose, danger = false }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  return (
    <div className="overlay" onClick={() => !busy && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <div className="muted" style={{ fontSize: 14, lineHeight: 1.6 }}>{children}</div>
        <div className="modal-actions">
          <button className="btn btn-glass btn-sm" onClick={onClose} disabled={busy}>{cancelLabel}</button>
          <button className={`btn btn-sm ${danger ? "btn-danger" : "btn-red"}`} onClick={onConfirm} disabled={busy}>
            {busy ? <span className="spinner sm" aria-hidden="true" /> : null} {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Toast() {
  const { toast, hideToast } = useStore();
  if (!toast) return null;
  return (
    <div key={toast.id} className={`toast ${toast.tone}`} role={toast.tone === "bad" ? "alert" : "status"}>
      <span className="toast-icon"><Icon name={toast.tone === "ok" ? "check" : "alert"} /></span>
      <span>{toast.message}</span>
      <button className="icon-btn sm" onClick={hideToast} aria-label="Dismiss"><Icon name="close" size={14} /></button>
    </div>
  );
}
