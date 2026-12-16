// src/data/accountDb.ts
// Account-level IndexedDB store for reminders and reminder folders so reminders
// persist and fire across every workspace belonging to the active account.

import Dexie, { type Table } from "dexie";
import { getSessionUserId } from "../auth/sessionUserId";
import { showToast } from "../components/ui";
import { getAccountSetting, setAccountSetting } from "./accountSettings";
import type {
  DailyInsightReport,
  DictionaryCacheEntry,
  GreengoProblem,
  OffendedEntry,
  Reminder,
  ReminderFolder,
  SusCase,
  VocabEntry,
} from "./db";
import { listWorkspaces, workspaceDbSuffix } from "./workspaceState";
import { attachDexieHistoryHooks, withoutHistory } from "./historyCore";
import { planTableDelta, stableDeepEqual } from "./dbDeltaHelper";

export const REMINDERS_MIGRATED_KEY = "remindersMigrated_v1";
export const WORKSPACE_REMINDERS_MOVED_KEY = "remindersMovedToAccount";

export interface AccountDataDump {
  reminders: Reminder[];
  reminderFolders: ReminderFolder[];
  dailyInsights?: DailyInsightReport[];
  greengoProblems?: GreengoProblem[];
  susCases?: SusCase[];
  vocabEntries?: VocabEntry[];
  dictionaryCache?: DictionaryCacheEntry[];
  offendedEntries?: OffendedEntry[];
}

export function getAccountDbName(): string {
  const userId = getSessionUserId();
  return `panga-account-${userId ?? "guest"}`;
}

class AccountDB extends Dexie {
  reminders!: Table<Reminder, string>;
  reminderFolders!: Table<ReminderFolder, string>;
  dailyInsights!: Table<DailyInsightReport, string>;
  greengoProblems!: Table<GreengoProblem, string>;
  susCases!: Table<SusCase, string>;
  vocabEntries!: Table<VocabEntry, string>;
  dictionaryCache!: Table<DictionaryCacheEntry, string>;
  offendedEntries!: Table<OffendedEntry, string>;

  constructor() {
    super(getAccountDbName());
    this.version(1).stores({
      reminders: "id, folderId, triggerAt, status, updatedAt, syncStatus",
      reminderFolders: "id, parentFolderId, order, updatedAt, syncStatus",
    });
    this.version(2).stores({
      reminders: "id, folderId, triggerAt, status, updatedAt, syncStatus, externalUid",
      reminderFolders: "id, parentFolderId, order, updatedAt, syncStatus",
    });
    this.version(3).stores({
      reminders: "id, folderId, triggerAt, status, updatedAt, syncStatus, externalUid",
      reminderFolders: "id, parentFolderId, order, updatedAt, syncStatus",
      dailyInsights: "id, cycleKey, generatedAt, updatedAt",
    });
    this.version(4).stores({
      reminders: "id, folderId, triggerAt, status, updatedAt, syncStatus, externalUid",
      reminderFolders: "id, parentFolderId, order, updatedAt, syncStatus",
      dailyInsights: "id, cycleKey, generatedAt, updatedAt",
      greengoProblems: "id, mode, verdictColor, createdAt, updatedAt, syncStatus",
      susCases: "id, subjectType, susScore, createdAt, updatedAt, syncStatus",
      vocabEntries: "id, normalizedWord, learnedDate, definitionStatus, createdAt, updatedAt, syncStatus",
      dictionaryCache: "wordKey, word, updatedAt",
    });
    this.version(5).stores({
      reminders: "id, folderId, triggerAt, status, updatedAt, syncStatus, externalUid",
      reminderFolders: "id, parentFolderId, order, updatedAt, syncStatus",
      dailyInsights: "id, cycleKey, generatedAt, updatedAt",
      greengoProblems: "id, mode, verdictColor, createdAt, updatedAt, syncStatus",
      susCases: "id, subjectType, susScore, createdAt, updatedAt, syncStatus",
      vocabEntries: "id, normalizedWord, learnedDate, definitionStatus, createdAt, updatedAt, syncStatus",
      dictionaryCache: "wordKey, word, updatedAt",
      offendedEntries: "id, status, severity, occurredOn, updatedAt, createdAt",
    });
    attachDexieHistoryHooks(this, "account", () => null);
  }
}

