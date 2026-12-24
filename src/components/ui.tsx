import { useEffect, useRef, useState, type ReactNode } from "react";
import { spellCheckInputProps, useSpellCheckEnabled } from "../data/useSpellCheck";
import { isOrbUiTarget } from "./orb/orbUi";
import { reportUserError, type UserErrorContext } from "../utils/userMessages";

/* -------------------------------------------------------------------------
   Slide — the single motion primitive.

   A `key` change on the child slides the new panel in from the direction given.
   Direction is derived from the index of the incoming value, so moving right
   through tabs always enters from the right and back always enters from the
   left, however the user arrived.
   ------------------------------------------------------------------------- */

interface SlideProps {
  /** Identity of the visible panel. Changing it animates. */
  slideKey: string;
  /** Position in the sequence, used to pick the direction. */
  order?: number;
  previousOrder?: number;
  children: ReactNode;
  className?: string;
}

export function Slide({
  slideKey,
  order = 0,
  previousOrder = 0,
  children,
  className,
}: SlideProps) {
  const [direction, setDirection] = useState<"left" | "right">("right");

  useEffect(() => {
    setDirection(order >= previousOrder ? "right" : "left");
  }, [slideKey, order, previousOrder]);

  return (
    <div className={className ? `slide-panel ${className}` : "slide-panel"}>
      <div
        key={slideKey}
        className={
          direction === "right" ? "slide-panel-enter-right" : "slide-panel-enter-left"
        }
        style={{ minWidth: 0 }}
      >
        {children}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------
   Drawer — panels and forms enter from the edge they belong to.
   ------------------------------------------------------------------------- */

export type DrawerEdge = "right" | "left" | "bottom";

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  edge?: DrawerEdge;
  children: ReactNode;
  footer?: ReactNode;
  /** Tips for the close control; usually describes what closing discards. */
  closeTip?: string;
}

export function Drawer({
  open,
  onClose,
  title,
  edge = "right",
  children,
  footer,
  closeTip = "Close without saving",
}: DrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className={`drawer-backdrop drawer-backdrop-${edge}`}
      onClick={(e) => {
        if (isOrbUiTarget(e.target)) return;
        onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <header className="drawer-header">
          <h2>{title}</h2>
          <button
            type="button"
            className="modal-close-x clickable"
            onClick={onClose}
            aria-label="Close"
            data-tip={closeTip}
            data-tip-edge="left"
          >
            ×
          </button>
        </header>
        <div className="drawer-body">{children}</div>
        <footer className="drawer-footer">
          {footer ?? (
            <button type="button" className="btn-secondary btn-small clickable" onClick={onClose}>
              Close
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------
   Disclosure — lists expand and collapse.
   ------------------------------------------------------------------------- */

interface DisclosureProps {
  label: string;
  count?: number;
  defaultOpen?: boolean;
  children: ReactNode;
}

export function Disclosure({ label, count, defaultOpen = true, children }: DisclosureProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        type="button"
        className="disclosure"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        data-tip={open ? `Collapse ${label.toLowerCase()}` : `Expand ${label.toLowerCase()}`}
      >
        <span className="disclosure-marker" aria-hidden="true" />
        <span>
          {label}
          {count !== undefined && <span className="tab-btn-count">{count}</span>}
        </span>
      </button>
      {open && <div className="collapsible">{children}</div>}
    </div>
  );
}

/* -------------------------------------------------------------------------
   Editable text — every saved item can be renamed in place.
   ------------------------------------------------------------------------- */

interface EditableProps {
  value: string;
  onSave: (value: string) => void | Promise<void>;
  placeholder?: string;
  className?: string;
  label?: string;
  multiline?: boolean;
}

export function Editable({
  value,
  onSave,
  placeholder,
  className,
  label = "Rename",
  multiline = false,
}: EditableProps) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  async function commit() {
    const trimmed = draft.trim();
    setEditing(false);
    if (trimmed && trimmed !== value) await onSave(trimmed);
    else setDraft(value);
  }

  if (!editing) {
    return (
      <button
        type="button"
        className={className ? `editable-view ${className}` : "editable-view"}
        onClick={() => setEditing(true)}
        data-tip={label}
      >
        {value || <span className="faint">{placeholder ?? "Untitled"}</span>}
      </button>
    );
  }

  const shared = {
    autoFocus: true,
    value: draft,
    ...spellInput,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setDraft(e.target.value),
    onBlur: commit,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && !multiline) {
        e.preventDefault();
        void commit();
      }
      if (e.key === "Escape") {
        setDraft(value);
        setEditing(false);
      }
    },
  };

  return multiline ? (
    <textarea {...shared} rows={4} placeholder={placeholder} />
  ) : (
    <input type="text" {...shared} placeholder={placeholder} />
  );
}

/* -------------------------------------------------------------------------
   Status labels — text and CSS shapes only, never emoji.
   ------------------------------------------------------------------------- */

export function StatusLabel({
  status,
  className = "",
}: {
  status: string;
  className?: string;
}) {
  return <span className={`chip-small ${className}`}>{status.replace(/_/g, " ")}</span>;
}

export function SeverityMark({ severity }: { severity: "low" | "medium" | "high" }) {
  return (
    <span
      className={`mark mark-severity mark-severity-${severity}`}
      data-tip={`${severity} severity`}
      aria-label={`${severity} severity`}
    />
  );
}

/* -------------------------------------------------------------------------
   Async states — a failure always says what happened, never sits on
   "Loading..." forever.
   ------------------------------------------------------------------------- */

let activeLoadingCount = 0;

function syncLoadingCardsAttr() {
  if (typeof document === "undefined") return;
  if (activeLoadingCount > 0) {
    document.documentElement.dataset.loadingCards = "true";
  } else {
    delete document.documentElement.dataset.loadingCards;
  }
}

/** Signals that a loading state is active so currently rendered cards flash bright orange borders. */
export function useLoadingBorderSignal(active: boolean) {
  useEffect(() => {
    if (!active) return;
    activeLoadingCount += 1;
    syncLoadingCardsAttr();
    return () => {
      activeLoadingCount = Math.max(0, activeLoadingCount - 1);
      syncLoadingCardsAttr();
    };
  }, [active]);
}

export function Loading({ label = "Loading..." }: { label?: string }) {
  useLoadingBorderSignal(true);
  return <p className="empty-state">{label}</p>;
}

export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = reportUserError(error, { action: "load this view", scope: "ErrorNote" });
  return (
    <div className="error-banner" role="alert">
      <h2>Something went wrong</h2>
      <p>{message}</p>
      {onRetry && (
        <button type="button" className="btn-secondary btn-small" onClick={onRetry} data-tip="Run this load again">
          Try again
        </button>
      )}
    </div>
  );
}

/** Reads a promise, exposing an error instead of leaving the UI pending. */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  useLoadingBorderSignal(loading);

  async function run() {
    setLoading(true);
    setError(null);
    try {
      setData(await load());
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    const promise = load();
    if (promise && typeof promise.then === "function") {
      promise
        .then((value) => live && setData(value))
        .catch((err) => live && setError(err))
        .finally(() => live && setLoading(false));
    } else {
      live && setError(new Error("load() must return a promise"));
      live && setLoading(false);
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, loading, reload: run, setData };
}

/* -------------------------------------------------------------------------
   Toast — lightweight, self-dismissing notification system
------------------------------------------------------------------------- */

type ToastType = "info" | "success" | "error";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

interface Toast {
  id: string;
  message: string;
  type: ToastType;
  durationMs?: number;
  action?: ToastAction;
}

const toastState: {
  toasts: Toast[];
  listeners: Array<() => void>;
} = {
  toasts: [],
  listeners: [],
};

function emitChange() {
  toastState.listeners.forEach((l) => l());
}

export function dismissToast(id: string) {
  const idx = toastState.toasts.findIndex((t) => t.id === id);
  if (idx >= 0) {
    toastState.toasts.splice(idx, 1);
    emitChange();
  }
}

export function showToast(
  message: string,
  type: ToastType = "info",
  durationMs = 2800,
  action?: ToastAction,
) {
  // Stage 2: quiet saves — suppress passive "success" toasts that carry no action.
  if (type === "success" && !action) return;

  const toast: Toast = { id: crypto.randomUUID(), message, type, durationMs, action };
  toastState.toasts.push(toast);
  emitChange();

  setTimeout(() => {
    dismissToast(toast.id);
  }, durationMs);
}

/** Logs technical detail safely (no keys/notes) and shows a plain-English error toast. */
export function showErrorToast(
  error: unknown,
  context: UserErrorContext = {},
  action?: ToastAction,
  durationMs = 5200,
) {
  const message = reportUserError(error, context);
  showToast(message, "error", durationMs, action);
}

export function useToasts() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((n) => n + 1);
    toastState.listeners.push(listener);
    return () => {
      const idx = toastState.listeners.indexOf(listener);
      if (idx >= 0) toastState.listeners.splice(idx, 1);
    };
  }, []);
  return toastState.toasts;
}

