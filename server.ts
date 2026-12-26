import express from "express";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

app.use(express.json({ limit: "10mb" }));

// Basic security headers
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline'; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://raw.githubusercontent.com https://*.github.io https://huggingface.co https://*.huggingface.co https://*.hf.co https://openrouter.ai https://api.openai.com https://api.anthropic.com https://api.x.ai https://api.groq.com https://generativelanguage.googleapis.com https://*.googleapis.com https://www.googleapis.com https://accounts.google.com; img-src 'self' data: blob: https:; font-src 'self' data: https:; frame-src 'self' https://accounts.google.com; object-src 'none'; worker-src 'self' blob:; manifest-src 'self';"
  );
  next();
});

// Simple in-memory rate limiter (per IP)
const RATE_LIMIT_WINDOW_MS = 60_000;

function makeRateLimiter(max: number) {
  const store = new Map<string, { count: number; reset: number }>();
  return function rateLimit(req: express.Request, res: express.Response, next: express.NextFunction) {
    const ip = req.ip || "unknown";
    const now = Date.now();
    const entry = store.get(ip);
    if (!entry || now > entry.reset) {
      store.set(ip, { count: 1, reset: now + RATE_LIMIT_WINDOW_MS });
      return next();
    }
    entry.count++;
    if (entry.count > max) {
      return res.status(429).json({ error: "Too many requests. Please try again later." });
    }
    next();
  };
}

const rateLimit = makeRateLimiter(60);
// Dictation sends one short request per spoken phrase, so it needs more headroom.
const transcribeRateLimit = makeRateLimiter(120);

// Health check endpoint
app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", uptime: process.uptime(), timestamp: Date.now() });
});

// --- Optional self-hosted speech-to-text (voice input "Panga server" engine) ---
// Point WHISPER_SERVER_URL at any OpenAI-compatible transcription server
// (e.g. faster-whisper-server, whisper.cpp server, LocalAI). Leave it unset to
// disable; the app then offers only on-device and browser dictation.
const WHISPER_SERVER_URL = (process.env.WHISPER_SERVER_URL || "").replace(/\/+$/, "");
const WHISPER_SERVER_MODEL = process.env.WHISPER_SERVER_MODEL || "whisper-1";

app.get("/api/voice/config", (_req, res) => {
  res.json({ serverTranscription: WHISPER_SERVER_URL !== "" });
});

app.post(
  "/api/transcribe",
  transcribeRateLimit,
  express.raw({ type: ["audio/wav", "audio/x-wav"], limit: "10mb" }),
  async (req, res) => {
    if (!WHISPER_SERVER_URL) {
      return res.status(501).json({ error: "Server transcription is not configured (set WHISPER_SERVER_URL)." });
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: "Send the audio as a WAV body with Content-Type: audio/wav." });
    }
    try {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(req.body)], { type: "audio/wav" }), "speech.wav");
      form.append("model", WHISPER_SERVER_MODEL);
      const language = typeof req.query.language === "string" ? req.query.language : "";
      if (/^[a-z]{2,3}$/i.test(language)) form.append("language", language.toLowerCase());
      form.append("response_format", "json");

      const upstream = await fetch(`${WHISPER_SERVER_URL}/v1/audio/transcriptions`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(60_000),
      });
      if (!upstream.ok) {
        console.error("Whisper server error:", upstream.status);
        return res.status(502).json({ error: `Transcription server returned ${upstream.status}.` });
      }
      const data = (await upstream.json()) as { text?: string };
      res.json({ text: typeof data.text === "string" ? data.text : "" });
    } catch (error: any) {
      console.error("Transcription error:", error);
      res.status(502).json({ error: "Could not reach the transcription server." });
    }
  },
);

// --- Multi-provider AI proxy routes (avoids browser CORS/CSP issues for BYOK) ---
type AIProviderId = "gemini" | "openai" | "anthropic" | "xai" | "openrouter" | "groq";

const AI_UPSTREAMS: Record<
  AIProviderId,
  { label: string; baseUrl: string; listModelsUrl?: string }
> = {
  gemini: {
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    listModelsUrl: "https://generativelanguage.googleapis.com/v1beta/models",
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    listModelsUrl: "https://api.openai.com/v1/models",
  },
  anthropic: {
    label: "Anthropic Claude",
    baseUrl: "https://api.anthropic.com/v1",
  },
  xai: {
    label: "xAI Grok",
    baseUrl: "https://api.x.ai/v1",
    listModelsUrl: "https://api.x.ai/v1/models",
  },
  openrouter: {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    listModelsUrl: "https://openrouter.ai/api/v1/models",
  },
  groq: {
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    listModelsUrl: "https://api.groq.com/openai/v1/models",
  },
};

