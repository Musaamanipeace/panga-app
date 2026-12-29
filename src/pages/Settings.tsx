import { lazy, Suspense, useEffect, useRef, useState, useCallback } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  AI_PROVIDER_IDS,
  deleteAIModel,
  getAIModel,
  getAIProvider,
  setAIModel,
  setAIProvider,
  getAllAIApiKeys,
  setAIApiKey,
  type AIProviderId,
} from "../data/settings";
import {
  getAssistantAutonomy,
  getCrossProviderFallbackEnabled,
  setAssistantAutonomy,
  setCrossProviderFallbackEnabled,
  type AssistantAutonomyMode,
} from "../data/accountSettings";
import {
  clearModelCacheForProvider,
  fetchAvailableModels,
  type AIModelInfo,
} from "../ai/providers";
import {
  getActiveAiCooldowns,
  getTodayAiUsage,
  type AICooldownRecord,
  type AIUsageRecord,
} from "../ai/gateway";
import VoiceSettings from "../voice/VoiceSettings";
import InstallSettings from "../components/InstallSettings";
import AppUpdateButton from "../components/AppUpdateButton";
import AccountPanel from "../components/AccountPanel";
import ReadAloudSettings from "../speech/ReadAloudSettings";
import { showToast } from "../components/ui";
import NotificationSetup from "../components/settings/NotificationSetup";
import OrbSettings from "../components/orb/OrbSettings";
import AppearanceSettings from "../components/settings/AppearanceSettings";
import KeyboardSettings from "../keyboard/KeyboardSettings";
import { useSpellCheckEnabled } from "../data/useSpellCheck";
import { SectionShell, SkeletonCard } from "../components/skeleton";
import { SETTINGS_GROUPS, type SettingsGroupId } from "../data/appRoutes";
import { descriptorForSettingsSection, useRouteReference } from "../data/routeLinkExtractor";

const LazyTutorialSettings = lazy(() => import("../tutorial/TutorialSettings"));
const LazyLocalAISettings = lazy(() => import("../ai/local/LocalAISettings"));

const AI_PROVIDER_OPTIONS: { id: AIProviderId; label: string; hint: string }[] = [
  { id: "openrouter", label: "OpenRouter", hint: "Best free + paid" },
  { id: "gemini", label: "Google Gemini", hint: "Free tier available" },
  { id: "openai", label: "OpenAI", hint: "GPT models (paid)" },
  { id: "anthropic", label: "Anthropic Claude", hint: "Claude models (paid)" },
  { id: "xai", label: "xAI Grok", hint: "Grok models (paid)" },
  { id: "groq", label: "Groq", hint: "Fast free tier" },
];

const EMPTY_KEYS: Record<AIProviderId, string> = {
  openrouter: "",
  gemini: "",
  openai: "",
  anthropic: "",
  xai: "",
  groq: "",
};

function isValidSettingsGroup(id: string | null): id is SettingsGroupId {
  return Boolean(id && SETTINGS_GROUPS.some((g) => g.id === id));
}