export function ToastContainer() {
  const toasts = useToasts();

  if (toasts.length === 0) return null;

  return (
    <div className="toast-container">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`toast toast-${t.type}`}
          style={{
            pointerEvents: "auto",
            padding: "10px 14px",
            background: t.type === "error" ? "#fef2f2" : t.type === "success" ? "#f0fdf4" : "#eff6ff",
            color: t.type === "error" ? "#991b1b" : t.type === "success" ? "#166534" : "#1e40af",
            border: `1px solid ${t.type === "error" ? "#fecaca" : t.type === "success" ? "#bbf7d0" : "#bfdbfe"}`,
            borderRadius: "var(--radius-sm)",
            fontSize: "13px",
            fontWeight: 500,
            boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
            animation: "slideIn 0.2s ease-out",
            display: "flex",
            alignItems: "center",
            gap: 10,
          }}
        >
          <span>{t.message}</span>
          {t.action && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => {
                dismissToast(t.id);
                t.action?.onClick();
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.cssText = "position: fixed; left: -9999px; top: 0;";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    }
    showToast("Copied to clipboard", "info");
    return true;
  } catch (err) {
    showErrorToast(err, { action: "copy that text", area: "clipboard", scope: "copyToClipboard" });
    return false;
  }
}

export function CopyButton({
  text,
  label = "Copy",
  copiedLabel = "Copied",
  className = "btn-secondary btn-small clickable",
  tooltip = "Copy to clipboard",
  title = "Copy to clipboard",
  style,
}: {
  text: string | (() => string);
  label?: ReactNode;
  copiedLabel?: ReactNode;
  className?: string;
  tooltip?: string;
  title?: string;
  style?: React.CSSProperties;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const content = typeof text === "function" ? text() : text;
    if (!content) return;
    const ok = await copyToClipboard(content);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <button
      type="button"
      className={className}
      onClick={handleCopy}
      data-tip={copied ? "Copied!" : tooltip}
      title={title}
      style={{
        ...style,
        ...(copied ? { color: "var(--color-accent, #3b82f6)", fontWeight: 600 } : {}),
      }}
    >
      {copied ? copiedLabel : label}
    </button>
  );
}


