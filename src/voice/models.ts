import { getManifestPack } from "../offline/manifest";

const voiceEn = getManifestPack("voice-en")!;
const voiceBase = getManifestPack("voice-en-sw")!;
const voiceSmall = getManifestPack("voice-en-sw-large")!;
const toMb = (bytes: number) => Math.round(bytes / (1024 * 1024));

export const WHISPER_MODELS = {
  "tiny.en": {
    packId: voiceEn.id,
    repo: voiceEn.repo,
    revision: voiceEn.revision,
    label: "English (fast)",
    approxMb: toMb(voiceEn.totalBytes),
    sizeBytes: voiceEn.totalBytes,
    multilingual: false,
    note: "Speak instead of typing. Works without internet.",
  },
  base: {
    packId: voiceBase.id,
    repo: voiceBase.repo,
    revision: voiceBase.revision,
    label: "English + Kiswahili",
    approxMb: toMb(voiceBase.totalBytes),
    sizeBytes: voiceBase.totalBytes,
    multilingual: true,
    note: "Balanced speed and accuracy; adds Kiswahili.",
  },
  small: {
    packId: voiceSmall.id,
    repo: voiceSmall.repo,
    revision: voiceSmall.revision,
    label: "English + Kiswahili (higher accuracy)",
    approxMb: toMb(voiceSmall.totalBytes),
    sizeBytes: voiceSmall.totalBytes,
    multilingual: true,
    note: "Most accurate offline dictation. Larger download.",
  },
} as const;

export type WhisperModelKey = keyof typeof WHISPER_MODELS;

export type WhisperQuality = "fast" | "balanced" | "accurate";

/** Explicit speed selector. Fast is the default so the first word arrives sooner. */
export const WHISPER_QUALITY_OPTIONS: { id: WhisperQuality; label: string; model: WhisperModelKey; hint: string }[] = [
  { id: "fast", label: "Fast", model: "tiny.en", hint: "Smallest model, quickest response (English only)" },
  { id: "balanced", label: "Balanced", model: "base", hint: "Multilingual with reasonable speed" },
  { id: "accurate", label: "Accurate", model: "small", hint: "Best accuracy, slower on older phones" },
];

export function modelForQuality(q: WhisperQuality): WhisperModelKey {
  return WHISPER_QUALITY_OPTIONS.find((o) => o.id === q)?.model ?? "tiny.en";
}

export function qualityForModel(model: WhisperModelKey): WhisperQuality {
  return WHISPER_QUALITY_OPTIONS.find((o) => o.model === model)?.id ?? "fast";
}

export const LANGUAGES = [
  { code: "en", label: "English", whisper: "english", browser: "en-US" },
  { code: "sw", label: "Swahili", whisper: "swahili", browser: "sw-KE" },
] as const;

export function languageLabel(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.label ?? code;
}
