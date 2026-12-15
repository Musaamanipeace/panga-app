# PLAN_AI_AND_BACK: back button, and fewer, smaller, safer AI calls

Follow `AGENTS.md` and its skills. Execute strictly in order: `A → B1 → B2 + B4 → B3 → B5` (with `B0` cleanup and `B7` test verification). No mock data in app code, no `Co-authored-by` tags, no new server or dependency, no open questions.

---

## Part A: Back button (previous tab)

**Behaviour:** Vocabulary → Settings → Back → Vocabulary. Back again goes to the place before that.

1. New `src/utils/placeHistory.ts`:
   - A *place* is a tab or page: `/home` by its normalised `tab` (bare `/home` equals TaskFlow; keep the Home tab distinct), `/settings`, `/profile`, `/customize`.
   - Keep a stack of at most 20 previous places, each with its **latest full URL** (so `folder`, `list`, `view`, `section` come back).
   - Changing only parameters inside the same place updates its URL and pushes nothing.
   - Going Back pops; it must not push the place being left (no ping-pong).
   - Persist in `sessionStorage` (wrapped in try/catch). Clear it on workspace switch, restore, start afresh and sign-out.
2. In `AppShell.tsx`, record on every `useLocation()` change. Add a button left of the Panga logo, using `IconBack`, shown only when the stack is not empty. `aria-label` and tooltip: `Back to <place name>`.
3. Keep the existing in-page arrows (`onPageBack`): they mean "up one level". Do not change browser or Android back.

**Tests:** Vocabulary → Settings → Back; three places deep; same-tab parameter changes keep latest full URL; reload keeps stack; 20-item cap; no ping-pong; cleared on workspace switch, restore, start afresh, and sign-out.

---

## Part B: Fewer, smaller, safer AI calls

### B0: Cleanup
- Check whether `src/ai/commands.ts` is still used; inline `parseWhen` into `src/ai/agent.ts` and remove dead `commands.ts` / `commands.test.ts` (preserving `parseWhen` tests in `agent.test.ts`).

### B1: Fix models & explicit model errors (`src/ai/providers.ts`, `src/pages/Settings.tsx`)
- Set `DEFAULT_CHAT_MODELS.groq = "openai/gpt-oss-20b"`.
- Groq live auto-pick prefers `"openai/gpt-oss-20b"`, then `"openai/gpt-oss-120b"`. Never fall back to the arbitrary first model (`chatModels[0]` on Groq or `available[0]` on Gemini).
- Detect `model_not_found` errors: in Auto mode, clear persisted and cached resolved model and re-pick; when an explicit saved model (`aiModel_<provider>`) fails with `model_not_found`, surface a clear error with a **"Choose model"** link to `/settings?section=ai`.
- Expose an optional **Model** selector (`Auto (recommended)` + live fetched models + reset) inside `Settings → AI assistant`.

### B2: Unified AI gateway, task profiles, queue & caches (`src/ai/gateway.ts`, `src/ai/chat.ts`)
Route every AI call (`assistant`, `proofread`, `define`, `greengo`, `sus`, `insights`, `track_record`) through `src/ai/gateway.ts`:
- **Task profiles**:
  - `assistant`: `maxOutputTokens = 1200`, `timeout = 45s`, priority `"user"`, no cache.
  - `proofread`: `maxOutputTokens = min(4000, max(256, ceil(inputTokens * 1.5)))`, `timeout = 45s`, priority `"user"`, session/memory cache by `(text, mode)`.
  - `define`: `maxOutputTokens = 200`, `timeout = 20s`, priority `"user"`, permanent cache (`localStorage` + `dictionaryCache`), offline-first.
  - `greengo` / `sus`: `maxOutputTokens = 900`, `timeout = 45s`, priority `"user"`, cache by case content.
  - `insights` / `track_record`: `maxOutputTokens = 900`, `timeout = 60s`, priority `"background"` when backgrounded (never retry), cache by digest hash.
- **Provider request fields**:
  - Gemini: `generationConfig.maxOutputTokens` + `thinkingConfig: { thinkingLevel: "LOW" }` on `gemini-(3|4)`.
  - Anthropic: `max_tokens`.
  - OpenAI-compatible: `max_tokens` + `reasoning_effort: "low"` on `gpt-oss` models.
- **Queue & deduplication**:
  - Serial queue (`concurrency = 1`), `"user"` priority runs ahead of `"background"`.
  - Deduplicate identical in-flight requests (share promise).

### B4: Rate-limit handling, cooldowns & usage tracking (`src/ai/gateway.ts`)
- Persist today's `{ requests, inputTokens, outputTokens, totalTokens }` and active cooldowns per `(provider, model)` in `localStorage`.
- Status table (max `3` attempts per request; background tasks never retry and keep last saved result with date):
  - `429` per minute: parse `Retry-After` / provider delay; if `<= 30s`, report `onCountdown(seconds)` and wait + retry once; otherwise short cooldown & fallback if allowed.
  - `429` per day: record cooldown until provider reset timestamp (or next day reset), skip that model/key, try another model in Auto mode.
  - `413` or context/token-limit `400`: trim context (`trimContext` or drop older/longest messages) and retry once — never resend unchanged.
  - `500 / 502 / 503 / 504`: retry once after `2–4s` jitter, then try another model in Auto mode.
  - `404` / `model_not_found`: drop cached choice and re-pick in Auto mode, or fail with `"Choose model"` link for explicit saved model.
  - `401 / 403`: stop immediately (check API key).
  - `timeout`: do **not** auto-retry; fail cleanly with retry UI.
- Account setting `"crossProviderFallbackEnabled"` (`"Use my other keys when one is busy"`, default `false`): only fall back to another configured provider when enabled; still choose a configured provider if the active provider has no key at all.

### B3: Smaller assistant requests (`src/ai/toolRegistry.ts`, `src/ai/agent.ts`)
- Define every READ, UI, and ACTION tool in `src/ai/toolRegistry.ts` by group (`core`, `tasks`, `notes`, `lists`, `links`, `reminders`, `clipboard`, `thoughts`, `apps`, `settings`).
- Send `core` + groups matched from user prompt keywords and current route; add `load_tools` READ tool (`READ:{"tool":"load_tools","groups":[...]}`) so the model can load missing groups mid-turn.
- `MAX_READ_STEPS = 2`; keep only the last `6` chat messages (`messages.slice(-6)`).
- Slim `buildAgentSystemInstruction`: send workspaces, counts, folder & list names, 1-line device settings, and up to `15` recent items from matched groups only.
- Cap every READ tool response section at `~6,000` characters with an explicit truncation notice.
- Local zero-AI shortcuts before calling AI: unambiguous `open <tab>` and offline `define <word>`.

### B5: Settings → AI assistant visibility (`src/pages/Settings.tsx`)
- Toggle: `"Use my other keys when one is busy"` (`crossProviderFallbackEnabled`, default off).
- Model selector per configured/active provider (`Auto (recommended)` + fetched models + clear to Auto).
- Today's requests & tokens per `(provider, model)` and any active cooldowns with reset time.
- Under Gemini: `"Google may use free-tier content to improve its products."`

### B7: Verification
- Unit tests for `placeHistory`, `gateway` (every status row, queue priority, deduplication, caches, `gpt-oss-20b`, max tokens, `Choose model`), `toolRegistry` & `agent` (`< 4,000` estimated tokens on a 500-item workspace, `6,000`-char tool cap, `load_tools`, local shortcuts), and `Settings` AI controls.
