import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  copied: boolean;
  clearing: boolean;
}

const PRESERVED_CACHE_NAMES = new Set(["transformers-cache"]);

async function clearAppShellCachesAndReload(): Promise<void> {
  try {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
    }
  } catch {
    // Continue clearing caches even if unregister fails.
  }

  try {
    if (typeof caches !== "undefined" && typeof caches.keys === "function") {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => !PRESERVED_CACHE_NAMES.has(key))
          .map((key) => caches.delete(key).catch(() => false))
      );
    }
  } catch {
    // Ignore cache API errors in restricted browsers.
  }

  window.location.reload();
}

export default class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null, copied: false, clearing: false };

  static getDerivedStateFromError(error: Error): State {
    return { error, copied: false, clearing: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[Panga] Uncaught render error:", error, info.componentStack);
  }

  private handleCopy = () => {
    const err = this.state.error;
    if (!err) return;
    const text = [
      "Panga error report (device-local, not uploaded)",
      `Message: ${err.message || String(err)}`,
      `Page: ${typeof window !== "undefined" ? window.location.pathname + window.location.search : "unknown"}`,
      err.stack ? `Stack:\n${err.stack}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(text)
        .then(() => this.setState({ copied: true }))
        .catch(() => {});
    }
  };

  private handleClearCacheReload = () => {
    this.setState({ clearing: true });
    void clearAppShellCachesAndReload();
  };

  render() {
    const { error, copied, clearing } = this.state;
    if (!error) return this.props.children;

    return (
      <main className="page" style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px" }}>
        <section className="pg-card" role="alert" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h1 style={{ margin: 0, fontSize: 20 }}>Panga hit an unexpected error</h1>
          <p style={{ margin: 0, color: "var(--color-text-muted)", fontSize: 14 }}>
            Your saved notes, tasks, and downloaded models are still safe on this device.
          </p>
          <p style={{ margin: 0, fontSize: 13, wordBreak: "break-word" }}>
            {error.message || "An unknown error occurred."}
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="btn-primary btn-small clickable"
              onClick={() => window.location.reload()}
            >
              Reload app
            </button>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={clearing}
              onClick={this.handleClearCacheReload}
            >
              {clearing ? "Clearing cache…" : "Clear app cache & reload"}
            </button>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={this.handleCopy}
            >
              {copied ? "Copied" : "Copy details"}
            </button>
          </div>
        </section>
      </main>
    );
  }
}
