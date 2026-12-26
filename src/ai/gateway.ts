/**
 * Unified AI Gateway:
 * - Task profiles (maxOutputTokens, timeout, priority, cache policy)
 * - Concurrency = 1 priority queue ("user" before "background")
 * - In-flight request deduplication
 * - Rate-limit handling (429 minute countdown vs daily cooldown, 413/400 trim, 5xx jitter, 404 model_not_found, 401/403 stop, timeout no-retry)
 * - Explicit crossProviderFallbackEnabled gate
 * - Persistent localStorage token usage & cooldown tracking
 */
import {
  AI_PROVIDER_IDS,
  findConfiguredAIProvider,
  getAIApiKey,
  getAIModel,
  getAIProvider,
  type AIProviderId,
} from "../data/settings";
import { getCrossProviderFallbackEnabled } from "../data/accountSettings";
import {
  AI_PROVIDERS,
  clearModelCacheForProvider,
  isModelNotFoundError,
  isServerProxyAvailable,
  markAutoModelFailed,
  ModelNotFoundError,
  resolveDefaultModel,
} from "./providers";
import { runLocalChatCompletion } from "./local/llmClient";
import { isLocalAiModeEnabled } from "./local/models";

export type ChatProviderId = AIProviderId | "local";

export type AITaskType =
  | "assistant"
  | "proofread"
  | "define"
  | "greengo"
  | "sus"
  | "insights"
  | "track_record";

export type AIPriority = "user" | "background";

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface ChatResult {
  text: string;
  provider: ChatProviderId;
  model: string;
}

export interface AIUsageRecord {
  date: string;
  provider: AIProviderId;
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface AICooldownRecord {
  provider: AIProviderId;
  model: string;
  until: number;
  reason: string;
  kind: "minute" | "daily" | "server";
}

export interface ChatCompletionOptions {
  system?: string;
  model?: string;
  signal?: AbortSignal;
  task?: AITaskType;
  priority?: AIPriority;
  background?: boolean;
  inputTokens?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  cacheKey?: string;
  validate?: (text: string) => boolean;
  provider?: ChatProviderId;
  onToken?: (delta: string, fullText: string) => void;
  onCountdown?: (secondsRemaining: number) => void;
  trimContext?: (
    messages: ChatMessage[],
    system?: string
  ) => { messages: ChatMessage[]; system?: string } | null;
}

export class ChatHttpError extends Error {
  status: number;
  headers: Headers | null;
  bodyText: string;

