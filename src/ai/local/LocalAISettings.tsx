// src/ai/local/LocalAISettings.tsx
// Settings -> Local AI: local mode toggle, active model summary, and Test tab.
// Model downloads, storage, and deletion live in /downloads to avoid duplicate controls.

import { useCallback, useEffect, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { showToast } from "../../components/ui";
import {
  listDownloadedModelIds,
  useLocalModelDownloadSnapshot,
} from "./modelCache";
import { LocalAITestTab } from "./LocalAITestTab";
import {
  getAllLocalModels,
  isLocalAiModeEnabled,
  loadLocalModelPrefs,
  setLocalAiModeEnabled,
  type LocalModelPrefs,
} from "./models";

function ManageModelsButton() {
  const inRouter = useInRouterContext();
  return inRouter ? <RouterManageModelsButton /> : (
    <a className="btn-secondary btn-small clickable" href="/downloads?tab=files&focus=assistant">
      Manage models in Downloads
    </a>
  );
}

function RouterManageModelsButton() {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="btn-secondary btn-small clickable"
      onClick={() => navigate("/downloads?tab=files&focus=assistant")}
    >
      Manage models in Downloads
    </button>
  );
}

export default function LocalAISettings() {
  const isDebug =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("debug") === "1";
  const [activeTab, setActiveTab] = useState<"models" | "test">("models");
  const [prefs, setPrefs] = useState<LocalModelPrefs>(() => loadLocalModelPrefs());
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(() => new Set());
  const bgDownloads = useLocalModelDownloadSnapshot();

  const models = getAllLocalModels(prefs);

  const refreshDeviceState = useCallback(async (nextPrefs?: LocalModelPrefs) => {
    const current = nextPrefs ?? loadLocalModelPrefs();
    const list = getAllLocalModels(current);
    setPrefs(current);
    const cached = await listDownloadedModelIds(list, current);
    setDownloadedIds(cached);
  }, []);

  useEffect(() => {
    void refreshDeviceState();
  }, [refreshDeviceState, bgDownloads.completedVersion]);

  const activeModel =
    models.find((m) => m.id === prefs.activeModelId && downloadedIds.has(m.id)) ?? null;

  return (
    <section
      data-settings-section="local-ai"
      className="settings-section local-ai-settings"
    >
      {isDebug && (
        <div className="local-ai-tabs" role="tablist" aria-label="Local AI sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "models"}
            className={`local-ai-tab-btn${activeTab === "models" ? " is-active" : ""}`}
            onClick={() => setActiveTab("models")}
          >
            Models
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "test"}
            className={`local-ai-tab-btn${activeTab === "test" ? " is-active" : ""}`}
            onClick={() => setActiveTab("test")}
          >
            Test
          </button>
        </div>
      )}

      {isDebug && activeTab === "test" ? (
        <LocalAITestTab
          models={models}
          downloadedIds={downloadedIds}
          activeModelId={prefs.activeModelId}
        />
      ) : (
        <>
          <div className="local-ai-intro">
            <label className="local-ai-mode-toggle">
              <input
                type="checkbox"
                checked={prefs.localModeEnabled === true || isLocalAiModeEnabled()}
                onChange={(e) => {
                  const next = setLocalAiModeEnabled(e.target.checked);
                  setPrefs(next);
                  showToast(
                    e.target.checked
                      ? "Local mode turned on. Replies stay on this device."
                      : "Local mode turned off. Using your cloud AI setting.",
                    "info"
                  );
                }}
              />
              <span>
                <strong>Use on-device model (Local mode)</strong>
                <br />
                <span className="local-ai-muted">
                  Runs replies in this browser with no API key. Local mode never falls back to cloud providers.
                </span>
              </span>
            </label>
            <p className="local-ai-muted">
              Slash commands (like <code>/task</code>, <code>/note</code>, and <code>/help</code>) also work offline with no model downloaded.
            </p>
          </div>

          <div className="local-ai-divider" />

          <div className="local-ai-storage">
            <div className="local-ai-storage-head">
              <h3>Active model</h3>
              <span className="local-ai-muted">
                {downloadedIds.size} downloaded
              </span>
            </div>
            <p className="local-ai-storage-summary">
              {activeModel
                ? `${activeModel.label} · ${activeModel.sizeLabel}`
                : "No local model downloaded yet."}
            </p>
            <p className="local-ai-muted">
              Download, switch, add custom repos, check device storage, or delete models in Downloads.
            </p>
            <div className="local-ai-actions">
              <ManageModelsButton />
            </div>
          </div>
        </>
      )}
    </section>
  );
}
