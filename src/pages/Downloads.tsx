// src/pages/Downloads.tsx
// Dedicated offline downloads hub for Assistant models, Speech models,
// Dictionary packs, and Workspace / full account exports.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { SectionShell } from "../components/skeleton";
import { confirmAction, showErrorToast, showToast } from "../components/ui";
import {
  cancelBackgroundLocalModelDownload,
  cancelBackgroundSpeechModelDownload,
  clearLocalModelDownloadError,
  clearSpeechModelDownloadError,
  deleteLocalModel,
  deleteSpeechModel,
  detectCellularConnection,
  estimateStorageSpace,
  formatBytes,
  getStoragePersistenceState,
  isPhoneDevice,
  isSpeechModelCached,
  LARGE_MODEL_WARNING_BYTES,
  listDownloadedModelIds,
  requestPersistentStorage,
  startBackgroundLocalModelDownload,
  startBackgroundSpeechModelDownload,
  useLocalModelDownloadSnapshot,
  useSpeechModelDownloadSnapshot,
  type StorageEstimateInfo,
  type StoragePersistenceState,
} from "../ai/local/modelCache";
import {
  addCustomLocalModel,
  getAllLocalModels,
  loadLocalModelPrefs,
  removeCustomLocalModel,
  setActiveLocalModelId,
  type LocalModelDtype,
  type LocalModelPrefs,
  type LocalModelSpec,
} from "../ai/local/models";
import { WHISPER_MODELS, type WhisperModelKey } from "../voice/models";
import { setVoicePrefs, useVoicePrefs } from "../voice/prefs";
import { useWhisperDownloadState } from "../voice/engines/localWhisper";
import {
  cancelPackInstall,
  fetchPackCatalog,
  getDictStoreState,
  installPackFromManifest,
  pausePackInstall,
  refreshInstalledPacksState,
  removeInstalledPack,
  subscribeDictStore,
  type DictStoreSnapshot,
} from "../dict/packs";
import { getDictPrefs, setDictPrefs } from "../dict/PangaDictDB";
import { DICT_DOMAIN_LABEL, type DictPackManifest } from "../dict/packTypes";
import { isWorkspaceDeleted, listWorkspaces } from "../data/workspaceState";
import { shareOrDownloadWorkspaceBundle } from "../data/workspaceShare";
import { downloadSnapshot } from "../sync/snapshot";
import { isBackgroundFetchSupported } from "../pwa/backgroundFetch";
import {
  dismissPendingCrashTrace,
  formatCrashTraceCopyText,
  formatCrashTraceMessage,
  getPendingCrashTrace,
  subscribeCrashTrace,
  type CrashTraceEntry,
} from "../pwa/crashTrace";
import { formatUserError } from "../utils/userMessages";

type DownloadsTab = "all" | "models" | "dictionaries" | "workspaces";

const TABS: ReadonlyArray<{ id: DownloadsTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "models", label: "Models" },
  { id: "dictionaries", label: "Dictionaries" },
  { id: "workspaces", label: "Workspaces" },
];

const WORKSPACE_EXPORTS_KEY = "panga_workspace_exports_v1";
const FULL_BACKUP_KEY = "__full_backup__";

const SPEECH_KEYS: ReadonlyArray<WhisperModelKey> = ["tiny.en", "base", "small"];

function parseTab(raw: string | null): DownloadsTab {
  if (raw === "models" || raw === "dictionaries" || raw === "workspaces") return raw;
  return "all";
}