  constructor(
    status: number,
    message: string,
    headers: Headers | null = null,
    bodyText = ""
  ) {
    super(message);
    this.name = "ChatHttpError";
    this.status = status;
    this.headers = headers;
    this.bodyText = bodyText;
  }
}

export class ChatTimeoutError extends Error {
  constructor(label: string, timeoutMs: number) {
    super(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`);
    this.name = "TimeoutError";
  }
}

export class RateLimitCooldownError extends Error {
  provider: AIProviderId;
  model: string;
  until: number;

  constructor(provider: AIProviderId, model: string, until: number, detail?: string) {
    const label = AI_PROVIDERS[provider]?.label ?? provider;
    const resetText = new Date(until).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    super(
      detail ||
        `${label} (${model}) hit a rate limit and is paused until ${resetText}.`
    );
    this.name = "RateLimitCooldownError";
    this.provider = provider;
    this.model = model;
    this.until = until;
  }
}

const USAGE_LS_KEY = "panga.ai.usage.v1";
const COOLDOWNS_LS_KEY = "panga.ai.cooldowns.v1";
const DEFINE_CACHE_LS_KEY = "panga.ai.define_cache.v1";
const MAX_ATTEMPTS = 3;
const MAX_DEFINE_CACHE_ENTRIES = 250;

const sessionTaskCache = new Map<string, ChatResult>();

interface InFlightEntry {
  promise: Promise<ChatResult>;
  controller: AbortController | null;
  waiters: number;
  countdownListeners: Set<(sec: number) => void>;
}

const inFlightRequests = new Map<string, InFlightEntry>();

interface TaskProfile {
  task: AITaskType;
  maxOutputTokens: number;
  timeoutMs: number;
  priority: AIPriority;
  allowRetry: boolean;
  cacheMode: "none" | "memory" | "localStorage";
}

function estimateChars(messages: ChatMessage[], system?: string): number {
  let total = system ? system.length : 0;
  for (const m of messages) {
    total += m.content.length;
  }
  return total;
}

function inferTask(opts?: ChatCompletionOptions): AITaskType {
  if (opts?.task) return opts.task;
  if (opts?.system && opts.system.includes("proofread and edit")) return "proofread";
  return "assistant";
}

export function resolveTaskProfile(
  messages: ChatMessage[],
  opts?: ChatCompletionOptions
): TaskProfile {
  const task = inferTask(opts);
  const isBackground = Boolean(opts?.background);

  let maxOutputTokens = 1200;
  let timeoutMs = 45_000;
  let priority: AIPriority = opts?.priority ?? "user";
  let cacheMode: TaskProfile["cacheMode"] = "none";

  switch (task) {
    case "assistant":
      maxOutputTokens = 1200;
      timeoutMs = 45_000;
      priority = opts?.priority ?? "user";
      cacheMode = "none";
      break;
    case "proofread": {
      const inputTokens =
        opts?.inputTokens ?? Math.ceil(estimateChars(messages, opts?.system) / 4);
      maxOutputTokens = Math.min(4000, Math.max(256, Math.ceil(inputTokens * 1.5)));
      timeoutMs = 45_000;
      priority = opts?.priority ?? "user";
      cacheMode = opts?.cacheKey ? "memory" : "none";
      break;
    }
    case "define":
      maxOutputTokens = 600;
      timeoutMs = 20_000;
      priority = opts?.priority ?? "user";
      cacheMode = "localStorage";
      break;
    case "greengo":
    case "sus":
      maxOutputTokens = 900;
      timeoutMs = 45_000;
      priority = opts?.priority ?? "user";
      cacheMode = opts?.cacheKey ? "memory" : "none";
      break;
    case "insights":
    case "track_record":
      maxOutputTokens = 900;
      timeoutMs = 60_000;
      priority = isBackground ? "background" : opts?.priority ?? "user";
      cacheMode = opts?.cacheKey ? "memory" : "none";
      break;
  }

  return {
    task,
    maxOutputTokens: opts?.maxOutputTokens ?? maxOutputTokens,
    timeoutMs: opts?.timeoutMs ?? timeoutMs,
    priority,
    allowRetry: !isBackground,
    cacheMode,
  };
}

function hashString(raw: string): string {
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function todayDateKey(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function readLsJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLsJson(key: string, value: unknown): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore storage quota errors */
  }
}

export function getTodayAiUsage(nowMs = Date.now()): AIUsageRecord[] {
  const today = todayDateKey(nowMs);
  const all = readLsJson<AIUsageRecord[]>(USAGE_LS_KEY, []);
  if (!Array.isArray(all)) return [];
  return all.filter((r) => r && r.date === today);
}

function recordAiUsage(
  provider: AIProviderId,
  model: string,
  usage: { inputTokens: number; outputTokens: number; totalTokens: number },
  nowMs = Date.now()
): void {
  const today = todayDateKey(nowMs);
  const all = readLsJson<AIUsageRecord[]>(USAGE_LS_KEY, []);
  const list = Array.isArray(all)
    ? all.filter((r) => r && typeof r.date === "string" && r.date === today)
    : [];
  const existing = list.find((r) => r.provider === provider && r.model === model);
  if (existing) {
    existing.requests += 1;
    existing.inputTokens += usage.inputTokens;
    existing.outputTokens += usage.outputTokens;
    existing.totalTokens += usage.totalTokens;
  } else {
    list.push({
      date: today,
      provider,
      model,
      requests: 1,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
    });
  }
  writeLsJson(USAGE_LS_KEY, list);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-ai-stats-updated"));
  }
}

export function getActiveAiCooldowns(nowMs = Date.now()): AICooldownRecord[] {
  const all = readLsJson<AICooldownRecord[]>(COOLDOWNS_LS_KEY, []);
  if (!Array.isArray(all)) return [];
  const active = all.filter((c) => c && typeof c.until === "number" && c.until > nowMs);
  if (active.length !== all.length) {
    writeLsJson(COOLDOWNS_LS_KEY, active);
  }
  return active;
}

function getCooldownForModel(
  provider: AIProviderId,
  model: string,
  nowMs = Date.now()
): AICooldownRecord | undefined {
  return getActiveAiCooldowns(nowMs).find(
    (c) => c.provider === provider && c.model === model
  );
}

function setAiCooldown(entry: AICooldownRecord, nowMs = Date.now()): void {
  const active = getActiveAiCooldowns(nowMs).filter(
    (c) => !(c.provider === entry.provider && c.model === entry.model)
  );
  active.push(entry);
  writeLsJson(COOLDOWNS_LS_KEY, active);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-ai-stats-updated"));
  }
}

function getDefineCacheEntry(cacheKey: string): ChatResult | null {
  const cache = readLsJson<Record<string, { res: ChatResult; ts: number }>>(
    DEFINE_CACHE_LS_KEY,
    {}
  );
  const hit = cache[cacheKey];
  return hit?.res ?? null;
}

function setDefineCacheEntry(cacheKey: string, res: ChatResult): void {
  const cache = readLsJson<Record<string, { res: ChatResult; ts: number }>>(
    DEFINE_CACHE_LS_KEY,
    {}
  );
  cache[cacheKey] = { res, ts: Date.now() };
  const keys = Object.keys(cache);
  if (keys.length > MAX_DEFINE_CACHE_ENTRIES) {
    keys
      .sort((a, b) => (cache[a]?.ts ?? 0) - (cache[b]?.ts ?? 0))
      .slice(0, keys.length - MAX_DEFINE_CACHE_ENTRIES)
      .forEach((k) => delete cache[k]);
  }
  writeLsJson(DEFINE_CACHE_LS_KEY, cache);
}

function deleteDefineCacheEntry(cacheKey: string): void {
  const cache = readLsJson<Record<string, { res: ChatResult; ts: number }>>(
    DEFINE_CACHE_LS_KEY,
    {}
  );
  if (cacheKey in cache) {
    delete cache[cacheKey];
    writeLsJson(DEFINE_CACHE_LS_KEY, cache);
  }
}

function safeValidate(
  validate: ((text: string) => boolean) | undefined,
  text: string
): boolean {
  if (!validate) return true;
  try {
    return Boolean(validate(text));
  } catch {
    return false;
  }
}

function getCachedTaskResult(profile: TaskProfile, cacheKey?: string): ChatResult | null {
  if (!cacheKey || profile.cacheMode === "none") return null;
  const fullKey = `${profile.task}:${cacheKey}`;
  if (profile.cacheMode === "localStorage") {
    return getDefineCacheEntry(fullKey);
  }
  return sessionTaskCache.get(fullKey) ?? null;
}

function deleteCachedTaskResult(profile: TaskProfile, cacheKey?: string): void {
  if (!cacheKey || profile.cacheMode === "none") return;
  const fullKey = `${profile.task}:${cacheKey}`;
  if (profile.cacheMode === "localStorage") {
    deleteDefineCacheEntry(fullKey);
    return;
  }
  sessionTaskCache.delete(fullKey);
}

function setCachedTaskResult(
  profile: TaskProfile,
  cacheKey: string | undefined,
  res: ChatResult
): void {
  if (!cacheKey || profile.cacheMode === "none" || !res.text.trim()) return;
  const fullKey = `${profile.task}:${cacheKey}`;
  if (profile.cacheMode === "localStorage") {
    setDefineCacheEntry(fullKey, res);
    return;
  }
  sessionTaskCache.set(fullKey, res);
}

// ---------------------------------------------------------------------------
// Serial Priority Queue (concurrency = 1; user before background)
// ---------------------------------------------------------------------------

interface QueueJob {
  priority: AIPriority;
  signal?: AbortSignal;
  run: () => Promise<void>;
  reject: (err: unknown) => void;
}

const userQueue: QueueJob[] = [];
const backgroundQueue: QueueJob[] = [];
let activeJobRunning = false;

function pumpQueue(): void {
  if (activeJobRunning) return;
  const next = userQueue.shift() ?? backgroundQueue.shift();
  if (!next) return;

  if (next.signal?.aborted) {
    next.reject(new DOMException("Stopped", "AbortError"));
    pumpQueue();
    return;
  }

  activeJobRunning = true;
  void next
    .run()
    .catch(() => {})
    .finally(() => {
      activeJobRunning = false;
      pumpQueue();
    });
}

function enqueueJob<T>(
  priority: AIPriority,
  signal: AbortSignal | undefined,
  fn: () => Promise<T>
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Stopped", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      const list = priority === "user" ? userQueue : backgroundQueue;
      const idx = list.indexOf(job);
      if (idx >= 0) {
        list.splice(idx, 1);
        settled = true;
        reject(new DOMException("Stopped", "AbortError"));
      }
    };

    const job: QueueJob = {
      priority,
      signal,
      reject: (err) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
      run: async () => {
        signal?.removeEventListener("abort", onAbort);
        if (signal?.aborted) {
          if (!settled) {
            settled = true;
            reject(new DOMException("Stopped", "AbortError"));
          }
          return;
        }
        try {
          const val = await fn();
          if (!settled) {
            settled = true;
            resolve(val);
          }
        } catch (err) {
          if (!settled) {
            settled = true;
            reject(err);
          }
        }
      },
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    if (priority === "user") userQueue.push(job);
    else backgroundQueue.push(job);
    pumpQueue();
  });
}

// ---------------------------------------------------------------------------
// Abort / timeout / delay / rate-limit helpers
// ---------------------------------------------------------------------------

function createAttemptSignal(
  userSignal?: AbortSignal,
  timeoutMs = 45_000
): { signal: AbortSignal | undefined; didTimeout: () => boolean; cleanup: () => void } {
  if (typeof AbortController === "undefined") {
    return { signal: userSignal, didTimeout: () => false, cleanup: () => {} };
  }
  const ctrl = new AbortController();
  let timedOut = false;
  const onUserAbort = () => ctrl.abort();
  if (userSignal) {
    if (userSignal.aborted) {
      ctrl.abort();
    } else {
      userSignal.addEventListener("abort", onUserAbort, { once: true });
    }
  }
  const timer =
    typeof setTimeout === "function"
      ? setTimeout(() => {
          timedOut = true;
          ctrl.abort();
        }, timeoutMs)
      : null;
  return {
    signal: ctrl.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer !== null) clearTimeout(timer);
      if (userSignal) userSignal.removeEventListener("abort", onUserAbort);
    },
  };
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Stopped", "AbortError"));
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Stopped", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function waitWithCountdown(
  totalSeconds: number,
  signal: AbortSignal | undefined,
  onTick: (secondsRemaining: number) => void
): Promise<void> {
  const secs = Math.max(1, Math.ceil(totalSeconds));
  for (let remaining = secs; remaining >= 1; remaining--) {
    onTick(remaining);
    await sleepAbortable(1000, signal);
  }
}

function parseDurationSeconds(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  let totalSec = 0;
  let matched = false;
  const parts = trimmed.matchAll(/(\d+(?:\.\d+)?)\s*(ms|s|m|h)/gi);
  for (const m of parts) {
    matched = true;
    const val = Number(m[1]);
    const unit = m[2].toLowerCase();
    if (unit === "ms") totalSec += val / 1000;
    else if (unit === "s") totalSec += val;
    else if (unit === "m") totalSec += val * 60;
    else if (unit === "h") totalSec += val * 3600;
  }
  if (matched) return totalSec;
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, (dateMs - Date.now()) / 1000);
  }
  return null;
}

function nextUtcMidnightMs(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 5);
}

function parseRateLimitInfo(err: ChatHttpError, nowMs = Date.now()): {
  isDaily: boolean;
  delaySeconds: number;
  resetAt: number;
} {
  const body = err.bodyText || err.message || "";
  const headers = err.headers;

  const isDailyText =
    /per\s*day|daily|requests\s*per\s*day|tokens\s*per\s*day|\b(rpd|tpd)\b|free-models-per-day|PerDay/i.test(
      body
    );

  let delaySeconds: number | null = null;
  const retryAfter = headers?.get?.("retry-after");
  if (retryAfter) {
    delaySeconds = parseDurationSeconds(retryAfter);
  }
  if (delaySeconds === null) {
    const resetReq =
      headers?.get?.("x-ratelimit-reset-requests") ||
      headers?.get?.("x-ratelimit-reset") ||
      headers?.get?.("x-ratelimit-reset-tokens");
    if (resetReq) {
      delaySeconds = parseDurationSeconds(resetReq);
    }
  }
  if (delaySeconds === null) {
    const jsonDelay = body.match(/"(?:retryDelay|retry_after|retryAfter)"\s*:\s*"?([^",}\s]+)"?/i);
    if (jsonDelay?.[1]) {
      delaySeconds = parseDurationSeconds(jsonDelay[1]);
    }
  }
  if (delaySeconds === null) {
    const textDelay = body.match(/try again in\s+(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds|m|min|minutes|h|hours)/i);
    if (textDelay) {
      const unit = textDelay[2].toLowerCase().startsWith("ms")
        ? "ms"
        : textDelay[2].toLowerCase().startsWith("m")
          ? "m"
          : textDelay[2].toLowerCase().startsWith("h")
            ? "h"
            : "s";
      delaySeconds = parseDurationSeconds(`${textDelay[1]}${unit}`);
    }
  }

  const resolvedDelay = delaySeconds !== null && Number.isFinite(delaySeconds) ? delaySeconds : 5;
  const isDaily = isDailyText || resolvedDelay > 120;
  const resetAt = isDaily
    ? delaySeconds !== null && delaySeconds > 120
      ? nowMs + delaySeconds * 1000
      : nextUtcMidnightMs(nowMs)
    : nowMs + Math.max(resolvedDelay, 30) * 1000;

  return { isDaily, delaySeconds: resolvedDelay, resetAt };
}

function isContextLimitError(err: ChatHttpError): boolean {
  if (err.status === 413) return true;
  if (err.status !== 400) return false;
  const text = `${err.bodyText} ${err.message}`;
  return /context_length_exceeded|maximum context length|too many tokens|token limit|prompt is too long|payload too large|reduce the length|input is too long|max_tokens/i.test(
    text
  );
}

function defaultTrimContext(
  messages: ChatMessage[],
  system?: string
): { messages: ChatMessage[]; system?: string } | null {
  const before = estimateChars(messages, system);
  let nextMessages = [...messages];
  let nextSystem = system;

  if (nextMessages.length > 2) {
    // Keep the first user context or last 2 messages
    nextMessages = nextMessages.slice(-2);
  }
  if (estimateChars(nextMessages, nextSystem) >= before) {
    if (nextSystem && nextSystem.length > 1000) {
      const keep = Math.max(400, Math.floor(nextSystem.length * 0.55));
      nextSystem = `${nextSystem.slice(0, keep)}\n...[trimmed]`;
    } else if (nextMessages.length > 0) {
      const lastIdx = nextMessages.length - 1;
      const content = nextMessages[lastIdx].content;
      if (content.length > 200) {
        const keep = Math.max(100, Math.floor(content.length * 0.55));
        nextMessages[lastIdx] = {
          ...nextMessages[lastIdx],
          content: `${content.slice(0, keep)}...[trimmed]`,
        };
      }
    }
  }

  const after = estimateChars(nextMessages, nextSystem);
  if (after >= before) return null;
  return { messages: nextMessages, system: nextSystem };
}

// ---------------------------------------------------------------------------
// Single raw provider request + usage accounting
// ---------------------------------------------------------------------------

async function sendSingleChatRequest(
  provider: AIProviderId,
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  profile: TaskProfile,
  opts?: { system?: string; signal?: AbortSignal }
): Promise<ChatResult> {
  const cfg = AI_PROVIDERS[provider];
  const system = opts?.system;
  const attempt = createAttemptSignal(opts?.signal, profile.timeoutMs);
  const sigInit = attempt.signal ? { signal: attempt.signal } : {};
  const estInputTokens = Math.ceil(estimateChars(messages, system) / 4);
  const reasoningEffort = /gpt-oss/i.test(model) ? "low" : undefined;

  try {
    if (await isServerProxyAvailable()) {
      const proxyRes = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          apiKey,
          model,
          messages,
          system,
          maxTokens: profile.maxOutputTokens,
          ...(reasoningEffort ? { reasoningEffort } : {}),
        }),
        ...sigInit,
      });
      if (proxyRes.ok) {
        const json = (await proxyRes.json()) as ChatResult & {
          usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
        };
        const outTokens =
          json.usage?.outputTokens ?? Math.ceil((json.text ?? "").length / 4);
        const inTokens = json.usage?.inputTokens ?? estInputTokens;
        const totTokens = json.usage?.totalTokens ?? inTokens + outTokens;
        recordAiUsage(provider, model, {
          inputTokens: inTokens,
          outputTokens: outTokens,
          totalTokens: totTokens,
        });
        return { text: json.text, provider: json.provider, model: json.model };
      }
      if (proxyRes.status !== 404 && proxyRes.status !== 405) {
        const rawText = await proxyRes.text().catch(() => "");
        let detail = rawText;
        try {
          const parsed = JSON.parse(rawText) as { error?: string };
          if (parsed?.error) detail = parsed.error;
        } catch {
          /* rawText is fine */
        }
        throw new ChatHttpError(
          proxyRes.status,
          detail || `${cfg.label} error ${proxyRes.status}`,
          proxyRes.headers,
          rawText
        );
      }
    }

    if (provider === "gemini") {
      const contents = messages
        .filter((m) => m.role !== "system")
        .map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        }));
      const generationConfig: Record<string, unknown> = {
        maxOutputTokens: profile.maxOutputTokens,
      };
      if (/^gemini-(3|4)/i.test(model)) {
        generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
      }
      const body: Record<string, unknown> = { contents, generationConfig };
      if (system) body.system_instruction = { parts: [{ text: system }] };
      const url = `${cfg.baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        ...sigInit,
      });
      if (!res.ok) {
        const rawText = await res.text().catch(() => "");
        throw new ChatHttpError(
          res.status,
          `Gemini error ${res.status}: ${rawText}`,
          res.headers,
          rawText
        );
      }
      const data = await res.json();
      const text: string = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      const um = data.usageMetadata;
      const inTokens = Number(um?.promptTokenCount) || estInputTokens;
      const outTokens = Number(um?.candidatesTokenCount) || Math.ceil(text.length / 4);
      const totTokens = Number(um?.totalTokenCount) || inTokens + outTokens;
      recordAiUsage(provider, model, {
        inputTokens: inTokens,
        outputTokens: outTokens,
        totalTokens: totTokens,
      });
      return { text, provider, model };
    }