export let accountDb: AccountDB = new AccountDB();

let migrationInFlight: { dbName: string; promise: Promise<void> } | null = null;

/**
 * Closes and recreates the account-level Dexie instance for the current session user.
 * Called on account/session switches — NOT when switching workspaces.
 */
export async function switchAccountDb(): Promise<void> {
  migrationInFlight = null;
  try {
    if (accountDb && accountDb.isOpen()) {
      await accountDb.close();
    }
  } catch (e) {
    console.warn("[reminders] switchAccountDb close error:", e);
  }
  accountDb = new AccountDB();
  try {
    await accountDb.open();
  } catch (e) {
    console.warn("[reminders] switchAccountDb open error:", e);
  }
}

function pickNewer<T extends { updatedAt?: number }>(current: T | undefined, incoming: T): T {
  if (!current) return incoming;
  return (incoming.updatedAt ?? 0) > (current.updatedAt ?? 0) ? incoming : current;
}

/**
 * One-time idempotent migration copying legacy per-workspace reminders and
 * reminder folders into the account-level DB without deleting legacy data.
 */
export async function migrateWorkspaceRemindersToAccount(): Promise<void> {
  if (getAccountSetting<boolean>(REMINDERS_MIGRATED_KEY)) return;

  try {
    if (!accountDb.isOpen()) await accountDb.open();

    const workspaces = listWorkspaces();
    const userId = getSessionUserId();
    const base = userId ? `panga-db-${userId}` : "panga-db-guest";

    const existingReminders = await accountDb.reminders.toArray();
    const existingFolders = await accountDb.reminderFolders.toArray();

    const mergedReminders = new Map<string, Reminder>(existingReminders.map((r) => [r.id, r]));
    const mergedFolders = new Map<string, ReminderFolder>(existingFolders.map((f) => [f.id, f]));

    let migratedCount = 0;

    for (const w of workspaces) {
      const wsDbName = `${base}${workspaceDbSuffix(w.id)}`;
      const exists = await Dexie.exists(wsDbName);
      if (!exists) continue;

      const tmp = new Dexie(wsDbName);
      try {
        await tmp.open();
        const tableNames = new Set(tmp.tables.map((t) => t.name));

        if (tableNames.has("reminderFolders")) {
          const rows = (await tmp.table("reminderFolders").toArray()) as ReminderFolder[];
          for (const folder of rows) {
            if (!folder || typeof folder.id !== "string") continue;
            mergedFolders.set(folder.id, pickNewer(mergedFolders.get(folder.id), folder));
            migratedCount++;
          }
        }

        if (tableNames.has("reminders")) {
          const rows = (await tmp.table("reminders").toArray()) as Reminder[];
          for (const rem of rows) {
            if (!rem || typeof rem.id !== "string") continue;
            const stamped: Reminder = rem.workspaceId ? rem : { ...rem, workspaceId: w.id };
            const prev = mergedReminders.get(stamped.id);
            const chosen = pickNewer(prev, stamped);
            mergedReminders.set(
              stamped.id,
              chosen.workspaceId ? chosen : { ...chosen, workspaceId: prev?.workspaceId ?? stamped.workspaceId }
            );
            migratedCount++;
          }
        }

        if (tableNames.has("settings")) {
          await tmp.table("settings").put({ key: WORKSPACE_REMINDERS_MOVED_KEY, value: true });
        }
      } finally {
        tmp.close();
      }
    }

    if (mergedReminders.size > 0 || mergedFolders.size > 0) {
      await withoutHistory(async () => {
        await accountDb.transaction("rw", [accountDb.reminders, accountDb.reminderFolders], async () => {
          if (mergedFolders.size > 0) {
            await accountDb.reminderFolders.bulkPut([...mergedFolders.values()]);
          }
          if (mergedReminders.size > 0) {
            await accountDb.reminders.bulkPut([...mergedReminders.values()]);
          }
        });
      });
    }

    setAccountSetting(REMINDERS_MIGRATED_KEY, true);

    if (migratedCount > 0 && typeof window !== "undefined") {
      window.dispatchEvent(new Event("panga-data-updated"));
    }
  } catch (e) {
    console.warn("[reminders] migrateWorkspaceRemindersToAccount error:", e);
    showToast("Couldn't move reminders. Your existing reminders are safe.", "error");
  }
}

