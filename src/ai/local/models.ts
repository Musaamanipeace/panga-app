// src/ai/local/models.ts
// Curated starting catalog and device-local preferences for offline Local AI models.
// Model prefs are intentionally device-local (localStorage only, never synced).

import { formatPackSize, getManifestPack } from "../../offline/manifest";

export type LocalModelDtype = "q4" | "q4f16" | "q8";

export interface LocalModelSpec {
  id: string;
  repo: string;
  dtype: LocalModelDtype;
  label: string;
  licence: string;
  licenceNote?: string;
  sizeBytes: number;
  sizeLabel: string;
  notes?: string;
  experimental?: boolean;
  revision?: string;
  packId?: string;
}

export interface DownloadedModelMeta {
  repo: string;
  dtype: LocalModelDtype;
  urls: string[];
  bytes: number;
  downloadedAt: number;
}

export interface LocalModelPrefs {
  activeModelId: string | null;
  customModels: LocalModelSpec[];
  downloadedManifest: Record<string, DownloadedModelMeta>;
  localModeEnabled?: boolean;
}

const PREFS_STORAGE_KEY = "panga-local-ai-models-v1";
const HF_REPO_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

function manifestBackedModel(
  id: string,
  packId: "assistant-lfm" | "assistant-qwen" | "assistant-smollm",
  label: string,
  licenceNote: string | undefined,
  notes: string,
): LocalModelSpec {
  const pack = getManifestPack(packId)!;
  return {
    id,
    packId: pack.id,
    repo: pack.repo,
    revision: pack.revision,
    dtype: pack.dtype,
    label,
    licence: pack.licence,
    ...(licenceNote ? { licenceNote } : {}),
    sizeBytes: pack.totalBytes,
    sizeLabel: formatPackSize(pack.totalBytes),
    notes,
  };
}

export const LOCAL_MODELS: ReadonlyArray<LocalModelSpec> = [
  manifestBackedModel(
    "lfm2.5-350m-q4",
    "assistant-lfm",
    "LFM2.5 350M",
    "Free below $10M USD annual revenue.",
    "Fast, compact offline assistant. Good fit for phones and lower-RAM devices.",
  ),
  manifestBackedModel(
    "qwen3-0.6b-q4f16",
    "assistant-qwen",
    "Qwen3 0.6B",
    undefined,
    "Larger offline assistant for devices with 16-bit graphics acceleration.",
  ),
  manifestBackedModel(
    "smollm2-360m-q4",
    "assistant-smollm",
    "SmolLM2 360M Instruct",
    undefined,
    "Alternative compact offline assistant.",
  ),
];

function emptyPrefs(): LocalModelPrefs {
  return {
    activeModelId: null,
    customModels: [],
    downloadedManifest: {},
    localModeEnabled: false,
  };
}

export function validateCustomHfRepo(
  raw: string
): { ok: true; repo: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter a Hugging Face repo ID like owner/model-name." };
  }
  if (trimmed.includes("://") || trimmed.includes("?") || trimmed.includes("#")) {
    return { ok: false, error: "Paste only owner/repo, not a full URL or query string." };
  }
  if (/\s/.test(trimmed)) {
    return { ok: false, error: "Repo IDs cannot contain spaces." };
  }
  if (trimmed.includes("..")) {
    return { ok: false, error: "Repo IDs cannot contain '..'." };
  }
  if (!HF_REPO_RE.test(trimmed)) {
    return { ok: false, error: "Use the format owner/repo (letters, numbers, '.', '_', '-')." };
  }
  return { ok: true, repo: trimmed };
}

export function makeCustomModelId(repo: string, dtype: LocalModelDtype): string {
  return `custom:${repo.toLowerCase()}:${dtype}`;
}

export function createCustomLocalModel(repo: string, dtype: LocalModelDtype = "q4"): LocalModelSpec {
  const shortName = repo.split("/")[1] ?? repo;
  return {
    id: makeCustomModelId(repo, dtype),
    repo,
    dtype,
    label: shortName,
    licence: "Check repo card",
    sizeBytes: 0,
    sizeLabel: "Size shown when downloading",
    notes: "Added by you. Compatibility with this device is not guaranteed.",
    experimental: true,
  };
}

function isValidDtype(value: unknown): value is LocalModelDtype {
  return value === "q4" || value === "q4f16" || value === "q8";
}

function sanitizeManifest(raw: unknown): Record<string, DownloadedModelMeta> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, DownloadedModelMeta> = {};
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Partial<DownloadedModelMeta>;
    if (
      typeof obj.repo === "string" &&
      isValidDtype(obj.dtype) &&
      Array.isArray(obj.urls) &&
      obj.urls.every((u) => typeof u === "string") &&
      typeof obj.bytes === "number" &&
      typeof obj.downloadedAt === "number"
    ) {
      out[id] = {
        repo: obj.repo,
        dtype: obj.dtype,
        urls: obj.urls,
        bytes: obj.bytes,
        downloadedAt: obj.downloadedAt,
      };
    }
  }
  return out;
}

function sanitizeCustomModels(raw: unknown): LocalModelSpec[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: LocalModelSpec[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Partial<LocalModelSpec>;
    if (typeof obj.repo !== "string") continue;
    const validated = validateCustomHfRepo(obj.repo);
    if (!validated.ok) continue;
    const dtype: LocalModelDtype = isValidDtype(obj.dtype) ? obj.dtype : "q4";
    const id = makeCustomModelId(validated.repo, dtype);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      ...createCustomLocalModel(validated.repo, dtype),
      label: typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : validated.repo.split("/")[1] ?? validated.repo,
      experimental: true,
    });
  }
  return out;
}

