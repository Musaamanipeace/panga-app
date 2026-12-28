// src/pages/Downloads.tsx
// Single hub for offline downloads (Files tab) and workspace exports (Backups tab).
// Uses exact plain wording and strict single-section placement (PLAN_DOWNLOADS_FOLLOWUP F2–F3).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { SectionShell } from "../components/skeleton";
import { confirmAction, showErrorToast, showToast } from "../components/ui";
import {
  getAllManifestPacks,
  getLocalModelIdForPackId,
  getVoiceModelKeyForPackId,
  type ManifestPack,
} from "../offline/manifest";
import { getAllPackStatuses, type PackCacheStatus } from "../offline/store";
import {
  cancelPackDownload,
  deletePack,
  pausePackDownload,
  refreshAllPackStatuses,
  startPackDownload,
  usePackDownloadSnapshots,
  type PackDownloadSnapshot,
} from "../offline/download";
import {
  DOWNLOAD_LABELS,
  formatDownloadStatusLine,
  getDictDisplayName,
  getDownloadActions,
  getDownloadButtonLabel,
  getPackDisplayName,
  isDownloadInDownloadingSection,
  type DownloadAction,
  type UnifiedDownloadState,
} from "../offline/strings";
import {
  isPhoneDevice,
  LARGE_MODEL_WARNING_BYTES,
} from "../ai/local/modelCache";
import {
  dismissPendingCrashTrace,
  formatCrashTraceCopyText,
  formatCrashTraceMessage,
  getPendingCrashTrace,
  subscribeCrashTrace,
  type CrashTraceEntry,
} from "../pwa/crashTrace";
import { setActiveLocalModelId, setLocalAiModeEnabled } from "../ai/local/models";
import { findConfiguredAIProvider } from "../data/settings";
import { getVoicePrefs, setVoicePrefs } from "../voice/prefs";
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
import type { DictPackManifest } from "../dict/packTypes";
import { isWorkspaceDeleted, listWorkspaces } from "../data/workspaceState";
import { shareOrDownloadWorkspaceBundle } from "../data/workspaceShare";
import { downloadSnapshot } from "../sync/snapshot";

type DownloadsTab = "files" | "backups";

const TABS: ReadonlyArray<{ id: DownloadsTab; label: string }> = [
  { id: "files", label: DOWNLOAD_LABELS.tabFiles },
  { id: "backups", label: DOWNLOAD_LABELS.tabBackups },
];

const WORKSPACE_EXPORTS_KEY = "panga_workspace_exports_v1";
const FULL_BACKUP_KEY = "__full_backup__";