/** Opens accountDb if needed and ensures the one-time workspace migration has run. */
export async function ensureAccountDbReady(): Promise<void> {
  if (!accountDb.isOpen()) await accountDb.open();
  if (getAccountSetting<boolean>(REMINDERS_MIGRATED_KEY)) return;

  const targetName = accountDb.name;
  if (!migrationInFlight || migrationInFlight.dbName !== targetName) {
    const promise = migrateWorkspaceRemindersToAccount().finally(() => {
      if (migrationInFlight?.dbName === targetName) {
        migrationInFlight = null;
      }
    });
    migrationInFlight = { dbName: targetName, promise };
  }
  await migrationInFlight.promise;
}

export async function exportAccountDbState(): Promise<AccountDataDump> {
  await ensureAccountDbReady();
  const [reminders, reminderFolders, dailyInsights, greengoProblems, susCases, vocabEntries, dictionaryCache, offendedEntries] =
    await Promise.all([
      accountDb.reminders.toArray(),
      accountDb.reminderFolders.toArray(),
      accountDb.dailyInsights.toArray().catch(() => [] as DailyInsightReport[]),
      accountDb.greengoProblems.toArray().catch(() => [] as GreengoProblem[]),
      accountDb.susCases.toArray().catch(() => [] as SusCase[]),
      accountDb.vocabEntries.toArray().catch(() => [] as VocabEntry[]),
      accountDb.dictionaryCache.toArray().catch(() => [] as DictionaryCacheEntry[]),
      accountDb.offendedEntries.toArray().catch(() => [] as OffendedEntry[]),
    ]);
  return {
    reminders,
    reminderFolders,
    ...(dailyInsights.length > 0 ? { dailyInsights } : {}),
    ...(greengoProblems.length > 0 ? { greengoProblems } : {}),
    ...(susCases.length > 0 ? { susCases } : {}),
    ...(vocabEntries.length > 0 ? { vocabEntries } : {}),
    ...(dictionaryCache.length > 0 ? { dictionaryCache } : {}),
    ...(offendedEntries.length > 0 ? { offendedEntries } : {}),
  };
}

