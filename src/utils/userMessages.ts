// src/utils/userMessages.ts
// Single helper for turning any error into plain-English user copy:
// what happened, whether work is safe, and what to do next.
// Logs technical details to the console only after scrubbing keys, tokens,
// emails, URLs with query strings, and user note text.

export type UserErrorKind =
  | "offline"
  | "auth_expired"
  | "storage_full"
  | "drive_disconnected"
  | "drive_unconfigured"
  | "cloud_unconfigured"
  | "bad_ai_key"
  | "rate_limit"
  | "file_format"
  | "permission_denied"
  | "validation"
  | "unknown";

export interface UserErrorContext {
  /** Short verb phrase describing the attempted action, e.g. "save your note". */
  action?: string;
  /** Hint about the feature area so vague errors give the right next step. */
  area?: "drive" | "cloud" | "ai" | "storage" | "backup" | "auth" | "clipboard" | "general";
  /** Optional custom safety note if the failure did not keep data on device. */
  safety?: string;
  /** Optional technical scope label for console logs (never shown to users). */
  scope?: string;
}

export interface FriendlyErrorDescription {
  kind: UserErrorKind;
  happened: string;
  safety: string;
  nextStep: string;
  message: string;
}

const DEFAULT_SAFETY = "Your work is safe on this device.";

const ENV_VAR_PATTERN = /\bVITE_[A-Z0-9_]+\b|\bNEXT_PUBLIC_[A-Z0-9_]+\b|\bprocess\.env\.[A-Z0-9_]+\b/g;
const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{12,}/g,
  /\bsk-[0-9A-Za-z\-_]{10,}/g,
  /\bgh[pousr]_[0-9A-Za-z]{12,}/g,
  /\bxox[baprs]-[0-9A-Za-z\-]{10,}/g,
  /\bya29\.[0-9A-Za-z\-_.]{12,}/g,
  /\beyJ[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]*/g,
  /\bBearer\s+[0-9A-Za-z\-_.~+/]+=*/gi,
  /([?&](?:key|api[_-]?key|token|access[_-]?token|refresh[_-]?token|auth|signature|sig)=)[^&\s"'`)]+/gi,
  /((?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|authorization)["']?\s*[:=]\s*["']?)[^"'\s,;)}]+/gi,
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
];

const STACK_OR_CODE_PATTERN =
  /(\bat\s+[A-Za-z0-9_$.<>]+\s*\(|^\s*at\s+.*:\d+:\d+|\b(TypeError|ReferenceError|SyntaxError|RangeError|URIError|EvalError|DOMException|AbortError|SecurityError|IDBDatabase|NotFoundError|InvalidStateError|DataCloneError|NetworkError|ChunkLoadError)\b|\b[A-Z][A-Z0-9_]{3,}\b|\{\s*"(error|status|code|message|details|hint)"|\[object\s+\w+\]|\bHTTP\s*\d{3}\b|\(\s*\d{3}\s*\)|\bstatus\s*(code\s*)?\d{3}\b|https?:\/\/\S+|file:\/\/\S+)/i;

function extractRawMessage(error: unknown): string {
  if (typeof error === "string") return error.trim();
  if (error instanceof Error) return (error.message || error.name || "").trim();
  if (error && typeof error === "object") {
    const record = error as { message?: unknown; error_description?: unknown; error?: unknown };
    if (typeof record.message === "string" && record.message.trim()) return record.message.trim();
    if (typeof record.error_description === "string" && record.error_description.trim()) {
      return record.error_description.trim();
    }
    if (typeof record.error === "string" && record.error.trim()) return record.error.trim();
  }
  return "";
}

function extractErrorName(error: unknown): string {
  if (error instanceof Error && error.name) return error.name;
  if (error && typeof error === "object" && "name" in error) {
    const name = (error as { name?: unknown }).name;
    if (typeof name === "string" && name.trim()) return name.trim();
  }
  return typeof error;
}

/**
 * Scrubs secrets, tokens, emails, env var names, query params, and long note/body
 * text so console logs contain only safe diagnostic context.
 */
export function redactTechnicalText(input: string): string {
  let out = String(input || "").replace(/\r?\n/g, " ").trim();
  // Strip quoted blocks that could contain user note text or search queries.
  out = out.replace(/"[^"]{18,}"/g, '"[redacted-text]"');
  out = out.replace(/'[^']{18,}'/g, "'[redacted-text]'");
  out = out.replace(ENV_VAR_PATTERN, "[env-var]");
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, prefix) => {
      if (typeof prefix === "string" && prefix.length > 0 && prefix !== match) {
        return `${prefix}[redacted]`;
      }
      return "[redacted]";
    });
  }
  if (out.length > 240) {
    out = `${out.slice(0, 237)}...`;
  }
  return out;
}