function readExportTimes(): Record<string, number> {
  if (typeof localStorage === "undefined") return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(WORKSPACE_EXPORTS_KEY) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function recordExportTime(key: string): Record<string, number> {
  const next = { ...readExportTimes(), [key]: Date.now() };
  try {
    localStorage.setItem(WORKSPACE_EXPORTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors.
  }
  return next;
}

function formatShortTime(ts?: number): string {
  if (!ts) return "Not exported yet";
  try {
    return `Last exported ${new Date(ts).toLocaleDateString([], { month: "short", day: "numeric" })} · ${new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  } catch {
    return "Exported recently";
  }
}

export default function Downloads() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseTab(searchParams.get("tab"));

  const [prefs, setPrefs] = useState<LocalModelPrefs>(() => loadLocalModelPrefs());
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(() => new Set());
  const [checkingCache, setCheckingCache] = useState(true);
  const [speechCached, setSpeechCached] = useState<Record<string, boolean>>({});

  const [storage, setStorage] = useState<StorageEstimateInfo>({
    supported: false,
    usageBytes: 0,
    quotaBytes: 0,
    freeBytes: 0,
  });
  const [persistence, setPersistence] = useState<StoragePersistenceState>("unsupported");
  const [persistenceMessage, setPersistenceMessage] = useState<string | null>(null);
  const [requestingPersist, setRequestingPersist] = useState(false);

  const [customRepo, setCustomRepo] = useState("");
  const [customDtype, setCustomDtype] = useState<LocalModelDtype>("q4");
  const [customError, setCustomError] = useState<string | null>(null);

  const [crashTrace, setCrashTrace] = useState<CrashTraceEntry | null>(() => getPendingCrashTrace());
  const [dictStore, setDictStore] = useState<DictStoreSnapshot>(() => getDictStoreState());
  const [wifiOnly, setWifiOnly] = useState<boolean>(() => getDictPrefs().wifiOnly);
  const [exportTimes, setExportTimes] = useState<Record<string, number>>(() => readExportTimes());
  const [exportingId, setExportingId] = useState<string | null>(null);

  const bgModels = useLocalModelDownloadSnapshot();
  const bgSpeech = useSpeechModelDownloadSnapshot();
  const voicePrefs = useVoicePrefs();
  const whisperRuntime = useWhisperDownloadState();

  const models = useMemo(() => getAllLocalModels(prefs), [prefs]);
  const workspaces = useMemo(
    () => listWorkspaces().filter((w) => !isWorkspaceDeleted(w)),
    []
  );
  const bgFetchSupported = isBackgroundFetchSupported();
  const phoneDevice = isPhoneDevice();

  const refreshDeviceState = useCallback(async (nextPrefs?: LocalModelPrefs) => {
    const current = nextPrefs ?? loadLocalModelPrefs();
    const list = getAllLocalModels(current);
    setPrefs(current);
    const [cached, est, pers, tinyOk, baseOk, smallOk] = await Promise.all([
      listDownloadedModelIds(list, current),
      estimateStorageSpace(),
      getStoragePersistenceState(),
      isSpeechModelCached("tiny.en"),
      isSpeechModelCached("base"),
      isSpeechModelCached("small"),
    ]);
    setDownloadedIds(cached);
    setStorage(est);
    setPersistence(pers);
    setSpeechCached({
      "tiny.en": tinyOk || Boolean(voicePrefs.ready["tiny.en"]),
      base: baseOk || Boolean(voicePrefs.ready.base),
      small: smallOk || Boolean(voicePrefs.ready.small),
    });
    setCheckingCache(false);
  }, [voicePrefs.ready]);

  useEffect(() => {
    void refreshDeviceState();
  }, [refreshDeviceState, bgModels.completedVersion, bgSpeech.completedVersion]);

  useEffect(() => {
    const unsubDict = subscribeDictStore(() => setDictStore(getDictStoreState()));
    const unsubCrash = subscribeCrashTrace(() => setCrashTrace(getPendingCrashTrace()));
    void refreshInstalledPacksState().catch(() => {});
    return () => {
      unsubDict();
      unsubCrash();
    };
  }, []);

  const setTab = (tab: DownloadsTab) => {
    const next = new URLSearchParams(searchParams);
    if (tab === "all") next.delete("tab");
    else next.set("tab", tab);
    setSearchParams(next, { replace: true });
  };

  const confirmLargeOrCellular = async (params: {
    label: string;
    sizeBytes: number;
    sizeLabel: string;
    detail?: string;
  }): Promise<boolean> => {
    const onCellular = detectCellularConnection();
    const largeOnPhone = phoneDevice && params.sizeBytes >= LARGE_MODEL_WARNING_BYTES;
    return confirmAction({
      title: `Download ${params.label}?`,
      message: (
        <>
          This downloads <strong>{params.sizeLabel}</strong>
          {params.detail ? (
            <>
              {" "}
              from <code>{params.detail}</code>
            </>
          ) : null}{" "}
          to this device for offline use.
          {largeOnPhone ? (
            <>
              <br />
              <br />
              <strong>Large model for phone:</strong> This download is over 400 MB and may use a lot of phone memory and storage. Smaller models are safer on phones.
            </>
          ) : null}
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
  };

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

  const handleCopyCrashTrace = async () => {
    if (!crashTrace) return;
    const text = formatCrashTraceCopyText(crashTrace);
    try {
      await navigator.clipboard.writeText(text);
      showToast("Crash details copied.", "success");
    } catch {
      showToast("Could not copy details in this browser.", "error");
    }
  };

  const handleDownloadAssistant = async (model: LocalModelSpec) => {
    if (bgModels.downloadingId) return;
    const sizeText = model.sizeBytes > 0 ? model.sizeLabel : "an unknown size (checked before downloading)";
    const ok = await confirmLargeOrCellular({
      label: model.label,
      sizeBytes: model.sizeBytes,
      sizeLabel: sizeText,
      detail: model.repo,
    });
    if (!ok) return;

    clearLocalModelDownloadError(model.id);
    await startBackgroundLocalModelDownload(model, () => {
      showToast(`${model.label} downloaded for offline use.`, "success");
    });
    await refreshDeviceState();
  };

  const handleDeleteAssistant = async (model: LocalModelSpec) => {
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
    clearLocalModelDownloadError(model.id);
    await refreshDeviceState();
    showToast(`${model.label} removed from this device.`, "success");
  };

  const handleUseAssistant = (model: LocalModelSpec) => {
    if (!downloadedIds.has(model.id)) return;
    const next = setActiveLocalModelId(model.id);
    setPrefs(next);
    showToast(`${model.label} selected as your local model.`, "success");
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

  const handleDownloadSpeech = async (key: WhisperModelKey) => {
    if (bgSpeech.downloadingId) return;
    const spec = WHISPER_MODELS[key];
    const approxBytes = spec.approxMb * 1024 * 1024;
    const ok = await confirmLargeOrCellular({
      label: `Speech · ${spec.label}`,
      sizeBytes: approxBytes,
      sizeLabel: `~${spec.approxMb} MB`,
      detail: spec.repo,
    });
    if (!ok) return;

    clearSpeechModelDownloadError(key);
    await startBackgroundSpeechModelDownload(key, () => {
      showToast(`${spec.label} speech model downloaded for offline use.`, "success");
    });
    await refreshDeviceState();
  };

  const handleDeleteSpeech = async (key: WhisperModelKey) => {
    const spec = WHISPER_MODELS[key];
    const ok = await confirmAction({
      title: `Delete Speech · ${spec.label}?`,
      message: (
        <>
          This removes the downloaded speech model files for <strong>{spec.label}</strong> from this device.
        </>
      ),
      confirmLabel: "Delete model",
      danger: true,
    });
    if (!ok) return;
    await deleteSpeechModel(key);
    await refreshDeviceState();
    showToast(`${spec.label} speech model removed.`, "success");
  };

  const handleUseSpeech = (key: WhisperModelKey) => {
    setVoicePrefs({ engine: "local", model: key });
    showToast(`${WHISPER_MODELS[key].label} selected for offline voice input.`, "success");
  };

  const handleRefreshCatalog = async () => {
    try {
      await fetchPackCatalog();
      showToast("Dictionary catalog updated.", "success");
    } catch (err) {
      showErrorToast(err, { action: "refresh dictionary catalog", area: "general", scope: "Downloads.fetchPackCatalog" });
    }
  };

  const handleInstallPack = async (pack: DictPackManifest) => {
    try {
      const bypassWifi = !wifiOnly;
      await installPackFromManifest(pack, { bypassWifiCheck: bypassWifi });
      showToast(`${pack.title} installed for offline use.`, "success");
    } catch (err) {
      showErrorToast(err, { action: `download ${pack.title}`, area: "general", scope: "Downloads.installPack" });
    }
  };

  const handleRemovePack = async (packId: string, title: string) => {
    const ok = await confirmAction({
      title: `Delete ${title}?`,
      message: `This removes the downloaded dictionary pack "${title}" from this device.`,
      confirmLabel: "Delete pack",
      danger: true,
    });
    if (!ok) return;
    try {
      await removeInstalledPack(packId);
      showToast(`${title} removed.`, "info");
    } catch (err) {
      showErrorToast(err, { action: `remove ${title}`, area: "storage", scope: "Downloads.removePack" });
    }
  };

  const handleExportFullBackup = async () => {
    setExportingId(FULL_BACKUP_KEY);
    try {
      await downloadSnapshot();
      setExportTimes(recordExportTime(FULL_BACKUP_KEY));
      showToast("Full account backup downloaded.", "success");
    } catch (err) {
      showErrorToast(err, { action: "export full backup", area: "backup", scope: "Downloads.fullBackup" });
    } finally {
      setExportingId(null);
    }
  };

  const handleExportWorkspace = async (workspaceId: string, name: string) => {
    setExportingId(workspaceId);
    try {
      const res = await shareOrDownloadWorkspaceBundle(workspaceId, { includeReminders: true });
      if (res.method !== "cancelled") {
        setExportTimes(recordExportTime(workspaceId));
        showToast(
          res.method === "shared"
            ? `${name} workspace ready to share.`
            : `${name} workspace downloaded.`,
          "success"
        );
      }
    } catch (err) {
      showErrorToast(err, { action: `export ${name}`, area: "backup", scope: "Downloads.workspaceExport" });
    } finally {
      setExportingId(null);
    }
  };

  const usagePercent =
    storage.supported && storage.quotaBytes > 0
      ? Math.min(100, Math.round((storage.usageBytes / storage.quotaBytes) * 100))
      : 0;

  const showModels = activeTab === "all" || activeTab === "models";
  const showDictionaries = activeTab === "all" || activeTab === "dictionaries";
  const showWorkspaces = activeTab === "all" || activeTab === "workspaces";

  return (
    <div className="page downloads-page">
      <SectionShell
        sectionName="Downloads"
        showWorkspaceSwitcher={false}
        pageTitle="Downloads"
        pageSubtitle="Offline models, dictionaries, and workspace backups on this device"
        pageBackLabel="Back to Home"
        onPageBack={() => navigate("/home?tab=Home")}
        hasAddFab={false}
        hasBottomBar={false}
      >
        <div className="downloads-shell">
          {crashTrace && (
            <section className="downloads-crash-note" role="alert" data-testid="downloads-crash-note">
              <div className="downloads-crash-body">
                <strong>Previous session closed unexpectedly</strong>
                <p>{formatCrashTraceMessage(crashTrace)} Stored on this device only.</p>
              </div>
              <div className="downloads-actions">
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => void handleCopyCrashTrace()}
                >
                  Copy details
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => dismissPendingCrashTrace()}
                >
                  Dismiss
                </button>
              </div>
            </section>
          )}

          <section className="downloads-storage-card" data-testid="local-ai-storage">
            <div className="downloads-storage-head">
              <h2>Device storage</h2>
              <span className="downloads-meta-line" data-testid="local-ai-persistence-state">
                {persistence === "persistent"
                  ? "Persistent"
                  : persistence === "not_persistent"
                    ? "Not persistent"
                    : "Unsupported"}
              </span>
            </div>

            {storage.supported ? (
              <>
                <p className="downloads-storage-summary">
                  Used <strong>{formatBytes(storage.usageBytes)}</strong> · Free{" "}
                  <strong>{formatBytes(storage.freeBytes)}</strong> · Total {formatBytes(storage.quotaBytes)}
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
              <p className="downloads-muted">Storage usage estimate is not available in this browser.</p>
            )}

            <div className="downloads-storage-foot">
              <p className="downloads-muted">
                {bgFetchSupported
                  ? "Large model downloads can continue in the background on this browser."
                  : "On this browser, large downloads save incrementally as you wait. If interrupted, tap Resume."}
              </p>
              {persistence === "not_persistent" ? (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => void handleRequestPersist()}
                  disabled={requestingPersist}
                >
                  {requestingPersist ? "Asking browser…" : "Keep storage safe"}
                </button>
              ) : null}
            </div>
            {persistenceMessage ? <p className="downloads-muted">{persistenceMessage}</p> : null}
          </section>

          <nav className="downloads-tabs" role="tablist" aria-label="Download categories">
            {TABS.map((t) => {
              const selected = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={`downloads-tab clickable${selected ? " is-active" : ""}`}
                  onClick={() => setTab(t.id)}
                >
                  {t.label}
                </button>
              );
            })}
          </nav>

          {showModels && (
            <section className="downloads-section" aria-label="Models">
              <div className="downloads-section-head">
                <h2>Assistant models</h2>
                <span className="downloads-muted">Device-only · Not synced</span>
              </div>

              <div className="downloads-list">
                {models.map((model) => {
                  const isDownloaded = downloadedIds.has(model.id);
                  const isActive = isDownloaded && prefs.activeModelId === model.id;
                  const isBusy = bgModels.downloadingId === model.id;
                  const anotherBusy = Boolean(bgModels.downloadingId && bgModels.downloadingId !== model.id);
                  const metaBytes = prefs.downloadedManifest[model.id]?.bytes ?? 0;
                  const displaySize = metaBytes > 0 ? formatBytes(metaBytes) : model.sizeLabel;
                  const progress = bgModels.progressByModel[model.id] ?? null;
                  const errorMsg = bgModels.errorsByModel[model.id];
                  const interruptedPct = bgModels.interruptedByModel[model.id];
                  const isInterrupted = !isBusy && !isDownloaded && interruptedPct !== undefined;

                  const statusText = isBusy
                    ? `Downloading${progress ? ` ${progress.percent}%` : "…"}`
                    : isActive
                      ? "Ready · In use"
                      : isDownloaded
                        ? "Ready"
                        : isInterrupted
                          ? `Interrupted${interruptedPct !== null ? ` at ${interruptedPct}%` : ""}`
                          : errorMsg
                            ? "Failed"
                            : checkingCache
                              ? "Checking…"
                              : "Not downloaded";

                  return (
                    <article
                      key={model.id}
                      className={`downloads-row${isActive ? " is-active" : ""}`}
                      data-testid={`local-ai-model-${model.id}`}
                    >
                      <div className="downloads-row-head">
                        <div className="downloads-row-title-wrap">
                          <h3>{model.label}</h3>
                          <p className="downloads-meta-line">
                            {model.experimental ? `${model.repo} · ` : ""}
                            {model.dtype} · {displaySize} · {model.licence}
                            {model.experimental ? " · Experimental" : ""}
                          </p>
                        </div>
                        <span className={`downloads-status${errorMsg ? " is-error" : isDownloaded ? " is-ready" : ""}`}>
                          {statusText}
                        </span>
                      </div>

                      {model.notes ? <p className="downloads-note">{model.notes}</p> : null}
                      {model.licenceNote ? <p className="downloads-note">{model.licenceNote}</p> : null}

                      {isBusy && progress ? (
                        <div className="downloads-progress" data-testid="local-ai-progress">
                          <div
                            className="local-ai-meter"
                            role="progressbar"
                            aria-label={`Downloading ${model.label}`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={progress.percent}
                          >
                            <div className="local-ai-meter-fill" style={{ width: `${progress.percent}%` }} />
                          </div>
                          <p className="downloads-note">
                            {progress.phase === "listing"
                              ? "Checking model files…"
                              : progress.fileName
                                ? `Downloading ${progress.fileName} (${progress.fileIndex}/${progress.fileCount}) · ${progress.percent}%`
                                : `Downloading · ${progress.percent}%`}
                          </p>
                        </div>
                      ) : null}

                      {isInterrupted ? (
                        <p className="downloads-note">
                          Previous download was interrupted{interruptedPct !== null ? ` at ${interruptedPct}%` : ""}. Completed files were kept — tap Resume to continue.
                        </p>
                      ) : null}

                      {errorMsg ? (
                        <p className="local-ai-error" role="alert">
                          {errorMsg}
                        </p>
                      ) : null}

                      <div className="downloads-actions">
                        {isBusy ? (
                          <button
                            type="button"
                            className="btn-secondary btn-small clickable"
                            onClick={() => cancelBackgroundLocalModelDownload(model.id)}
                          >
                            Cancel
                          </button>
                        ) : isDownloaded ? (
                          <>
                            {!isActive ? (
                              <button
                                type="button"
                                className="btn-primary btn-small clickable"
                                onClick={() => handleUseAssistant(model)}
                              >
                                Use
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn-secondary btn-small is-danger clickable"
                              onClick={() => void handleDeleteAssistant(model)}
                            >
                              Delete
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn-primary btn-small clickable"
                              onClick={() => void handleDownloadAssistant(model)}
                              disabled={anotherBusy}
                            >
                              {isInterrupted ? "Resume" : errorMsg ? "Retry" : "Download"}
                            </button>
                            {model.experimental ? (
                              <button
                                type="button"
                                className="btn-secondary btn-small clickable"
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

              <form className="downloads-custom-form" onSubmit={handleAddCustom} noValidate>
                <div className="downloads-section-head">
                  <h3>Add your own</h3>
                  <span className="downloads-muted">Experimental</span>
                </div>
                <p className="downloads-muted">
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
                  <button type="submit" className="btn-secondary btn-small clickable">
                    Add model
                  </button>
                </div>
                {customError ? (
                  <p className="local-ai-error" role="alert">
                    {customError}
                  </p>
                ) : null}
              </form>

              <div className="downloads-subsection-divider" />

              <div className="downloads-section-head">
                <h2>Speech models</h2>
                <span className="downloads-muted">Offline dictation · Whisper</span>
              </div>

              <div className="downloads-list">
                {SPEECH_KEYS.map((key) => {
                  const spec = WHISPER_MODELS[key];
                  const isDownloaded = Boolean(speechCached[key] || voicePrefs.ready[key]);
                  const isSelected = voicePrefs.model === key && voicePrefs.engine === "local";
                  const isBusy = bgSpeech.downloadingId === key;
                  const anotherBusy = Boolean(bgSpeech.downloadingId && bgSpeech.downloadingId !== key);
                  const isLoadingMemory = whisperRuntime.phase === "loading" && whisperRuntime.model === key;
                  const progress = bgSpeech.progressByModel[key] ?? null;
                  const errorMsg = bgSpeech.errorsByModel[key];
                  const interruptedPct = bgSpeech.interruptedByModel[key];
                  const isInterrupted = !isBusy && !isDownloaded && interruptedPct !== undefined;

                  const statusText = isBusy
                    ? `Downloading${progress ? ` ${progress.percent}%` : "…"}`
                    : isLoadingMemory
                      ? "Loading into memory…"
                      : isSelected && isDownloaded
                        ? "Ready · In use"
                        : isDownloaded
                          ? "Ready"
                          : isInterrupted
                            ? `Interrupted${interruptedPct !== null ? ` at ${interruptedPct}%` : ""}`
                            : errorMsg
                              ? "Failed"
                              : "Not downloaded";

                  return (
                    <article
                      key={key}
                      className={`downloads-row${isSelected && isDownloaded ? " is-active" : ""}`}
                      data-testid={`speech-model-${key}`}
                    >
                      <div className="downloads-row-head">
                        <div className="downloads-row-title-wrap">
                          <h3>{spec.label}</h3>
                          <p className="downloads-meta-line">
                            ~{spec.approxMb} MB · {spec.multilingual ? "Multilingual" : "English only"}
                          </p>
                        </div>
                        <span className={`downloads-status${errorMsg ? " is-error" : isDownloaded ? " is-ready" : ""}`}>
                          {statusText}
                        </span>
                      </div>

                      <p className="downloads-note">{spec.note}</p>

                      {isBusy && progress ? (
                        <div className="downloads-progress">
                          <div
                            className="local-ai-meter"
                            role="progressbar"
                            aria-label={`Downloading Speech ${spec.label}`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={progress.percent}
                          >
                            <div className="local-ai-meter-fill" style={{ width: `${progress.percent}%` }} />
                          </div>
                          <p className="downloads-note">
                            {progress.fileName
                              ? `Downloading ${progress.fileName} (${progress.fileIndex}/${progress.fileCount}) · ${progress.percent}%`
                              : `Downloading · ${progress.percent}%`}
                          </p>
                        </div>
                      ) : null}

                      {isInterrupted ? (
                        <p className="downloads-note">
                          Previous download stopped{interruptedPct !== null ? ` at ${interruptedPct}%` : ""}. Tap Resume to continue.
                        </p>
                      ) : null}

                      {errorMsg ? (
                        <p className="local-ai-error" role="alert">
                          {errorMsg}
                        </p>
                      ) : null}

                      <div className="downloads-actions">
                        {isBusy ? (
                          <button
                            type="button"
                            className="btn-secondary btn-small clickable"
                            onClick={() => cancelBackgroundSpeechModelDownload(key)}
                          >
                            Cancel
                          </button>
                        ) : isDownloaded ? (
                          <>
                            {!isSelected ? (
                              <button
                                type="button"
                                className="btn-primary btn-small clickable"
                                onClick={() => handleUseSpeech(key)}
                              >
                                Use
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn-secondary btn-small is-danger clickable"
                              onClick={() => void handleDeleteSpeech(key)}
                            >
                              Delete
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn-primary btn-small clickable"
                            onClick={() => void handleDownloadSpeech(key)}
                            disabled={anotherBusy}
                          >
                            {isInterrupted ? "Resume" : errorMsg ? "Retry" : "Download"}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {showDictionaries && (
            <section className="downloads-section" aria-label="Dictionaries">
              <div className="downloads-section-head">
                <h2>Dictionaries</h2>
                <div className="downloads-head-controls">
                  <label className="downloads-toggle-label">
                    <input
                      type="checkbox"
                      checked={wifiOnly}
                      onChange={(e) => {
                        setWifiOnly(e.target.checked);
                        setDictPrefs({ wifiOnly: e.target.checked });
                      }}
                    />
                    <span>Wi-Fi only</span>
                  </label>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    disabled={dictStore.catalogLoading}
                    onClick={() => void handleRefreshCatalog()}
                  >
                    {dictStore.catalogLoading ? "Refreshing…" : "Check updates"}
                  </button>
                </div>
              </div>

              {dictStore.catalogError ? (
                <p className="local-ai-error" role="alert">
                  {formatUserError(dictStore.catalogError)}
                </p>
              ) : null}

              <div className="downloads-list">
                {dictStore.catalog.map((pack) => {
                  const installed = dictStore.installed[pack.id];
                  const dl = dictStore.activeDownloads[pack.id];
                  const isReady = installed?.status === "ready";
                  const isDownloading = dl?.status === "downloading";
                  const isPaused = dl?.status === "paused";
                  const pct =
                    dl && dl.bytesTotal > 0
                      ? Math.min(100, Math.round((dl.bytesDone / dl.bytesTotal) * 100))
                      : dl && dl.chunksTotal > 0
                        ? Math.min(100, Math.round((dl.chunksDone / dl.chunksTotal) * 100))
                        : 0;
                  const published = pack.chunks && pack.chunks.length > 0;
                  const statusText = isDownloading
                    ? `Downloading ${pct}%`
                    : isPaused
                      ? `Paused ${pct}%`
                      : dl?.status === "error"
                        ? "Failed"
                        : isReady
                          ? "Ready"
                          : published
                            ? "Not downloaded"
                            : "Coming soon";

                  return (
                    <article
                      key={pack.id}
                      className={`downloads-row${isReady ? " is-active" : ""}`}
                      data-testid={`dict-pack-${pack.id}`}
                    >
                      <div className="downloads-row-head">
                        <div className="downloads-row-title-wrap">
                          <h3>{pack.title}</h3>
                          <p className="downloads-meta-line">
                            {DICT_DOMAIN_LABEL[pack.domain]} · {pack.bytes > 0 ? formatBytes(pack.bytes) : "Size TBD"} · v{pack.version}
                          </p>
                        </div>
                        <span className={`downloads-status${dl?.status === "error" ? " is-error" : isReady ? " is-ready" : ""}`}>
                          {statusText}
                        </span>
                      </div>

                      <p className="downloads-note">
                        {pack.entries > 0 ? `${pack.entries.toLocaleString()} entries · ` : ""}
                        {pack.license?.name || "Open license"}
                      </p>

                      {(isDownloading || isPaused) && (
                        <div className="downloads-progress">
                          <div
                            className="local-ai-meter"
                            role="progressbar"
                            aria-label={`${pack.title} download progress`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={pct}
                          >
                            <div className="local-ai-meter-fill" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      )}

                      {dl?.error ? (
                        <p className="local-ai-error" role="alert">
                          {formatUserError(dl.error)}
                        </p>
                      ) : null}

                      <div className="downloads-actions">
                        {isDownloading ? (
                          <>
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              onClick={() => pausePackInstall(pack.id)}
                            >
                              Pause
                            </button>
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              onClick={() => void cancelPackInstall(pack.id)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : isPaused ? (
                          <>
                            <button
                              type="button"
                              className="btn-primary btn-small clickable"
                              onClick={() => void handleInstallPack(pack)}
                            >
                              Resume
                            </button>
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              onClick={() => void cancelPackInstall(pack.id)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : isReady ? (
                          <button
                            type="button"
                            className="btn-secondary btn-small is-danger clickable"
                            onClick={() => void handleRemovePack(pack.id, pack.title)}
                          >
                            Delete
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn-primary btn-small clickable"
                            disabled={!published}
                            onClick={() => void handleInstallPack(pack)}
                          >
                            {dl?.status === "error" ? "Retry" : "Download"}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {showWorkspaces && (
            <section className="downloads-section" aria-label="Workspaces">
              <div className="downloads-section-head">
                <h2>Workspaces &amp; backups</h2>
                <span className="downloads-muted">Offline exports</span>
              </div>

              <div className="downloads-list">
                <article className="downloads-row" data-testid="downloads-full-backup">
                  <div className="downloads-row-head">
                    <div className="downloads-row-title-wrap">
                      <h3>Full account backup</h3>
                      <p className="downloads-meta-line">
                        All workspaces · {formatShortTime(exportTimes[FULL_BACKUP_KEY])}
                      </p>
                    </div>
                    <span className="downloads-status">JSON</span>
                  </div>
                  <p className="downloads-note">
                    Downloads a complete backup of every workspace, task, note, list, thought, and reminder on this device.
                  </p>
                  <div className="downloads-actions">
                    <button
                      type="button"
                      className="btn-primary btn-small clickable"
                      disabled={exportingId !== null}
                      onClick={() => void handleExportFullBackup()}
                    >
                      {exportingId === FULL_BACKUP_KEY ? "Exporting…" : "Export full backup"}
                    </button>
                  </div>
                </article>

                {workspaces.map((ws) => (
                  <article
                    key={ws.id}
                    className="downloads-row"
                    data-testid={`downloads-workspace-${ws.id}`}
                  >
                    <div className="downloads-row-head">
                      <div className="downloads-row-title-wrap">
                        <h3>{ws.name}</h3>
                        <p className="downloads-meta-line">
                          Single workspace · {formatShortTime(exportTimes[ws.id])}
                        </p>
                      </div>
                      <span className="downloads-status">JSON</span>
                    </div>
                    <div className="downloads-actions">
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={exportingId !== null}
                        onClick={() => void handleExportWorkspace(ws.id, ws.name)}
                      >
                        {exportingId === ws.id ? "Exporting…" : "Export"}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
      </SectionShell>
    </div>
  );
}
