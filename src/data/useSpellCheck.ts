import { useCallback, useEffect, useState } from "react";
import {
  getSpellCheckEnabled,
  setSpellCheckEnabled,
  toggleSpellCheckEnabled,
} from "./accountSettings";

export {
  addOfflineSpellWord,
  correctTextOffline,
  correctWordAtCaretOffline,
  findOfflineMisspellings,
  isKnownWordOffline,
  primeOfflineSpellVocabulary,
  suggestOfflineCorrections,
  type OfflineSpellingIssue,
} from "./spellCorrector";

export function spellCheckInputProps(enabled: boolean): {
  spellCheck: boolean;
  autoCorrect: "on" | "off";
} {
  return {
    spellCheck: enabled,
    autoCorrect: enabled ? "on" : "off",
  };
}

export function useSpellCheckEnabled() {
  const [enabled, setEnabledState] = useState<boolean>(() => getSpellCheckEnabled());

  useEffect(() => {
    const sync = () => setEnabledState(getSpellCheckEnabled());
    window.addEventListener("panga-settings-updated", sync);
    window.addEventListener("panga-session-changed", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("panga-settings-updated", sync);
      window.removeEventListener("panga-session-changed", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const setEnabled = useCallback((next: boolean) => {
    setSpellCheckEnabled(next);
    setEnabledState(next);
  }, []);

  const toggle = useCallback(() => {
    const next = toggleSpellCheckEnabled();
    setEnabledState(next);
    return next;
  }, []);

  return { enabled, setEnabled, toggle };
}
