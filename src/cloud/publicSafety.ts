// src/cloud/publicSafety.ts
// Client-side safety helpers for Stage F & G: secret scanning, URL protocol checks,
// avatar blob sizing (<= 100 KB), and safe public avatar URL generation.

import { getSupabaseClient } from "./client";
import { MAX_AVATAR_UPLOAD_BYTES, type PublicBundleCounts, type SecretScanHit } from "./publicTypes";

const SECRET_PATTERNS: Array<{ category: string; regex: RegExp }> = [
  { category: "Google API key", regex: /\bAIza[0-9A-Za-z_-]{20,}\b/g },
  { category: "API key (sk-)", regex: /\bsk-(?:proj-|ant-)?[0-9A-Za-z_-]{16,}\b/g },
  { category: "Groq API key", regex: /\bgsk_[0-9A-Za-z_-]{16,}\b/g },
  { category: "xAI API key", regex: /\bxai-[0-9A-Za-z_-]{16,}\b/g },
  { category: "GitHub token", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{20,}\b/g },
  { category: "GitHub fine-grained token", regex: /\bgithub_pat_[0-9A-Za-z_]{20,}\b/g },
  { category: "AWS access key", regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { category: "OAuth client secret", regex: /\bGOCSPX-[0-9A-Za-z_-]{16,}\b/g },
  { category: "Bearer token", regex: /\bBearer\s+[0-9A-Za-z._-]{24,}\b/g },
  { category: "JWT token", regex: /\beyJ[0-9A-Za-z_-]{10,}\.eyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\b/g },
  { category: "Private key block", regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g },
  {
    category: "Privileged database role key",
    regex: new RegExp(`\\b${["service", "role"].join("_")}\\b`, "g"),
  },
];

function maskMatch(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 8) return "••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function scanTextForSecrets(text: string, location = "content"): SecretScanHit[] {
  if (!text) return [];
  const hits: SecretScanHit[] = [];
  const seen = new Set<string>();
  for (const { category, regex } of SECRET_PATTERNS) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const preview = maskMatch(match[0]);
      const dedupeKey = `${category}|${location}|${preview}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        hits.push({ category, location, preview });
      }
      if (hits.length >= 25) return hits;
    }
  }
  return hits;
}

/**
 * Only allows http:, https:, and mailto: URLs for published links.
 * Returns normalized href string or null if rejected.
 */
export function isSafePublicUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function getPublicLinkDomain(raw: string): string {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "mailto:") return "email";
    return parsed.hostname.replace(/^www\./i, "") || parsed.protocol.replace(":", "");
  } catch {
    return "";
  }
}

export function getAvatarPublicUrl(avatarPath: string | null | undefined): string | null {
  if (!avatarPath) return null;
  const clean = avatarPath.trim();
  if (!clean) return null;
  if (/^https:\/\//i.test(clean)) return clean;
  const client = getSupabaseClient();
  if (!client) return null;
  const { data } = client.storage.from("avatars").getPublicUrl(clean);
  return data?.publicUrl ?? null;
}

/**
 * Converts a safe 256x256 canvas data URL into a Blob guaranteed to be <= 100 KB
 * (matching the Supabase `avatars` bucket limit).
 */
export async function dataUrlToAvatarBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  const initialBlob = await res.blob();
  if (initialBlob.size <= MAX_AVATAR_UPLOAD_BYTES && (initialBlob.type === "image/webp" || initialBlob.type === "image/jpeg" || initialBlob.type === "image/png")) {
    return initialBlob;
  }

  // Re-encode at progressively lower quality via canvas if over 100 KB.
  if (typeof document === "undefined") {
    throw new Error("Avatar exceeds 100 KB. Please choose a smaller image.");
  }
  const objectUrl = URL.createObjectURL(initialBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode avatar image."));
      el.src = objectUrl;
    });
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Image processing is unavailable in this browser.");
    ctx.drawImage(img, 0, 0, 256, 256);

    for (const mime of ["image/webp", "image/jpeg"] as const) {
      for (const quality of [0.8, 0.65, 0.5, 0.35]) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, mime, quality),
        );
        if (blob && blob.size <= MAX_AVATAR_UPLOAD_BYTES) return blob;
      }
    }
    throw new Error("Avatar could not be compressed under 100 KB.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function formatCountsSummary(counts: PublicBundleCounts | null | undefined): string {
  if (!counts) return "";
  const parts: string[] = [];
  const add = (key: keyof PublicBundleCounts, singular: string, plural: string) => {
    const n = Number(counts[key] ?? 0);
    if (n > 0) parts.push(`${n} ${n === 1 ? singular : plural}`);
  };
  add("tasks", "task", "tasks");
  add("notes", "note", "notes");
  add("lists", "list", "lists");
  add("links", "link", "links");
  add("clipboard", "clip", "clips");
  add("vocabulary", "word", "words");
  add("reminders", "reminder", "reminders");
  add("thoughts", "thought", "thoughts");
  add("dailyInsights", "insight", "insights");
  add("trackRecord", "completed", "completed");
  return parts.join(" · ");
}

export function formatShortRelativeDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}d ago`;
  try {
    return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return iso.slice(0, 10);
  }
}
