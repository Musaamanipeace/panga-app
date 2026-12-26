import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  CORE_TUTORIAL_STEPS,
  finishTutorial,
  getTutorialProgress,
  handleTutorialAction,
  skipOptionalTutorialStep,
  skipTutorial,
  TUTORIAL_STEPS,
  useTutorialState,
  type TutorialStepDef,
} from "./tutorialState";

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function isStepRouteActive(step: TutorialStepDef, pathname: string, search: string): boolean {
  const [targetPath, targetQuery] = step.route.split("?");
  if (pathname !== targetPath) return false;
  if (!targetQuery) return true;
  const currentParams = new URLSearchParams(search);
  const targetParams = new URLSearchParams(targetQuery);
  for (const [k, v] of targetParams.entries()) {
    if (currentParams.get(k) !== v) return false;
  }
  return true;
}

function findSpotlightTarget(selectors: string[]): HTMLElement | null {
  for (const sel of selectors) {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return el;
  }
  return null;
}

export default function TutorialOverlay() {
  const state = useTutorialState();
  const location = useLocation();
  const navigate = useNavigate();
  const [spot, setSpot] = useState<SpotlightRect | null>(null);

  const isActive = state.status === "active";
  const step = TUTORIAL_STEPS[state.currentStepIndex] ?? TUTORIAL_STEPS[0];
  const progress = getTutorialProgress(state);
  const allCoreDone = CORE_TUTORIAL_STEPS.every((s) => state.completedSteps.includes(s.id));
  const onStepRoute = isActive && isStepRouteActive(step, location.pathname, location.search);

  // Complete optional route-visit steps once the user actually navigates there.
  useEffect(() => {
    if (!isActive) return;
    if (step.id === "offline_setup" && isStepRouteActive(step, location.pathname, location.search)) {
      const timer = window.setTimeout(() => {
        handleTutorialAction("offline_opened");
      }, 600);
      return () => window.clearTimeout(timer);
    }
    if (step.id === "visit_feed" && isStepRouteActive(step, location.pathname, location.search)) {
      const timer = window.setTimeout(() => {
        handleTutorialAction("feed_opened");
      }, 600);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [isActive, step, location.pathname, location.search]);

  // Track the real DOM button position for the spotlight ring.
  useEffect(() => {
    if (!isActive || !onStepRoute) {
      setSpot(null);
      return;
    }

    let rafId = 0;
    const measure = () => {
      const el = findSpotlightTarget(step.targetSelectors);
      if (!el) {
        setSpot(null);
        return;
      }
      const r = el.getBoundingClientRect();
      const pad = 6;
      setSpot({
        top: Math.max(0, r.top - pad),
        left: Math.max(0, r.left - pad),
        width: r.width + pad * 2,
        height: r.height + pad * 2,
      });
    };

    const schedule = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measure);
    };

    measure();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
    };
  }, [isActive, onStepRoute, step.id, step.targetSelectors]);

  if (!isActive) return null;

  const isLastStep = state.currentStepIndex >= TUTORIAL_STEPS.length - 1;
  const pct = Math.round(((progress.totalDone) / TUTORIAL_STEPS.length) * 100);

  return (
    <>
      {spot && (
        <div
          className="tutorial-spotlight"
          data-testid="tutorial-spotlight"
          aria-hidden="true"
          style={{
            top: `${spot.top}px`,
            left: `${spot.left}px`,
            width: `${spot.width}px`,
            height: `${spot.height}px`,
          }}
        />
      )}

      <aside
        className="tutorial-overlay-wrap"
        role="region"
        aria-label="Guided tutorial"
        data-testid="tutorial-overlay"
      >
        <div className="tutorial-card">
          <div className="tutorial-card-head">
            <div className="tutorial-step-meta">
              <span className="tutorial-step-count">
                Step {step.order} of {TUTORIAL_STEPS.length}
              </span>
              {step.optional && <span className="tutorial-optional-tag">Optional</span>}
            </div>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => skipTutorial()}
            >
              Skip for now
            </button>
          </div>

          <div
            className="tutorial-progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={TUTORIAL_STEPS.length}
            aria-valuenow={progress.totalDone}
            aria-label="Tutorial progress"
          >
            <div className="tutorial-progress-fill" style={{ width: `${pct}%` }} />
          </div>

          <div className="tutorial-card-body">
            <h3 className="tutorial-step-title">{step.title}</h3>
            <p className="tutorial-step-desc">{step.instruction}</p>
            <p className="tutorial-step-hint">
              {onStepRoute
                ? spot
                  ? "The highlighted button is live — use it directly."
                  : step.targetHint
                : `Go to ${step.routeLabel.replace(/^Open /, "")} to complete this step.`}
            </p>
          </div>

          <div className="tutorial-card-actions">
            {!onStepRoute && (
              <button
                type="button"
                className="btn-primary btn-small clickable"
                onClick={() => navigate(step.route)}
              >
                {step.routeLabel}
              </button>
            )}
            {step.optional && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => skipOptionalTutorialStep()}
              >
                {isLastStep ? "Skip & finish" : "Skip step"}
              </button>
            )}
            {allCoreDone && !isLastStep && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => finishTutorial()}
              >
                Finish tutorial
              </button>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