function isAIProviderId(v: unknown): v is AIProviderId {
  return typeof v === "string" && v in AI_UPSTREAMS;
}

app.post("/api/ai/models", rateLimit, async (req, res) => {
  const { provider, apiKey } = req.body ?? {};
  if (!isAIProviderId(provider)) {
    return res.status(400).json({ error: "Unsupported AI provider." });
  }
  const key =
    (typeof apiKey === "string" ? apiKey.trim() : "") ||
    (provider === "gemini" ? process.env.GEMINI_API_KEY || "" : "");

  if (provider === "anthropic") {
    return res.json({
      models: [
        { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", provider: "anthropic" },
        { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", provider: "anthropic" },
        { id: "claude-opus-4-5", name: "Claude Opus 4.5", provider: "anthropic" },
      ],
    });
  }

  const cfg = AI_UPSTREAMS[provider];
  if (!cfg.listModelsUrl) {
    return res.json({ models: [] });
  }
  if (!key) {
    return res.status(400).json({ error: `No API key provided for ${cfg.label}.` });
  }

  try {
    const url =
      provider === "gemini"
        ? `${cfg.listModelsUrl}?key=${encodeURIComponent(key)}`
        : cfg.listModelsUrl;
    const headers: Record<string, string> =
      provider === "gemini" ? {} : { Authorization: `Bearer ${key}` };

    const upstream = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!upstream.ok) {
      const detail = await upstream.text();
      return res.status(upstream.status).json({
        error: `Failed to list ${cfg.label} models (${upstream.status}): ${detail}`,
      });
    }
    const data = await upstream.json();

    if (provider === "gemini") {
      const models = ((data.models || []) as Array<{
        name: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }>)
        .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m) => ({
          id: m.name.replace(/^models\//, ""),
          name: m.displayName || m.name,
          provider: "gemini" as const,
          isFree: true,
        }));
      return res.json({ models });
    }

    const list = (data.data || data) as Array<{
      id: string;
      name?: string;
      context_length?: number;
      pricing?: { prompt?: string; completion?: string };
    }>;
    const models = list.map((m) => {
      const isFree =
        provider === "openrouter"
          ? m.id === "openrouter/free" ||
            m.id.endsWith(":free") ||
            (m.pricing?.prompt === "0" && m.pricing?.completion === "0")
          : provider === "groq";
      return {
        id: m.id,
        name: m.name || m.id,
        contextLength: m.context_length,
        isFree,
        provider,
      };
    });
    return res.json({ models });
  } catch (error: any) {
    console.error(`[ai/models] ${provider} error:`, error);
    return res.status(502).json({
      error: `Could not reach ${cfg.label}: ${error?.message || "network error"}`,
    });
  }
});

