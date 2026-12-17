import { useEffect } from "react";

interface SavedOverflowStyles {
  htmlOverflow: string;
  htmlOverscrollBehavior: string;
  bodyOverflow: string;
  bodyOverscrollBehavior: string;
}

let activeLocks = 0;
let savedStyles: SavedOverflowStyles | null = null;

/**
 * Locks document scrolling while at least one overlay/modal holds a lock.
 * Safe for nested overlays via ref-counting and double-release guards.
 */
export function acquireModalScrollLock(): () => void {
  if (typeof document === "undefined") return () => {};
  const html = document.documentElement;
  const body = document.body;
  if (!html || !body) return () => {};

  if (activeLocks === 0) {
    savedStyles = {
      htmlOverflow: html.style.overflow,
      htmlOverscrollBehavior: html.style.overscrollBehavior,
      bodyOverflow: body.style.overflow,
      bodyOverscrollBehavior: body.style.overscrollBehavior,
    };
    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "contain";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "contain";
  }
  activeLocks += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeLocks = Math.max(0, activeLocks - 1);
    if (activeLocks === 0 && savedStyles) {
      html.style.overflow = savedStyles.htmlOverflow;
      html.style.overscrollBehavior = savedStyles.htmlOverscrollBehavior;
      body.style.overflow = savedStyles.bodyOverflow;
      body.style.overscrollBehavior = savedStyles.bodyOverscrollBehavior;
      savedStyles = null;
    }
  };
}

export function useModalScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    return acquireModalScrollLock();
  }, [active]);
}

export function getModalScrollLockCountForTests(): number {
  return activeLocks;
}
