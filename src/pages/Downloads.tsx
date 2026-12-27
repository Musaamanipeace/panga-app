// src/pages/Downloads.tsx
// Dedicated offline downloads hub for Assistant, Voice typing, Read aloud,
// Dictionaries, and Workspace backups.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { SectionShell } from "../components/skeleton";
import { confirmAction, showErrorToast, showToast } from "../components/ui";
import {
  detectCellularConnection,
  estimateStorageSpace,
  formatBytes,
  getStoragePersistenceState,
  isPhoneDevice,
  LARGE_MODEL_WARNING_BYTES,
  requestPersistentStorage,
  type StorageEstimateInfo,
  type StoragePersistenceState,
} from "../ai/local/modelCache";
import {
  addCustomLocalModel,
  getAllLocalModels,
  loadLocalModelPrefs,
  removeCustomLocalModel,
  setActiveLocalModelId,
  setLocalAiModeEnabled,
  type LocalModelDtype,
  type LocalModelPrefs,
  type LocalModelSpec,
} from "../ai/local/models";
import { findConfiguredAIProvider } from "../data/settings";
import {
  formatPackSize,
  getAssistantPacks,
  getLocalModelIdForPackId,
  getVoiceModelKeyForPackId,
  getVoicePacks,
  type ManifestPack,
} from "../offline/manifest";
import { getAllPackStatuses, type PackCacheStatus } from "../offline/store";
import {
  cancelPackDownload,
  deletePack,
  KEEP_OPEN_MESSAGE,
  pausePackDownload,
  refreshAllPackStatuses,
  startPackDownload,
  usePackDownloadSnapshots,
  type PackDownloadSnapshot,
} from "../offline/download";
import { getVoicePrefs, setVoicePrefs, useVoicePrefs } from "../voice/prefs";
import {
  getVoiceStatus,
  speak,
  stopSpeaking,
  type VoiceStatus,
} from "../speech/tts";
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

function packSubtitle(pack: ManifestPack): string {
  if (pack.id === "voice-en") return `English · ${formatPackSize(pack.totalBytes)}`;
  if (pack.id === "voice-en-sw") return `English and Kiswahili · ${formatPackSize(pack.totalBytes)}`;
  if (pack.id === "voice-en-sw-large") return `English and Kiswahili, more accurate · ${formatPackSize(pack.totalBytes)}`;
  return formatPackSize(pack.totalBytes);
}

function statusLabelForPack(snap: PackDownloadSnapshot, ready: boolean): string {
  if (ready) return "Ready";
  if (snap.state === "downloading") return `Downloading ${snap.percent}%`;
  if (snap.state === "saving") return "Saving…";
  if (snap.state === "queued") return "Queued";
  if (snap.state === "paused") return snap.bytesDone > 0 ? `Paused ${snap.percent}%` : "Paused";
  if (snap.state === "error") return "Needs attention";
  return "Not downloaded";
}

function friendlyPackName(pack: ManifestPack): string {
  if (pack.capability === "assistant") {
    if (pack.recommended) return "Standard assistant";
    if (pack.id === "assistant-smollm") return "Compact alternative";
    return "Larger desktop option";
  }
  if (pack.id === "voice-en") return "English";
  if (pack.id === "voice-en-sw") return "English and Kiswahili";
  return "English and Kiswahili (higher accuracy)";
}

async function detectShaderF16(): Promise<boolean> {
  if (typeof navigator === "undefined") return false;
  const gpu = (navigator as Navigator & {
    gpu?: { requestAdapter: () => Promise<{ features?: { has?: (name: string) => boolean } } | null> };
  }).gpu;
  if (!gpu?.requestAdapter) return false;
  try {
    const adapter = await gpu.requestAdapter();
    return Boolean(adapter?.features?.has?.("shader-f16"));
  } catch {
    return false;
  }
}

