import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import {
  extractCurrentRouteToClipboard,
  stopScreenLinkExtraction,
  subscribeExtractHoverPreview,
  useScreenLinkExtractMode,
  type ScreenExtractHoverPreview,
} from "../data/routeLinkExtractor";

let activeHostId: string | null = null;
const hostListeners = new Set<() => void>();

function notifyHostChange() {
  for (const listener of hostListeners) listener();
}

function claimHost(id: string): boolean {
  if (activeHostId === null || activeHostId === id) {
    activeHostId = id;
    return true;
  }
  return false;
}

function releaseHost(id: string): void {
  if (activeHostId === id) {
    activeHostId = null;
    notifyHostChange();
  }
}

export default function ScreenLinkExtractOverlay() {
  const hostId = useId();
  const active = useScreenLinkExtractMode();
  const [isHost, setIsHost] = useState<boolean>(() => claimHost(hostId));
  const [hover, setHover] = useState<ScreenExtractHoverPreview | null>(null);

  useEffect(() => {
    setIsHost(claimHost(hostId));
    const onHostChange = () => {
      setIsHost(claimHost(hostId));
    };
    hostListeners.add(onHostChange);
    return () => {
      hostListeners.delete(onHostChange);
      releaseHost(hostId);
    };
  }, [hostId]);

  useEffect(() => {
    if (!active) {
      setHover(null);
      return;
    }
    return subscribeExtractHoverPreview(setHover);
  }, [active]);

  if (!active || !isHost || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <>
      {hover?.rect && (
        <div
          className="pg-extract-hl-box"
          aria-hidden="true"
          style={{
            left: hover.rect.left,
            top: hover.rect.top,
            width: hover.rect.width,
            height: hover.rect.height,
          }}
        />
      )}
      <div
        className="pg-extract-bar"
        role="region"
        aria-label="Screen link picker"
        data-extract-control="true"
      >
        <div className="pg-extract-bar-text" data-extract-control="true">
          <strong className="pg-extract-bar-title" data-extract-control="true">
            Tap anything on screen to save its link
          </strong>
          {hover?.label && (
            <span className="pg-extract-bar-target" data-extract-control="true">
              {hover.label}
            </span>
          )}
        </div>
        <div className="pg-extract-bar-actions" data-extract-control="true">
          <button
            type="button"
            className="sk-btn-secondary clickable"
            data-extract-control="true"
            onClick={() => {
              stopScreenLinkExtraction();
              void extractCurrentRouteToClipboard();
            }}
          >
            This screen
          </button>
          <button
            type="button"
            className="sk-btn-secondary clickable"
            data-extract-control="true"
            onClick={() => stopScreenLinkExtraction()}
          >
            Cancel
          </button>
        </div>
      </div>
    </>,
    document.body
  );
}
