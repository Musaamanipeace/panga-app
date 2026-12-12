import { lazy, Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { isOrbUiTarget } from "./orb/orbUi";
import { Loading } from "./ui";

const Proofread = lazy(() => import("./Proofread"));

export function ProofreadTrigger({
  value,
  onApply,
  className = "btn-secondary btn-small clickable",
}: {
  value: string;
  onApply: (next: string) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => setOpen(true)}
        data-tip="Check grammar, spelling, or formatting"
      >
        Grammar &amp; Spelling
      </button>
      {open &&
        createPortal(
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Grammar & Spelling"
            onClick={(e) => {
              if (isOrbUiTarget(e.target)) return;
              setOpen(false);
            }}
          >
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <header className="modal-header">
                <span>Grammar &amp; Spelling</span>
                <button
                  type="button"
                  className="modal-close-x clickable"
                  aria-label="Close Grammar & Spelling"
                  onClick={() => setOpen(false)}
                >
                  ×
                </button>
              </header>
              <div className="modal-body">
                <Suspense fallback={<Loading label="Loading proofreading…" />}>
                  <Proofread
                    initialText={value}
                    onApply={(next) => {
                      onApply(next);
                      setOpen(false);
                    }}
                    onClose={() => setOpen(false)}
                  />
                </Suspense>
                <div className="panel-foot-row" style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={() => setOpen(false)}
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
