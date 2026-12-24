import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import InstallButton from "./InstallButton";
import WheelExtensionModal from "./apps/WheelExtensionModal";
import { useInstallState } from "../pwa/install";
import {
  checkServiceWorkerReady,
  evaluateOfflineChecklist,
  useOfflineSetupPrefs,
} from "../pwa/offlineSetup";
import { isTouchOnly } from "../wheel/device";
import { WHISPER_MODELS, type WhisperModelKey } from "../voice/models";
import { useVoicePrefs } from "../voice/prefs";
import { isEngineSupported } from "../voice/engines";
import { preloadWhisperModel } from "../voice/engines/localWhisper";
import {
  estimateDeviceStorage,
  getDictStoreState,
  refreshInstalledPacksState,
  subscribeDictStore,
  type DeviceStorageEstimate,
  type DictStoreSnapshot,
} from "../dict/packs";
import { formatBytes } from "../data/media";
import { getVoiceStatus, type VoiceStatus } from "../speech/tts";
import { collectHomeTabCounts, type HomeTabCounts } from "../data/homeTabCounts";
import { getGoogleAuthState } from "../sync/googleAuth";
import { formatUserError } from "../utils/userMessages";

export default function InstallSettings() {
  const navigate = useNavigate();
  const state = useInstallState();
  const voicePrefs = useVoicePrefs();
  const { prefs: offlinePrefs, resetReminders, setStorageChoice } = useOfflineSetupPrefs();
  const [extModalOpen, setExtModalOpen] = useState(false);
  const [swReady, setSwReady] = useState(false);
  const [dictStore, setDictStore] = useState<DictStoreSnapshot>(() => getDictStoreState());
  const [storage, setStorage] = useState<DeviceStorageEstimate>({
    usageBytes: 0,
    quotaBytes: 0,
    freeBytes: 0,
    supported: false,
  });
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [counts, setCounts] = useState<HomeTabCounts | null>(null);
  const [dl, setDl] = useState<{ busy: boolean; progress: number | null; error: string | null }>({
    busy: false,
    progress: null,
    error: null,
  });

  const touchOnly = isTouchOnly();
  const driveAuth = getGoogleAuthState();
  const selectedModel = WHISPER_MODELS[voicePrefs.model];
  const voiceModelReady = Boolean(voicePrefs.ready[voicePrefs.model]);

  useEffect(() => {
    let cancelled = false;
    const unsubDict = subscribeDictStore(() => setDictStore(getDictStoreState()));
    void refreshInstalledPacksState().catch(() => {});
    void checkServiceWorkerReady().then((ok) => {
      if (!cancelled) setSwReady(ok);
    });
    void estimateDeviceStorage().then((est) => {
      if (!cancelled) setStorage(est);
    });
    void getVoiceStatus(false).then(({ status }) => {
      if (!cancelled) setVoiceStatus(status);
    });
    void collectHomeTabCounts()
      .then((res) => {
        if (!cancelled) setCounts(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unsubDict();
    };
  }, []);

  const readyDictPacks = useMemo(
    () => Object.values(dictStore.installed).filter((p) => p.status === "ready"),
    [dictStore.installed],
  );
  const dictUsedBytes = useMemo(
    () => readyDictPacks.reduce((sum, p) => sum + (p.installedBytes || p.bytes || 0), 0),
    [readyDictPacks],
  );

  const summary = evaluateOfflineChecklist({
    installed: state.installed,
    swReady,
    voiceModelReady,
    dictPacksReady: readyDictPacks.length,
    readAloudReady: voiceStatus?.kind === "ready",
  });

  const progressPct = Math.round((summary.readyCount / summary.totalCount) * 100);
  const storagePct =
    storage.supported && storage.quotaBytes > 0
      ? Math.min(100, Math.round((storage.usageBytes / storage.quotaBytes) * 100))
      : 0;
  const nowMs = Date.now();
  const reminderSnoozed = offlinePrefs.snoozeUntil !== null && nowMs < offlinePrefs.snoozeUntil;
  const savedDocTotal =
    (counts?.Notes ?? 0) +
    (counts?.Thoughts ?? 0) +
    (counts?.Lists ?? 0) +
    (counts?.Links ?? 0) +
    (counts?.Clipboard ?? 0);

  async function handleDownloadSpeech(key: WhisperModelKey) {
    setDl({ busy: true, progress: null, error: null });
    try {
      await preloadWhisperModel(key, (p) => setDl({ busy: true, progress: p, error: null }));
      setDl({ busy: false, progress: null, error: null });
    } catch (err) {
      setDl({ busy: false, progress: null, error: formatUserError(err) });
    }
  }

  return (
    <section className="settings-section offline-settings-wrap" data-settings-section="install">
      <div className="offline-card">
        <h2>Install &amp; Offline</h2>
        <p className="settings-help">
          Install Panga to get its own window, a home-screen or taskbar icon, and full offline use. On Windows, Mac,
          Linux, and Android, browser install stays in your user profile — no admin or sudo rights needed.
        </p>
        {state.installed ? (
          <p className="offline-ready-text">Panga is installed on this device.</p>
        ) : (
          <InstallButton variant="large" />
        )}
      </div>

      <div className="offline-card" data-testid="offline-workspace-checklist">
        <div className="offline-card-head">
          <h3>Offline workspace</h3>
          <span className="offline-badge">
            {summary.readyCount} of {summary.totalCount} ready
          </span>
        </div>
        <div
          className="offline-progress-track"
          role="progressbar"
          aria-label="Offline workspace setup progress"
          aria-valuemin={0}
          aria-valuemax={summary.totalCount}
          aria-valuenow={summary.readyCount}
        >
          <div className="offline-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>

        {storage.supported && storage.quotaBytes > 0 && (
          <div className="offline-storage-meter">
            <div className="offline-storage-meter-label">
              <span>Device storage used: {formatBytes(storage.usageBytes)}</span>
              <span>Free: {formatBytes(storage.freeBytes)}</span>
            </div>
            <div className="offline-progress-track offline-progress-thin" aria-hidden="true">
              <div className="offline-progress-fill" style={{ width: `${storagePct}%` }} />
            </div>
          </div>
        )}

        <ul className="offline-checklist" aria-label="Offline readiness items">
          <li className="offline-row">
            <div className="offline-row-main">
              <strong>App &amp; offline shell</strong>
              <span className="offline-row-meta">
                {state.installed
                  ? "Installed on this device."
                  : swReady
                    ? "Cached for offline open in this browser."
                    : "Install or reload online once to cache the app shell."}
              </span>
            </div>
            <span className={`offline-status ${summary.appReady ? "is-ready" : ""}`}>
              {summary.appReady ? "Ready" : "Pending"}
            </span>
          </li>

          <li className="offline-row">
            <div className="offline-row-main">
              <strong>Speech model · {selectedModel.label}</strong>
              <span className="offline-row-meta">
                ~{selectedModel.approxMb} MB ·{" "}
                {voiceModelReady ? "Downloaded for offline dictation." : "Not downloaded yet."}
              </span>
              {dl.error && <span className="offline-row-error">{dl.error}</span>}
            </div>
            <div className="offline-row-actions">
              {voiceModelReady && !dl.busy ? (
                <span className="offline-status is-ready">Ready</span>
              ) : (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={dl.busy || !isEngineSupported("local")}
                  onClick={() => void handleDownloadSpeech(voicePrefs.model)}
                >
                  {dl.busy
                    ? `Downloading… ${dl.progress === null ? "" : `${Math.round(dl.progress * 100)}%`}`
                    : `Download (~${selectedModel.approxMb} MB)`}
                </button>
              )}
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => navigate("/settings?section=voice")}
              >
                Options
              </button>
            </div>
          </li>

          <li className="offline-row">
            <div className="offline-row-main">
              <strong>Offline dictionaries</strong>
              <span className="offline-row-meta">
                {readyDictPacks.length > 0
                  ? `${readyDictPacks.length} pack${readyDictPacks.length === 1 ? "" : "s"} installed (${formatBytes(dictUsedBytes)}). Built-in lexicon also ready.`
                  : "Built-in lexicon ready. Add extra subject packs if needed."}
              </span>
            </div>
            <div className="offline-row-actions">
              <span className={`offline-status ${summary.dictionariesReady ? "is-ready" : ""}`}>
                {summary.dictionariesReady ? "Ready" : "Built-in"}
              </span>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => navigate("/settings?section=dictionaries")}
              >
                Manage
              </button>
            </div>
          </li>

          <li className="offline-row">
            <div className="offline-row-main">
              <strong>Read aloud voice</strong>
              <span className="offline-row-meta">
                {voiceStatus?.kind === "ready"
                  ? "Local offline voice available on this device."
                  : voiceStatus?.kind === "online-only"
                    ? "Only online voices found — download a device voice for offline reading."
                    : voiceStatus?.kind === "not-supported"
                      ? "Read aloud is not supported in this browser."
                      : "No offline voice detected yet."}
              </span>
            </div>
            <div className="offline-row-actions">
              <span className={`offline-status ${summary.readAloudReady ? "is-ready" : ""}`}>
                {summary.readAloudReady ? "Ready" : "Optional"}
              </span>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => navigate("/settings?section=read-aloud")}
              >
                Set up
              </button>
            </div>
          </li>

          <li className="offline-row">
            <div className="offline-row-main">
              <strong>Documents &amp; media on this device</strong>
              <span className="offline-row-meta">
                {counts
                  ? `${counts.TaskFlow ?? 0} tasks/reminders · ${savedDocTotal} notes, thoughts, lists, links & clips · ${counts.Media ?? 0} media items.`
                  : "Checking saved workspace items…"}
              </span>
            </div>
            <span className="offline-status is-ready">Local</span>
          </li>

          <li className="offline-row">
            <div className="offline-row-main">
              <strong>Courses &amp; activities</strong>
              <span className="offline-row-meta">
                No downloadable course packs yet (planned for a later step).
              </span>
            </div>
            <span className="offline-status">Later</span>
          </li>
        </ul>

        {(offlinePrefs.muted || reminderSnoozed) && (
          <div className="offline-reminder-reset">
            <span className="offline-row-meta">
              {offlinePrefs.muted
                ? "Offline setup reminders are turned off."
                : "Offline setup reminders are snoozed for now."}
            </span>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => resetReminders()}
            >
              Turn reminders back on
            </button>
          </div>
        )}
      </div>

      <div className="offline-card" data-testid="offline-storage-choice">
        <h3>Storage choice</h3>
        <p className="settings-help">
          Choose where your files stay. Hosted Panga storage is planned for a later release.
        </p>
        <div className="offline-storage-options" role="radiogroup" aria-label="Storage choice">
          <label className="offline-storage-option">
            <input
              type="radio"
              name="panga-storage-choice"
              checked={offlinePrefs.storageChoice === "device"}
              onChange={() => setStorageChoice("device")}
            />
            <span>
              <strong>This device</strong>
              <span className="offline-row-meta">
                Keep tasks, notes, thoughts, lists, and media on this device. Export JSON backups anytime.
              </span>
            </span>
          </label>
          <label className="offline-storage-option">
            <input
              type="radio"
              name="panga-storage-choice"
              checked={offlinePrefs.storageChoice === "drive_media"}
              onChange={() => setStorageChoice("drive_media")}
            />
            <span>
              <strong>Your own Google Drive for media</strong>
              <span className="offline-row-meta">
                Store Media tab files in your own Google Drive while text data stays offline-first.{" "}
                {driveAuth.user
                  ? `Connected (${driveAuth.user.email || driveAuth.user.displayName || "Drive"}).`
                  : "Not connected yet."}
              </span>
            </span>
          </label>
        </div>
        <div>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => navigate("/settings?section=account")}
          >
            Open Account, sync &amp; Drive settings
          </button>
        </div>
      </div>

      {!touchOnly && (
        <div className="offline-card wt-ext-settings-block">
          <h3>Wheel Typer browser extension</h3>
          <p className="settings-help">
            Install Wheel Typer in Chrome, Edge, Brave, or Firefox to scroll-type into any webpage text box.
          </p>
          <button
            type="button"
            className="btn-secondary clickable"
            onClick={() => setExtModalOpen(true)}
          >
            Install browser extension
          </button>
          <WheelExtensionModal open={extModalOpen} onClose={() => setExtModalOpen(false)} />
        </div>
      )}
    </section>
  );
}
