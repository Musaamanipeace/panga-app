/**
 * Multi-provider AI layer.
 * - Paid / first-party: Gemini, OpenAI, Anthropic (Claude), xAI (Grok)
 * - Aggregator for free + many paid: OpenRouter (recommended for free models)
 * - Free models are ALWAYS fetched live from the provider — never hard-coded.
 */

export type AIProviderId =
  | "gemini"
  | "openai"
  | "anthropic"
  | "xai"
  | "openrouter"
  | "groq";

export interface AIModelInfo {
  id: string;
  name: string;
  contextLength?: number;
  isFree?: boolean;
  provider: AIProviderId;
}

export interface AIProviderConfig {
  id: AIProviderId;
  label: string;
  /** Base URL for chat completions (OpenAI-compatible where possible) */
  baseUrl: string;
  /** Endpoint or method to list models dynamically (for free/paid discovery) */
  listModelsUrl?: string;
  /** Whether this provider exposes free models that must be fetched live */
  supportsFreeModels: boolean;
  /** Header / auth style */
  authHeader: (apiKey: string) => Record<string, string>;
  /** Whether the provider uses OpenAI-compatible chat/completions */
  openaiCompatible: boolean;
}

export const AI_PROVIDERS: Record<AIProviderId, AIProviderConfig> = {
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    listModelsUrl: "https://generativelanguage.googleapis.com/v1beta/models",
    supportsFreeModels: true, // free tier models appear in the list
    authHeader: (_key) => ({}), // key is query param for Gemini
    openaiCompatible: false,
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    listModelsUrl: "https://api.openai.com/v1/models",
    supportsFreeModels: false,
    authHeader: (key) => ({ Authorization: `Bearer ${key}` }),
    openaiCompatible: true,
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic Claude",
    baseUrl: "https://api.anthropic.com/v1",
    // Anthropic does not have a public free model list endpoint; models are known
    supportsFreeModels: false,
    authHeader: (key) => ({
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
    }),
    openaiCompatible: false,
  },
  xai: {
    id: "xai",
    label: "xAI Grok",
    baseUrl: "https://api.x.ai/v1",
    listModelsUrl: "https://api.x.ai/v1/models",
    supportsFreeModels: false,
    authHeader: (key) => ({ Authorization: `Bearer ${key}` }),
    openaiCompatible: true,
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter (many free + paid)",
    baseUrl: "https://openrouter.ai/api/v1",
    listModelsUrl: "https://openrouter.ai/api/v1/models",
    supportsFreeModels: true,
    authHeader: (key) => ({ Authorization: `Bearer ${key}` }),
    openaiCompatible: true,
  },
  groq: {
    id: "groq",
    label: "Groq (fast free tier)",
    baseUrl: "https://api.groq.com/openai/v1",
    listModelsUrl: "https://api.groq.com/openai/v1/models",
    supportsFreeModels: true,
    authHeader: (key) => ({ Authorization: `Bearer ${key}` }),
    openaiCompatible: true,
  },
};

let proxyAvailabilityPromise: Promise<boolean> | null = null;

export function shouldUseServerProxy(): boolean {
  if (typeof window === "undefined") return false;
  if (
    typeof import.meta !== "undefined" &&
    (import.meta as { env?: { MODE?: string } }).env?.MODE === "test"
  ) {
    return false;
  }
  if (typeof process !== "undefined" && process.env?.VITEST) return false;
  return window.location.protocol === "http:" || window.location.protocol === "https:";
}

export async function isServerProxyAvailable(): Promise<boolean> {
  if (!shouldUseServerProxy()) return false;
  if (!proxyAvailabilityPromise) {
    proxyAvailabilityPromise = fetch("/api/voice/config", {
      headers: { Accept: "application/json" },
    })
      .then((res) => res.ok && (res.headers.get("content-type") || "").includes("application/json"))
      .catch(() => false);
  }
  return proxyAvailabilityPromise;
}

