// src/components/DictionaryPanel.tsx
// Lazy-loaded Offline Dictionaries manager sheet & inline settings view.
// Downloads, pauses, cancels, updates, and removes offline dictionary packs on this device only.

import { useEffect, useMemo, useState } from "react";
import { BottomPanel } from "./skeleton/AddFabAndPanel";
import { formatBytes } from "../data/media";
import { DEFAULT_DICT_CATALOG_BASE_URL, getDictPrefs, setDictPrefs } from "../dict/PangaDictDB";
import {
  cancelPackInstall,
  estimateDeviceStorage,
  fetchPackCatalog,
  getDictStoreState,
  installPackFromManifest,
  normalizeCatalogBaseUrl,
  pausePackInstall,
  refreshInstalledPacksState,
  removeInstalledPack,
  subscribeDictStore,
  type DeviceStorageEstimate,
  type DictStoreSnapshot,
} from "../dict/packs";
import { DICT_DOMAINS, type DictDomain, type DictPackManifest } from "../dict/packTypes";
import {
  formatDownloadStatusLine,
  getDownloadActions,
  getDownloadButtonLabel,
  type DownloadAction,
  type UnifiedDownloadState,
} from "../offline/strings";

export interface DictionaryPanelProps {
  open: boolean;
  onClose: () => void;
}