/**
 * Logs technical detail to the console without exposing API keys, tokens,
 * emails, or user note text.
 */
export function logTechnicalError(scope: string, error: unknown): void {
  if (typeof console === "undefined" || typeof console.error !== "function") return;
  const name = redactTechnicalText(extractErrorName(error));
  const message = redactTechnicalText(extractRawMessage(error) || "(no detail)");
  const status =
    error && typeof error === "object" && "status" in error && typeof (error as { status?: unknown }).status === "number"
      ? (error as { status: number }).status
      : undefined;
  const detail: Record<string, unknown> = { scope, name, message };
  if (status !== undefined) detail.status = status;
  console.error("[Panga]", detail);
}

function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function hasEnvVarLeak(text: string): boolean {
  ENV_VAR_PATTERN.lastIndex = 0;
  return ENV_VAR_PATTERN.test(text);
}

function looksTechnical(text: string): boolean {
  if (!text) return true;
  if (hasEnvVarLeak(text)) return true;
  if (STACK_OR_CODE_PATTERN.test(text)) return true;
  if (/AIza|sk-|eyJ|Bearer\s|ghp_|ya29\./i.test(text)) return true;
  return false;
}

function normalizeAction(action?: string): string {
  const cleaned = (action || "").trim().replace(/\.+$/, "");
  return cleaned || "finish that";
}

function buildMessage(happened: string, safety: string, nextStep: string): string {
  return [happened, safety, nextStep]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
}

function extractWaitHint(raw: string): string | null {
  const match = raw.match(/\b(\d+)\s*(s|sec|secs|second|seconds|min|mins|minute|minutes)\b/i);
  if (!match) return null;
  const num = match[1];
  const unitRaw = match[2].toLowerCase();
  const unit = unitRaw.startsWith("m") ? (num === "1" ? "minute" : "minutes") : num === "1" ? "second" : "seconds";
  return `Wait ${num} ${unit} and try again.`;
}

