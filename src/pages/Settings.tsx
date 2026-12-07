import { useEffect, useRef, useState, useCallback } from "react";
import { useLocation } from "react-router-dom";
import {
  getAIProvider,
  setAIProvider,
  getAllAIApiKeys,
  setAIApiKey,
  type AIProviderId,
} from "../data/settings";
import {
  getAssistantAutonomy,
  setAssistantAutonomy,
  type AssistantAutonomyMode,
} from "../data/accountSettings";
import VoiceSettings from "../voice/VoiceSettings";
import InstallSettings from "../components/InstallSettings";
import AccountPanel from "../components/AccountPanel";
import ReadAloudSettings from "../speech/ReadAloudSettings";
import { showToast } from "../components/ui";
import NotificationSetup from "../components/settings/NotificationSetup";
import OrbSettings from "../components/orb/OrbSettings";
import AppearanceSettings from "../components/settings/AppearanceSettings";
import { useSpellCheckEnabled } from "../data/useSpellCheck";
import { SectionShell, SkeletonCard } from "../components/skeleton";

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

type SettingsGroupId =
  | "ai"
  | "orb"
  | "appearance"
  | "writing"
  | "account"
  | "notifications"
  | "read-aloud"
  | "voice"
  | "install";

const SETTINGS_GROUPS: ReadonlyArray<{
  id: SettingsGroupId;
  label: string;
  description: string;
  keywords: string;
}> = [
  {
    id: "ai",
    label: "AI assistant",
    description: "Provider API keys and assistant autonomy",
    keywords: "openrouter gemini openai claude anthropic xai grok groq api key autonomy",
  },
  {
    id: "orb",
    label: "Orb",
    description: "Size, handedness, large controls, remote-only mode, customize",
    keywords: "floating orb size left hand remote only bottom bar customize ring",
  },
  {
    id: "appearance",
    label: "Appearance",
    description: "Light, dark, and custom palette colors",
    keywords: "theme light dark color palette background accent contrast",
  },
  {
    id: "writing",
    label: "Writing & Input",
    description: "Inline browser spellcheck preferences",
    keywords: "spellcheck autocorrect typing input swahili language",
  },
  {
    id: "account",
    label: "JSON account & backup",
    description: "Username, Download/Upload JSON backup, and Google Drive sync",
    keywords: "username export import upload download json backup google drive sync",
  },
  {
    id: "notifications",
    label: "Reminder alerts",
    description: "Browser notifications and alert tones",
    keywords: "alerts sound chime tone notification permission",
  },
  {
    id: "read-aloud",
    label: "Read aloud",
    description: "Offline voices, speech rate, pitch, and device setup",
    keywords: "tts text to speech read aloud voices android iphone windows mac",
  },
  {
    id: "voice",
    label: "Voice & Speech",
    description: "Voice input and recognition preferences",
    keywords: "microphone voice input speech dictation",
  },
  {
    id: "install",
    label: "Install app",
    description: "Install Panga for offline use",
    keywords: "pwa install offline homescreen",
  },
];

export default function Settings() {
  const location = useLocation();
  const [openGroup, setOpenGroup] = useState<SettingsGroupId | null>(() =>
    location.hash === "#read-aloud" ? "read-aloud" : null
  );
  const [searchQuery, setSearchQuery] = useState("");

  const [activeProvider, setActiveProvider] = useState<AIProviderId>("openrouter");
  const [autonomy, setAutonomy] = useState<AssistantAutonomyMode>(() => getAssistantAutonomy());
  const [savedKeys, setSavedKeys] = useState<Record<AIProviderId, string>>(EMPTY_KEYS);
  const [draftKeys, setDraftKeys] = useState<Record<AIProviderId, string>>(EMPTY_KEYS);
  const [savingMap, setSavingMap] = useState<Partial<Record<AIProviderId, boolean>>>({});
  const [revealed, setRevealed] = useState<Partial<Record<AIProviderId, boolean>>>({});
  const [unlocked, setUnlocked] = useState<Partial<Record<AIProviderId, boolean>>>({});
  const timersRef = useRef<Partial<Record<AIProviderId, number>>>({});
  const revealTimersRef = useRef<Partial<Record<AIProviderId, number>>>({});
  const savedKeysRef = useRef(savedKeys);
  const activeProviderRef = useRef(activeProvider);

  useEffect(() => {
    if (location.hash === "#read-aloud") {
      setOpenGroup("read-aloud");
    }
  }, [location.hash]);

  useEffect(() => {
    savedKeysRef.current = savedKeys;
  }, [savedKeys]);

  useEffect(() => {
    activeProviderRef.current = activeProvider;
  }, [activeProvider]);

  const loadSettings = useCallback(async () => {
    const [prov, allKeys] = await Promise.all([getAIProvider(), getAllAIApiKeys()]);
    setActiveProvider(prov);
    setSavedKeys(allKeys);
    setDraftKeys(allKeys);
  }, []);

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "jump_ai") {
      setOpenGroup("ai");
      showToast("Opened AI assistant", "info");
      return;
    }
    if (action === "jump_orb") {
      setOpenGroup("orb");
      showToast("Opened Orb settings", "info");
      return;
    }
    if (action === "jump_drive") {
      setOpenGroup("account");
      showToast("Opened JSON account & Drive sync", "info");
      return;
    }
    if (action === "jump_voice") {
      setOpenGroup("voice");
      showToast("Opened Voice & Speech", "info");
    }
  };

  useEffect(() => {
    void loadSettings();
    const onUpdated = () => void loadSettings();
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "settings" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-data-updated", onUpdated);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdated);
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
  }, [loadSettings]);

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

  const q = searchQuery.trim().toLowerCase();
  const filteredGroups = q
    ? SETTINGS_GROUPS.filter(
        (g) =>
          g.label.toLowerCase().includes(q) ||
          g.description.toLowerCase().includes(q) ||
          g.keywords.includes(q)
      )
    : SETTINGS_GROUPS;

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
                  </form>
                );
              })}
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
      case "orb":
        return <OrbSettings />;
      case "appearance":
        return <AppearanceSettings />;
      case "writing":
        return <WritingSettingsSection />;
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
        onPageBack={activeGroup ? () => setOpenGroup(null) : undefined}
        pageBackLabel="Back to settings"
        hasAddFab={false}
        hasBottomBar={false}
      >
        {activeGroup ? (
          renderActiveGroup()
        ) : filteredGroups.length === 0 ? (
          <p className="empty-state">No matching settings.</p>
        ) : (
          <div className="sk-cards-stack">
            {filteredGroups.map((g) => (
              <SkeletonCard
                key={g.id}
                testId={`settings-group-${g.id}`}
                title={g.label}
                subtitle={g.description}
                onPress={() => setOpenGroup(g.id)}
              />
            ))}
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