export function loadLocalModelPrefs(): LocalModelPrefs {
  if (typeof localStorage === "undefined") return emptyPrefs();
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return emptyPrefs();
    const parsed = JSON.parse(raw) as Partial<LocalModelPrefs>;
    return {
      activeModelId: typeof parsed.activeModelId === "string" && parsed.activeModelId.trim() ? parsed.activeModelId : null,
      customModels: sanitizeCustomModels(parsed.customModels),
      downloadedManifest: sanitizeManifest(parsed.downloadedManifest),
      localModeEnabled: parsed.localModeEnabled === true,
    };
  } catch {
    return emptyPrefs();
  }
}

export function saveLocalModelPrefs(prefs: LocalModelPrefs): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors when saving tiny metadata prefs.
  }
}

export function getAllLocalModels(prefs: LocalModelPrefs = loadLocalModelPrefs()): LocalModelSpec[] {
  return [...LOCAL_MODELS, ...prefs.customModels];
}

export function getActiveLocalModelId(): string | null {
  return loadLocalModelPrefs().activeModelId;
}

export function setActiveLocalModelId(modelId: string | null): LocalModelPrefs {
  const prefs = loadLocalModelPrefs();
  const next: LocalModelPrefs = { ...prefs, activeModelId: modelId };
  saveLocalModelPrefs(next);
  return next;
}

export function getActiveLocalModel(prefs: LocalModelPrefs = loadLocalModelPrefs()): LocalModelSpec | null {
  if (!prefs.activeModelId) return null;
  return getAllLocalModels(prefs).find((m) => m.id === prefs.activeModelId) ?? null;
}

export function isLocalAiModeEnabled(): boolean {
  return loadLocalModelPrefs().localModeEnabled === true;
}

export function setLocalAiModeEnabled(enabled: boolean): LocalModelPrefs {
  const prefs = loadLocalModelPrefs();
  const next: LocalModelPrefs = { ...prefs, localModeEnabled: enabled };
  saveLocalModelPrefs(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-settings-updated"));
    window.dispatchEvent(new Event("panga-local-ai-mode-updated"));
  }
  return next;
}

export function addCustomLocalModel(
  rawRepo: string,
  dtype: LocalModelDtype = "q4"
): { ok: true; model: LocalModelSpec; prefs: LocalModelPrefs } | { ok: false; error: string } {
  const validated = validateCustomHfRepo(rawRepo);
  if (!validated.ok) return validated;

  const prefs = loadLocalModelPrefs();
  const all = getAllLocalModels(prefs);
  const existing = all.find(
    (m) => m.repo.toLowerCase() === validated.repo.toLowerCase() && m.dtype === dtype
  );
  if (existing) {
    return { ok: false, error: "That model and format are already in the list." };
  }

  const model = createCustomLocalModel(validated.repo, dtype);
  const next: LocalModelPrefs = {
    ...prefs,
    customModels: [...prefs.customModels, model],
  };
  saveLocalModelPrefs(next);
  return { ok: true, model, prefs: next };
}

export function removeCustomLocalModel(modelId: string): LocalModelPrefs {
  const prefs = loadLocalModelPrefs();
  const removed = prefs.customModels.find((m) => m.id === modelId);
  const removedUrls = new Set(prefs.downloadedManifest[modelId]?.urls ?? []);
  const nextManifest = { ...prefs.downloadedManifest };
  delete nextManifest[modelId];
  const next: LocalModelPrefs = {
    activeModelId: prefs.activeModelId === modelId ? null : prefs.activeModelId,
    customModels: prefs.customModels.filter((m) => m.id !== modelId),
    downloadedManifest: nextManifest,
    localModeEnabled: prefs.localModeEnabled,
  };
  saveLocalModelPrefs(next);

  // Best-effort cleanup of cached files belonging to the removed custom model.
  if (typeof caches !== "undefined" && typeof caches.open === "function" && (removedUrls.size > 0 || removed)) {
    const repoLower = removed?.repo.toLowerCase() ?? "";
    void caches
      .open("transformers-cache")
      .then(async (cache) => {
        const keys = await cache.keys();
        await Promise.all(
          keys
            .filter(
              (req) =>
                removedUrls.has(req.url) ||
                (repoLower && req.url.toLowerCase().includes(`/${repoLower}/resolve/`)),
            )
            .map((req) => cache.delete(req)),
        );
      })
      .catch(() => {});
  }
  return next;
}

export function recordDownloadedModel(modelId: string, meta: DownloadedModelMeta): LocalModelPrefs {
  const prefs = loadLocalModelPrefs();
  const next: LocalModelPrefs = {
    ...prefs,
    downloadedManifest: {
      ...prefs.downloadedManifest,
      [modelId]: meta,
    },
  };
  saveLocalModelPrefs(next);
  return next;
}

export function clearDownloadedModelMeta(modelId: string): LocalModelPrefs {
  const prefs = loadLocalModelPrefs();
  const nextManifest = { ...prefs.downloadedManifest };
  delete nextManifest[modelId];
  const next: LocalModelPrefs = {
    ...prefs,
    activeModelId: prefs.activeModelId === modelId ? null : prefs.activeModelId,
    downloadedManifest: nextManifest,
  };
  saveLocalModelPrefs(next);
  return next;
}