function parseTab(raw: string | null): DownloadsTab {
  if (raw === "backups" || raw === "workspaces") return "backups";
  return "files";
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

interface UnifiedFileRow {
  key: string;
  id: string;
  group: "assistant" | "voice" | "dictionary";
  name: string;
  state: UnifiedDownloadState;
  bytesDone: number;
  bytesTotal: number;
  percent: number;
  requiredFreeBytes: number | null;
  recommended: boolean;
  canDownload: boolean;
  manifestPack?: ManifestPack;
  dictPack?: DictPackManifest;
}

export default function Downloads() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseTab(searchParams.get("tab"));
  const focusParam = searchParams.get("focus");

  const [packStatuses, setPackStatuses] = useState<Record<string, PackCacheStatus>>({});
  const [hasShaderF16, setHasShaderF16] = useState(false);
  const [dictStore, setDictStore] = useState<DictStoreSnapshot>(() => getDictStoreState());
  const [exportTimes, setExportTimes] = useState<Record<string, number>>(() => readExportTimes());
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [crashTrace, setCrashTrace] = useState<CrashTraceEntry | null>(() => getPendingCrashTrace());
  const [openMoreGroups, setOpenMoreGroups] = useState<Record<string, boolean>>(
    (): Record<string, boolean> => (focusParam === "dictionary" ? { dictionary: true } : {}),
  );
  const [lastFocusParam, setLastFocusParam] = useState<string | null>(focusParam);
  const phoneDevice = isPhoneDevice();

  if (focusParam !== lastFocusParam) {
    setLastFocusParam(focusParam);
    if (focusParam === "dictionary") {
      setOpenMoreGroups((prev) => (prev.dictionary ? prev : { ...prev, dictionary: true }));
    }
  }

  const itemRefs = useRef<Record<string, HTMLElement | null>>({});

  const snapshots = usePackDownloadSnapshots();
  const snapById = useMemo(() => {
    const map: Record<string, PackDownloadSnapshot> = {};
    for (const s of snapshots) map[s.packId] = s;
    return map;
  }, [snapshots]);

  const workspaces = useMemo(
    () => listWorkspaces().filter((w) => !isWorkspaceDeleted(w)),
    [],
  );

  const refreshDeviceState = useCallback(async () => {
    await refreshAllPackStatuses().catch(() => {});
    const statuses = await getAllPackStatuses();
    setPackStatuses(statuses);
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
    };
  }, []);

  // Load the live GitHub dict-packs catalog when opening Files so downloadable dictionaries appear.
  useEffect(() => {
    if (activeTab !== "files") return;
    const ensureCatalog = () => {
      const current = getDictStoreState();
      const hasDownloadablePack = current.catalog.some(
        (p) => Array.isArray(p.chunks) && p.chunks.length > 0,
      );
      if (!hasDownloadablePack && !current.catalogLoading) {
        void fetchPackCatalog().catch(() => {});
      }
    };
    ensureCatalog();
    window.addEventListener("online", ensureCatalog);
    return () => {
      window.removeEventListener("online", ensureCatalog);
    };
  }, [activeTab]);

  const setTab = (tab: DownloadsTab) => {
    const next = new URLSearchParams(searchParams);
    if (tab === "files") next.delete("tab");
    else next.set("tab", tab);
    setSearchParams(next, { replace: true });
  };

  // Build unified list of all packs + dictionaries so every item appears in ONE section only.
  const allRows = useMemo<UnifiedFileRow[]>(() => {
    const allManifest = getAllManifestPacks().filter(
      (p) => p.id !== "assistant-qwen" || hasShaderF16,
    );
    const assistantChoiceCount = allManifest.filter((p) => p.capability === "assistant").length;

    const packRows: UnifiedFileRow[] = allManifest.map((pack) => {
      const snap = snapById[pack.id];
      const ready = Boolean(packStatuses[pack.id]?.ready);
      const state: UnifiedDownloadState = ready
        ? "ready"
        : snap?.state === "ready"
          ? "not_downloaded"
          : snap?.state ?? "not_downloaded";
      return {
        key: `pack:${pack.id}`,
        id: pack.id,
        group: pack.capability === "voice" ? "voice" : "assistant",
        name: getPackDisplayName(pack, { assistantChoiceCount }),
        state,
        bytesDone: snap?.bytesDone ?? 0,
        bytesTotal: pack.totalBytes,
        percent: snap?.percent ?? 0,
        requiredFreeBytes: snap?.requiredFreeBytes ?? null,
        recommended: pack.recommended,
        canDownload: true,
        manifestPack: pack,
      };
    });

    const dictById = new Map<string, DictPackManifest>();
    for (const p of dictStore.catalog) dictById.set(p.id, p);
    for (const inst of Object.values(dictStore.installed)) {
      if (!dictById.has(inst.id)) {
        dictById.set(inst.id, {
          id: inst.id,
          version: inst.version,
          title: inst.title,
          domain: inst.domain,
          lang: inst.lang,
          entries: inst.entries,
          bytes: inst.bytes,
          installedBytes: inst.installedBytes,
          license: inst.license,
          chunks: [],
        });
      }
    }

    const dictRows: UnifiedFileRow[] = [];
    for (const pack of dictById.values()) {
      const installed = dictStore.installed[pack.id];
      const dl = dictStore.activeDownloads[pack.id];
      const isReady = installed?.status === "ready";
      const hasChunks = Array.isArray(pack.chunks) && pack.chunks.length > 0;
      const bytesTotal = dl?.bytesTotal || pack.bytes || installed?.bytes || 0;
      const bytesDone = dl?.bytesDone ?? 0;
      const percent =
        bytesTotal > 0
          ? Math.min(100, Math.round((bytesDone / bytesTotal) * 100))
          : dl && dl.chunksTotal > 0
            ? Math.min(100, Math.round((dl.chunksDone / dl.chunksTotal) * 100))
            : 0;

      let state: UnifiedDownloadState = "not_downloaded";
      if (dl) {
        state = dl.state;
      } else if (isReady) {
        state = "ready";
      } else if (installed?.status === "paused") {
        state = "paused_user";
      }

      // Only show unpublished catalog placeholders if they are actively downloading or already installed.
      if (!hasChunks && state === "not_downloaded") continue;

      dictRows.push({
        key: `dict:${pack.id}`,
        id: pack.id,
        group: "dictionary",
        name: getDictDisplayName(pack.title),
        state,
        bytesDone,
        bytesTotal,
        percent,
        requiredFreeBytes: dl?.requiredFreeBytes ?? null,
        recommended: pack.id === "oewn-en",
        canDownload: hasChunks,
        dictPack: pack,
      });
    }

    return [...packRows, ...dictRows];
  }, [hasShaderF16, snapById, packStatuses, dictStore]);

  const downloadingRows = useMemo(
    () => allRows.filter((r) => isDownloadInDownloadingSection(r.state)),
    [allRows],
  );
  const downloadedRows = useMemo(
    () => allRows.filter((r) => r.state === "ready"),
    [allRows],
  );
  const availableRows = useMemo(
    () => allRows.filter((r) => r.state === "not_downloaded"),
    [allRows],
  );

  const availableAssistant = useMemo(
    () => availableRows.filter((r) => r.group === "assistant"),
    [availableRows],
  );
  const availableVoice = useMemo(
    () => availableRows.filter((r) => r.group === "voice"),
    [availableRows],
  );
  const availableDictionaries = useMemo(
    () => availableRows.filter((r) => r.group === "dictionary"),
    [availableRows],
  );

  const hasAnyDictionaryRow = useMemo(
    () => allRows.some((r) => r.group === "dictionary"),
    [allRows],
  );
  const showDictFallbackGroup =
    !hasAnyDictionaryRow && (dictStore.catalogLoading || Boolean(dictStore.catalogError));

  // Scroll to focused item from Home banner / Settings links, once per link.
  // Rows change on every progress tick, so without this the page keeps jumping back.
  const scrolledFocusRef = useRef<string | null>(null);
  useEffect(() => {
    if (activeTab !== "files" || !focusParam) {
      scrolledFocusRef.current = null;
      return;
    }
    if (scrolledFocusRef.current === focusParam) return;
    const targetGroup =
      focusParam === "assistant" || focusParam === "voice" || focusParam === "dictionary"
        ? focusParam
        : null;
    if (!targetGroup) return;
    const match =
      allRows.find((r) => r.group === targetGroup && r.recommended) ??
      allRows.find((r) => r.group === targetGroup);
    const el = match ? itemRefs.current[match.key] : null;
    if (!el || typeof el.scrollIntoView !== "function") return;
    const id = window.setTimeout(() => {
      scrolledFocusRef.current = focusParam;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    return () => window.clearTimeout(id);
  }, [activeTab, focusParam, allRows]);

  const handlePackAction = async (row: UnifiedFileRow, action: DownloadAction) => {
    const pack = row.manifestPack;
    if (!pack) return;
    if (action === "download" || action === "resume" || action === "retry") {
      if (action === "download" && phoneDevice && pack.totalBytes >= LARGE_MODEL_WARNING_BYTES) {
        const ok = await confirmAction({
          title: `Download ${row.name}?`,
          message: `Large download for phone (${formatDownloadStatusLine({ state: "not_downloaded", bytesDone: 0, bytesTotal: pack.totalBytes, percent: 0 })}).`,
          confirmLabel: DOWNLOAD_LABELS.btnDownload,
        });
        if (!ok) return;
      }
      const result = await startPackDownload(pack.id, { bypassNetworkCheck: true });
      await refreshDeviceState();
      if (result.state === "ready") {
        if (pack.capability === "assistant") {
          const modelId = getLocalModelIdForPackId(pack.id);
          if (modelId) setActiveLocalModelId(modelId);
          const cloud = await findConfiguredAIProvider().catch(() => null);
          if (!cloud) setLocalAiModeEnabled(true);
        } else {
          const voiceKey = getVoiceModelKeyForPackId(pack.id);
          if (voiceKey) {
            const currentVoice = getVoicePrefs();
            if (currentVoice.engine !== "local" || !currentVoice.model) {
              setVoicePrefs({ engine: "local", model: voiceKey });
            }
          }
        }
      }
      return;
    }
    if (action === "pause") {
      pausePackDownload(pack.id);
      return;
    }
    if (action === "cancel") {
      await cancelPackDownload(pack.id);
      await refreshDeviceState();
      return;
    }
    if (action === "delete") {
      const ok = await confirmAction({
        title: `Delete ${row.name}?`,
        message: "Your notes and tasks are not affected.",
        confirmLabel: DOWNLOAD_LABELS.btnDelete,
        danger: true,
      });
      if (!ok) return;
      await deletePack(pack.id);
      await refreshDeviceState();
    }
  };

  const handleDictAction = async (row: UnifiedFileRow, action: DownloadAction) => {
    const pack = row.dictPack;
    if (!pack) return;
    if (action === "download" || action === "resume" || action === "retry") {
      try {
        await installPackFromManifest(pack, { bypassWifiCheck: true });
      } catch {
        // Error state is rendered inline on the row using exact F3 wording.
      }
      return;
    }
    if (action === "pause") {
      pausePackInstall(pack.id);
      return;
    }
    if (action === "cancel") {
      await cancelPackInstall(pack.id);
      return;
    }
    if (action === "delete") {
      const ok = await confirmAction({
        title: `Delete ${row.name}?`,
        message: "Your notes and tasks are not affected.",
        confirmLabel: DOWNLOAD_LABELS.btnDelete,
        danger: true,
      });
      if (!ok) return;
      await removeInstalledPack(pack.id);
    }
  };

  const handleRowAction = (row: UnifiedFileRow, action: DownloadAction) => {
    if (row.manifestPack) void handlePackAction(row, action);
    else if (row.dictPack) void handleDictAction(row, action);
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

  const renderRow = (row: UnifiedFileRow) => {
    const statusLine = formatDownloadStatusLine({
      state: row.state,
      bytesDone: row.bytesDone,
      bytesTotal: row.bytesTotal,
      percent: row.percent,
      requiredFreeBytes: row.requiredFreeBytes,
    });
    const actions = getDownloadActions(row.state);
    const showProgress =
      row.state === "queued" ||
      row.state === "downloading" ||
      row.state === "saving" ||
      row.state === "paused_user" ||
      row.state === "offline" ||
      row.state === "mobile_data";
    const isError = row.state === "failed" || row.state === "no_space";
    const isReady = row.state === "ready";
    const isFocused =
      (focusParam === "assistant" && row.group === "assistant") ||
      (focusParam === "voice" && row.group === "voice") ||
      (focusParam === "dictionary" && row.group === "dictionary");

    const testId = row.dictPack
      ? `dict-pack-${row.id}`
      : row.recommended
        ? `capability-card-${row.group}`
        : `pack-option-${row.id}`;

    return (
      <article
        key={row.key}
        ref={(el) => {
          itemRefs.current[row.key] = el;
        }}
        className={`downloads-row${isReady ? " is-active" : ""}${isFocused ? " is-focused" : ""}`}
        data-testid={testId}
      >
        <div className="downloads-row-head">
          <div className="downloads-row-title-wrap">
            <h3>{row.name}</h3>
            <p className={`downloads-status${isError ? " is-error" : isReady ? " is-ready" : ""}`}>
              {statusLine}
            </p>
          </div>
          {actions.length > 0 ? (
            <div className="downloads-actions">
              {actions.map((action) => {
                const isPrimary =
                  action === "download" || action === "resume" || action === "retry";
                const isDanger = action === "delete";
                return (
                  <button
                    key={action}
                    type="button"
                    className={`${isPrimary ? "btn-primary" : "btn-secondary"} btn-small${isDanger ? " is-danger" : ""} clickable`}
                    disabled={action === "download" && !row.canDownload}
                    onClick={() => handleRowAction(row, action)}
                  >
                    {getDownloadButtonLabel(action)}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {showProgress ? (
          <div className="downloads-progress">
            <div
              className="local-ai-meter"
              role="progressbar"
              aria-label={row.name}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={row.percent}
            >
              <div className="local-ai-meter-fill" style={{ width: `${row.percent}%` }} />
            </div>
          </div>
        ) : null}
      </article>
    );
  };

  const renderAvailableGroup = (title: string, rows: ReadonlyArray<UnifiedFileRow>) => {
    if (rows.length === 0) return null;
    const primary = rows.find((r) => r.recommended) ?? rows[0];
    const extras = rows.filter((r) => r.key !== primary.key);
    const groupKey = primary.group;
    return (
      <div className="downloads-group" data-testid={`available-group-${groupKey}`}>
        <h3 className="downloads-group-title">{title}</h3>
        <div className="downloads-list">
          {renderRow(primary)}
          {extras.length > 0 ? (
            <details
              className="downloads-more-choices"
              open={Boolean(openMoreGroups[groupKey])}
              onToggle={(e) => {
                const isOpen = e.currentTarget.open;
                setOpenMoreGroups((prev) =>
                  prev[groupKey] === isOpen ? prev : { ...prev, [groupKey]: isOpen },
                );
              }}
            >
              <summary>{DOWNLOAD_LABELS.moreChoices}</summary>
              <div className="downloads-more-list">
                {extras.map((extra) => renderRow(extra))}
              </div>
            </details>
          ) : null}
        </div>
      </div>
    );
  };

  const renderDictionaryFallbackGroup = () => {
    if (!showDictFallbackGroup) return null;
    const isError = !dictStore.catalogLoading && Boolean(dictStore.catalogError);
    return (
      <div className="downloads-group" data-testid="available-group-dictionary">
        <h3 className="downloads-group-title">{DOWNLOAD_LABELS.groupDictionaries}</h3>
        <div className="downloads-list">
          <article className={`downloads-row${focusParam === "dictionary" ? " is-focused" : ""}`}>
            <div className="downloads-row-head">
              <div className="downloads-row-title-wrap">
                <p className={`downloads-status${isError ? " is-error" : ""}`}>
                  {dictStore.catalogLoading ? "Loading dictionaries…" : "Couldn't load dictionaries"}
                </p>
              </div>
              {isError ? (
                <div className="downloads-actions">
                  <button
                    type="button"
                    className="btn-primary btn-small clickable"
                    onClick={() => void fetchPackCatalog().catch(() => {})}
                  >
                    {DOWNLOAD_LABELS.btnRetry}
                  </button>
                </div>
              ) : null}
            </div>
          </article>
        </div>
      </div>
    );
  };

  return (
    <div className="page downloads-page">
      <SectionShell
        sectionName="Downloads"
        showWorkspaceSwitcher={false}
        pageTitle="Downloads"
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
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(formatCrashTraceCopyText(crashTrace));
                      showToast("Crash details copied.", "success");
                    } catch {
                      showToast("Could not copy details in this browser.", "error");
                    }
                  }}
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

          <nav className="downloads-tabs" role="tablist" aria-label="Downloads">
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

          {activeTab === "files" && (
            <>
              {downloadingRows.length > 0 && (
                <section
                  className="downloads-section"
                  aria-label={DOWNLOAD_LABELS.sectionDownloading}
                  data-testid="downloads-section-downloading"
                >
                  <div className="downloads-section-head">
                    <h2>{DOWNLOAD_LABELS.sectionDownloading}</h2>
                  </div>
                  <div className="downloads-list">
                    {downloadingRows.map((row) => renderRow(row))}
                  </div>
                </section>
              )}

              {downloadedRows.length > 0 && (
                <section
                  className="downloads-section"
                  aria-label={DOWNLOAD_LABELS.sectionDownloaded}
                  data-testid="downloads-section-downloaded"
                >
                  <div className="downloads-section-head">
                    <h2>{DOWNLOAD_LABELS.sectionDownloaded}</h2>
                  </div>
                  <div className="downloads-list">
                    {downloadedRows.map((row) => renderRow(row))}
                  </div>
                </section>
              )}

              {(availableRows.length > 0 || showDictFallbackGroup) && (
                <section
                  className="downloads-section"
                  aria-label={DOWNLOAD_LABELS.sectionAvailable}
                  data-testid="downloads-section-available"
                >
                  <div className="downloads-section-head">
                    <h2>{DOWNLOAD_LABELS.sectionAvailable}</h2>
                  </div>
                  {renderAvailableGroup(DOWNLOAD_LABELS.groupAssistant, availableAssistant)}
                  {renderAvailableGroup(DOWNLOAD_LABELS.groupVoice, availableVoice)}
                  {availableDictionaries.length > 0
                    ? renderAvailableGroup(DOWNLOAD_LABELS.groupDictionaries, availableDictionaries)
                    : renderDictionaryFallbackGroup()}
                </section>
              )}
            </>
          )}

          {activeTab === "backups" && (
            <section className="downloads-section" aria-label={DOWNLOAD_LABELS.tabBackups}>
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