    if (provider === "anthropic") {
      const systemMsg = system || messages.find((m) => m.role === "system")?.content;
      const anthropicMessages = messages
        .filter((m) => m.role !== "system")
        .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }));
      const res = await fetch(`${cfg.baseUrl}/messages`, {
        method: "POST",
        headers: {
          ...cfg.authHeader(apiKey),
          "anthropic-dangerous-direct-browser-access": "true",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          max_tokens: profile.maxOutputTokens,
          system: systemMsg || undefined,
          messages: anthropicMessages,
        }),
        ...sigInit,
      });
      if (!res.ok) {
        const rawText = await res.text().catch(() => "");
        throw new ChatHttpError(
          res.status,
          `Anthropic error ${res.status}: ${rawText}`,
          res.headers,
          rawText
        );
      }
      const data = await res.json();
      const text: string = data.content?.[0]?.text ?? "";
      const u = data.usage;
      const inTokens = Number(u?.input_tokens) || estInputTokens;
      const outTokens = Number(u?.output_tokens) || Math.ceil(text.length / 4);
      recordAiUsage(provider, model, {
        inputTokens: inTokens,
        outputTokens: outTokens,
        totalTokens: inTokens + outTokens,
      });
      return { text, provider, model };
    }

    // OpenAI-compatible: openai, xai, openrouter, groq
    const oaiMessages = [
      ...(system ? [{ role: "system" as const, content: system }] : []),
      ...messages.filter((m) => m.role !== "system"),
    ];
    const reqBody: Record<string, unknown> = {
      model,
      messages: oaiMessages,
      max_tokens: profile.maxOutputTokens,
    };
    if (reasoningEffort) {
      reqBody.reasoning_effort = reasoningEffort;
    }
    if (provider === "openrouter") {
      reqBody.provider = { sort: "latency", allow_fallbacks: true };
    }
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        ...cfg.authHeader(apiKey),
        "Content-Type": "application/json",
        ...(provider === "openrouter"
          ? {
              "HTTP-Referer":
                typeof window !== "undefined" ? window.location.origin : "https://panga.app",
              "X-Title": "Panga",
            }
          : {}),
      },
      body: JSON.stringify(reqBody),
      ...sigInit,
    });
    if (!res.ok) {
      const rawText = await res.text().catch(() => "");
      throw new ChatHttpError(
        res.status,
        `${cfg.label} error ${res.status}: ${rawText}`,
        res.headers,
        rawText
      );
    }
    const data = await res.json();
    const text: string = data.choices?.[0]?.message?.content ?? "";
    const u = data.usage;
    const inTokens = Number(u?.prompt_tokens) || estInputTokens;
    const outTokens = Number(u?.completion_tokens) || Math.ceil(text.length / 4);
    const totTokens = Number(u?.total_tokens) || inTokens + outTokens;
    recordAiUsage(provider, model, {
      inputTokens: inTokens,
      outputTokens: outTokens,
      totalTokens: totTokens,
    });
    return { text, provider, model };
  } catch (err) {
    if (attempt.didTimeout() && !opts?.signal?.aborted) {
      throw new ChatTimeoutError(cfg.label, profile.timeoutMs);
    }
    throw err;
  } finally {
    attempt.cleanup();
  }
}

