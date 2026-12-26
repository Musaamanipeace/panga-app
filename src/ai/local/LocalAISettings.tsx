// src/ai/local/LocalAISettings.tsx
// Settings -> Local AI: download, choose, and delete offline ONNX models on this device.

import { useCallback, useEffect, useRef, useState } from "react";
import { confirmAction, showToast } from "../../components/ui";
import { reportUserError } from "../../utils/userMessages";
import {
  deleteLocalModel,
  detectCellularConnection,
  downloadLocalModel,
  estimateStorageSpace,
  formatBytes,
  getStoragePersistenceState,
  listDownloadedModelIds,
  requestPersistentStorage,
  type ModelDownloadProgress,
  type StorageEstimateInfo,
  type StoragePersistenceState,
} from "./modelCache";
import {
  addCustomLocalModel,
  getAllLocalModels,
  isLocalAiModeEnabled,
  loadLocalModelPrefs,
  removeCustomLocalModel,
  setActiveLocalModelId,
  setLocalAiModeEnabled,
  type LocalModelDtype,
  type LocalModelPrefs,
  type LocalModelSpec,
} from "./models";

export default function LocalAISettings() {
  const [prefs, setPrefs] = useState<LocalModelPrefs>(() => loadLocalModelPrefs());
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(() => new Set());
  const [checkingCache, setCheckingCache] = useState(true);
  const [storage, setStorage] = useState<StorageEstimateInfo>({
    supported: false,
    usageBytes: 0,
    quotaBytes: 0,
    freeBytes: 0,
  });
  const [persistence, setPersistence] = useState<StoragePersistenceState>("unsupported");
  const [persistenceMessage, setPersistenceMessage] = useState<string | null>(null);
  const [requestingPersist, setRequestingPersist] = useState(false);

  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ModelDownloadProgress | null>(null);
  const [modelErrors, setModelErrors] = useState<Record<string, string>>({});
  const abortRef = useRef<AbortController | null>(null);

  const [customRepo, setCustomRepo] = useState("");
  const [customDtype, setCustomDtype] = useState<LocalModelDtype>("q4");
  const [customError, setCustomError] = useState<string | null>(null);

  const models = getAllLocalModels(prefs);

  const refreshDeviceState = useCallback(async (nextPrefs?: LocalModelPrefs) => {
    const current = nextPrefs ?? loadLocalModelPrefs();
    const list = getAllLocalModels(current);
    setPrefs(current);
    const [cached, est, pers] = await Promise.all([
      listDownloadedModelIds(list, current),
      estimateStorageSpace(),
      getStoragePersistenceState(),
    ]);
    setDownloadedIds(cached);
    setStorage(est);
    setPersistence(pers);
    setCheckingCache(false);
  }, []);

  useEffect(() => {
    void refreshDeviceState();
    return () => {
      abortRef.current?.abort();
    };
  }, [refreshDeviceState]);

  const handleRequestPersist = async () => {
    setRequestingPersist(true);
    setPersistenceMessage(null);
    const result = await requestPersistentStorage();
    setRequestingPersist(false);
    if (result === "granted") {
      setPersistence("persistent");
      setPersistenceMessage("This browser agreed to keep offline files safer from automatic cleanup.");
      showToast("Storage marked persistent.", "success");
    } else if (result === "denied") {
      setPersistence("not_persistent");
      setPersistenceMessage("Not granted by this browser. Freeing device space or installing Panga can help.");
    } else {
      setPersistence("unsupported");
      setPersistenceMessage("Persistent storage requests are not supported in this browser.");
    }
  };

  const handleDownload = async (model: LocalModelSpec) => {
    if (downloadingId) return;
    const onCellular = detectCellularConnection();
    const sizeText = model.sizeBytes > 0 ? model.sizeLabel : "an unknown size (checked before downloading)";
    const ok = await confirmAction({
      title: `Download ${model.label}?`,
      message: (
        <>
          This downloads <strong>{sizeText}</strong> from <code>{model.repo}</code> to this device for offline use.
          {onCellular ? (
            <>
              <br />
              <br />
              <strong>Mobile data warning:</strong> You appear to be on cellular data or Data Saver. This download may use mobile data charges.
            </>
          ) : null}
        </>
      ),
      confirmLabel: onCellular ? "Download on mobile data" : "Download",
    });
    if (!ok) return;

    setModelErrors((prev) => {
      const next = { ...prev };
      delete next[model.id];
      return next;
    });

    const controller = new AbortController();
    abortRef.current = controller;
    setDownloadingId(model.id);
    setProgress({
      phase: "listing",
      fileName: "",
      fileIndex: 0,
      fileCount: 0,
      loadedBytes: 0,
      totalBytes: model.sizeBytes,
      percent: 0,
    });

    try {
      await downloadLocalModel(model, {
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });
      await refreshDeviceState();
      showToast(`${model.label} downloaded for offline use.`, "success");
    } catch (err) {
      const isAbort =
        (err instanceof DOMException && err.name === "AbortError") ||
        (err instanceof Error && err.name === "AbortError");
      if (isAbort) {
        setModelErrors((prev) => ({
          ...prev,
          [model.id]: "Download canceled. Partial files were cleared.",
        }));
      } else {
        const msg =
          err instanceof Error &&
          /(Repository "|Could not read file list|No .* ONNX model file|Could not download|Offline model storage|Unexpected repository)/.test(
            err.message
          )
            ? `${err.message} Partial files were cleared.`
            : reportUserError(err, {
                action: `download ${model.label}`,
                area: "storage",
                safety: "Partial files were cleared and your workspace data is safe.",
                scope: "LocalAISettings.download",
              });
        setModelErrors((prev) => ({ ...prev, [model.id]: msg }));
      }
      await refreshDeviceState();
    } finally {
      abortRef.current = null;
      setDownloadingId(null);
      setProgress(null);
    }
  };

  const handleCancelDownload = () => {
    abortRef.current?.abort();
  };

  const handleUse = (model: LocalModelSpec) => {
    if (!downloadedIds.has(model.id)) return;
    const next = setActiveLocalModelId(model.id);
    setPrefs(next);
    showToast(`${model.label} selected as your local model.`, "success");
  };

  const handleDelete = async (model: LocalModelSpec) => {
    const ok = await confirmAction({
      title: `Delete ${model.label}?`,
      message: (
        <>
          This removes the downloaded files for <strong>{model.label}</strong> from this device. Your notes, tasks, and lists are not affected.
        </>
      ),
      confirmLabel: "Delete model",
      danger: true,
    });
    if (!ok) return;

    await deleteLocalModel(model);
    setModelErrors((prev) => {
      const next = { ...prev };
      delete next[model.id];
      return next;
    });
    await refreshDeviceState();
    showToast(`${model.label} removed from this device.`, "success");
  };

  const handleRemoveCustom = (model: LocalModelSpec) => {
    const next = removeCustomLocalModel(model.id);
    void refreshDeviceState(next);
    showToast(`${model.label} removed from the list.`, "info");
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const result = addCustomLocalModel(customRepo, customDtype);
    if (!result.ok) {
      setCustomError(result.error);
      return;
    }
    setCustomError(null);
    setCustomRepo("");
    void refreshDeviceState(result.prefs);
    showToast(`Added experimental model ${result.model.repo}.`, "success");
  };

  const usagePercent =
    storage.supported && storage.quotaBytes > 0
      ? Math.min(100, Math.round((storage.usageBytes / storage.quotaBytes) * 100))
      : 0;

  return (
    <section
      data-settings-section="local-ai"
      className="settings-section local-ai-settings"
    >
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

      <div className="local-ai-storage" data-testid="local-ai-storage">
        <div className="local-ai-storage-head">
          <h3>Device storage</h3>
          <span className="local-ai-status-tag" data-testid="local-ai-persistence-state">
            {persistence === "persistent"
              ? "Persistent"
              : persistence === "not_persistent"
                ? "Not persistent"
                : "Unsupported"}
          </span>
        </div>

        {storage.supported ? (
          <>
            <p className="local-ai-storage-summary">
              Using <strong>{formatBytes(storage.usageBytes)}</strong> · Free{" "}
              <strong>{formatBytes(storage.freeBytes)}</strong> of {formatBytes(storage.quotaBytes)}
            </p>
            <div
              className="local-ai-meter"
              role="progressbar"
              aria-label="Browser storage usage"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={usagePercent}
            >
              <div className="local-ai-meter-fill" style={{ width: `${usagePercent}%` }} />
            </div>
          </>
        ) : (
          <p className="local-ai-muted">Storage usage estimate is not available in this browser.</p>
        )}

        <div className="local-ai-actions">
          {persistence === "not_persistent" ? (
            <button
              type="button"
              className="btn-secondary local-ai-btn"
              onClick={() => void handleRequestPersist()}
              disabled={requestingPersist}
            >
              {requestingPersist ? "Asking browser…" : "Keep storage safe"}
            </button>
          ) : null}
        </div>

        {persistenceMessage ? <p className="local-ai-muted">{persistenceMessage}</p> : null}
      </div>

      <div className="local-ai-divider" />

      <div className="local-ai-models">
        <div className="local-ai-section-head">
          <h3>Offline models</h3>
          <span className="local-ai-muted">Device-only · Not synced</span>
        </div>

        <div className="local-ai-model-list">
          {models.map((model) => {
            const isDownloaded = downloadedIds.has(model.id);
            const isActive = isDownloaded && prefs.activeModelId === model.id;
            const isBusy = downloadingId === model.id;
            const anotherBusy = Boolean(downloadingId && downloadingId !== model.id);
            const metaBytes = prefs.downloadedManifest[model.id]?.bytes ?? 0;
            const displaySize = metaBytes > 0 ? formatBytes(metaBytes) : model.sizeLabel;
            const errorMsg = modelErrors[model.id];

            return (
              <article
                key={model.id}
                className={`local-ai-model-card${isActive ? " is-active" : ""}`}
                data-testid={`local-ai-model-${model.id}`}
              >
                <div className="local-ai-model-head">
                  <div className="local-ai-model-title-row">
                    <h4>{model.label}</h4>
                    {model.experimental ? (
                      <span className="local-ai-tag is-experimental">Experimental</span>
                    ) : null}
                  </div>
                  <span className="local-ai-status-tag">
                    {isBusy
                      ? "Downloading"
                      : isActive
                        ? "In use"
                        : isDownloaded
                          ? "Downloaded"
                          : checkingCache
                            ? "Checking…"
                            : "Not downloaded"}
                  </span>
                </div>

                <p className="local-ai-model-meta">
                  <code>{model.repo}</code> · {model.dtype} · {displaySize} · {model.licence}
                </p>

                {model.licenceNote ? (
                  <p className="local-ai-model-note">{model.licenceNote}</p>
                ) : null}
                {model.notes ? <p className="local-ai-model-note">{model.notes}</p> : null}

                {isBusy && progress ? (
                  <div className="local-ai-progress-wrap" data-testid="local-ai-progress">
                    <div
                      className="local-ai-meter"
                      role="progressbar"
                      aria-label={`Downloading ${model.label}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={progress.percent}
                    >
                      <div
                        className="local-ai-meter-fill"
                        style={{ width: `${progress.percent}%` }}
                      />
                    </div>
                    <p className="local-ai-model-note">
                      {progress.phase === "listing"
                        ? "Checking model files…"
                        : `Downloading ${progress.fileName} (${progress.fileIndex}/${progress.fileCount}) · ${progress.percent}%`}
                    </p>
                  </div>
                ) : null}

                {errorMsg ? (
                  <p className="local-ai-error" role="alert">
                    {errorMsg}
                  </p>
                ) : null}

                <div className="local-ai-actions">
                  {isBusy ? (
                    <button
                      type="button"
                      className="btn-secondary local-ai-btn"
                      onClick={handleCancelDownload}
                    >
                      Cancel
                    </button>
                  ) : isDownloaded ? (
                    <>
                      {!isActive ? (
                        <button
                          type="button"
                          className="btn-primary local-ai-btn"
                          onClick={() => handleUse(model)}
                        >
                          Use
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn-secondary local-ai-btn is-danger"
                        onClick={() => void handleDelete(model)}
                      >
                        Delete
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn-primary local-ai-btn"
                        onClick={() => void handleDownload(model)}
                        disabled={anotherBusy}
                      >
                        Download
                      </button>
                      {model.experimental ? (
                        <button
                          type="button"
                          className="btn-secondary local-ai-btn"
                          onClick={() => handleRemoveCustom(model)}
                        >
                          Remove
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>

      <div className="local-ai-divider" />

      <form className="local-ai-custom" onSubmit={handleAddCustom} noValidate>
        <div className="local-ai-section-head">
          <h3>Add your own</h3>
          <span className="local-ai-tag is-experimental">Experimental</span>
        </div>
        <p className="local-ai-muted">
          Paste a public Hugging Face ONNX repo ID (<code>owner/model-name</code>). Only download models you trust.
        </p>

        <div className="local-ai-custom-row">
          <input
            type="text"
            className="local-ai-input"
            aria-label="Hugging Face repository ID"
            placeholder="owner/model-onnx"
            value={customRepo}
            onChange={(e) => {
              setCustomRepo(e.target.value);
              if (customError) setCustomError(null);
            }}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <select
            className="local-ai-select"
            aria-label="Model quantization format"
            value={customDtype}
            onChange={(e) => setCustomDtype(e.target.value as LocalModelDtype)}
          >
            <option value="q4">q4</option>
            <option value="q4f16">q4f16</option>
            <option value="q8">q8</option>
          </select>
          <button type="submit" className="btn-secondary local-ai-btn">
            Add model
          </button>
        </div>

        {customError ? (
          <p className="local-ai-error" role="alert">
            {customError}
          </p>
        ) : null}
      </form>
    </section>
  );
}