export default function Downloads() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseTab(searchParams.get("tab"));
  const focusParam = searchParams.get("focus");
  const isDebug = searchParams.get("debug") === "1";

  const [prefs, setPrefs] = useState<LocalModelPrefs>(() => loadLocalModelPrefs());
  const [packStatuses, setPackStatuses] = useState<Record<string, PackCacheStatus>>({});
  const [hasShaderF16, setHasShaderF16] = useState(false);
  const [hasCloudKey, setHasCloudKey] = useState(false);
  const [readStatus, setReadStatus] = useState<VoiceStatus | null>(null);
  const [testingVoice, setTestingVoice] = useState(false);
  const [voiceTryItOpen, setVoiceTryItOpen] = useState(false);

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

  const assistantCardRef = useRef<HTMLElement | null>(null);
  const voiceCardRef = useRef<HTMLElement | null>(null);
  const readCardRef = useRef<HTMLElement | null>(null);
  const dictSectionRef = useRef<HTMLElement | null>(null);
  const tryItInputRef = useRef<HTMLTextAreaElement | null>(null);

  const snapshots = usePackDownloadSnapshots();
  const snapById = useMemo(() => {
    const map: Record<string, PackDownloadSnapshot> = {};
    for (const s of snapshots) map[s.packId] = s;
    return map;
  }, [snapshots]);
  const voicePrefs = useVoicePrefs();
  const phoneDevice = isPhoneDevice();

  const assistantPacks = useMemo(
    () =>
      getAssistantPacks().filter((p) => p.id !== "assistant-qwen" || hasShaderF16),
    [hasShaderF16],
  );
  const voicePacks = useMemo(() => getVoicePacks(), []);
  const customModels = useMemo(
    () => getAllLocalModels(prefs).filter((m) => m.experimental),
    [prefs],
  );
  const workspaces = useMemo(
    () => listWorkspaces().filter((w) => !isWorkspaceDeleted(w)),
    [],
  );

  const refreshDeviceState = useCallback(async (nextPrefs?: LocalModelPrefs) => {
    setPrefs(nextPrefs ?? loadLocalModelPrefs());
    await refreshAllPackStatuses().catch(() => {});
    const [statuses, est, pers, cloudProvider, tts] = await Promise.all([
      getAllPackStatuses(),
      estimateStorageSpace(),
      getStoragePersistenceState(),
      findConfiguredAIProvider().catch(() => null),
      getVoiceStatus(false),
    ]);
    setPackStatuses(statuses);
    setStorage(est);
    setPersistence(pers);
    setHasCloudKey(Boolean(cloudProvider));
    setReadStatus(tts.status);
  }, []);

  useEffect(() => {
    void detectShaderF16().then(setHasShaderF16);
    void refreshDeviceState();
  }, [refreshDeviceState]);

  useEffect(() => {
    const unsubDict = subscribeDictStore(() => setDictStore(getDictStoreState()));
    const unsubCrash = subscribeCrashTrace(() => setCrashTrace(getPendingCrashTrace()));
    void refreshInstalledPacksState().catch(() => {});
    return () => {
      unsubDict();
      unsubCrash();
      stopSpeaking();
    };
  }, []);

  // Scroll to and outline the focused card when coming from the Home banner or Settings.
  useEffect(() => {
    if (!focusParam) return;
    const target =
      focusParam === "assistant"
        ? assistantCardRef.current
        : focusParam === "voice"
          ? voiceCardRef.current
          : focusParam === "read"
            ? readCardRef.current
            : focusParam === "dictionary"
              ? dictSectionRef.current
              : null;
    if (!target) return;
    const id = window.setTimeout(() => {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    return () => window.clearTimeout(id);
  }, [focusParam, activeTab]);

  useEffect(() => {
    if (voiceTryItOpen) {
      window.setTimeout(() => tryItInputRef.current?.focus(), 40);
    }
  }, [voiceTryItOpen]);

  const setTab = (tab: DownloadsTab) => {
    const next = new URLSearchParams(searchParams);
    if (tab === "all") next.delete("tab");
    else next.set("tab", tab);
    setSearchParams(next, { replace: true });
  };

  const confirmLargeOrCellular = async (pack: ManifestPack): Promise<boolean> => {
    const onCellular = detectCellularConnection();
    const largeOnPhone = phoneDevice && pack.totalBytes >= LARGE_MODEL_WARNING_BYTES;
    const isResume = (snapById[pack.id]?.bytesDone ?? 0) > 0;
    if (isResume && !onCellular) return true;
    const displayLabel = pack.capability === "voice" ? "Voice typing" : "Assistant";
    return confirmAction({
      title: `${isResume ? "Resume" : "Download"} ${displayLabel}?`,
      message: (
        <>
          This downloads <strong>{formatPackSize(pack.totalBytes)}</strong> to this device for offline use.
          {largeOnPhone ? (
            <>
              <br />
              <br />
              <strong>Large download for phone:</strong> Make sure you have enough free space before starting.
            </>
          ) : null}
          {onCellular ? (
            <>
              <br />
              <br />
              <strong>Mobile data warning:</strong> You appear to be on mobile data or Data Saver.
            </>
          ) : null}
        </>
      ),
      confirmLabel: onCellular ? "Download on mobile data" : isResume ? "Resume" : "Download",
    });
  };

  const handleStartOrResumePack = async (pack: ManifestPack) => {
    const ok = await confirmLargeOrCellular(pack);
    if (!ok) return;

    const result = await startPackDownload(pack.id);
    await refreshDeviceState();

    if (result.state === "ready") {
      if (pack.capability === "assistant") {
        const modelId = getLocalModelIdForPackId(pack.id);
        if (modelId) {
          setActiveLocalModelId(modelId);
        }
        const cloud = await findConfiguredAIProvider().catch(() => null);
        if (!cloud) {
          setPrefs(setLocalAiModeEnabled(true));
          showToast("Offline assistant is ready and turned on.", "success");
        } else {
          setPrefs(loadLocalModelPrefs());
          showToast("Offline assistant is ready. Tap Use offline assistant to switch.", "success");
        }
      } else {
        const voiceKey = getVoiceModelKeyForPackId(pack.id);
        if (voiceKey) {
          const currentVoice = getVoicePrefs();
          const currentPackId = currentVoice.model ? `voice-${currentVoice.model === "tiny.en" ? "en" : currentVoice.model === "base" ? "en-sw" : "en-sw-large"}` : "";
          const currentReady = Boolean(packStatuses[currentPackId]?.ready);
          if (!currentReady || currentVoice.engine !== "local") {
            setVoicePrefs({ engine: "local", model: voiceKey });
          }
        }
        showToast("Voice typing is ready. Tap the mic in any text box.", "success");
      }
    }
  };

  const handleDeletePack = async (pack: ManifestPack) => {
    const displayLabel = pack.capability === "voice" ? "Voice typing" : "Assistant";
    const ok = await confirmAction({
      title: `Delete ${displayLabel}?`,
      message: `This removes the downloaded files (${formatPackSize(pack.totalBytes)}) from this device. Your notes and tasks are not affected.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    await deletePack(pack.id);
    await refreshDeviceState();
    showToast(`${displayLabel} deleted from this device.`, "success");
  };

  const handleUseAssistantPack = (pack: ManifestPack) => {
    const modelId = getLocalModelIdForPackId(pack.id);
    if (modelId) {
      setActiveLocalModelId(modelId);
    }
    const next = setLocalAiModeEnabled(true);
    setPrefs(next);
    showToast("Switched to offline assistant.", "success");
  };

  const handleUseVoicePack = (pack: ManifestPack) => {
    const voiceKey = getVoiceModelKeyForPackId(pack.id);
    if (voiceKey) {
      setVoicePrefs({ engine: "local", model: voiceKey });
      showToast("Voice typing updated.", "success");
    }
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

  const handleTestVoice = async () => {
    if (testingVoice) {
      stopSpeaking();
      setTestingVoice(false);
      return;
    }
    setTestingVoice(true);
    try {
      await speak("Read aloud is working on this device.");
    } catch (err) {
      showErrorToast(err, { action: "test voice", area: "general", scope: "Downloads.testVoice" });
    } finally {
      setTestingVoice(false);
    }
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
          "success",
        );
      }
    } catch (err) {
      showErrorToast(err, { action: `export ${name}`, area: "backup", scope: "Downloads.workspaceExport" });
    } finally {
      setExportingId(null);
    }
  };

  const renderPackControls = (pack: ManifestPack, options: { isPrimary?: boolean } = {}) => {
    const snap = snapById[pack.id];
    const ready = Boolean(packStatuses[pack.id]?.ready);
    const active = snap?.state === "downloading" || snap?.state === "saving" || snap?.state === "queued";
    const paused = snap?.state === "paused";
    const hasError = snap?.state === "error";
    const missingFileError = Boolean(snap?.error && snap.error.toLowerCase().includes("missing"));

    const isAssistant = pack.capability === "assistant";
    const localModelId = isAssistant ? getLocalModelIdForPackId(pack.id) : null;
    const isActiveAssistant = isAssistant && ready && prefs.localModeEnabled === true && prefs.activeModelId === localModelId;

    const voiceKey = !isAssistant ? getVoiceModelKeyForPackId(pack.id) : null;
    const isSelectedVoice = !isAssistant && ready && voicePrefs.engine === "local" && voicePrefs.model === voiceKey;

    return (
      <>
        {active && snap ? (
          <div className="downloads-progress">
            <div
              className="local-ai-meter"
              role="progressbar"
              aria-label={`Downloading ${friendlyPackName(pack)}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={snap.percent}
            >
              <div className="local-ai-meter-fill" style={{ width: `${snap.percent}%` }} />
            </div>
            <p className="downloads-note">
              {snap.state === "queued"
                ? "Waiting for the current download to finish."
                : snap.state === "saving"
                  ? "Saving files on this device…"
                  : `${formatPackSize(snap.bytesDone)} of ${formatPackSize(snap.bytesTotal)} · ${snap.percent}%`}
            </p>
            <p className="downloads-muted">{KEEP_OPEN_MESSAGE}</p>
          </div>
        ) : null}

        {paused && snap ? (
          <p className="downloads-note">
            Paused at {formatPackSize(snap.bytesDone)} of {formatPackSize(snap.bytesTotal)}. {KEEP_OPEN_MESSAGE}
          </p>
        ) : null}

        {hasError && snap?.error ? (
          <p className="local-ai-error" role="alert">
            {snap.error}
          </p>
        ) : null}

        <div className="downloads-actions">
          {active ? (
            <>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => pausePackDownload(pack.id)}
              >
                Pause
              </button>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => void cancelPackDownload(pack.id).then(() => refreshDeviceState())}
              >
                Cancel
              </button>
            </>
          ) : ready ? (
            <>
              {isAssistant && (hasCloudKey || !prefs.localModeEnabled || !isActiveAssistant) ? (
                <button
                  type="button"
                  className="btn-primary btn-small clickable"
                  onClick={() => handleUseAssistantPack(pack)}
                >
                  Use offline assistant
                </button>
              ) : null}
              {!isAssistant && options.isPrimary ? (
                <button
                  type="button"
                  className="btn-primary btn-small clickable"
                  onClick={() => setVoiceTryItOpen((v) => !v)}
                >
                  {voiceTryItOpen ? "Hide try it" : "Try it"}
                </button>
              ) : null}
              {!isAssistant && !isSelectedVoice ? (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => handleUseVoicePack(pack)}
                >
                  Use this
                </button>
              ) : null}
              <button
                type="button"
                className="btn-secondary btn-small is-danger clickable"
                onClick={() => void handleDeletePack(pack)}
              >
                Delete
              </button>
            </>
          ) : paused || hasError ? (
            <>
              <button
                type="button"
                className="btn-primary btn-small clickable"
                onClick={() => void handleStartOrResumePack(pack)}
              >
                {missingFileError ? "Repair" : "Resume"}
              </button>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => void cancelPackDownload(pack.id).then(() => refreshDeviceState())}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn-primary btn-small clickable"
              onClick={() => void handleStartOrResumePack(pack)}
            >
              Download
            </button>
          )}
        </div>

        <details className="downloads-about">
          <summary>About this model</summary>
          <p className="downloads-muted">
            Licence: {pack.licence}. Runs offline on this device after download.
          </p>
        </details>
      </>
    );
  };

  const renderCapabilityCard = (params: {
    refEl: React.RefObject<HTMLElement | null>;
    focusKey: "assistant" | "voice";
    title: string;
    description: string;
    packs: ReadonlyArray<ManifestPack>;
    readyNote: string;
  }) => {
    const primary = params.packs.find((p) => p.recommended) ?? params.packs[0];
    if (!primary) return null;
    const extras = params.packs.filter((p) => p.id !== primary.id);
    const primarySnap = snapById[primary.id] ?? {
      packId: primary.id,
      capability: primary.capability,
      label: primary.label,
      state: "not_downloaded" as const,
      bytesDone: 0,
      bytesTotal: primary.totalBytes,
      percent: 0,
      currentFile: null,
      error: null,
      updatedAt: 0,
    };
    const primaryReady = Boolean(packStatuses[primary.id]?.ready);
    const isFocused = focusParam === params.focusKey;

    return (
      <article
        ref={params.refEl}
        className={`downloads-row${primaryReady ? " is-active" : ""}${isFocused ? " is-focused" : ""}`}
        data-testid={`capability-card-${params.focusKey}`}
      >
        <div className="downloads-row-head">
          <div className="downloads-row-title-wrap">
            <h3>{params.title}</h3>
            <p className="downloads-note">{primaryReady ? params.readyNote : params.description}</p>
            <p className="downloads-meta-line">{packSubtitle(primary)}</p>
          </div>
          <span
            className={`downloads-status${primarySnap.state === "error" ? " is-error" : primaryReady ? " is-ready" : ""}`}
          >
            {statusLabelForPack(primarySnap, primaryReady)}
          </span>
        </div>

        {renderPackControls(primary, { isPrimary: true })}

        {params.focusKey === "voice" && primaryReady && voiceTryItOpen ? (
          <div className="downloads-tryit">
            <label className="downloads-meta-line" htmlFor="voice-tryit-input">
              Tap the mic that appears and speak.
            </label>
            <textarea
              id="voice-tryit-input"
              ref={tryItInputRef}
              placeholder="Say something to test voice typing…"
            />
          </div>
        ) : null}

        {extras.length > 0 ? (
          <details className="downloads-more-choices">
            <summary>More choices</summary>
            <div className="downloads-more-list">
              {extras.map((extra) => {
                const extraSnap = snapById[extra.id] ?? {
                  packId: extra.id,
                  capability: extra.capability,
                  label: extra.label,
                  state: "not_downloaded" as const,
                  bytesDone: 0,
                  bytesTotal: extra.totalBytes,
                  percent: 0,
                  currentFile: null,
                  error: null,
                  updatedAt: 0,
                };
                const extraReady = Boolean(packStatuses[extra.id]?.ready);
                return (
                  <div
                    key={extra.id}
                    className="downloads-subcard"
                    data-testid={`pack-option-${extra.id}`}
                  >
                    <div className="downloads-row-head">
                      <div className="downloads-row-title-wrap">
                        <strong>{friendlyPackName(extra)}</strong>
                        <p className="downloads-meta-line">{packSubtitle(extra)}</p>
                      </div>
                      <span
                        className={`downloads-status${extraSnap.state === "error" ? " is-error" : extraReady ? " is-ready" : ""}`}
                      >
                        {statusLabelForPack(extraSnap, extraReady)}
                      </span>
                    </div>
                    {renderPackControls(extra)}
                  </div>
                );
              })}
            </div>
          </details>
        ) : null}
      </article>
    );
  };

  const usagePercent =
    storage.supported && storage.quotaBytes > 0
      ? Math.min(100, Math.round((storage.usageBytes / storage.quotaBytes) * 100))
      : 0;

  const showModels = activeTab === "all" || activeTab === "models";
  const showDictionaries = activeTab === "all" || activeTab === "dictionaries";
  const showWorkspaces = activeTab === "all" || activeTab === "workspaces";

  const readReady = readStatus?.kind === "ready";

  return (
    <div className="page downloads-page">
      <SectionShell
        sectionName="Downloads"
        showWorkspaceSwitcher={false}
        pageTitle="Downloads"
        pageSubtitle="Offline tools, dictionaries, and workspace backups on this device"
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
              <p className="downloads-muted">{KEEP_OPEN_MESSAGE}</p>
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
                <h2>Offline tools</h2>
                <span className="downloads-muted">Stored on this device only</span>
              </div>

              <div className="downloads-list">
                {renderCapabilityCard({
                  refEl: assistantCardRef,
                  focusKey: "assistant",
                  title: "Assistant",
                  description: "Ask questions and run actions without internet.",
                  readyNote: "Ready. Runs on this device without internet.",
                  packs: assistantPacks,
                })}

                {renderCapabilityCard({
                  refEl: voiceCardRef,
                  focusKey: "voice",
                  title: "Voice typing",
                  description: "Speak instead of typing. Works without internet.",
                  readyNote: "Ready. Tap the mic in any text box.",
                  packs: voicePacks,
                })}

                <article
                  ref={readCardRef}
                  className={`downloads-row${readReady ? " is-active" : ""}${focusParam === "read" ? " is-focused" : ""}`}
                  data-testid="capability-card-read"
                >
                  <div className="downloads-row-head">
                    <div className="downloads-row-title-wrap">
                      <h3>Read aloud</h3>
                      <p className="downloads-note">
                        {readReady
                          ? "Ready. Your device has an offline voice installed."
                          : "Listen to notes and replies without internet."}
                      </p>
                      <p className="downloads-meta-line">
                        {readReady
                          ? readStatus?.label || "Device voice"
                          : "Uses your phone or computer voice settings."}
                      </p>
                    </div>
                    <span className={`downloads-status${readReady ? " is-ready" : ""}`}>
                      {readReady ? "Ready" : "Device voice needed"}
                    </span>
                  </div>

                  {!readReady ? (
                    <p className="downloads-note">
                      On Android, open Settings → Accessibility → Text-to-speech → Speech Services and download an offline voice.
                    </p>
                  ) : null}

                  <div className="downloads-actions">
                    <button
                      type="button"
                      className="btn-primary btn-small clickable"
                      onClick={() => void handleTestVoice()}
                    >
                      {testingVoice ? "Stop" : "Test voice"}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={() => navigate("/settings?section=read-aloud")}
                    >
                      Voice options
                    </button>
                  </div>
                </article>
              </div>

              {isDebug && (
                <form className="downloads-custom-form" onSubmit={handleAddCustom} noValidate>
                  <div className="downloads-section-head">
                    <h3>Add your own</h3>
                    <span className="downloads-muted">Debug only</span>
                  </div>
                  <div className="local-ai-custom-row">
                    <input
                      type="text"
                      className="local-ai-input"
                      aria-label="Repository ID"
                      placeholder="owner/model-name"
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
                      aria-label="Model format"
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
                  {customModels.map((model) => (
                    <div key={model.id} className="downloads-subcard">
                      <div className="downloads-row-head">
                        <strong>{model.label}</strong>
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          onClick={() => handleRemoveCustom(model)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </form>
              )}
            </section>
          )}

          {showDictionaries && (
            <section
              ref={dictSectionRef}
              className={`downloads-section${focusParam === "dictionary" ? " downloads-row is-focused" : ""}`}
              aria-label="Dictionaries"
            >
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
