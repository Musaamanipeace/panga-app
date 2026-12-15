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
      await installPackFromManifest(pack);
      void estimateDeviceStorage().then(setStorage);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Could not download pack.");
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
          const isDownloading = progress?.status === "downloading";
          const isPaused =
            progress?.status === "paused" ||
            (!isDownloading && installed && installed.status === "paused");
          const hasUpdate =
            isReady &&
            pack.chunks.length > 0 &&
            installed.version !== pack.version;
          const canDownload = pack.chunks.length > 0;
          const pct =
            progress && progress.bytesTotal > 0
              ? Math.min(100, Math.round((progress.bytesDone / progress.bytesTotal) * 100))
              : progress && progress.chunksTotal > 0
                ? Math.min(100, Math.round((progress.chunksDone / progress.chunksTotal) * 100))
                : 0;

          return (
            <article key={pack.id} className="dict-pack-card" data-testid={`dict-pack-${pack.id}`}>
              <div className="dict-pack-head">
                <div className="dict-pack-info">
                  <div className="dict-pack-title-row">
                    <h4 className="dict-pack-title">{pack.title}</h4>
                    {isReady && (
                      <span className="dict-pack-status-badge" data-status="ready">
                        Installed
                      </span>
                    )}
                  </div>
                  <div className="dict-pack-meta">
                    <span>{pack.license.name}</span>
                    <span>·</span>
                    <span>v{isReady ? installed.version : pack.version}</span>
                    {(isReady ? installed.entries : pack.entries) > 0 && (
                      <>
                        <span>·</span>
                        <span>
                          {(isReady ? installed.entries : pack.entries).toLocaleString()} entries
                        </span>
                      </>
                    )}
                  </div>
                  {pack.bytes > 0 || (installed && installed.bytes > 0) ? (
                    <div className="dict-pack-sizes">
                      Download {formatBytes(pack.bytes || installed?.bytes || 0)} · On device{" "}
                      {formatBytes(
                        pack.installedBytes ||
                          installed?.installedBytes ||
                          Math.round((pack.bytes || installed?.bytes || 0) * 3)
                      )}
                    </div>
                  ) : (
                    <div className="dict-pack-sizes">
                      Not published in catalog yet
                    </div>
                  )}
                </div>

                <div className="dict-pack-actions">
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
                        disabled={!canDownload}
                        onClick={() => void handleDownloadOrResume(pack)}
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
                    <>
                      {hasUpdate && (
                        <button
                          type="button"
                          className="btn-primary btn-small clickable"
                          onClick={() => void handleDownloadOrResume(pack)}
                        >
                          Update to {pack.version}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={busyRemoveId === pack.id}
                        onClick={() => void handleRemove(pack.id)}
                      >
                        {busyRemoveId === pack.id ? "Removing…" : "Remove"}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn-primary btn-small clickable"
                      disabled={!canDownload}
                      onClick={() => void handleDownloadOrResume(pack)}
                    >
                      Download
                    </button>
                  )}
                </div>
              </div>

              {(isDownloading || isPaused || progress?.status === "error") && (
                <div className="dict-pack-progress">
                  <progress value={pct} max={100} aria-label={`${pack.title} download progress`} />
                  <div className="dict-pack-progress-meta">
                    <span>
                      {progress
                        ? `${formatBytes(progress.bytesDone)} / ${formatBytes(progress.bytesTotal)} (${progress.chunksDone}/${progress.chunksTotal} chunks)`
                        : installed
                          ? `Paused (${installed.chunksDone}/${installed.chunksTotal} chunks)`
                          : "Paused"}
                    </span>
                    {progress?.error && <span className="dict-error-inline">{progress.error}</span>}
                  </div>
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
