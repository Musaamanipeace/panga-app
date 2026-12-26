import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  getStartHereWorkspaceStatus,
  getTutorialProgress,
  goToTutorialStep,
  replayTutorial,
  resetTutorialProgress,
  resumeTutorial,
  startTutorial,
  TUTORIAL_STEPS,
  useTutorialState,
} from "./tutorialState";
import { switchWorkspace } from "../data/workspaces";
import { getActiveWorkspaceId } from "../data/workspaceState";
import { showToast } from "../components/ui";

export default function TutorialSettings() {
  const navigate = useNavigate();
  const state = useTutorialState();
  const progress = getTutorialProgress(state);
  const [wsStatus, setWsStatus] = useState(() => getStartHereWorkspaceStatus());

  useEffect(() => {
    const refresh = () => setWsStatus(getStartHereWorkspaceStatus());
    refresh();
    window.addEventListener("panga-workspaces-updated", refresh);
    window.addEventListener("panga-workspace-switched", refresh);
    return () => {
      window.removeEventListener("panga-workspaces-updated", refresh);
      window.removeEventListener("panga-workspace-switched", refresh);
    };
  }, [state.workspaceSeeded, state.workspaceId]);

  const statusLabel =
    state.status === "completed"
      ? "Completed"
      : state.status === "active"
        ? "In progress"
        : state.status === "skipped"
          ? "Paused"
          : "Not started";

  async function handleStartOrResume() {
    if (state.status === "skipped") {
      const next = resumeTutorial();
      const target = TUTORIAL_STEPS[next.currentStepIndex] ?? TUTORIAL_STEPS[0];
      navigate(target.route);
      return;
    }
    const next = await startTutorial({ ensureWorkspace: !state.workspaceSeeded });
    const target = TUTORIAL_STEPS[next.currentStepIndex] ?? TUTORIAL_STEPS[0];
    navigate(target.route);
  }

  async function handleReplay() {
    await replayTutorial();
    showToast("Tutorial restarted", "success");
    navigate(TUTORIAL_STEPS[0].route);
  }

  async function handleOpenStartHere() {
    if (wsStatus.status !== "active" || !wsStatus.workspace) return;
    if (getActiveWorkspaceId() !== wsStatus.workspace.id) {
      await switchWorkspace(wsStatus.workspace.id);
    }
    navigate("/home?tab=Thoughts");
  }

  return (
    <section
      data-settings-section="tutorial"
      className="settings-section tutorial-settings"
      style={{ border: "1px solid var(--color-border)", borderRadius: 12, padding: 20 }}
    >
      <div className="tutorial-settings-head">
        <div>
          <h2 style={{ margin: "0 0 6px", fontSize: 18 }}>Guided tutorial</h2>
          <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
            Step-by-step walkthrough using the real buttons inside Panga. Core steps: {progress.coreDone} of {progress.coreTotal}. Optional: {progress.optionalDone} of {progress.optionalTotal}.
          </p>
        </div>
        <span className="tutorial-status-badge" data-testid="tutorial-status-badge">
          {statusLabel}
        </span>
      </div>

      <div className="tutorial-settings-actions">
        {(state.status === "idle" || state.status === "skipped") && (
          <button
            type="button"
            className="btn-primary btn-small clickable"
            onClick={() => void handleStartOrResume()}
          >
            {state.status === "skipped" ? "Resume tutorial" : "Start tutorial"}
          </button>
        )}
        <button
          type="button"
          className={state.status === "completed" ? "btn-primary btn-small clickable" : "btn-secondary btn-small clickable"}
          onClick={() => void handleReplay()}
        >
          Replay tutorial
        </button>
        {state.status !== "idle" && (
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => {
              resetTutorialProgress();
              showToast("Tutorial progress reset", "info");
            }}
          >
            Reset progress
          </button>
        )}
      </div>

      <div className="tutorial-settings-divider" />

      <div className="tutorial-settings-workspace">
        <h3 style={{ margin: "0 0 4px", fontSize: 15 }}>Start here workspace</h3>
        <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
          {wsStatus.status === "active"
            ? "Ready to use. You can rename or delete it from Workspaces whenever you like."
            : wsStatus.status === "recently_deleted"
              ? "In Recently deleted. Panga will not recreate it automatically."
              : wsStatus.status === "deleted"
                ? "Deleted. Panga will not recreate it automatically."
                : "Created once when you start the tutorial, and safe to delete anytime."}
        </p>
        {wsStatus.status === "active" && (
          <div>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => void handleOpenStartHere()}
            >
              Open Start here
            </button>
          </div>
        )}
      </div>

      <div className="tutorial-settings-divider" />

      <ol className="tutorial-steps-list" aria-label="Tutorial steps">
        {TUTORIAL_STEPS.map((step, idx) => {
          const done = state.completedSteps.includes(step.id);
          const isCurrent = state.status === "active" && state.currentStepIndex === idx;
          return (
            <li
              key={step.id}
              className={`tutorial-step-row${done ? " is-done" : ""}${isCurrent ? " is-current" : ""}`}
            >
              <div className="tutorial-step-row-copy">
                <div className="tutorial-step-row-title">
                  <span aria-hidden="true">{done ? "✓" : `${step.order}.`}</span>{" "}
                  <span>{step.title}</span>
                  {step.optional && <span className="tutorial-optional-tag">Optional</span>}
                </div>
                <p>{step.instruction}</p>
              </div>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => {
                  goToTutorialStep(idx);
                  navigate(step.route);
                }}
              >
                {done ? "Revisit" : "Go"}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