/* -------------------------------------------------------------------------
   Confirm dialog — replaces the browser's native confirm()/alert popups.
   Usage:

     if (!(await confirmDelete({ kind: "note", name: n.title }))) return;
     if (!(await confirmAction({ title: "Replace data?", message: "…", confirmLabel: "Replace" }))) return;
------------------------------------------------------------------------- */

interface ConfirmChoiceOption {
  value: string;
  label: string;
  primary?: boolean;
  danger?: boolean;
}

interface ConfirmRequest {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
  choices?: ConfirmChoiceOption[];
  cancelValue?: string;
  resolve: (value: any) => void;
}

const confirmState: {
  current: ConfirmRequest | null;
  queue: ConfirmRequest[];
  listeners: Array<() => void>;
} = { current: null, queue: [], listeners: [] };

function emitConfirm() {
  confirmState.listeners.forEach((l) => l());
}

function pumpConfirm() {
  if (!confirmState.current && confirmState.queue.length > 0) {
    confirmState.current = confirmState.queue.shift()!;
  }
  emitConfirm();
}

export function confirmAction(opts: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    confirmState.queue.push({
      title: opts.title,
      message: opts.message,
      confirmLabel: opts.confirmLabel ?? "Confirm",
      cancelLabel: opts.cancelLabel ?? "Cancel",
      danger: opts.danger ?? false,
      resolve,
    });
    pumpConfirm();
  });
}

/** Standard confirmation dialog for destructive actions that still require confirmation. */
export function confirmDelete(opts: {
  kind: string;
  name?: string;
  detail?: ReactNode;
}): Promise<boolean> {
  const label = opts.kind.charAt(0).toUpperCase() + opts.kind.slice(1);
  return confirmAction({
    title: `Delete ${label}?`,
    message: (
      <>
        Are you sure you want to delete{" "}
        {opts.name ? <strong>"{opts.name}"</strong> : `this ${opts.kind}`}?
        {opts.detail ? <> {opts.detail}</> : null}
      </>
    ),
    confirmLabel: "Yes, Delete",
    danger: true,
  });
}

