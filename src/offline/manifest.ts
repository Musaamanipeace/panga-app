// src/offline/manifest.ts
// Typed accessors over the generated src/offline/manifest.json.
// Single source of truth for pack revisions, exact file lists, and sizes.

import rawManifest from "./manifest.json";

export type OfflinePackCapability = "assistant" | "voice";

export type OfflinePackId =
  | "assistant-lfm"
  | "assistant-qwen"
  | "assistant-smollm"
  | "voice-en"
  | "voice-en-sw"
  | "voice-en-sw-large";

export interface ManifestFileEntry {
  path: string;
  size: number;
}

export interface ManifestPack {
  id: OfflinePackId;
  capability: OfflinePackCapability;
  label: string;
  description: string;
  languages: string;
  repo: string;
  revision: string;
  dtype: "q4" | "q4f16" | "q8";
  recommended: boolean;
  requiresShaderF16: boolean;
  licence: string;
  licenceUrl: string;
  totalBytes: number;
  files: ManifestFileEntry[];
}

export interface OrtRuntimeMeta {
  version: string;
  files: ManifestFileEntry[];
}

export interface OfflineManifest {
  schemaVersion: number;
  generatedAt: string;
  ortRuntime: OrtRuntimeMeta;
  packs: ManifestPack[];
}

export const OFFLINE_MANIFEST = rawManifest as OfflineManifest;

export function getAllManifestPacks(): ReadonlyArray<ManifestPack> {
  return OFFLINE_MANIFEST.packs;
}

export function getAssistantPacks(): ReadonlyArray<ManifestPack> {
  return OFFLINE_MANIFEST.packs.filter((p) => p.capability === "assistant");
}

export function getVoicePacks(): ReadonlyArray<ManifestPack> {
  return OFFLINE_MANIFEST.packs.filter((p) => p.capability === "voice");
}

export function getManifestPack(packId: string): ManifestPack | null {
  return OFFLINE_MANIFEST.packs.find((p) => p.id === packId) ?? null;
}

export function getManifestPackByRepo(repo: string, dtype?: string): ManifestPack | null {
  const lower = repo.toLowerCase();
  return (
    OFFLINE_MANIFEST.packs.find(
      (p) => p.repo.toLowerCase() === lower && (!dtype || p.dtype === dtype),
    ) ?? null
  );
}

export function getModelHostBase(): string {
  const host = (import.meta.env?.VITE_MODEL_HOST as string | undefined)?.trim();
  if (host) return host.replace(/\/+$/, "");
  return "https://huggingface.co";
}

export function getPackFileUrl(pack: Pick<ManifestPack, "repo" | "revision">, filePath: string): string {
  const base = getModelHostBase();
  return `${base}/${pack.repo}/resolve/${pack.revision}/${filePath}`;
}

export function getCanonicalPackFileUrl(
  pack: Pick<ManifestPack, "repo" | "revision">,
  filePath: string,
): string {
  return `https://huggingface.co/${pack.repo}/resolve/${pack.revision}/${filePath}`;
}

export function getOrtRuntimeInfo(): OrtRuntimeMeta {
  return OFFLINE_MANIFEST.ortRuntime;
}

/**
 * Picks the two /ort/ runtime files (one .mjs, one .wasm) this browser uses.
 * Constrained mobile/low-RAM devices and browsers without WebGPU use the plain
 * CPU WASM build (14 MB, includes CPU GatherBlockQuantized kernels that the
 * asyncify WebGPU build strips out; see ERR-WORKER-004).
 */
export function getPreferredOrtFiles(): ManifestFileEntry[] {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const isSafari = /^((?!chrome|android).)*safari/i.test(ua);
  const safariMajor = isSafari
    ? Number(ua.match(/Version\/(\d+)/i)?.[1] ?? "26")
    : 26;
  const hasWebGpu = typeof navigator !== "undefined" && "gpu" in navigator;
  const mem =
    typeof navigator !== "undefined"
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined;
  const isConstrained =
    /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
    (typeof mem === "number" && mem <= 4);
  const usePlain =
    isConstrained || !hasWebGpu || (isSafari && safariMajor < 26 && !hasWebGpu);
  const prefix = usePlain
    ? "/ort/ort-wasm-simd-threaded."
    : "/ort/ort-wasm-simd-threaded.asyncify.";
  return OFFLINE_MANIFEST.ortRuntime.files.filter(
    (f) => f.path === `${prefix}mjs` || f.path === `${prefix}wasm`,
  );
}

export function formatPackSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 100) return `${Math.round(mb)} MB`;
  if (mb >= 10) return `${Math.round(mb)} MB`;
  return `${mb.toFixed(1)} MB`;
}

export function getPackIdForLocalModelId(modelId: string): OfflinePackId | null {
  if (modelId === "assistant-lfm" || modelId === "lfm2.5-350m-q4") return "assistant-lfm";
  if (modelId === "assistant-qwen" || modelId === "qwen3-0.6b-q4f16") return "assistant-qwen";
  if (modelId === "assistant-smollm" || modelId === "smollm2-360m-q4") return "assistant-smollm";
  return null;
}

export function getPackIdForVoiceModelKey(key: string): OfflinePackId | null {
  if (key === "tiny.en" || key === "voice-en") return "voice-en";
  if (key === "base" || key === "voice-en-sw") return "voice-en-sw";
  if (key === "small" || key === "voice-en-sw-large") return "voice-en-sw-large";
  return null;
}

export function getVoiceModelKeyForPackId(packId: string): "tiny.en" | "base" | "small" | null {
  if (packId === "voice-en") return "tiny.en";
  if (packId === "voice-en-sw") return "base";
  if (packId === "voice-en-sw-large") return "small";
  return null;
}

export function getLocalModelIdForPackId(packId: string): string | null {
  if (packId === "assistant-lfm") return "lfm2.5-350m-q4";
  if (packId === "assistant-qwen") return "qwen3-0.6b-q4f16";
  if (packId === "assistant-smollm") return "smollm2-360m-q4";
  return null;
}
