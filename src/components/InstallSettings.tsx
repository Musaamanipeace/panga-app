import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import InstallButton from "./InstallButton";
import WheelExtensionModal from "./apps/WheelExtensionModal";
import { useInstallState } from "../pwa/install";
import {
  evaluateOfflineChecklist,
  useOfflineSetupPrefs,
} from "../pwa/offlineSetup";
import { getAllManifestPacks, getManifestPack, formatPackSize } from "../offline/manifest";
import { getAllPackStatuses } from "../offline/store";
import { subscribePackDownloads } from "../offline/download";
import { isTouchOnly } from "../wheel/device";
import { useWhisperDownloadState } from "../voice/engines/localWhisper";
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
  const { prefs: offlinePrefs, mute: muteReminders, resetReminders, setStorageChoice } = useOfflineSetupPrefs();
  const [extModalOpen, setExtModalOpen] = useState(false);
  const [assistantReady, setAssistantReady] = useState(false);
  const [voiceModelReady, setVoiceModelReady] = useState(false);
  const [dictStore, setDictStore] = useState<DictStoreSnapshot>(() => getDictStoreState());
  const [storage, setStorage] = useState<DeviceStorageEstimate>({
    usageBytes: 0,
    quotaBytes: 0,
    freeBytes: 0,
    supported: false,
  });
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [counts, setCounts] = useState<HomeTabCounts | null>(null);
  const dl = useWhisperDownloadState();

  const touchOnly = isTouchOnly();
  const driveAuth = getGoogleAuthState();
  const assistantPack = getManifestPack("assistant-lfm");
  const voicePack = getManifestPack("voice-en");

  useEffect(() => {
    let cancelled = false;
    const refreshPacks = () => {
      void getAllPackStatuses().then((statuses) => {
        if (cancelled) return;
        const packs = getAllManifestPacks();
        setAssistantReady(packs.some((p) => p.capability === "assistant" && statuses[p.id]?.ready));
        setVoiceModelReady(packs.some((p) => p.capability === "voice" && statuses[p.id]?.ready));
      });
    };
    refreshPacks();
    const unsubDict = subscribeDictStore(() => setDictStore(getDictStoreState()));
    const unsubDl = subscribePackDownloads(refreshPacks);
    void refreshInstalledPacksState().catch(() => {});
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
      unsubDl();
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
    assistantReady,
    voiceModelReady,
    readAloudReady: voiceStatus?.kind === "ready",
    dictPacksReady: readyDictPacks.length,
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
              <strong>Assistant</strong>
              <span className="offline-row-meta">
                {assistantPack ? `${formatPackSize(assistantPack.totalBytes)} · ` : ""}
                {assistantReady ? "Ready to use without internet." : "Not downloaded yet."}
              </span>
            </div>
            <div className="offline-row-actions">
              {assistantReady ? (
                <span className="offline-status is-ready">Ready</span>
              ) : (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => navigate("/downloads?tab=models&focus=assistant")}
                >
                  Get assistant
                </button>
              )}
            </div>
          </li>

          <li className="offline-row">
            <div className="offline-row-main">
              <strong>Voice typing</strong>
              <span className="offline-row-meta">
                {voicePack ? `${formatPackSize(voicePack.totalBytes)} · ` : ""}
                {voiceModelReady ? "Ready for offline dictation." : "Not downloaded yet."}
              </span>
              {dl.error && <span className="offline-row-error">{formatUserError(dl.error)}</span>}
            </div>
            <div className="offline-row-actions">
              {voiceModelReady && !dl.busy ? (
                <span className="offline-status is-ready">Ready</span>
              ) : (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => navigate("/downloads?tab=models&focus=voice")}
                >
                  Get voice typing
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
              <strong>Read aloud</strong>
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
                {summary.readAloudReady ? "Ready" : "Not ready"}
              </span>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => navigate("/downloads?tab=models&focus=read")}
              >
                Get read aloud
              </button>
            </div>
          </li>

          <li className="offline-row">
            <div className="offline-row-main">
              <strong>Dictionary</strong>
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
                onClick={() => navigate("/downloads?tab=dictionaries&focus=dictionary")}
              >
                Get dictionary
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
        </ul>

        <div className="offline-reminder-reset">
          {offlinePrefs.muted || reminderSnoozed ? (
            <>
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
            </>
          ) : (
            <>
              <span className="offline-row-meta">Home banner reminds you until all 4 items are ready.</span>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => muteReminders()}
              >
                Stop reminding
              </button>
            </>
          )}
        </div>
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