/** Fetch live model list from a provider. Never hard-code free model names. */
export async function fetchAvailableModels(
  providerId: AIProviderId,
  apiKey: string
): Promise<AIModelInfo[]> {
  if (await isServerProxyAvailable()) {
    try {
      const proxyRes = await fetch("/api/ai/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: providerId, apiKey }),
      });
      if (proxyRes.ok) {
        const data = (await proxyRes.json()) as { models?: AIModelInfo[] };
        if (Array.isArray(data.models)) return data.models;
      } else if (proxyRes.status !== 404 && proxyRes.status !== 405) {
        return [];
      }
    } catch {
      // Fall through to direct fetch when backend proxy is unavailable
    }
  }

  const cfg = AI_PROVIDERS[providerId];
  if (!cfg.listModelsUrl) {
    // Anthropic: return a small known set of current paid models only as fallback
    if (providerId === "anthropic") {
      return [
        { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", provider: "anthropic" },
        { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", provider: "anthropic" },
        { id: "claude-opus-4-5", name: "Claude Opus 4.5", provider: "anthropic" },
      ];
    }
    return [];
  }

  try {
    let url = cfg.listModelsUrl;
    const headers: Record<string, string> = {
      ...cfg.authHeader(apiKey),
    };

    if (providerId === "gemini") {
      url = `${cfg.listModelsUrl}?key=${encodeURIComponent(apiKey)}`;
    }

    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl && typeof setTimeout === "function" ? setTimeout(() => ctrl.abort(), 10_000) : null;
    let res: Response;
    try {
      res = await fetch(url, {
        headers,
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
    if (!res.ok) {
      throw new Error(`Failed to list models: ${res.status} ${await res.text()}`);
    }
    const data = await res.json();

    if (providerId === "gemini") {
      const models = (data.models || []) as Array<{ name: string; displayName?: string; supportedGenerationMethods?: string[] }>;
      return models
        .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m) => ({
          id: m.name.replace(/^models\//, ""),
          name: m.displayName || m.name,
          provider: "gemini" as const,
          isFree: true, // Gemini free tier is the common path for client keys
        }));
    }

    // OpenAI-compatible shape (OpenAI, xAI, Groq, OpenRouter)
    const list = (data.data || data) as Array<{
      id: string;
      name?: string;
      context_length?: number;
      pricing?: { prompt?: string; completion?: string };
    }>;

    return list.map((m) => {
      const isFree =
        providerId === "openrouter"
          ? m.id === "openrouter/free" ||
            m.id.endsWith(":free") ||
            (m.pricing?.prompt === "0" && m.pricing?.completion === "0")
          : providerId === "groq";
      return {
        id: m.id,
        name: m.name || m.id,
        contextLength: m.context_length,
        isFree,
        provider: providerId,
      };
    });
  } catch (err) {
    console.warn(`[ai] fetchAvailableModels(${providerId}) failed`, err);
    return [];
  }
}

/** Filter to free models only (for OpenRouter / Groq / Gemini free tier). */
export function filterFreeModels(models: AIModelInfo[]): AIModelInfo[] {
  return models.filter((m) => m.isFree === true || m.id.includes(":free") || m.id === "openrouter/free");
}

const DEFAULT_CHAT_MODELS: Record<AIProviderId, string> = {
  openrouter: "openrouter/free",
  gemini: "gemini-3.1-flash-lite",
  groq: "llama-3.1-8b-instant",
  openai: "gpt-4o-mini",
  anthropic: "claude-haiku-4-5",
  xai: "grok-3-mini",
};

const GEMINI_FAST_PRESETS = ["gemini-3.1-flash-lite", "gemini-4-hydrogen"];

const RESOLVED_MODEL_LS_PREFIX = "panga.ai.resolved_model.";
const RESOLVED_MODEL_TTL_MS = 12 * 60 * 60 * 1000;

const resolvedModelCache = new Map<string, string>();
const failedAutoModels = new Map<string, Set<string>>();

function hashCacheKey(raw: string): string {
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function getPersistedResolvedModel(cacheKey: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(`${RESOLVED_MODEL_LS_PREFIX}${hashCacheKey(cacheKey)}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { model?: string; ts?: number };
    if (!parsed.model || typeof parsed.ts !== "number") return null;
    if (Date.now() - parsed.ts > RESOLVED_MODEL_TTL_MS) return null;
    return parsed.model;
  } catch {
    return null;
  }
}

function setPersistedResolvedModel(cacheKey: string, model: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(
      `${RESOLVED_MODEL_LS_PREFIX}${hashCacheKey(cacheKey)}`,
      JSON.stringify({ model, ts: Date.now() })
    );
  } catch {
    /* ignore storage quota errors */
  }
}

function clearPersistedResolvedModel(cacheKey?: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (cacheKey) {
      localStorage.removeItem(`${RESOLVED_MODEL_LS_PREFIX}${hashCacheKey(cacheKey)}`);
      return;
    }
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(RESOLVED_MODEL_LS_PREFIX)) {
        localStorage.removeItem(k);
      }
    }
  } catch {
    /* ignore storage errors */
  }
}

const NON_CHAT_MODEL_RE =
  /embed|whisper|audio|tts|image|vision|toolcall|tool-call|function-call|guard|safeguard|moderation|rerank|scaledown/i;
const SLOW_REASONING_MODEL_RE = /thinking|reason|r1|qwq|deepthink|405b|235b|671b/i;
const FAST_CHAT_MODEL_RE = /flash|lite|mini|instant|nano|fast|8b|7b|4b|3b|9b|small/i;
const PREFERRED_OPENROUTER_CHAT_RE =
  /^(openrouter\/free|google\/gemini|meta-llama\/|qwen\/|mistralai\/|deepseek\/|google\/gemma|openai\/gpt-oss)/i;

function scoreOpenRouterCandidate(m: AIModelInfo): number {
  let score = 0;
  if (PREFERRED_OPENROUTER_CHAT_RE.test(m.id)) score += 10;
  if (FAST_CHAT_MODEL_RE.test(m.id) || FAST_CHAT_MODEL_RE.test(m.name)) score += 20;
  if (SLOW_REASONING_MODEL_RE.test(m.id) || SLOW_REASONING_MODEL_RE.test(m.name)) score -= 20;
  return score;
}

function pickOpenRouterChatModel(
  models: AIModelInfo[],
  failed: Set<string>
): string | null {
  const candidates = filterFreeModels(models).filter(
    (m) =>
      !failed.has(m.id) &&
      !NON_CHAT_MODEL_RE.test(m.id) &&
      !NON_CHAT_MODEL_RE.test(m.name)
  );
  if (candidates.length === 0) return null;
  const autoRouter = candidates.find((m) => m.id === "openrouter/free");
  if (autoRouter) return autoRouter.id;
  let best = candidates[0];
  let bestScore = scoreOpenRouterCandidate(best);
  for (let i = 1; i < candidates.length; i++) {
    const score = scoreOpenRouterCandidate(candidates[i]);
    if (score > bestScore) {
      best = candidates[i];
      bestScore = score;
    }
  }
  return best.id;
}

export function markAutoModelFailed(
  providerId: AIProviderId,
  apiKey: string,
  modelId: string
): void {
  const cacheKey = `${providerId}:${apiKey}`;
  if (resolvedModelCache.get(cacheKey) === modelId) {
    resolvedModelCache.delete(cacheKey);
  }
  if (getPersistedResolvedModel(cacheKey) === modelId) {
    clearPersistedResolvedModel(cacheKey);
  }
  let set = failedAutoModels.get(cacheKey);
  if (!set) {
    set = new Set<string>();
    failedAutoModels.set(cacheKey, set);
  }
  set.add(modelId);
}

/**
 * Pick a low-latency chat model automatically when the user only provides an API key.
 * Uses persisted fast defaults immediately to avoid catalog preflight delays, with live fallback on retry.
 */
export async function resolveDefaultModel(
  providerId: AIProviderId,
  apiKey: string
): Promise<string> {
  const cacheKey = `${providerId}:${apiKey}`;
  const failed = failedAutoModels.get(cacheKey) ?? new Set<string>();
  const cached = resolvedModelCache.get(cacheKey) ?? getPersistedResolvedModel(cacheKey);
  if (cached && !failed.has(cached)) {
    resolvedModelCache.set(cacheKey, cached);
    return cached;
  }

  let chosen = DEFAULT_CHAT_MODELS[providerId];

  if (providerId === "openrouter") {
    const models = await fetchAvailableModels(providerId, apiKey);
    const picked = pickOpenRouterChatModel(models, failed);
    if (picked) chosen = picked;
  } else if (providerId === "gemini") {
    const preset = GEMINI_FAST_PRESETS.find((id) => !failed.has(id));
    if (preset) {
      chosen = preset;
    } else {
      const models = await fetchAvailableModels(providerId, apiKey);
      const available = models.filter((m) => !failed.has(m.id));
      const flashCandidate =
        available.find((m) => /^gemini-.*flash-lite/i.test(m.id) && !/tts|image/i.test(m.id)) ??
        available.find((m) => /^gemini-.*(flash|hydrogen)/i.test(m.id) && !/tts|image/i.test(m.id)) ??
        available.find((m) => /^gemini-/i.test(m.id) && !/embed|tts|image/i.test(m.id)) ??
        available[0];
      if (flashCandidate) chosen = flashCandidate.id;
    }
  } else if (providerId === "groq") {
    const models = await fetchAvailableModels(providerId, apiKey);
    const chatModels = models.filter((m) => !failed.has(m.id) && !/whisper|tts|guard/i.test(m.id));
    const preferred =
      chatModels.find((m) => /8b-instant/i.test(m.id)) ??
      chatModels.find((m) => /llama/i.test(m.id)) ??
      chatModels[0];
    if (preferred) chosen = preferred.id;
  }

  resolvedModelCache.set(cacheKey, chosen);
  setPersistedResolvedModel(cacheKey, chosen);
  return chosen;
}

export function clearResolvedModelCache(options?: { keepPersisted?: boolean }): void {
  resolvedModelCache.clear();
  failedAutoModels.clear();
  if (!options?.keepPersisted) {
    clearPersistedResolvedModel();
  }
}