// ---------------------------------------------------------------------------
// Core gateway execution loop
// ---------------------------------------------------------------------------

async function getConfiguredProviders(
  primary: AIProviderId,
  allowCrossFallback: boolean
): Promise<Array<{ provider: AIProviderId; apiKey: string }>> {
  const primaryKey = (await getAIApiKey(primary))?.trim() ?? "";
  if (!primaryKey) {
    // Active provider has no key at all — use any configured provider (existing no-key contract)
    const fallback = await findConfiguredAIProvider();
    if (fallback) {
      const fk = (await getAIApiKey(fallback))?.trim() ?? "";
      if (fk) return [{ provider: fallback, apiKey: fk }];
    }
    throw new Error(
      `No API key for ${AI_PROVIDERS[primary].label}. Add an API key in Settings → AI assistant.`
    );
  }

  const list: Array<{ provider: AIProviderId; apiKey: string }> = [
    { provider: primary, apiKey: primaryKey },
  ];
  if (allowCrossFallback) {
    for (const id of AI_PROVIDER_IDS) {
      if (id === primary) continue;
      const k = (await getAIApiKey(id))?.trim() ?? "";
      if (k) list.push({ provider: id, apiKey: k });
    }
  }
  return list;
}

async function executeWithRetries(
  initialMessages: ChatMessage[],
  profile: TaskProfile,
  opts: ChatCompletionOptions | undefined,
  signal: AbortSignal | undefined,
  notifyCountdown: (sec: number) => void
): Promise<ChatResult> {
  const activeProvider = await getAIProvider();
  const allowCrossFallback = getCrossProviderFallbackEnabled();
  const candidates = await getConfiguredProviders(activeProvider, allowCrossFallback);

  let curMessages = [...initialMessages];
  let curSystem = opts?.system;
  let didTrim = false;
  let candidateIdx = 0;
  let attempts = 0;
  let lastError: unknown;
  const maxAttempts = profile.allowRetry ? MAX_ATTEMPTS : 1;

  const triedModelsPerProvider = new Map<AIProviderId, Set<string>>();
  const retried5xxPerModel = new Set<string>();

  const getExcludedModels = (provider: AIProviderId): Set<string> => {
    const excluded = new Set<string>(triedModelsPerProvider.get(provider) ?? []);
    for (const cd of getActiveAiCooldowns()) {
      if (cd.provider === provider) excluded.add(cd.model);
    }
    return excluded;
  };

  while (attempts < maxAttempts && candidateIdx < candidates.length) {
    if (signal?.aborted) {
      throw new DOMException("Stopped", "AbortError");
    }

    const { provider, apiKey } = candidates[candidateIdx];
    const savedExplicit =
      provider === activeProvider ? opts?.model || (await getAIModel(provider)) : await getAIModel(provider);
    const isExplicitModel = Boolean(savedExplicit);

    let model: string;
    if (savedExplicit) {
      const cd = getCooldownForModel(provider, savedExplicit);
      if (cd) {
        lastError = new RateLimitCooldownError(provider, savedExplicit, cd.until, cd.reason);
        candidateIdx++;
        continue;
      }
      model = savedExplicit;
    } else {
      try {
        const excluded = getExcludedModels(provider);
        model = await resolveDefaultModel(provider, apiKey, excluded);
      } catch (err) {
        lastError = err;
        candidateIdx++;
        continue;
      }
    }

    attempts++;
    try {
      const res = await sendSingleChatRequest(
        provider,
        apiKey,
        model,
        curMessages,
        profile,
        { system: curSystem, signal }
      );
      if (safeValidate(opts?.validate, res.text)) {
        setCachedTaskResult(profile, opts?.cacheKey, res);
      }
      return res;
    } catch (err) {
      lastError = err;
      if (signal?.aborted) throw new DOMException("Stopped", "AbortError");

      // Timeout: never auto-retry
      if (err instanceof ChatTimeoutError || (err instanceof Error && err.name === "TimeoutError")) {
        throw err;
      }

      if (!(err instanceof ChatHttpError)) {
        throw err;
      }

      // 401 / 403: stop immediately (bad or unauthorized key)
      if (err.status === 401 || err.status === 403) {
        throw err;
      }

      // 404 or model_not_found
      if (isModelNotFoundError(err.status, err.bodyText || err.message)) {
        if (isExplicitModel) {
          throw new ModelNotFoundError(provider, model, undefined, true);
        }
        markAutoModelFailed(provider, apiKey, model);
        clearModelCacheForProvider(provider, apiKey);
        const set = triedModelsPerProvider.get(provider) ?? new Set<string>();
        set.add(model);
        triedModelsPerProvider.set(provider, set);
        if (attempts >= maxAttempts) break;
        continue;
      }

      // 413 or context/token-limit 400
      if (isContextLimitError(err)) {
        if (profile.allowRetry && !didTrim && attempts < maxAttempts) {
          const trimmed =
            opts?.trimContext?.(curMessages, curSystem) ??
            defaultTrimContext(curMessages, curSystem);
          if (trimmed) {
            curMessages = trimmed.messages;
            curSystem = trimmed.system;
            didTrim = true;
            continue;
          }
        }
        throw err;
      }

      // 429 rate limits
      if (err.status === 429) {
        const rl = parseRateLimitInfo(err);
        if (rl.isDaily) {
          setAiCooldown({
            provider,
            model,
            until: rl.resetAt,
            reason: `Daily limit reached for ${model}`,
            kind: "daily",
          });
          const cdErr = new RateLimitCooldownError(provider, model, rl.resetAt);
          lastError = cdErr;
          if (!profile.allowRetry) throw cdErr;
          if (isExplicitModel) {
            candidateIdx++;
            continue;
          }
          const set = triedModelsPerProvider.get(provider) ?? new Set<string>();
          set.add(model);
          triedModelsPerProvider.set(provider, set);
          continue;
        }

        // Minute / short 429
        if (!profile.allowRetry) {
          setAiCooldown({
            provider,
            model,
            until: rl.resetAt,
            reason: `Rate limit hit (${Math.ceil(rl.delaySeconds)}s)`,
            kind: "minute",
          });
          throw new RateLimitCooldownError(provider, model, rl.resetAt);
        }

        if (rl.delaySeconds <= 30 && attempts < maxAttempts) {
          await waitWithCountdown(rl.delaySeconds, signal, notifyCountdown);
          continue;
        }

        setAiCooldown({
          provider,
          model,
          until: rl.resetAt,
          reason: `Rate limit (${Math.ceil(rl.delaySeconds)}s)`,
          kind: "minute",
        });
        lastError = new RateLimitCooldownError(provider, model, rl.resetAt);
        if (isExplicitModel) {
          candidateIdx++;
          continue;
        }
        const set = triedModelsPerProvider.get(provider) ?? new Set<string>();
        set.add(model);
        triedModelsPerProvider.set(provider, set);
        continue;
      }

      // 500 / 502 / 503 / 504 server errors
      if (err.status === 500 || err.status === 502 || err.status === 503 || err.status === 504) {
        if (!profile.allowRetry) throw err;
        const key5xx = `${provider}:${model}`;
        if (!retried5xxPerModel.has(key5xx) && attempts < maxAttempts) {
          retried5xxPerModel.add(key5xx);
          const jitterMs = 2000 + Math.floor(Math.random() * 2000);
          await sleepAbortable(jitterMs, signal);
          continue;
        }
        setAiCooldown({
          provider,
          model,
          until: Date.now() + 30_000,
          reason: `${AI_PROVIDERS[provider].label} returned ${err.status}`,
          kind: "server",
        });
        if (isExplicitModel) {
          candidateIdx++;
          continue;
        }
        markAutoModelFailed(provider, apiKey, model);
        const set = triedModelsPerProvider.get(provider) ?? new Set<string>();
        set.add(model);
        triedModelsPerProvider.set(provider, set);
        continue;
      }

      // Other 400 (e.g. ScaleDown toolcall-only model error) in Auto mode
      if (!isExplicitModel && profile.allowRetry && (err.status === 400 || err.status === 408)) {
        markAutoModelFailed(provider, apiKey, model);
        const set = triedModelsPerProvider.get(provider) ?? new Set<string>();
        set.add(model);
        triedModelsPerProvider.set(provider, set);
        if (attempts < maxAttempts) continue;
      }

      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("AI request failed.");
}

export async function runGatewayChatCompletion(
  messages: ChatMessage[],
  opts?: ChatCompletionOptions
): Promise<ChatResult> {
  if (opts?.signal?.aborted) {
    throw new DOMException("Stopped", "AbortError");
  }

  // Hard boundary: local mode NEVER falls back to any cloud provider.
  if (opts?.provider === "local" || (!opts?.provider && isLocalAiModeEnabled())) {
    return runLocalChatCompletion(messages, {
      system: opts?.system,
      signal: opts?.signal,
      maxOutputTokens: opts?.maxOutputTokens,
      onToken: opts?.onToken,
    });
  }

  const profile = resolveTaskProfile(messages, opts);
  const cached = getCachedTaskResult(profile, opts?.cacheKey);
  if (cached) {
    if (safeValidate(opts?.validate, cached.text)) {
      return cached;
    }
    deleteCachedTaskResult(profile, opts?.cacheKey);
  }

  const dedupeKey = hashString(
    JSON.stringify({
      task: profile.task,
      priority: profile.priority,
      cacheKey: opts?.cacheKey ?? "",
      model: opts?.model ?? "",
      system: opts?.system ?? "",
      messages,
    })
  );

  const existing = inFlightRequests.get(dedupeKey);
  if (existing) {
    existing.waiters += 1;
    if (opts?.onCountdown) existing.countdownListeners.add(opts.onCountdown);
    return new Promise<ChatResult>((resolve, reject) => {
      const onCallerAbort = () => {
        if (opts?.onCountdown) existing.countdownListeners.delete(opts.onCountdown);
        existing.waiters = Math.max(0, existing.waiters - 1);
        if (existing.waiters === 0) {
          existing.controller?.abort();
        }
        reject(new DOMException("Stopped", "AbortError"));
      };
      opts?.signal?.addEventListener("abort", onCallerAbort, { once: true });
      existing.promise.then(
        (res) => {
          opts?.signal?.removeEventListener("abort", onCallerAbort);
          if (opts?.onCountdown) existing.countdownListeners.delete(opts.onCountdown);
          resolve(res);
        },
        (err) => {
          opts?.signal?.removeEventListener("abort", onCallerAbort);
          if (opts?.onCountdown) existing.countdownListeners.delete(opts.onCountdown);
          reject(err);
        }
      );
    });
  }

  const sharedCtrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const countdownListeners = new Set<(sec: number) => void>();
  if (opts?.onCountdown) countdownListeners.add(opts.onCountdown);

  const entry: InFlightEntry = {
    promise: Promise.resolve({ text: "", provider: "openrouter", model: "" }),
    controller: sharedCtrl,
    waiters: 1,
    countdownListeners,
  };

  const notifyCountdown = (sec: number) => {
    for (const cb of entry.countdownListeners) {
      try {
        cb(sec);
      } catch {
        /* ignore UI listener error */
      }
    }
  };

  const runPromise = enqueueJob(profile.priority, sharedCtrl?.signal, () =>
    executeWithRetries(messages, profile, opts, sharedCtrl?.signal, notifyCountdown)
  ).finally(() => {
    inFlightRequests.delete(dedupeKey);
  });

  entry.promise = runPromise;
  inFlightRequests.set(dedupeKey, entry);

  return new Promise<ChatResult>((resolve, reject) => {
    const onCallerAbort = () => {
      if (opts?.onCountdown) entry.countdownListeners.delete(opts.onCountdown);
      entry.waiters = Math.max(0, entry.waiters - 1);
      if (entry.waiters === 0) {
        entry.controller?.abort();
      }
      reject(new DOMException("Stopped", "AbortError"));
    };
    opts?.signal?.addEventListener("abort", onCallerAbort, { once: true });
    runPromise.then(
      (res) => {
        opts?.signal?.removeEventListener("abort", onCallerAbort);
        if (opts?.onCountdown) entry.countdownListeners.delete(opts.onCountdown);
        resolve(res);
      },
      (err) => {
        opts?.signal?.removeEventListener("abort", onCallerAbort);
        if (opts?.onCountdown) entry.countdownListeners.delete(opts.onCountdown);
        reject(err);
      }
    );
  });
}

export function clearAiStatsForTests(): void {
  sessionTaskCache.clear();
  inFlightRequests.clear();
  userQueue.length = 0;
  backgroundQueue.length = 0;
  activeJobRunning = false;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(USAGE_LS_KEY);
      localStorage.removeItem(COOLDOWNS_LS_KEY);
      localStorage.removeItem(DEFINE_CACHE_LS_KEY);
    }
  } catch {
    /* ignore */
  }
}
