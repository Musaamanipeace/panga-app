// src/data/settings.ts
import { db, SETTINGS_KEYS } from "./db";
import { getAccountSetting, isAccountSettingKey, setAccountSetting } from "./accountSettings";

export { SETTINGS_KEYS };

export async function getSetting<T = any>(key: keyof typeof SETTINGS_KEYS | string): Promise<T | undefined> {
  if (!db.isOpen()) await db.open();
  const dbKey = (SETTINGS_KEYS as any)[key] || key;
  // BYOK keys and the AI provider/model are account-level, shared by every workspace.
  if (isAccountSettingKey(dbKey)) {
    const shared = getAccountSetting<T>(dbKey);
    if (shared !== undefined) return shared;
  }
  const row = await db.settings.get(dbKey);
  if (row?.value !== undefined && row?.value !== null) {
    if (isAccountSettingKey(dbKey)) setAccountSetting(dbKey, row.value);
    return row.value as T;
  }
  return undefined;
}

export async function setSetting(key: keyof typeof SETTINGS_KEYS | string, value: any): Promise<void> {
  if (!db.isOpen()) await db.open();
  const dbKey = (SETTINGS_KEYS as any)[key] || key;
  if (isAccountSettingKey(dbKey)) setAccountSetting(dbKey, value);
  await db.settings.put({ key: dbKey, value });
}

// ---------------------------------------------------------------------------
// AI multi-provider settings
// ---------------------------------------------------------------------------
export type AIProviderId = "gemini" | "openai" | "anthropic" | "xai" | "openrouter" | "groq";

export const AI_PROVIDER_IDS: AIProviderId[] = [
  "openrouter",
  "gemini",
  "openai",
  "anthropic",
  "xai",
  "groq",
];

export async function getAIProvider(): Promise<AIProviderId> {
  return (await getSetting<AIProviderId>("aiProvider")) ?? "openrouter";
}
export async function setAIProvider(p: AIProviderId): Promise<void> {
  await setSetting("aiProvider", p);
}

export async function getAIApiKey(provider: AIProviderId): Promise<string | null> {
  const direct = await getSetting<string>(`aiApiKey_${provider}`);
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  if (provider === "gemini") {
    const legacy = await getSetting<string>("geminiApiKey");
    if (typeof legacy === "string" && legacy.trim()) return legacy.trim();
  }
  return null;
}
export async function setAIApiKey(provider: AIProviderId, key: string): Promise<void> {
  const clean = key.trim();
  await setSetting(`aiApiKey_${provider}`, clean);
  if (provider === "gemini") {
    await setSetting("geminiApiKey", clean);
  }
}

export async function getAllAIApiKeys(): Promise<Record<AIProviderId, string>> {
  const entries = await Promise.all(
    AI_PROVIDER_IDS.map(async (id) => [id, (await getAIApiKey(id)) ?? ""] as const)
  );
  return Object.fromEntries(entries) as Record<AIProviderId, string>;
}

export async function findConfiguredAIProvider(): Promise<AIProviderId | null> {
  for (const id of AI_PROVIDER_IDS) {
    const key = await getAIApiKey(id);
    if (key) return id;
  }
  return null;
}

export async function getAIModel(provider: AIProviderId): Promise<string | null> {
  const val = await getSetting<string>(`aiModel_${provider}`);
  return typeof val === "string" && val.trim() ? val.trim() : null;
}
export async function setAIModel(provider: AIProviderId, model: string): Promise<void> {
  const clean = model.trim();
  if (!clean) {
    await deleteAIModel(provider);
    return;
  }
  await setSetting(`aiModel_${provider}`, clean);
}
export async function deleteAIModel(provider: AIProviderId): Promise<void> {
  if (!db.isOpen()) await db.open();
  const key = `aiModel_${provider}`;
  const { deleteAccountSetting } = await import("./accountSettings");
  deleteAccountSetting(key);
  await db.settings.delete(key);
}

// Keep Gemini helpers for backward compatibility
export async function getGeminiApiKey(): Promise<string | null> {
  return await getAIApiKey("gemini");
}
export async function setGeminiApiKey(key: string): Promise<void> {
  await setAIApiKey("gemini", key);
}
