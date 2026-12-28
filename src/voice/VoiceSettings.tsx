import { useEffect, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { useVoicePrefs, setVoicePrefs } from "./prefs";
import {
  WHISPER_MODELS,
  WHISPER_QUALITY_OPTIONS,
  LANGUAGES,
  modelForQuality,
  qualityForModel,
  type WhisperQuality,
} from "./models";
import { isEngineSupported, probeServerEngine } from "./engines";
import { getWhisperRuntime, useWhisperDownloadState } from "./engines/localWhisper";
import { getWarmupState, subscribeWarmup, type WarmupState } from "./warmup";
import { getPackIdForVoiceModelKey, getManifestPack, formatPackSize } from "../offline/manifest";
import { getAllPackStatuses } from "../offline/store";
import { subscribePackDownloads } from "../offline/download";
import type { EngineId } from "./types";

function ManageSpeechModelsButton() {
  const inRouter = useInRouterContext();
  if (!inRouter) {
    return (
      <a className="btn-secondary btn-small clickable" href="/downloads?tab=files&focus=voice">
        Manage speech models in Downloads
      </a>
    );
  }
  return <RouterManageSpeechModelsButton />;
}

function RouterManageSpeechModelsButton() {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="btn-secondary btn-small clickable"
      onClick={() => navigate("/downloads?tab=files&focus=voice")}
    >
      Manage speech models in Downloads
    </button>
  );
}

const ENGINE_INFO: Record<EngineId, { title: string; detail: string }> = {
  local: {
    title: "On this device (offline, private)",
    detail:
      "Runs a speech model inside your browser. After a one-time download it works with no internet, and your voice never leaves this device. Text appears when you pause.",
  },
  browser: {
    title: "Browser speech recognition (needs internet)",
    detail: "Sends audio to your browser maker. Needs internet.",
  },
  server: {
    title: "Panga server",
    detail: "Sends audio to the Whisper server configured for this Panga deployment. Needs a connection to that server.",
  },
};

export default function VoiceSettings() {
  const prefs = useVoicePrefs();
  const [serverOk, setServerOk] = useState(false);
  const dl = useWhisperDownloadState();
  const [warmup, setWarmup] = useState<WarmupState>(getWarmupState);
  const [readyByModel, setReadyByModel] = useState<Record<string, boolean>>({});

  useEffect(() => {
    void probeServerEngine().then(setServerOk);
    const unsubWarmup = subscribeWarmup(setWarmup);
    const refreshReady = () => {
      void getAllPackStatuses().then((statuses) => {
        const next: Record<string, boolean> = {};
        for (const opt of WHISPER_QUALITY_OPTIONS) {
          const packId = getPackIdForVoiceModelKey(opt.model);
          next[opt.model] = packId ? Boolean(statuses[packId]?.ready) : false;
        }
        setReadyByModel(next);
      });
    };
    refreshReady();
    const unsubDl = subscribePackDownloads(refreshReady);
    return () => {
      unsubWarmup();
      unsubDl();
    };
  }, []);

  const engines: EngineId[] = serverOk ? ["local", "browser", "server"] : ["local", "browser"];
  const model = WHISPER_MODELS[prefs.model];
  const selectedReady = Boolean(readyByModel[prefs.model]);
  const needsMultilingual = prefs.lang !== "en" && !model.multilingual;

  return (
    <section data-settings-section="voice" className="settings-section">
      <h2>Voice Input</h2>
      <p className="settings-help">
        Click into any text box and press the mic that appears to dictate. Speech is inserted at your cursor
        and never replaces what you've already written.
      </p>

      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
        {engines.map((id) => {
          const supported = isEngineSupported(id);
          return (
            <label
              key={id}
              style={{
                display: "flex",
                gap: 10,
                alignItems: "flex-start",
                padding: "10px 12px",
                border: "1px solid var(--color-border)",
                borderRadius: "var(--radius)",
                opacity: supported ? 1 : 0.55,
                cursor: supported ? "pointer" : "not-allowed",
              }}
            >
              <input
                type="radio"
                name="voice-engine"
                checked={prefs.engine === id}
                disabled={!supported}
                onChange={() => setVoicePrefs({ engine: id })}
                style={{ marginTop: 3 }}
              />
              <span>
                <strong>{ENGINE_INFO[id].title}</strong>
                {!supported && <em style={{ marginLeft: 6, fontSize: 12 }}>(not supported in this browser)</em>}
                <span style={{ display: "block", fontSize: 12.5, color: "var(--color-text-muted)", marginTop: 2 }}>
                  {ENGINE_INFO[id].detail}
                </span>
              </span>
            </label>
          );
        })}
      </div>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 10 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          Language
          <select value={prefs.lang} onChange={(e) => setVoicePrefs({ lang: e.target.value })}>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </label>

        {prefs.engine === "local" && (
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            Speed
            <select
              value={qualityForModel(prefs.model)}
              onChange={(e) => setVoicePrefs({ model: modelForQuality(e.target.value as WhisperQuality) })}
            >
              {WHISPER_QUALITY_OPTIONS.map((o) => {
                const packId = getPackIdForVoiceModelKey(o.model);
                const pack = packId ? getManifestPack(packId) : undefined;
                const sizeText = pack ? formatPackSize(pack.totalBytes) : `${WHISPER_MODELS[o.model].approxMb} MB`;
                return (
                  <option key={o.id} value={o.id}>
                    {o.label} — {WHISPER_MODELS[o.model].label} ({sizeText}
                    {readyByModel[o.model] ? ", downloaded" : ""})
                  </option>
                );
              })}
            </select>
          </label>
        )}
      </div>

      {prefs.engine === "local" && (
        <>
          <p className="settings-help" style={{ marginTop: 0 }}>
            {model.note}
            {needsMultilingual && (
              <strong style={{ color: "#b45309" }}>
                {" "}
                This model only understands English. Choose Balanced or Accurate for this language.
              </strong>
            )}
          </p>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <ManageSpeechModelsButton />
            {selectedReady && !dl.busy && (
              <span style={{ fontSize: 13, color: "var(--color-text-muted)" }}>
                {model.label} ready for offline use
              </span>
            )}
            {dl.error && <span style={{ fontSize: 13, color: "#b91c1c" }}>{dl.error}</span>}
          </div>
          {warmup.phase !== "idle" && warmup.model === prefs.model && (
            <p className="settings-help" style={{ marginBottom: 0 }} role="status">
              {warmup.phase === "warming"
                ? `Warming up speech model…${warmup.progress === null ? "" : ` ${Math.round(warmup.progress * 100)}%`}`
                : warmup.phase === "ready"
                  ? `Speech model ready (${getWhisperRuntime().device === "webgpu" ? "WebGPU" : "WASM"})`
                  : `Speech model could not load: ${warmup.message}`}
            </p>
          )}
          <p className="settings-help" style={{ marginBottom: 0 }}>
            On desktop, the selected model warms up on app start. On mobile, it loads on demand when you tap the mic to save memory.
          </p>
        </>
      )}

      <p className="settings-help" style={{ marginTop: 0 }}>
        Lowest latency: browser speech recognition when you are online. On-device Whisper is private and works offline;
        its partial words appear as you speak and the final text lands when you pause.
      </p>

      <div style={{ marginTop: 14 }}>
        <label style={{ display: "block", fontSize: 13, marginBottom: 4 }}>Try it here</label>
        <textarea
          rows={3}
          placeholder="Click here, press the mic that appears, and speak."
          style={{ width: "100%", boxSizing: "border-box" }}
        />
      </div>
    </section>
  );
}
