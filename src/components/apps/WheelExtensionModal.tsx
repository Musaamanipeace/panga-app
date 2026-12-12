import { useState } from "react";
import { BottomPanel } from "../skeleton";
import { copyToClipboard, showToast } from "../ui";
import {
  detectExtensionBrowser,
  EXTENSION_VERSION,
  getExtensionInstallInfo,
  type ExtensionTarget,
} from "../../wheel/extensionMeta";

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function WheelExtensionModal({ open, onClose }: Props) {
  const [target, setTarget] = useState<ExtensionTarget>(() => detectExtensionBrowser());
  const info = getExtensionInstallInfo(target);

  return (
    <BottomPanel open={open} title="Install Wheel Typer extension" onClose={onClose}>
      <div className="wt-ext-modal">
        <p className="wt-ext-intro">
          Use Wheel Typer in any webpage text box across the browser — with your scroll wheel,
          left/right scroller arrows, speed control, and English or Kiswahili predictions.
        </p>

        <div className="wt-ext-tabs" role="tablist" aria-label="Browser target">
          {(["chrome", "firefox"] as const).map((t) => {
            const tabInfo = getExtensionInstallInfo(t);
            const active = target === t;
            return (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={active}
                className={`wt-ext-tab clickable${active ? " wt-ext-tab-active" : ""}`}
                onClick={() => setTarget(t)}
              >
                {tabInfo.label}
              </button>
            );
          })}
        </div>

        <div className="wt-ext-actions">
          {info.storeUrl ? (
            <>
              <a
                href={info.storeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary clickable wt-ext-cta"
              >
                {info.storeLabel}
              </a>
              <a
                href={info.zipUrl}
                download={info.zipFileName}
                className="btn-secondary clickable wt-ext-cta"
              >
                Download ZIP (v{EXTENSION_VERSION})
              </a>
            </>
          ) : (
            <a
              href={info.zipUrl}
              download={info.zipFileName}
              className="btn-primary clickable wt-ext-cta"
            >
              Download for {info.shortLabel} (.zip · v{EXTENSION_VERSION})
            </a>
          )}
        </div>

        <div className="wt-ext-steps-card">
          <div className="wt-ext-steps-head">
            <span>Quick install for {info.shortLabel}</span>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => {
                void copyToClipboard(info.browserPageUrl).then((ok) => {
                  if (ok) showToast(`Copied ${info.browserPageLabel}`, "success");
                });
              }}
            >
              Copy {info.browserPageLabel}
            </button>
          </div>
          <ol className="wt-ext-steps">
            {info.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="wt-ext-footnote">
            After installing, press <strong>Alt+Shift+W</strong> or click any text box on a webpage
            to open Wheel Typer.
          </p>
        </div>
      </div>
    </BottomPanel>
  );
}