app.post("/api/ai/chat", rateLimit, async (req, res) => {
  const { provider, apiKey, model, messages, system, maxTokens, reasoningEffort } = req.body ?? {};
  if (!isAIProviderId(provider)) {
    return res.status(400).json({ error: "Unsupported AI provider." });
  }
  const cfg = AI_UPSTREAMS[provider];
  const key =
    (typeof apiKey === "string" ? apiKey.trim() : "") ||
    (provider === "gemini" ? process.env.GEMINI_API_KEY || "" : "");

  if (!key) {
    return res.status(400).json({
      error: `No API key for ${cfg.label}. Add one in Settings → AI assistant.`,
    });
  }
  if (!Array.isArray(messages) || typeof model !== "string" || !model.trim()) {
    return res.status(400).json({ error: "Missing model or messages." });
  }

  const parsedMaxTokens =
    typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0
      ? Math.min(8192, Math.round(maxTokens))
      : undefined;

  const forwardRetryHeader = (upstream: Response) => {
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter) res.setHeader("Retry-After", retryAfter);
  };

  try {
    if (provider === "gemini") {
      const contents = messages
        .filter((m: any) => m.role !== "system")
        .map((m: any) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: String(m.content ?? "") }],
        }));
      const body: Record<string, unknown> = { contents };
      if (system) body.system_instruction = { parts: [{ text: String(system) }] };
      const generationConfig: Record<string, unknown> = {};
      if (parsedMaxTokens) generationConfig.maxOutputTokens = parsedMaxTokens;
      if (/^gemini-(3|4)/i.test(model)) {
        generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
      }
      if (Object.keys(generationConfig).length > 0) {
        body.generationConfig = generationConfig;
      }
      const url = `${cfg.baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
      const upstream = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
      if (!upstream.ok) {
        forwardRetryHeader(upstream);
        const detail = await upstream.text();
        return res.status(upstream.status).json({ error: `Gemini error ${upstream.status}: ${detail}` });
      }
      const data = await upstream.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      const um = data.usageMetadata;
      const usage = um
        ? {
            inputTokens: Number(um.promptTokenCount) || 0,
            outputTokens: Number(um.candidatesTokenCount) || 0,
            totalTokens: Number(um.totalTokenCount) || 0,
          }
        : undefined;
      return res.json({ text, provider, model, ...(usage ? { usage } : {}) });
    }

    if (provider === "anthropic") {
      const systemMsg = system || messages.find((m: any) => m.role === "system")?.content;
      const anthropicMessages = messages
        .filter((m: any) => m.role !== "system")
        .map((m: any) => ({
          role: m.role === "assistant" ? "assistant" : "user",
          content: String(m.content ?? ""),
        }));
      const upstream = await fetch(`${cfg.baseUrl}/messages`, {
        method: "POST",
        headers: {
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          max_tokens: parsedMaxTokens ?? 1200,
          system: systemMsg || undefined,
          messages: anthropicMessages,
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!upstream.ok) {
        forwardRetryHeader(upstream);
        const detail = await upstream.text();
        return res.status(upstream.status).json({ error: `Anthropic error ${upstream.status}: ${detail}` });
      }
      const data = await upstream.json();
      const text = data.content?.[0]?.text ?? "";
      const u = data.usage;
      const usage = u
        ? {
            inputTokens: Number(u.input_tokens) || 0,
            outputTokens: Number(u.output_tokens) || 0,
            totalTokens: (Number(u.input_tokens) || 0) + (Number(u.output_tokens) || 0),
          }
        : undefined;
      return res.json({ text, provider, model, ...(usage ? { usage } : {}) });
    }

    // OpenAI-compatible: openai, xai, openrouter, groq
    const oaiMessages = [
      ...(system ? [{ role: "system", content: String(system) }] : []),
      ...messages
        .filter((m: any) => m.role !== "system")
        .map((m: any) => ({ role: m.role, content: String(m.content ?? "") })),
    ];
    const originHeader = req.get("origin") || `${req.protocol}://${req.get("host") || "panga.app"}`;
    const upstreamBody: Record<string, unknown> = { model, messages: oaiMessages };
    if (parsedMaxTokens) upstreamBody.max_tokens = parsedMaxTokens;
    if (typeof reasoningEffort === "string" && reasoningEffort) {
      upstreamBody.reasoning_effort = reasoningEffort;
    } else if (/gpt-oss/i.test(model)) {
      upstreamBody.reasoning_effort = "low";
    }
    if (provider === "openrouter") {
      upstreamBody.provider = { sort: "latency", allow_fallbacks: true };
    }
    const upstream = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        ...(provider === "openrouter"
          ? { "HTTP-Referer": originHeader, "X-Title": "Panga" }
          : {}),
      },
      body: JSON.stringify(upstreamBody),
      signal: AbortSignal.timeout(60_000),
    });
    if (!upstream.ok) {
      forwardRetryHeader(upstream);
      const detail = await upstream.text();
      return res.status(upstream.status).json({ error: `${cfg.label} error ${upstream.status}: ${detail}` });
    }
    const data = await upstream.json();
    const text = data.choices?.[0]?.message?.content ?? "";
    const u = data.usage;
    const usage = u
      ? {
          inputTokens: Number(u.prompt_tokens) || 0,
          outputTokens: Number(u.completion_tokens) || 0,
          totalTokens:
            Number(u.total_tokens) ||
            (Number(u.prompt_tokens) || 0) + (Number(u.completion_tokens) || 0),
        }
      : undefined;
    return res.json({ text, provider, model, ...(usage ? { usage } : {}) });
  } catch (error: any) {
    console.error(`[ai/chat] ${provider} error:`, error);
    return res.status(502).json({
      error: `Could not reach ${cfg.label}: ${error?.message || "network error"}`,
    });
  }
});