export async function importAccountDbState(data: Partial<AccountDataDump>): Promise<void> {
  if (!accountDb.isOpen()) await accountDb.open();
  const reminders = Array.isArray(data.reminders) ? data.reminders : [];
  const reminderFolders = Array.isArray(data.reminderFolders) ? data.reminderFolders : [];
  const dailyInsights = Array.isArray(data.dailyInsights) ? data.dailyInsights : [];
  const greengoProblems = Array.isArray(data.greengoProblems) ? data.greengoProblems : [];
  const susCases = Array.isArray(data.susCases) ? data.susCases : [];
  const vocabEntries = Array.isArray(data.vocabEntries) ? data.vocabEntries : [];
  const dictionaryCache = Array.isArray(data.dictionaryCache) ? data.dictionaryCache : [];
  const offendedEntries = Array.isArray(data.offendedEntries) ? data.offendedEntries : [];

  await withoutHistory(async () => {
    await accountDb.transaction(
      "rw",
      [
        accountDb.reminders,
        accountDb.reminderFolders,
        accountDb.dailyInsights,
        accountDb.greengoProblems,
        accountDb.susCases,
        accountDb.vocabEntries,
        accountDb.dictionaryCache,
        accountDb.offendedEntries,
      ],
      async () => {
        await accountDb.reminders.clear();
        await accountDb.reminderFolders.clear();
        await accountDb.dailyInsights.clear();
        await accountDb.greengoProblems.clear();
        await accountDb.susCases.clear();
        await accountDb.vocabEntries.clear();
        await accountDb.dictionaryCache.clear();
        await accountDb.offendedEntries.clear();
        if (reminderFolders.length > 0) await accountDb.reminderFolders.bulkPut(reminderFolders);
        if (reminders.length > 0) await accountDb.reminders.bulkPut(reminders);
        if (dailyInsights.length > 0) await accountDb.dailyInsights.bulkPut(dailyInsights);
        if (greengoProblems.length > 0) await accountDb.greengoProblems.bulkPut(greengoProblems);
        if (susCases.length > 0) await accountDb.susCases.bulkPut(susCases);
        if (vocabEntries.length > 0) await accountDb.vocabEntries.bulkPut(vocabEntries);
        if (dictionaryCache.length > 0) await accountDb.dictionaryCache.bulkPut(dictionaryCache);
        if (offendedEntries.length > 0) await accountDb.offendedEntries.bulkPut(offendedEntries);
      }
    );
  });
}