export function DictionaryManagerContent({ onClose }: { onClose?: () => void }) {
  const [store, setStore] = useState<DictStoreSnapshot>(() => getDictStoreState());
  const [prefs, setPrefs] = useState(() => getDictPrefs());
  const [catalogUrlInput, setCatalogUrlInput] = useState(() => getDictPrefs().catalogBaseUrl);
  const [domainFilter, setDomainFilter] = useState<DictDomain | "all">("all");
  const [storage, setStorage] = useState<DeviceStorageEstimate>({
    usageBytes: 0,
    quotaBytes: 0,
    freeBytes: 0,
    supported: false,
  });
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyRemoveId, setBusyRemoveId] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeDictStore(() => setStore(getDictStoreState()));
    void refreshInstalledPacksState();
    void estimateDeviceStorage().then(setStorage);
    if (prefs.catalogBaseUrl) {
      void fetchPackCatalog(prefs.catalogBaseUrl);
    }
    return () => {
      unsub();
    };
  }, [prefs.catalogBaseUrl]);

  const installedList = useMemo(() => Object.values(store.installed), [store.installed]);

  const dictUsedBytes = useMemo(
    () =>
      installedList
        .filter((p) => p.status === "ready")
        .reduce((sum, p) => sum + (p.installedBytes || p.bytes || 0), 0),
    [installedList]
  );

  // Merge catalog + any installed packs that aren't in the current catalog
  const allPacks = useMemo(() => {
    const byId = new Map<string, DictPackManifest>();
    for (const p of store.catalog) byId.set(p.id, p);
    for (const inst of installedList) {
      if (!byId.has(inst.id)) {
        byId.set(inst.id, {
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
    const list = [...byId.values()];
    if (domainFilter === "all") return list;
    return list.filter((p) => p.domain === domainFilter);
  }, [store.catalog, installedList, domainFilter]);

  async function handleSaveCatalogUrl(e: React.FormEvent) {
    e.preventDefault();
    setActionError(null);
    const trimmed = catalogUrlInput.trim();
    if (trimmed && !normalizeCatalogBaseUrl(trimmed)) {
      setActionError("Enter a valid https:// catalog base URL.");
      return;
    }
    const next = setDictPrefs({ catalogBaseUrl: trimmed });
    setPrefs(next);
    setCatalogUrlInput(next.catalogBaseUrl);
    await fetchPackCatalog(next.catalogBaseUrl);
  }

  async function handleResetCatalogUrl() {
    setActionError(null);
    const next = setDictPrefs({ catalogBaseUrl: "" });
    setPrefs(next);
    setCatalogUrlInput(next.catalogBaseUrl);
    await fetchPackCatalog(next.catalogBaseUrl);
  }

  async function handleDownloadOrResume(pack: DictPackManifest) {
    setActionError(null);
    try {
      await installPackFromManifest(pack, { bypassWifiCheck: true });
      void estimateDeviceStorage().then(setStorage);
    } catch {
      setActionError(null);
    }
  }

  async function handleRemove(packId: string) {
    setActionError(null);
    setBusyRemoveId(packId);
    try {
      await removeInstalledPack(packId);
      void estimateDeviceStorage().then(setStorage);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Could not remove pack.");
    } finally {
      setBusyRemoveId(null);
    }
  }

  return (
    <div className="dict-manager">
      <div className="dict-storage-bar" data-testid="dict-storage-bar">
        <div className="dict-storage-summary">
          <strong>Storage used by dictionaries: {formatBytes(dictUsedBytes)}</strong>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {storage.supported && (
              <span className="dict-storage-free">
                {formatBytes(storage.freeBytes)} free on this device
              </span>
            )}
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={store.catalogLoading}
              onClick={() => void fetchPackCatalog(prefs.catalogBaseUrl)}
            >
              {store.catalogLoading ? "Checking…" : "Refresh"}
            </button>
          </div>
        </div>
        <p className="dict-storage-note">
          Packs stay on this device only and are never added to your JSON backups or Google Drive sync.
        </p>
      </div>

      {store.catalogError && (
        <p className="dict-error-msg" role="alert">
          {store.catalogError}
        </p>
      )}

      <details className="dict-pack-about">
        <summary>Pack source (GitHub default)</summary>
        <form className="dict-catalog-form" onSubmit={(e) => void handleSaveCatalogUrl(e)}>
          <label className="dict-catalog-label">
            <span>Custom catalog base URL (optional)</span>
            <div className="dict-catalog-input-row">
              <input
                type="url"
                value={catalogUrlInput}
                onChange={(e) => setCatalogUrlInput(e.target.value)}
                placeholder={DEFAULT_DICT_CATALOG_BASE_URL}
                aria-label="Pack catalog URL"
              />
              <button
                type="submit"
                className="btn-secondary btn-small clickable"
                disabled={store.catalogLoading}
              >
                Save
              </button>
              {prefs.catalogBaseUrl !== DEFAULT_DICT_CATALOG_BASE_URL && (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => void handleResetCatalogUrl()}
                >
                  Reset
                </button>
              )}
            </div>
          </label>
          <p className="dict-catalog-hint">
            Uses Panga&apos;s public GitHub <code>dict-packs</code> branch automatically. No API keys or setup needed after running the GitHub Actions pack builder once.
          </p>
        </form>
      </details>

      <div className="dict-domain-chips" role="tablist" aria-label="Filter dictionary packs by domain">
        <button
          type="button"
          role="tab"
          aria-selected={domainFilter === "all"}
          className={`dict-domain-chip clickable${domainFilter === "all" ? " active" : ""}`}
          onClick={() => setDomainFilter("all")}
        >
          All
        </button>
        {DICT_DOMAINS.map((d) => (
          <button
            key={d.id}
            type="button"
            role="tab"
            aria-selected={domainFilter === d.id}
            className={`dict-domain-chip clickable${domainFilter === d.id ? " active" : ""}`}
            onClick={() => setDomainFilter(d.id)}
          >
            {d.shortLabel}
          </button>
        ))}
      </div>

      {actionError && (
        <p className="dict-error-msg" role="alert">
          {actionError}
        </p>
      )}

      <div className="dict-pack-list">
        {allPacks.map((pack) => {
          const installed = store.installed[pack.id];
          const progress = store.activeDownloads[pack.id];
          const isReady = installed?.status === "ready";
          const hasUpdate =
            isReady &&
            pack.chunks.length > 0 &&
            installed.version !== pack.version;
          const canDownload = pack.chunks.length > 0;
          const state: UnifiedDownloadState = progress
            ? progress.state
            : isReady
              ? "ready"
              : installed?.status === "paused"
                ? "paused_user"
                : "not_downloaded";
          const bytesTotal = progress?.bytesTotal || pack.bytes || installed?.bytes || 0;
          const bytesDone = progress?.bytesDone || 0;
          const pct =
            bytesTotal > 0
              ? Math.min(100, Math.round((bytesDone / bytesTotal) * 100))
              : progress && progress.chunksTotal > 0
                ? Math.min(100, Math.round((progress.chunksDone / progress.chunksTotal) * 100))
                : 0;
          const statusLine = formatDownloadStatusLine({
            state,
            bytesDone,
            bytesTotal,
            percent: pct,
            requiredFreeBytes: progress?.requiredFreeBytes,
          });
          const actions = getDownloadActions(state);
          const showProgress =
            state === "queued" ||
            state === "downloading" ||
            state === "saving" ||
            state === "paused_user" ||
            state === "offline" ||
            state === "mobile_data" ||
            state === "failed" ||
            state === "no_space";
          const handleAction = (action: DownloadAction) => {
            if (action === "download" || action === "resume" || action === "retry") {
              void handleDownloadOrResume(pack);
            } else if (action === "pause") {
              pausePackInstall(pack.id);
            } else if (action === "cancel") {
              void cancelPackInstall(pack.id);
            } else if (action === "delete") {
              void handleRemove(pack.id);
            }
          };

          return (
            <article key={pack.id} className="dict-pack-card" data-testid={`dict-pack-${pack.id}`}>
              <div className="dict-pack-head">
                <div className="dict-pack-info">
                  <div className="dict-pack-title-row">
                    <h4 className="dict-pack-title">{pack.title}</h4>
                  </div>
                  <div className="dict-pack-meta">
                    <span>{statusLine}</span>
                  </div>
                </div>

                <div className="dict-pack-actions">
                  {actions.map((action) => (
                    <button
                      key={action}
                      type="button"
                      className={`${action === "download" || action === "resume" || action === "retry" ? "btn-primary" : "btn-secondary"} btn-small clickable`}
                      disabled={
                        (action === "download" && !canDownload) ||
                        (action === "delete" && busyRemoveId === pack.id)
                      }
                      onClick={() => handleAction(action)}
                    >
                      {getDownloadButtonLabel(action)}
                    </button>
                  ))}
                  {isReady && hasUpdate && (
                    <button
                      type="button"
                      className="btn-primary btn-small clickable"
                      onClick={() => void handleDownloadOrResume(pack)}
                    >
                      {getDownloadButtonLabel("download")}
                    </button>
                  )}
                </div>
              </div>

              {showProgress && (
                <div className="dict-pack-progress">
                  <progress value={pct} max={100} aria-label={pack.title} />
                </div>
              )}

              <details className="dict-pack-about">
                <summary>About this pack</summary>
                <div className="dict-pack-about-body">
                  <p>
                    <strong>Licence:</strong>{" "}
                    <a href={pack.license.url} target="_blank" rel="noopener noreferrer">
                      {pack.license.name}
                    </a>
                  </p>
                  <p>
                    <strong>Attribution:</strong> {pack.license.attribution}
                  </p>
                </div>
              </details>
            </article>
          );
        })}
      </div>

      <div className="dict-prefs-block">
        <label className="dict-pref-row">
          <input
            type="checkbox"
            checked={prefs.wifiOnly}
            onChange={(e) => setPrefs(setDictPrefs({ wifiOnly: e.target.checked }))}
          />
          <span>Wi-Fi only downloads</span>
        </label>
        <label className="dict-pref-row">
          <input
            type="checkbox"
            checked={prefs.useForSpelling}
            onChange={(e) => setPrefs(setDictPrefs({ useForSpelling: e.target.checked }))}
          />
          <span>Use installed packs for spelling hints</span>
        </label>
        <a
          href="/dictionary-licences.html"
          target="_blank"
          rel="noopener noreferrer"
          className="dict-licences-link"
        >
          Dictionary licences &amp; attributions
        </a>
      </div>

      {onClose && (
        <div className="dict-panel-footer">
          <button
            type="button"
            className="btn-secondary clickable"
            data-orb-avoid="true"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
}

export default function DictionaryPanel({ open, onClose }: DictionaryPanelProps) {
  return (
    <BottomPanel
      open={open}
      onClose={onClose}
      title="Offline dictionaries"
    >
      <div className="dict-panel-sheet">
        <DictionaryManagerContent onClose={onClose} />
      </div>
    </BottomPanel>
  );
}