// --- Server-side Gemini API route ---
app.post("/api/assistant/chat", rateLimit, async (req, res) => {
  try {
    const { contents, systemInstruction, enableSearch, clientApiKey } = req.body;
    const apiKey = process.env.GEMINI_API_KEY || clientApiKey;

    if (!apiKey) {
      return res.status(400).json({
        error: "No Gemini API key found. Please configure your key in Settings or environment.",
      });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const tools: any[] = [];
    if (enableSearch) {
      tools.push({ googleSearch: {} });
    }

    const response = await ai.models.generateContent({
      model: "gemini-3.1-flash-lite",
      contents,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        tools: tools.length > 0 ? tools : undefined,
      },
    });

    res.json({
      text: response.text ?? "",
      functionCalls: response.functionCalls,
    });
  } catch (error: any) {
    console.error("Gemini API error:", error);
    res.status(500).json({
      error: error?.message || "Failed to generate AI response.",
    });
  }
});

// --- Daily Insights & Track Record server-side Gemini endpoints ---
app.post("/api/insights/daily", rateLimit, async (req, res) => {
  try {
    const { digest, clientApiKey } = req.body ?? {};
    const apiKey = process.env.GEMINI_API_KEY || (typeof clientApiKey === "string" ? clientApiKey.trim() : "");
    if (!apiKey) {
      return res.status(400).json({
        error: "No AI API key configured. Add an API key in Settings → AI assistant or configure GEMINI_API_KEY on the server.",
      });
    }
    if (!digest || typeof digest !== "object") {
      return res.status(400).json({ error: "Missing cross-workspace digest." });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: `Analyze this cross-workspace user data digest and generate today's 10:00 AM Daily Insights.\n\n${JSON.stringify(digest)}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          "You are Panga's cross-workspace daily briefing analyst. Produce strictly factual, concise key takeaways across all the user's workspaces and concrete suggestions for what to do right now. Only reference real workspaces, tasks, lists, reminders, notes, or thoughts provided in the digest. Never invent items or metrics. Use exact workspaceId, workspaceName, listId, folderId, and itemId from the digest when targeting a workspace or item, and targetTab must be one of: 'Task lists', 'Lists', 'Reminders', 'Notes', 'Links', 'Clipboard', 'Media'. Urgency must be 'now', 'today', or 'soon'. Keep headline to 1 sentence, 3-5 keyTakeaways, and 3-5 doRightNow suggestions.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING },
            keyTakeaways: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  detail: { type: Type.STRING },
                  workspaceId: { type: Type.STRING },
                  workspaceName: { type: Type.STRING },
                  targetTab: { type: Type.STRING },
                  folderId: { type: Type.STRING },
                  listId: { type: Type.STRING },
                  itemId: { type: Type.STRING },
                  itemType: { type: Type.STRING },
                  view: { type: Type.STRING },
                },
              },
            },
            doRightNow: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  action: { type: Type.STRING },
                  reason: { type: Type.STRING },
                  workspaceId: { type: Type.STRING },
                  workspaceName: { type: Type.STRING },
                  targetTab: { type: Type.STRING },
                  folderId: { type: Type.STRING },
                  listId: { type: Type.STRING },
                  itemId: { type: Type.STRING },
                  itemType: { type: Type.STRING },
                  view: { type: Type.STRING },
                  urgency: { type: Type.STRING },
                },
              },
            },
          },
        },
      },
    });

    const parsed = JSON.parse((response.text ?? "{}").trim());
    res.json({
      report: parsed,
      provider: "gemini",
      model: "gemini-4-hydrogen",
    });
  } catch (error: any) {
    console.error("Daily insights Gemini error:", error);
    res.status(500).json({
      error: error?.message || "Failed to generate daily insights.",
    });
  }
});

app.post("/api/insights/track-record", rateLimit, async (req, res) => {
  try {
    const { summary, clientApiKey } = req.body ?? {};
    const apiKey = process.env.GEMINI_API_KEY || (typeof clientApiKey === "string" ? clientApiKey.trim() : "");
    if (!apiKey) {
      return res.status(400).json({
        error: "No AI API key configured. Add an API key in Settings → AI assistant or configure GEMINI_API_KEY on the server.",
      });
    }
    if (!summary || typeof summary !== "object") {
      return res.status(400).json({ error: "Missing track record summary." });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: `Check the user's execution track record against their completed tasks, open backlog, and daily suggestions.\n\n${JSON.stringify(summary)}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          "You are Panga's Track Record reviewer. Evaluate follow-through strictly against the user's real completed tasks, overdue/open tasks, and daily insight actions in the payload. Never invent numbers or tasks. Provide a brief 1-2 sentence verdict, up to 3 concrete wins backed by completed tasks, up to 3 gaps/uncompleted items to address, and 1 specific next move.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            verdict: { type: Type.STRING },
            wins: { type: Type.ARRAY, items: { type: Type.STRING } },
            gaps: { type: Type.ARRAY, items: { type: Type.STRING } },
            nextMove: { type: Type.STRING },
          },
        },
      },
    });

    const parsed = JSON.parse((response.text ?? "{}").trim());
    res.json({
      audit: parsed,
      provider: "gemini",
      model: "gemini-4-hydrogen",
    });
  } catch (error: any) {
    console.error("Track record Gemini error:", error);
    res.status(500).json({
      error: error?.message || "Failed to run track record check.",
    });
  }
});