export async function mergeAccountDbState(data: Partial<AccountDataDump>): Promise<void> {
  if (!accountDb.isOpen()) await accountDb.open();
  const incomingReminders = Array.isArray(data.reminders) ? data.reminders : [];
  const incomingFolders = Array.isArray(data.reminderFolders) ? data.reminderFolders : [];
  const incomingInsights = Array.isArray(data.dailyInsights) ? data.dailyInsights : [];
  const incomingGreengo = Array.isArray(data.greengoProblems) ? data.greengoProblems : [];
  const incomingSus = Array.isArray(data.susCases) ? data.susCases : [];
  const incomingVocab = Array.isArray(data.vocabEntries) ? data.vocabEntries : [];
  const incomingDictCache = Array.isArray(data.dictionaryCache) ? data.dictionaryCache : [];
  const incomingOffended = Array.isArray(data.offendedEntries) ? data.offendedEntries : [];

  if (
    incomingReminders.length === 0 &&
    incomingFolders.length === 0 &&
    incomingInsights.length === 0 &&
    incomingGreengo.length === 0 &&
    incomingSus.length === 0 &&
    incomingVocab.length === 0 &&
    incomingDictCache.length === 0 &&
    incomingOffended.length === 0
  ) {
    return;
  }

  await withoutHistory(async () => {
    await accountDb.transaction(
      "rw",
      [
        accountDb.reminders,
        accountDb.reminderFolders,
        accountDb.dailyInsights,
        accountDb.greengoProblems,
        accountDb.susCases,
        accountDb.vocabEntries,
        accountDb.dictionaryCache,
        accountDb.offendedEntries,
      ],
      async () => {
        if (incomingFolders.length > 0) {
          const existing = await accountDb.reminderFolders.toArray();
          const map = new Map<string, ReminderFolder>(existing.map((f) => [f.id, f]));
          for (const f of incomingFolders) {
            if (!f || typeof f.id !== "string") continue;
            map.set(f.id, pickNewer(map.get(f.id), f));
          }
          await accountDb.reminderFolders.bulkPut([...map.values()]);
        }
        if (incomingReminders.length > 0) {
          const existing = await accountDb.reminders.toArray();
          const map = new Map<string, Reminder>(existing.map((r) => [r.id, r]));
          for (const r of incomingReminders) {
            if (!r || typeof r.id !== "string") continue;
            map.set(r.id, pickNewer(map.get(r.id), r));
          }
          await accountDb.reminders.bulkPut([...map.values()]);
        }
        if (incomingInsights.length > 0) {
          const existing = await accountDb.dailyInsights.toArray();
          const map = new Map<string, DailyInsightReport>(existing.map((i) => [i.id, i]));
          for (const item of incomingInsights) {
            if (!item || typeof item.id !== "string") continue;
            map.set(item.id, pickNewer(map.get(item.id), item));
          }
          await accountDb.dailyInsights.bulkPut([...map.values()]);
        }
        if (incomingGreengo.length > 0) {
          const existing = await accountDb.greengoProblems.toArray();
          const map = new Map<string, GreengoProblem>(existing.map((g) => [g.id, g]));
          for (const item of incomingGreengo) {
            if (!item || typeof item.id !== "string") continue;
            map.set(item.id, pickNewer(map.get(item.id), item));
          }
          await accountDb.greengoProblems.bulkPut([...map.values()]);
        }
        if (incomingSus.length > 0) {
          const existing = await accountDb.susCases.toArray();
          const map = new Map<string, SusCase>(existing.map((s) => [s.id, s]));
          for (const item of incomingSus) {
            if (!item || typeof item.id !== "string") continue;
            map.set(item.id, pickNewer(map.get(item.id), item));
          }
          await accountDb.susCases.bulkPut([...map.values()]);
        }
        if (incomingVocab.length > 0) {
          const existing = await accountDb.vocabEntries.toArray();
          const map = new Map<string, VocabEntry>(existing.map((v) => [v.id, v]));
          for (const item of incomingVocab) {
            if (!item || typeof item.id !== "string") continue;
            map.set(item.id, pickNewer(map.get(item.id), item));
          }
          await accountDb.vocabEntries.bulkPut([...map.values()]);
        }
        if (incomingDictCache.length > 0) {
          const existing = await accountDb.dictionaryCache.toArray();
          const map = new Map<string, DictionaryCacheEntry>(existing.map((d) => [d.wordKey, d]));
          for (const item of incomingDictCache) {
            if (!item || typeof item.wordKey !== "string") continue;
            map.set(item.wordKey, pickNewer(map.get(item.wordKey), item));
          }
          await accountDb.dictionaryCache.bulkPut([...map.values()]);
        }
        if (incomingOffended.length > 0) {
          const existing = await accountDb.offendedEntries.toArray();
          const map = new Map<string, OffendedEntry>(existing.map((o) => [o.id, o]));
          for (const item of incomingOffended) {
            if (!item || typeof item.id !== "string") continue;
            map.set(item.id, pickNewer(map.get(item.id), item));
          }
          await accountDb.offendedEntries.bulkPut([...map.values()]);
        }
      }
    );
  });
}

export interface AccountDeltaResult {
  changedStores: string[];
  changedIds: string[];
  held: Array<{ store: string; id: string; op: "upsert" | "delete"; row?: any; deletedAt?: number; base?: any }>;
}

const ACCOUNT_DELTA_TABLES: Array<{ name: keyof AccountDataDump; keyField: string }> = [
  { name: "reminderFolders", keyField: "id" },
  { name: "reminders", keyField: "id" },
  { name: "dailyInsights", keyField: "id" },
  { name: "greengoProblems", keyField: "id" },
  { name: "susCases", keyField: "id" },
  { name: "vocabEntries", keyField: "id" },
  { name: "dictionaryCache", keyField: "wordKey" },
  { name: "offendedEntries", keyField: "id" },
];