/** Multi-choice confirmation dialog sharing ConfirmDialogHost. */
export function confirmChoice<T extends string>(opts: {
  title: string;
  message: ReactNode;
  choices: Array<{ value: T; label: string; primary?: boolean; danger?: boolean }>;
  cancelValue: T;
}): Promise<T> {
  return new Promise<T>((resolve) => {
    confirmState.queue.push({
      title: opts.title,
      message: opts.message,
      confirmLabel: "",
      cancelLabel: "",
      danger: false,
      choices: opts.choices,
      cancelValue: opts.cancelValue,
      resolve,
    });
    pumpConfirm();
  });
}

export function ConfirmDialogHost() {
  const [, setTick] = useState(0);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const l = () => setTick((n) => n + 1);
    confirmState.listeners.push(l);
    return () => {
      const i = confirmState.listeners.indexOf(l);
      if (i >= 0) confirmState.listeners.splice(i, 1);
    };
  }, []);

  const req = confirmState.current;

  function close(result: boolean | string) {
    const r = confirmState.current;
    if (!r) return;
    confirmState.current = null;
    if (r.choices) {
      r.resolve(typeof result === "string" ? result : r.cancelValue);
    } else {
      r.resolve(Boolean(result));
    }
    pumpConfirm();
  }

  useEffect(() => {
    if (!req) return;
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req]);

  if (!req) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={req.title}
      className="confirm-backdrop"
      onClick={(e) => {
        if (isOrbUiTarget(e.target)) return;
        close(false);
      }}
    >
      <div
        className="confirm-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-head-row" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0, color: req.danger ? "#f87171" : "inherit" }}>{req.title}</h3>
          <button
            type="button"
            className="modal-close-x clickable"
            aria-label="Close dialog"
            onClick={() => close(false)}
          >
            ×
          </button>
        </div>
        <p style={{ margin: "0 0 20px 0", fontSize: 14, lineHeight: 1.5 }}>{req.message}</p>
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
          {req.choices ? (
            req.choices.map((c, idx) => (
              <button
                key={c.value}
                ref={c.primary || idx === req.choices!.length - 1 ? confirmRef : undefined}
                type="button"
                className={
                  c.danger
                    ? "btn-danger btn-small clickable"
                    : c.primary
                      ? "btn-primary btn-small clickable"
                      : "btn-secondary btn-small clickable"
                }
                onClick={() => close(c.value)}
                style={
                  c.danger
                    ? { background: "#dc2626", color: "#fff", border: "none", padding: "4px 12px", borderRadius: 4 }
                    : undefined
                }
              >
                {c.label}
              </button>
            ))
          ) : (
            <>
              <button type="button" className="btn-secondary btn-small clickable" onClick={() => close(false)}>
                {req.cancelLabel}
              </button>
              <button
                ref={confirmRef}
                type="button"
                className={req.danger ? "btn-danger btn-small clickable" : "btn-primary btn-small clickable"}
                onClick={() => close(true)}
                style={
                  req.danger
                    ? { background: "#dc2626", color: "#fff", border: "none", padding: "4px 12px", borderRadius: 4 }
                    : undefined
                }
              >
                {req.confirmLabel}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

let activeScrollLocks = 0;
let savedBodyOverflow: string | null = null;
let savedHtmlOverflow: string | null = null;
let savedHtmlOverscroll: string | null = null;

export function useScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof document === "undefined") return;
    if (activeScrollLocks === 0) {
      savedBodyOverflow = document.body.style.overflow;
      savedHtmlOverflow = document.documentElement.style.overflow;
      savedHtmlOverscroll = document.documentElement.style.overscrollBehavior;
      document.body.style.overflow = "hidden";
      document.documentElement.style.overflow = "hidden";
      document.documentElement.style.overscrollBehavior = "none";
    }
    activeScrollLocks += 1;
    return () => {
      activeScrollLocks = Math.max(0, activeScrollLocks - 1);
      if (activeScrollLocks === 0) {
        document.body.style.overflow = savedBodyOverflow ?? "";
        document.documentElement.style.overflow = savedHtmlOverflow ?? "";
        document.documentElement.style.overscrollBehavior = savedHtmlOverscroll ?? "";
        savedBodyOverflow = null;
        savedHtmlOverflow = null;
        savedHtmlOverscroll = null;
      }
    };
  }, [active]);
}