// --- Panga Apps server-side Gemini endpoints ---
app.post("/api/apps/greengo/analyze", rateLimit, async (req, res) => {
  try {
    const { statement, context, mode, focusOptionId, options, clientApiKey } = req.body ?? {};
    const apiKey = process.env.GEMINI_API_KEY || (typeof clientApiKey === "string" ? clientApiKey.trim() : "");
    if (!apiKey) {
      return res.status(400).json({
        error: "No AI API key configured. Add an API key in Settings → AI assistant or configure GEMINI_API_KEY on the server.",
      });
    }
    if (typeof statement !== "string" || !statement.trim() || !Array.isArray(options) || options.length === 0) {
      return res.status(400).json({ error: "Missing Greengo problem statement or option cards." });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: `Analyze this Greengo problem and its option cards.\n\n${JSON.stringify({
        statement,
        context: typeof context === "string" ? context : "",
        mode: typeof mode === "string" ? mode : "solutions",
        focusOptionId: typeof focusOptionId === "string" ? focusOptionId : null,
        options,
      })}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          "You are Greengo, a practical decision analyst. Weigh the supporting and denouncing cases on each option card. Green means Go (viable/recommended); Red means Cut it (reject/unviable). For pick_one mode, pick one strongest option as green and mark others red. Suggest 2 to 4 crisp new supporting or denouncing cases for user approval using exact optionId values. Provide an overall green or red verdict and a clear 2-3 sentence explanation.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            overallVerdict: { type: Type.STRING },
            winningOptionId: { type: Type.STRING },
            explanation: { type: Type.STRING },
            optionEvaluations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  optionId: { type: Type.STRING },
                  color: { type: Type.STRING },
                  summary: { type: Type.STRING },
                },
              },
            },
            suggestedCases: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  optionId: { type: Type.STRING },
                  side: { type: Type.STRING },
                  text: { type: Type.STRING },
                  rationale: { type: Type.STRING },
                },
              },
            },
          },
        },
      },
    });

    const parsed = JSON.parse((response.text ?? "{}").trim());
    res.json({
      analysis: parsed,
      provider: "gemini",
      model: "gemini-4-hydrogen",
    });
  } catch (error: any) {
    console.error("Greengo Gemini error:", error);
    res.status(500).json({
      error: error?.message || "Failed to analyze Greengo problem.",
    });
  }
});

app.post("/api/apps/sus/analyze", rateLimit, async (req, res) => {
  try {
    const { subject, subjectType, claim, supportingArguments, nonSupportingArguments, clientApiKey } = req.body ?? {};
    const apiKey = process.env.GEMINI_API_KEY || (typeof clientApiKey === "string" ? clientApiKey.trim() : "");
    if (!apiKey) {
      return res.status(400).json({
        error: "No AI API key configured. Add an API key in Settings → AI assistant or configure GEMINI_API_KEY on the server.",
      });
    }
    if (typeof subject !== "string" || !subject.trim() || typeof claim !== "string" || !claim.trim()) {
      return res.status(400).json({ error: "Missing Sus-app subject or claim." });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: `Evaluate how suspicious ('sus') this case is.\n\n${JSON.stringify({
        subject,
        subjectType: typeof subjectType === "string" ? subjectType : "situation",
        claim,
        supportingArguments: Array.isArray(supportingArguments) ? supportingArguments : [],
        nonSupportingArguments: Array.isArray(nonSupportingArguments) ? nonSupportingArguments : [],
      })}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          "You are Sus-app, a level-headed skepticism analyst. Evaluate whether a person, product, or situation is suspicious ('sus'). Assign an integer susScore from 0 to 100 where 0 means completely clear/not sus (blue) and 100 means a definite red flag (red). Provide a balanced 2-3 sentence reasoning and suggest 2 to 4 additional supporting ('support') or mitigating ('non_support') arguments for user approval.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            susScore: { type: Type.INTEGER },
            reasoning: { type: Type.STRING },
            suggestedArguments: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  side: { type: Type.STRING },
                  text: { type: Type.STRING },
                  rationale: { type: Type.STRING },
                },
              },
            },
          },
        },
      },
    });

    const parsed = JSON.parse((response.text ?? "{}").trim());
    res.json({
      analysis: parsed,
      provider: "gemini",
      model: "gemini-4-hydrogen",
    });
  } catch (error: any) {
    console.error("Sus-app Gemini error:", error);
    res.status(500).json({
      error: error?.message || "Failed to analyze Sus-app case.",
    });
  }
});