export default function Settings() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const sectionParam = searchParams.get("section");
  const [openGroup, setOpenGroup] = useState<SettingsGroupId | null>(() => {
    if (isValidSettingsGroup(sectionParam)) return sectionParam;
    return location.hash === "#read-aloud" ? "read-aloud" : null;
  });
  const [searchQuery, setSearchQuery] = useState("");

  useRouteReference("page:settings", descriptorForSettingsSection(openGroup), 1);

  const selectGroup = useCallback(
    (id: SettingsGroupId | null) => {
      setOpenGroup(id);
      setSearchParams(id ? { section: id } : {}, { replace: true });
    },
    [setSearchParams]
  );

  const [activeProvider, setActiveProvider] = useState<AIProviderId>("openrouter");
  const [autonomy, setAutonomy] = useState<AssistantAutonomyMode>(() => getAssistantAutonomy());
  const [crossFallback, setCrossFallback] = useState<boolean>(() => getCrossProviderFallbackEnabled());
  const [savedKeys, setSavedKeys] = useState<Record<AIProviderId, string>>(EMPTY_KEYS);
  const [draftKeys, setDraftKeys] = useState<Record<AIProviderId, string>>(EMPTY_KEYS);
  const [savedModels, setSavedModels] = useState<Partial<Record<AIProviderId, string>>>({});
  const [fetchedModels, setFetchedModels] = useState<Partial<Record<AIProviderId, AIModelInfo[]>>>({});
  const [loadingModelsMap, setLoadingModelsMap] = useState<Partial<Record<AIProviderId, boolean>>>({});
  const [modelFetchErrors, setModelFetchErrors] = useState<Partial<Record<AIProviderId, string>>>({});
  const [todayUsage, setTodayUsage] = useState<AIUsageRecord[]>(() => getTodayAiUsage());
  const [activeCooldowns, setActiveCooldowns] = useState<AICooldownRecord[]>(() => getActiveAiCooldowns());
  const [savingMap, setSavingMap] = useState<Partial<Record<AIProviderId, boolean>>>({});
  const [revealed, setRevealed] = useState<Partial<Record<AIProviderId, boolean>>>({});
  const [unlocked, setUnlocked] = useState<Partial<Record<AIProviderId, boolean>>>({});
  const timersRef = useRef<Partial<Record<AIProviderId, number>>>({});
  const revealTimersRef = useRef<Partial<Record<AIProviderId, number>>>({});
  const savedKeysRef = useRef(savedKeys);
  const activeProviderRef = useRef(activeProvider);

  useEffect(() => {
    if (isValidSettingsGroup(sectionParam)) {
      setOpenGroup(sectionParam);
    } else if (location.hash === "#read-aloud") {
      setOpenGroup("read-aloud");
    }
  }, [location.hash, sectionParam]);

  useEffect(() => {
    savedKeysRef.current = savedKeys;
  }, [savedKeys]);

  useEffect(() => {
    activeProviderRef.current = activeProvider;
  }, [activeProvider]);

  const refreshAiStats = useCallback(() => {
    setTodayUsage(getTodayAiUsage());
    setActiveCooldowns(getActiveAiCooldowns());
  }, []);

  const loadSettings = useCallback(async () => {
    const [prov, allKeys, modelEntries] = await Promise.all([
      getAIProvider(),
      getAllAIApiKeys(),
      Promise.all(AI_PROVIDER_IDS.map(async (id) => [id, await getAIModel(id)] as const)),
    ]);
    const nextModels: Partial<Record<AIProviderId, string>> = {};
    for (const [id, m] of modelEntries) {
      if (m) nextModels[id] = m;
    }
    setActiveProvider(prov);
    setSavedKeys(allKeys);
    setDraftKeys(allKeys);
    setSavedModels(nextModels);
    setCrossFallback(getCrossProviderFallbackEnabled());
    setAutonomy(getAssistantAutonomy());
    refreshAiStats();
  }, [refreshAiStats]);

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "jump_ai") {
      selectGroup("ai");
      showToast("Opened AI assistant", "info");
      return;
    }
    if (action === "jump_orb") {
      selectGroup("orb");
      showToast("Opened Orb settings", "info");
      return;
    }
    if (action === "jump_drive") {
      selectGroup("account");
      showToast("Opened Account, sync & Drive media", "info");
      return;
    }
    if (action === "jump_voice") {
      selectGroup("voice");
      showToast("Opened Voice & Speech", "info");
    }
  };

  useEffect(() => {
    void loadSettings();
    const onUpdated = () => void loadSettings();
    const onStatsUpdated = () => refreshAiStats();
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "settings" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-data-updated", onUpdated);
    window.addEventListener("panga-settings-updated", onUpdated);
    window.addEventListener("panga-ai-stats-updated", onStatsUpdated);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdated);
      window.removeEventListener("panga-settings-updated", onUpdated);
      window.removeEventListener("panga-ai-stats-updated", onStatsUpdated);
      window.removeEventListener("panga-context-action", onContextAction);
      for (const id of Object.keys(timersRef.current) as AIProviderId[]) {
        const t = timersRef.current[id];
        if (t !== undefined) window.clearTimeout(t);
      }
      for (const id of Object.keys(revealTimersRef.current) as AIProviderId[]) {
        const rt = revealTimersRef.current[id];
        if (rt !== undefined) window.clearTimeout(rt);
      }
    };
  }, [loadSettings, refreshAiStats]);

  const persistProviderKey = useCallback(async (id: AIProviderId, rawValue: string) => {
    const pendingTimer = timersRef.current[id];
    if (pendingTimer !== undefined) {
      window.clearTimeout(pendingTimer);
      delete timersRef.current[id];
    }

    const clean = rawValue.trim();
    setSavingMap((prev) => ({ ...prev, [id]: true }));
    try {
      await setAIApiKey(id, clean);
      savedKeysRef.current = { ...savedKeysRef.current, [id]: clean };
      setSavedKeys((prev) => ({ ...prev, [id]: clean }));
      setDraftKeys((prev) => ({ ...prev, [id]: clean }));

      const currentActive = activeProviderRef.current;
      const currentActiveKey = savedKeysRef.current[currentActive];
      if (clean && !currentActiveKey) {
        await setAIProvider(id);
        activeProviderRef.current = id;
        setActiveProvider(id);
      }
    } finally {
      setSavingMap((prev) => ({ ...prev, [id]: false }));
    }
  }, []);

  function handleDraftChange(id: AIProviderId, nextValue: string) {
    setDraftKeys((prev) => ({ ...prev, [id]: nextValue }));
    const existing = timersRef.current[id];
    if (existing !== undefined) window.clearTimeout(existing);

    const trimmed = nextValue.trim();
    if (trimmed) {
      timersRef.current[id] = window.setTimeout(() => {
        void persistProviderKey(id, nextValue);
      }, 250);
    }
  }

  function handlePeekKey(id: AIProviderId) {
    const existing = revealTimersRef.current[id];
    if (existing !== undefined) {
      window.clearTimeout(existing);
      delete revealTimersRef.current[id];
    }

    if (revealed[id]) {
      setRevealed((prev) => ({ ...prev, [id]: false }));
      return;
    }

    setRevealed((prev) => ({ ...prev, [id]: true }));
    revealTimersRef.current[id] = window.setTimeout(() => {
      delete revealTimersRef.current[id];
      setRevealed((prev) => ({ ...prev, [id]: false }));
    }, 4000);
  }

  async function handleSelectActive(id: AIProviderId) {
    activeProviderRef.current = id;
    setActiveProvider(id);
    await setAIProvider(id);
  }

  async function handleClearKey(id: AIProviderId) {
    const rt = revealTimersRef.current[id];
    if (rt !== undefined) {
      window.clearTimeout(rt);
      delete revealTimersRef.current[id];
    }
    setRevealed((prev) => ({ ...prev, [id]: false }));
    await persistProviderKey(id, "");
  }

  async function handleFetchProviderModels(id: AIProviderId) {
    const key = savedKeysRef.current[id]?.trim();
    if (!key) return;
    setLoadingModelsMap((prev) => ({ ...prev, [id]: true }));
    setModelFetchErrors((prev) => ({ ...prev, [id]: "" }));
    try {
      const list = await fetchAvailableModels(id, key);
      setFetchedModels((prev) => ({ ...prev, [id]: list }));
      if (list.length === 0) {
        setModelFetchErrors((prev) => ({ ...prev, [id]: "No models returned for this key." }));
      }
    } catch {
      setModelFetchErrors((prev) => ({ ...prev, [id]: "Could not load models right now." }));
    } finally {
      setLoadingModelsMap((prev) => ({ ...prev, [id]: false }));
    }
  }

  async function handleSelectModel(id: AIProviderId, nextModel: string) {
    const clean = nextModel.trim();
    if (!clean) {
      await deleteAIModel(id);
      setSavedModels((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
    } else {
      await setAIModel(id, clean);
      setSavedModels((prev) => ({ ...prev, [id]: clean }));
    }
    clearModelCacheForProvider(id, savedKeysRef.current[id]);
  }

  const q = searchQuery.trim().toLowerCase();
  const filteredGroups = q
    ? SETTINGS_GROUPS.filter(
        (g) =>
          g.label.toLowerCase().includes(q) ||
          g.description.toLowerCase().includes(q) ||
          g.keywords.includes(q)
      )
    : SETTINGS_GROUPS;
  const showUpdateCard = !q || "app updates check for updates refresh version new".includes(q);

  const activeGroup = openGroup ? SETTINGS_GROUPS.find((g) => g.id === openGroup) ?? null : null;

  function renderActiveGroup() {
    switch (openGroup) {
      case "ai":
        return (
          <section
            data-settings-section="ai"
            className="settings-section"
            style={{ border: "1px solid var(--color-border)", borderRadius: 12, padding: 20 }}
          >
            <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>AI assistant</h2>
            <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--color-text-muted)" }}>
              Enter an API key for any provider below. Entered keys save automatically on this device and are included in your JSON backup.
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {AI_PROVIDER_OPTIONS.map((p) => {
                const saved = savedKeys[p.id];
                const draft = draftKeys[p.id];
                const isSaving = Boolean(savingMap[p.id]);
                const isActive = activeProvider === p.id;
                const hasSaved = Boolean(saved);
                const isDirty = draft.trim() !== saved;
                const isRevealed = Boolean(revealed[p.id]);
                const isUnlocked = Boolean(unlocked[p.id]);

                const statusLabel = isSaving
                  ? "Saving…"
                  : hasSaved && !isDirty
                    ? "Saved"
                    : isDirty && draft.trim()
                      ? "Unsaved"
                      : "Not saved";

                const statusColor = isSaving
                  ? "var(--color-text-muted)"
                  : hasSaved && !isDirty
                    ? "#15803d"
                    : isDirty && draft.trim()
                      ? "#b45309"
                      : "var(--color-text-muted)";

                return (
                  <form
                    key={p.id}
                    data-provider={p.id}
                    autoComplete="off"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void persistProviderKey(p.id, draft);
                    }}
                    style={{
                      border: `1px solid ${isActive ? "var(--color-accent-primary)" : "var(--color-border)"}`,
                      borderRadius: 10,
                      padding: 12,
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
                        <input
                          type="radio"
                          name="active-ai-provider"
                          checked={isActive}
                          onChange={() => void handleSelectActive(p.id)}
                        />
                        <span>{p.label}</span>
                        <span style={{ fontSize: 12, fontWeight: 400, color: "var(--color-text-muted)" }}>— {p.hint}</span>
                      </label>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        {isActive && (
                          <span className="chip-small" style={{ fontSize: 11, fontWeight: 600 }}>
                            Active
                          </span>
                        )}
                        <span
                          data-testid={`ai-status-${p.id}`}
                          style={{ fontSize: 12, fontWeight: 600, color: statusColor }}
                        >
                          {statusLabel}
                        </span>
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <input
                        type={draft.length === 0 || isRevealed ? "text" : "password"}
                        name={`panga_ai_token_${p.id}`}
                        aria-label={`${p.label} API key`}
                        value={draft}
                        readOnly={!isUnlocked}
                        onPointerDown={() => {
                          if (!isUnlocked) setUnlocked((prev) => ({ ...prev, [p.id]: true }));
                        }}
                        onFocus={() => {
                          if (!isUnlocked) setUnlocked((prev) => ({ ...prev, [p.id]: true }));
                        }}
                        onChange={(e) => handleDraftChange(p.id, e.target.value)}
                        onBlur={() => {
                          if (draft.trim() && draft.trim() !== saved) {
                            void persistProviderKey(p.id, draft);
                          }
                        }}
                        placeholder={`${p.label} API key`}
                        autoComplete="new-password"
                        data-lpignore="true"
                        data-1p-ignore="true"
                        data-bwignore="true"
                        data-form-type="other"
                        spellCheck={false}
                        style={{ flex: "1 1 240px", padding: "8px 10px" }}
                      />
                      {draft.trim() && (
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          aria-label={isRevealed ? `Hide ${p.label} API key` : `View ${p.label} API key`}
                          aria-pressed={isRevealed}
                          data-tip={isRevealed ? "Visible briefly (auto-hides)" : "View key (auto-hides)"}
                          onClick={() => handlePeekKey(p.id)}
                          style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", minWidth: 38, padding: "6px 10px" }}
                        >
                          {isRevealed ? (
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                              <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                              <path d="m1 1 22 22" />
                              <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                            </svg>
                          ) : (
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                              <circle cx="12" cy="12" r="3" />
                            </svg>
                          )}
                        </button>
                      )}
                      <button
                        type="submit"
                        className="btn-primary btn-small clickable"
                        disabled={isSaving || (!isDirty && hasSaved)}
                      >
                        {hasSaved && !isDirty ? "Saved" : "Save"}
                      </button>
                      {hasSaved && (
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          disabled={isSaving}
                          onClick={() => void handleClearKey(p.id)}
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    {p.id === "gemini" && (
                      <p style={{ margin: 0, fontSize: 12, color: "var(--color-text-muted)" }}>
                        Google may use free-tier content to improve its products.
                      </p>
                    )}

                    {(hasSaved || Boolean(savedModels[p.id])) && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 2 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <label htmlFor={`ai-model-${p.id}`} style={{ fontSize: 12, fontWeight: 600 }}>
                            Model
                          </label>
                          <select
                            id={`ai-model-${p.id}`}
                            aria-label={`${p.label} model`}
                            value={savedModels[p.id] ?? ""}
                            onFocus={() => {
                              if (hasSaved && fetchedModels[p.id] === undefined && !loadingModelsMap[p.id]) {
                                void handleFetchProviderModels(p.id);
                              }
                            }}
                            onChange={(e) => void handleSelectModel(p.id, e.target.value)}
                            style={{ flex: "1 1 200px", padding: "6px 8px" }}
                          >
                            <option value="">Auto (recommended)</option>
                            {savedModels[p.id] &&
                              !(fetchedModels[p.id] ?? []).some((m) => m.id === savedModels[p.id]) && (
                                <option value={savedModels[p.id]!}>{savedModels[p.id]}</option>
                              )}
                            {(fetchedModels[p.id] ?? []).map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id}
                              </option>
                            ))}
                          </select>
                          {hasSaved && (
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              disabled={Boolean(loadingModelsMap[p.id])}
                              onClick={() => void handleFetchProviderModels(p.id)}
                            >
                              {loadingModelsMap[p.id]
                                ? "Loading…"
                                : fetchedModels[p.id]
                                  ? "Refresh models"
                                  : "Load models"}
                            </button>
                          )}
                          {savedModels[p.id] && (
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              onClick={() => void handleSelectModel(p.id, "")}
                            >
                              Use Auto
                            </button>
                          )}
                        </div>
                        {modelFetchErrors[p.id] && (
                          <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                            {modelFetchErrors[p.id]}
                          </span>
                        )}
                      </div>
                    )}
                  </form>
                );
              })}
            </div>

            <div
              style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--color-border)" }}
            >
              <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, cursor: "pointer", minHeight: 36 }}>
                <input
                  type="checkbox"
                  checked={crossFallback}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setCrossFallback(next);
                    setCrossProviderFallbackEnabled(next);
                  }}
                />
                <span>Use my other keys when one is busy</span>
              </label>
            </div>

            <div
              data-testid="ai-usage-panel"
              style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--color-border)" }}
            >
              <h3 style={{ margin: "0 0 6px", fontSize: 15 }}>Today&apos;s AI usage &amp; limits</h3>
              {todayUsage.length === 0 ? (
                <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
                  No AI requests recorded today.
                </p>
              ) : (
                <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                  {todayUsage.map((u) => {
                    const pLabel = AI_PROVIDER_OPTIONS.find((opt) => opt.id === u.provider)?.label ?? u.provider;
                    return (
                      <li key={`${u.provider}:${u.model}`}>
                        <strong>{pLabel}</strong> · {u.model}: {u.requests} req · {u.totalTokens.toLocaleString()} tokens (in {u.inputTokens.toLocaleString()} / out {u.outputTokens.toLocaleString()})
                      </li>
                    );
                  })}
                </ul>
              )}
              {activeCooldowns.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <strong style={{ fontSize: 13 }}>Active cooldowns</strong>
                  <ul style={{ margin: "4px 0 0", paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                    {activeCooldowns.map((cd) => {
                      const pLabel = AI_PROVIDER_OPTIONS.find((opt) => opt.id === cd.provider)?.label ?? cd.provider;
                      const resetTime = new Date(cd.until).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      });
                      return (
                        <li key={`${cd.provider}:${cd.model}`}>
                          <strong>{pLabel}</strong> · {cd.model}: {cd.reason} (resets {resetTime})
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>

            <div
              className="assistant-autonomy-setting"
              style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--color-border)" }}
            >
              <h3 style={{ margin: "0 0 6px", fontSize: 15 }}>Assistant autonomy</h3>
              <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--color-text-muted)" }}>
                Choose when the assistant asks for approval before applying changes. Deletions always ask first.
              </p>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }} role="radiogroup" aria-label="Assistant autonomy">
                {(
                  [
                    { id: "ask", label: "Ask every time (default)" },
                    { id: "auto_create", label: "Auto-approve creates, ask for deletes" },
                    { id: "auto_all_safe", label: "Auto-approve all except deletes" },
                  ] as const
                ).map((opt) => (
                  <label key={opt.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
                    <input
                      type="radio"
                      name="assistant-autonomy"
                      checked={autonomy === opt.id}
                      onChange={() => {
                        setAutonomy(opt.id);
                        setAssistantAutonomy(opt.id);
                      }}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </section>
        );
      case "local-ai":
        return (
          <Suspense fallback={<p className="pg-muted">Loading local AI models…</p>}>
            <LazyLocalAISettings />
          </Suspense>
        );
      case "orb":
        return <OrbSettings />;
      case "appearance":
        return <AppearanceSettings />;
      case "writing":
        return <WritingSettingsSection />;
      case "keyboard":
        return <KeyboardSettings />;
      case "dictionaries":
        return (
          <section
            data-settings-section="dictionaries"
            className="settings-section"
          >
            <h2>Offline dictionaries</h2>
            <p className="settings-help">
              Download, pause, resume, check updates, or remove offline dictionary packs in Downloads.
            </p>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => navigate("/downloads?tab=files&focus=dictionary")}
            >
              Manage dictionaries in Downloads
            </button>
          </section>
        );
      case "account":
        return <AccountPanel />;
      case "notifications":
        return <NotificationSetup />;
      case "read-aloud":
        return <ReadAloudSettings />;
      case "voice":
        return <VoiceSettings />;
      case "install":
        return <InstallSettings />;
      case "tutorial":
        return (
          <Suspense fallback={<p className="pg-muted">Loading tutorial…</p>}>
            <LazyTutorialSettings />
          </Suspense>
        );
      default:
        return null;
    }
  }

  return (
    <div className="page settings-page sk-home-shell">
      <SectionShell
        sectionName="Settings"
        showWorkspaceSwitcher={false}
        searchQuery={openGroup ? undefined : searchQuery}
        onSearchChange={openGroup ? undefined : setSearchQuery}
        searchPlaceholder="Filter settings…"
        pageTitle={activeGroup ? activeGroup.label : "Settings"}
        pageSubtitle={activeGroup ? activeGroup.description : undefined}
        onPageBack={activeGroup ? () => selectGroup(null) : undefined}
        pageBackLabel="Back to settings"
        pageActions={[{ id: "cancel", label: "Cancel", onSelect: () => {} }]}
        pencilAriaLabel="Settings actions"
        hasAddFab={false}
        hasBottomBar={false}
      >
        {activeGroup ? (
          renderActiveGroup()
        ) : filteredGroups.length === 0 && !showUpdateCard ? (
          <p className="empty-state">No matching settings.</p>
        ) : (
          <div className="settings-home-sections">
            {filteredGroups.length > 0 && (
              <div className="sk-cards-stack">
                {filteredGroups.map((g) => {
                  const d = descriptorForSettingsSection(g.id);
                  return (
                    <SkeletonCard
                      key={g.id}
                      testId={`settings-group-${g.id}`}
                      title={g.label}
                      subtitle={g.description}
                      onPress={() => selectGroup(g.id)}
                      extractToken={d.token}
                      extractLabel={d.label}
                      extractRoute={d.route}
                    />
                  );
                })}
              </div>
            )}
            {showUpdateCard && (
              <section className="settings-update-card" aria-label="App updates">
                <div className="settings-update-copy">
                  <h3>App updates</h3>
                  <p className="settings-help">
                    Check for a newer version of Panga and reload when you are ready.
                  </p>
                </div>
                <AppUpdateButton variant="button" />
              </section>
            )}
          </div>
        )}
      </SectionShell>
    </div>
  );
}

function WritingSettingsSection() {
  const { enabled, setEnabled } = useSpellCheckEnabled();

  return (
    <section
      data-settings-section="writing"
      className="settings-section"
      style={{ border: "1px solid var(--color-border)", borderRadius: 12, padding: 20 }}
    >
      <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Writing &amp; Input</h2>
      <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--color-text-muted)" }}>
        Keep inline browser spellcheck and autocorrect turned off when writing in multiple languages (such as Swahili) or for smoother mobile typing, or switch it on whenever you want native red underlines.
      </p>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, cursor: "pointer", minHeight: 44 }}>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        <span>Inline browser spellcheck across Notes, Thoughts, Tasks, Lists, Reminders &amp; Chat</span>
      </label>
    </section>
  );
}