function extractStatusCode(error: unknown, raw: string): number | null {
  if (error && typeof error === "object" && "status" in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number" && status >= 100 && status <= 599) return status;
  }
  const match = raw.match(/\b(400|401|403|404|408|409|413|415|422|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : null;
}

/**
 * Classifies any error into structured plain-English parts:
 * what happened, whether work is safe, and what to do next.
 */
export function describeUserError(
  error: unknown,
  context: UserErrorContext = {},
): FriendlyErrorDescription {
  const raw = extractRawMessage(error);
  const name = extractErrorName(error);
  const lower = `${name} ${raw}`.toLowerCase();
  const status = extractStatusCode(error, raw);
  const action = normalizeAction(context.action);
  const safety = context.safety ?? DEFAULT_SAFETY;
  const area = context.area ?? "general";

  // 1. Offline / network unreachable
  if (
    isBrowserOffline() ||
    /\b(failed to fetch|networkerror|network request failed|err_internet_disconnected|err_name_not_resolved|offline|load failed|unable to reach|fetch failed)\b/i.test(
      lower,
    )
  ) {
    const happened = `You're offline, so we couldn't ${action}.`;
    const nextStep = "Reconnect to the internet and try again.";
    return { kind: "offline", happened, safety, nextStep, message: buildMessage(happened, safety, nextStep) };
  }

  // 2. Full browser/device storage
  if (
    name === "QuotaExceededError" ||
    /\b(quotaexceedederror|quota exceeded|storage quota|storage is full|disk full|insufficient storage|no space left|out of space|exceeded the quota)\b/i.test(
      lower,
    )
  ) {
    const happened = `This device's storage is full, so we couldn't ${action}.`;
    const safe = context.safety ?? "Your older work is still safe on this device.";
    const nextStep = "Free up space or download a JSON backup in Settings, then try again.";
    return { kind: "storage_full", happened, safety: safe, nextStep, message: buildMessage(happened, safe, nextStep) };
  }

  // 3. Unconfigured Google Drive vs Cloud/Supabase (never reveal env var names)
  if (
    /vite_google_client_id/i.test(raw) ||
    (area === "drive" && /\bnot configured\b|\bisn't set up\b/i.test(lower)) ||
    /google (sign-in|drive) is not configured/i.test(lower)
  ) {
    const happened = "Google Drive isn't set up in this build yet.";
    const nextStep = "Keep using Panga on this device, or back up with Download JSON in Settings.";
    return {
      kind: "drive_unconfigured",
      happened,
      safety,
      nextStep,
      message: buildMessage(happened, safety, nextStep),
    };
  }

  if (
    /vite_supabase_/i.test(raw) ||
    /\b(cloud sync is not configured|account sign-in is not configured|people is not configured|supabase is not configured)\b/i.test(
      lower,
    )
  ) {
    const happened = "Account sync isn't set up in this build yet.";
    const nextStep = "Keep using Panga on this device, or back up with Download JSON in Settings.";
    return {
      kind: "cloud_unconfigured",
      happened,
      safety,
      nextStep,
      message: buildMessage(happened, safety, nextStep),
    };
  }

  // 4. Missing AI API key (distinct from invalid/rejected key)
  if (
    /\b(no api key|api key.*missing|missing.*api key|add your.*key|no ai key)\b/i.test(lower)
  ) {
    const happened = `No AI key is saved yet, so we couldn't ${action}.`;
    const nextStep = "Open Settings → AI assistant, add your key, and try again.";
    return { kind: "bad_ai_key", happened, safety, nextStep, message: buildMessage(happened, safety, nextStep) };
  }

  // 4b. Bad / rejected AI API key
  if (
    /\b(api_key_invalid|invalid api key|incorrect api key|invalid_api_key|api key.*invalid|check your.*ai key|key was rejected|unauthenticated.*api key)\b/i.test(
      lower,
    ) ||
    (area === "ai" && (status === 401 || status === 403 || /\bunauthorized|forbidden|invalid key|authentication\b/i.test(lower)))
  ) {
    const happened = `Your AI key wasn't accepted, so we couldn't ${action}.`;
    const nextStep = "Open Settings → AI, check or replace your key, and try again.";
    return { kind: "bad_ai_key", happened, safety, nextStep, message: buildMessage(happened, safety, nextStep) };
  }

  // 5. Google Drive disconnected / missing permission
  if (
    /\b(drive.*not connected|connect google drive|drive.*disconnected|not signed in to google|no google access token|permission was not granted|access_denied|google drive access)\b/i.test(
      lower,
    ) ||
    (area === "drive" && /\b(not signed in|sign in required|access token|unauthorized|forbidden|401|403)\b/i.test(lower) && !/expired/i.test(lower))
  ) {
    const happened = `Google Drive isn't connected, so we couldn't ${action}.`;
    const nextStep = "Connect Google Drive in Settings → Account, then try again.";
    return {
      kind: "drive_disconnected",
      happened,
      safety,
      nextStep,
      message: buildMessage(happened, safety, nextStep),
    };
  }

  // 6. Expired sign-in / session
  if (
    name === "DriveAuthExpiredError" ||
    /\b(jwt expired|session expired|token expired|sign-in expired|sign in expired|expired.*session|expired.*token|invalid refresh token|refresh_token_not_found|auth session missing|driveauthexpirederror|reconnect google drive)\b/i.test(
      lower,
    ) ||
    ((area === "auth" || area === "cloud" || area === "drive") && status === 401)
  ) {
    const isDrive = area === "drive" || /drive|google/i.test(lower);
    const happened = isDrive
      ? `Your Google Drive sign-in expired, so we couldn't ${action}.`
      : `Your sign-in expired, so we couldn't ${action}.`;
    const nextStep = isDrive
      ? "Reconnect Google Drive in Settings → Account and try again."
      : "Sign in again and try once more.";
    return { kind: "auth_expired", happened, safety, nextStep, message: buildMessage(happened, safety, nextStep) };
  }

  // 7. Common account auth messages
  if (/invalid login credentials|invalid email or password/i.test(lower)) {
    const happened = "That email or password didn't match.";
    const safe = "Nothing was changed.";
    const nextStep = "Check both fields and try again, or choose Forgot password.";
    return { kind: "validation", happened, safety: safe, nextStep, message: buildMessage(happened, safe, nextStep) };
  }
  if (/email not confirmed/i.test(lower)) {
    const happened = "Your email address isn't confirmed yet.";
    const safe = "Your account is saved.";
    const nextStep = "Open the confirmation link in your inbox, then sign in.";
    return { kind: "validation", happened, safety: safe, nextStep, message: buildMessage(happened, safe, nextStep) };
  }
  if (/user already registered|already exists/i.test(lower) && area === "auth") {
    const happened = "An account with that email already exists.";
    const safe = "Nothing was changed.";
    const nextStep = "Switch to Sign in instead, or reset your password.";
    return { kind: "validation", happened, safety: safe, nextStep, message: buildMessage(happened, safe, nextStep) };
  }
  if (/password should be at least|password.*too short/i.test(lower)) {
    const happened = "That password is too short.";
    const safe = "Nothing was changed.";
    const nextStep = "Use at least 6 characters and try again.";
    return { kind: "validation", happened, safety: safe, nextStep, message: buildMessage(happened, safe, nextStep) };
  }

  // 8. Rate limit / too many requests
  if (
    status === 429 ||
    /\b(rate limit|too many requests|resource_exhausted|quota.*exceeded.*minute|please wait \d+ ?s|cooldown|429)\b/i.test(
      lower,
    )
  ) {
    const happened = `Too many requests were sent, so we couldn't ${action}.`;
    const nextStep = extractWaitHint(raw) ?? "Wait a moment and try again.";
    return { kind: "rate_limit", happened, safety, nextStep, message: buildMessage(happened, safety, nextStep) };
  }

  // 9. File / backup format errors
  if (
    name === "SyntaxError" ||
    /\b(unexpected token|invalid json|json\.parse|not a valid.*backup|backup format|unsupported file|unsupported media|corrupt.*file|could not parse)\b/i.test(
      lower,
    ) ||
    status === 415
  ) {
    const happened =
      area === "backup"
        ? "That backup file couldn't be read."
        : `That file format isn't supported, so we couldn't ${action}.`;
    const safe = "Your existing work is safe and wasn't changed.";
    const nextStep =
      area === "backup"
        ? "Pick a valid Panga .json backup file and try again."
        : "Try a different file format or upload it directly to Google Drive.";
    return { kind: "file_format", happened, safety: safe, nextStep, message: buildMessage(happened, safe, nextStep) };
  }

  // 10. File too large
  if (status === 413 || /\b(file.*too large|payload too large|over the .* limit)\b/i.test(lower)) {
    const happened = `That file is too large, so we couldn't ${action}.`;
    const safe = "Your existing work is safe.";
    const nextStep = "Choose a smaller file and try again.";
    return { kind: "validation", happened, safety: safe, nextStep, message: buildMessage(happened, safe, nextStep) };
  }

  // 11. Permission / blocked browser feature
  if (
    status === 403 ||
    name === "SecurityError" ||
    /\b(permission denied|not allowed|blocked clipboard|pop-?ups?.*blocked|forbidden)\b/i.test(lower)
  ) {
    const happened = `Permission was blocked, so we couldn't ${action}.`;
    const nextStep =
      area === "clipboard"
        ? "Allow clipboard access in your browser, or copy the text manually."
        : "Check your browser or account permissions and try again.";
    return {
      kind: "permission_denied",
      happened,
      safety,
      nextStep,
      message: buildMessage(happened, safety, nextStep),
    };
  }

  // 12. Popup closed / cancelled by user
  if (/\b(popup_closed|closed by user|cancelled|canceled|aborted)\b/i.test(lower)) {
    const happened = `That was cancelled before we could ${action}.`;
    const nextStep = "Try again whenever you're ready.";
    return { kind: "validation", happened, safety, nextStep, message: buildMessage(happened, safety, nextStep) };
  }

  // 13. Already-friendly short plain-English message from app validation
  if (raw && !looksTechnical(raw) && raw.length <= 160) {
    const clean = raw.replace(/\s+/g, " ").trim();
    const withPeriod = /[.!?]$/.test(clean) ? clean : `${clean}.`;
    // If it already tells the user safety + next step, keep it concise.
    if (/safe|unchanged|try again|check|settings|reconnect|sign in/i.test(withPeriod)) {
      return {
        kind: "validation",
        happened: withPeriod,
        safety: "",
        nextStep: "",
        message: withPeriod,
      };
    }
    return {
      kind: "validation",
      happened: withPeriod,
      safety,
      nextStep: "Try again.",
      message: buildMessage(withPeriod, safety, "Try again."),
    };
  }

  // 14. Generic safe fallback — never leaks raw technical details
  const happened = `We couldn't ${action}.`;
  const nextStep =
    area === "drive"
      ? "Check your connection and Google Drive in Settings, then try again."
      : area === "ai"
        ? "Check your connection and AI settings, then try again."
        : "Try again in a moment.";
  return { kind: "unknown", happened, safety, nextStep, message: buildMessage(happened, safety, nextStep) };
}

/** Formats any error into one clear plain-English message safe for users. */
export function formatUserError(error: unknown, context: UserErrorContext = {}): string {
  return describeUserError(error, context).message;
}

/**
 * Logs technical detail safely (redacting keys, tokens, emails, and note text)
 * and returns the plain-English message for display in UI or toasts.
 */
export function reportUserError(error: unknown, context: UserErrorContext = {}): string {
  logTechnicalError(context.scope || context.action || "app", error);
  return formatUserError(error, context);
}

/**
 * Formats a clear result-named success message (e.g. "Task added to Today").
 */
export function formatSuccessMessage(result: string, destination?: string): string {
  const cleanResult = result.trim().replace(/\.+$/, "");
  const cleanDest = destination?.trim().replace(/\.+$/, "");
  if (cleanDest) return `${cleanResult} to ${cleanDest}`;
  return cleanResult;
}