app.post("/api/apps/vocab/define", rateLimit, async (req, res) => {
  try {
    const { word, context, clientApiKey } = req.body ?? {};
    const apiKey = process.env.GEMINI_API_KEY || (typeof clientApiKey === "string" ? clientApiKey.trim() : "");
    if (!apiKey) {
      return res.status(400).json({
        error: "No AI API key configured. Add an API key in Settings → AI assistant or configure GEMINI_API_KEY on the server.",
      });
    }
    if (typeof word !== "string" || !word.trim()) {
      return res.status(400).json({ error: "Missing word to define." });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: `Define this vocabulary term, acronym, trend, coined word, or new meaning clearly.\n\n${JSON.stringify({
        word: word.trim(),
        context: typeof context === "string" ? context : "",
      })}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          "You are Panga Dictionary, a sharp, up-to-date lexicographer. Account for standard English words as well as acronyms/initialisms (spell out the expansion), internet trends and slang, newly coined words or portmanteaus, and modern senses. Return the canonical form, a clear partOfSpeech/category (e.g. noun, verb, adjective, acronym, slang, trend, neologism, phrase), one crisp meaning, one natural example sentence, and up to four synonyms or related terms.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            word: { type: Type.STRING },
            partOfSpeech: { type: Type.STRING },
            meaning: { type: Type.STRING },
            examples: { type: Type.ARRAY, items: { type: Type.STRING } },
            synonyms: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
        },
      },
    });

    let parsed: {
      word?: string;
      partOfSpeech?: string;
      meaning?: string;
      examples?: unknown[];
      synonyms?: unknown[];
    };
    try {
      parsed = JSON.parse((response.text ?? "{}").trim());
    } catch {
      return res.status(502).json({
        error: "The AI answer was incomplete. Try again, or add a custom meaning.",
        code: "incomplete_definition",
      });
    }
    if (!parsed || typeof parsed !== "object" || typeof parsed.meaning !== "string" || !parsed.meaning.trim()) {
      return res.status(502).json({
        error: "The AI answer was incomplete. Try again, or add a custom meaning.",
        code: "incomplete_definition",
      });
    }
    res.json({
      definition: parsed,
      provider: "gemini",
      model: "gemini-4-hydrogen",
    });
  } catch (error: any) {
    console.error("Vocab define Gemini error:", error);
    const status =
      typeof error?.status === "number" && error.status >= 400 && error.status < 600
        ? error.status
        : /429|RESOURCE_EXHAUSTED|rate limit|quota/i.test(String(error?.message ?? ""))
          ? 429
          : 500;
    res.status(status).json({
      error: error?.message || "Failed to define word.",
    });
  }
});

async function start() {
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, host: HOST, port: PORT, allowedHosts: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          const rel = path.relative(distPath, filePath).split(path.sep).join("/");
          if (rel.startsWith("assets/") || rel.startsWith("ort/") || rel.startsWith("icons/")) {
            // Content-hashed (or versioned) files never change in place.
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          } else if (
            rel === "sw.js" ||
            rel === "bg-fetch-sw.js" ||
            rel === "index.html" ||
            rel === "manifest.webmanifest" ||
            rel.startsWith("workbox-") ||
            rel.startsWith("extensions/")
          ) {
            // The service worker, app shell, and extension downloads must be re-checked
            // so new releases reach users immediately.
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      }),
    );
    app.use((req, res, next) => {
      if (req.method === "GET" && !req.path.startsWith("/api")) {
        res.sendFile(path.resolve(distPath, "index.html"));
      } else {
        next();
      }
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Server running at http://${HOST}:${PORT} [NODE_ENV=${process.env.NODE_ENV || "development"}]`);
  });
}

start();