import type { ReactNode } from "react";
import { IconBack } from "./SkeletonIcons";

export function wrapStepperIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return ((index % length) + length) % length;
}

export interface StepperNavProps {
  label: ReactNode;
  caption: string;
  onPrev: () => void;
  onNext: () => void;
  onOpenList: () => void;
  prevAriaLabel: string;
  nextAriaLabel: string;
  listAriaLabel: string;
  listExpanded?: boolean;
  canStep?: boolean;
  className?: string;
  testId?: string;
  trailing?: ReactNode;
}

/**
 * Stacked stepper row: `‹ name ›` with a caption directly underneath (e.g. "Tab 1 of 10").
 * Left/right controls wrap around; tapping the center name opens the full picker list.
 */
export default function StepperNav({
  label,
  caption,
  onPrev,
  onNext,
  onOpenList,
  prevAriaLabel,
  nextAriaLabel,
  listAriaLabel,
  listExpanded = false,
  canStep = true,
  className = "",
  testId,
  trailing,
}: StepperNavProps) {
  return (
    <div
      className={`sk-stepper-nav${className ? ` ${className}` : ""}`}
      data-testid={testId}
    >
      <button
        type="button"
        className="sk-plain-icon-btn sk-stepper-arrow clickable"
        aria-label={prevAriaLabel}
        title={prevAriaLabel}
        disabled={!canStep}
        onClick={onPrev}
      >
        <IconBack width={18} height={18} />
      </button>

      <button
        type="button"
        className="sk-stepper-center clickable"
        aria-label={listAriaLabel}
        aria-haspopup="menu"
        aria-expanded={listExpanded}
        onClick={onOpenList}
      >
        <span className="sk-stepper-name">{label}</span>
        <span className="sk-stepper-caption">{caption}</span>
      </button>

      <button
        type="button"
        className="sk-plain-icon-btn sk-stepper-arrow sk-stepper-arrow-next clickable"
        aria-label={nextAriaLabel}
        title={nextAriaLabel}
        disabled={!canStep}
        onClick={onNext}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </button>

      {trailing}
    </div>
  );
}
