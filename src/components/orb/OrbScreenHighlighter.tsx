import type { ScreenHighlightTarget } from "./orbScreenMap";

interface Props {
  open: boolean;
  targets: ScreenHighlightTarget[];
  activeIndex: number;
  viewportW: number;
  viewportH: number;
}

export default function OrbScreenHighlighter({
  open,
  targets,
  activeIndex,
  viewportW,
  viewportH,
}: Props) {
  if (!open || targets.length === 0) return null;

  const safeIndex = Math.min(Math.max(0, activeIndex), targets.length - 1);
  const activeTarget = targets[safeIndex];
  const activeHasBox = activeTarget.rect.width > 0 || activeTarget.rect.height > 0;
  const badgeTop = activeHasBox
    ? activeTarget.rect.top >= 34
      ? Math.max(8, activeTarget.rect.top - 28)
      : Math.min(Math.max(8, viewportH - 32), activeTarget.rect.top + activeTarget.rect.height + 6)
    : 12;
  const badgeLeft = activeHasBox
    ? Math.min(Math.max(8, activeTarget.rect.left), Math.max(8, viewportW - 220))
    : 12;

  return (
    <div
      className="pg-orb-highlight-overlay"
      data-orb-ui
      role="region"
      aria-label="This screen highlights"
    >
      {targets.map((target, idx) => {
        const isActive = idx === safeIndex;
        const hasBox = target.rect.width > 0 || target.rect.height > 0;
        return (
          <div
            key={target.id}
            data-orb-ui
            data-hl-index={idx}
            data-hl-active={isActive ? "true" : "false"}
            data-hl-kind={target.kind}
            data-hl-label={target.label}
            className={`pg-orb-hl-box${isActive ? " pg-orb-hl-box-active" : ""}`}
            style={
              hasBox
                ? {
                    left: Math.max(2, target.rect.left - 3),
                    top: Math.max(2, target.rect.top - 3),
                    width: target.rect.width + 6,
                    height: target.rect.height + 6,
                  }
                : {
                    left: 0,
                    top: 0,
                    width: 0,
                    height: 0,
                    opacity: 0,
                  }
            }
          />
        );
      })}
      <div
        className="pg-orb-hl-badge"
        data-orb-ui
        aria-live="polite"
        style={{ left: badgeLeft, top: badgeTop }}
      >
        {safeIndex + 1}/{targets.length} · {activeTarget.label}
      </div>
    </div>
  );
}