export async function applyAccountDbDelta(
  data: Partial<AccountDataDump>,
  opts?: {
    tombstones?: Record<string, number>;
    isHeld?: (store: string, id: string) => boolean;
  }
): Promise<AccountDeltaResult> {
  if (!accountDb.isOpen()) await accountDb.open();
  const changedStores = new Set<string>();
  const changedIds = new Set<string>();
  const held: AccountDeltaResult["held"] = [];

  await withoutHistory(async () => {
    await accountDb.transaction(
      "rw",
      [
        accountDb.reminders,
        accountDb.reminderFolders,
        accountDb.dailyInsights,
        accountDb.greengoProblems,
        accountDb.susCases,
        accountDb.vocabEntries,
        accountDb.dictionaryCache,
        accountDb.offendedEntries,
      ],
      async () => {
        for (const spec of ACCOUNT_DELTA_TABLES) {
          const table = (accountDb as any)[spec.name] as Table<any, string> | undefined;
          if (!table) continue;
          const localRows = await table.toArray();
          const remoteRows = Array.isArray(data[spec.name]) ? (data[spec.name] as any[]) : [];
          const plan = planTableDelta({
            tableName: spec.name,
            keyField: spec.keyField,
            scope: "account",
            workspaceId: null,
            localRows,
            remoteRows,
            tombstones: opts?.tombstones,
            isHeld: opts?.isHeld ? (id) => opts.isHeld!(spec.name, id) : undefined,
          });
          if (plan.toPut.length > 0) {
            await table.bulkPut(plan.toPut);
          }
          if (plan.toDelete.length > 0) {
            await table.bulkDelete(plan.toDelete);
          }
          for (const h of plan.held) {
            held.push({ store: spec.name, ...h });
          }
          if (plan.changedIds.length > 0) {
            changedStores.add(spec.name);
            for (const id of plan.changedIds) changedIds.add(id);
          }
        }
      }
    );
  });

  return {
    changedStores: [...changedStores],
    changedIds: [...changedIds],
    held,
  };
}

export async function applySingleAccountRecordDelta(params: {
  store: string;
  id: string;
  op: "upsert" | "delete";
  row?: any;
  /** Local row when the update was held. If it has changed since, nothing is written. */
  base?: any;
}): Promise<boolean | "edited"> {
  const { store, id, op, row, base } = params;
  if (!accountDb.isOpen()) await accountDb.open();
  const table = (accountDb as any)[store] as Table<any, string> | undefined;
  if (!table) return false;
  if (!stableDeepEqual(await table.get(id), base)) return "edited";
  await withoutHistory(async () => {
    if (op === "delete") {
      await table.delete(id);
    } else if (row) {
      await table.put(row);
    }
  });
  return true;
}

export async function hasAccountData(): Promise<boolean> {
  await ensureAccountDbReady();
  const [remCount, folderCount, insightCount, greengoCount, susCount, vocabCount, offendedCount] = await Promise.all([
    accountDb.reminders.count(),
    accountDb.reminderFolders.count(),
    accountDb.dailyInsights.count().catch(() => 0),
    accountDb.greengoProblems.count().catch(() => 0),
    accountDb.susCases.count().catch(() => 0),
    accountDb.vocabEntries.count().catch(() => 0),
    accountDb.offendedEntries.count().catch(() => 0),
  ]);
  return (
    remCount > 0 ||
    folderCount > 0 ||
    insightCount > 0 ||
    greengoCount > 0 ||
    susCount > 0 ||
    vocabCount > 0 ||
    offendedCount > 0
  );
}

export async function clearAccountDbData(): Promise<void> {
  migrationInFlight = null;
  if (!accountDb.isOpen()) await accountDb.open();
  await withoutHistory(async () => {
    await accountDb.transaction(
      "rw",
      [
        accountDb.reminders,
        accountDb.reminderFolders,
        accountDb.dailyInsights,
        accountDb.greengoProblems,
        accountDb.susCases,
        accountDb.vocabEntries,
        accountDb.dictionaryCache,
        accountDb.offendedEntries,
      ],
      async () => {
        await accountDb.reminders.clear();
        await accountDb.reminderFolders.clear();
        await accountDb.dailyInsights.clear();
        await accountDb.greengoProblems.clear();
        await accountDb.susCases.clear();
        await accountDb.vocabEntries.clear();
        await accountDb.dictionaryCache.clear();
        await accountDb.offendedEntries.clear();
      }
    );
  });
}
