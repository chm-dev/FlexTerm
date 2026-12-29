import React, { useEffect } from 'react';

// Newest first; each toast auto-dismisses after TOAST_TTL_MS (App caps the
// stack at MAX_TOASTS).

export const TOAST_TTL_MS = 5000;
export const MAX_TOASTS = 5;

const ExitToast = ({ toast, onDismiss }) => {
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(toast.id), TOAST_TTL_MS);
    return () => clearTimeout(timer);
  }, [toast.id, onDismiss]);

  // Explicit `detail` wins; otherwise derive from `exitCode`, where null
  // (died without one) differs from any number, including 0.
  const detail =
    toast.detail !== undefined
      ? toast.detail
      : toast.exitCode === null || toast.exitCode === undefined
        ? 'exited without an exit code'
        : `exited with code ${toast.exitCode}`;

  return (
    <div
      className="exit-toast"
      role="status"
      title="Click to dismiss"
      onClick={() => onDismiss(toast.id)}
    >
      <div className="exit-toast-title">{toast.name}</div>
      <div className="exit-toast-detail">{detail}</div>
    </div>
  );
};

const ToastStack = ({ toasts, onDismiss }) => {
  if (!toasts || toasts.length === 0) return null;
  return (
    <div className="toast-stack" aria-live="polite">
      {[...toasts].reverse().map((toast) => (
        <ExitToast key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
};

export default ToastStack;
