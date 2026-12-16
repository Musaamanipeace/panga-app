import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountDb } from "../accountDb";
import { clearAccountSettings } from "../accountSettings";
import { db, ensureSeedData, runInWorkspaceDb } from "../db";
import { collectGlobalVocabGroups } from "../globalWorkspace";
import { moveItemToWorkspace } from "../workspaceMove";
import { globalSearch } from "../../search/search";
import { loadReferenceIndex } from "../referenceRoutes";
import {
  addGreengoCase,
  addSusArgument,
  analyzeGreengoProblem,
  analyzeSusCase,
  approveGreengoSuggestion,
  approveSusSuggestion,
  createGreengoProblem,
  createSusCase,
  dismissGreengoSuggestion,
  dismissSusSuggestion,
  getGreengoProblem,
  getOfflineLexiconSize,
  getSusCase,
  INCOMPLETE_AI_DEFINITION_MESSAGE,
  IncompleteAiDefinitionError,
  listGreengoProblems,
  listSusCases,
  listVocabEntries,
  lookupDictionary,
  saveVocabWord,
  syncPendingVocabMeanings,
} from "../pangaApps";
import { lookupOfflineLexicon } from "../pangaAppsLexicon";
import { resetGuestSession } from "../../auth/session";
import { createWorkspace, deleteWorkspace, switchWorkspace } from "../workspaces";
import { DEFAULT_WORKSPACE_ID } from "../workspaceState";
import { exportSnapshot, importSnapshot } from "../../sync/snapshot";
import { mergeSnapshots } from "../../sync/googleDriveSync";
import { executeAgentAction, executeReadCalls, executeUiCalls } from "../../ai/agent";
import { clearAiStatsForTests } from "../../ai/gateway";
import { clearResolvedModelCache } from "../../ai/providers";
import { setAIApiKey, setAIModel, setAIProvider } from "../settings";
import { dictDb, setInstalledPackIds } from "../../dict/PangaDictDB";
import { sha256Hex } from "../../dict/installerCore";
import { installPackFromManifest } from "../../dict/packs";
import type { DictPackManifest } from "../../dict/packTypes";

beforeEach(async () => {
  localStorage.clear();
  clearAiStatsForTests();
  clearResolvedModelCache();
  clearAccountSettings();
  await resetGuestSession();
  await ensureSeedData();
  if (!dictDb.isOpen()) await dictDb.open();
  await Promise.all([
    db.vocabEntries.clear(),
    db.settings.clear(),
    accountDb.greengoProblems.clear(),
    accountDb.susCases.clear(),
    accountDb.vocabEntries.clear(),
    accountDb.dictionaryCache.clear(),
    dictDb.entries.clear(),
    dictDb.packs.clear(),
  ]);
  setInstalledPackIds([]);
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true, writable: true });
});

afterEach(async () => {
  vi.restoreAllMocks();
  clearAiStatsForTests();
  clearResolvedModelCache();
  clearAccountSettings();
  await switchWorkspace(DEFAULT_WORKSPACE_ID);
});

describe("Panga Apps (Greengo, Sus-app, Vocabulary & Dictionary)", () => {
  it("runs Greengo modes, cases, AI evaluation, suggestion approval/dismissal, and pending sharing status", async () => {
    const yesNo = await createGreengoProblem({
      statement: "Should we buy the used espresso machine?",
      mode: "yes_no",
    });
    expect(yesNo.options.map((o) => o.title)).toEqual(["Yes", "No"]);
    expect(yesNo.sharingStatus).toBe("pending_accounts");

    const yesOpt = yesNo.options[0];
    await addGreengoCase(yesNo.id, yesOpt.id, { side: "support", text: "Half price compared to new" });
    await addGreengoCase(yesNo.id, yesOpt.id, { side: "denounce", text: "No manufacturer warranty left" });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          analysis: {
            overallVerdict: "green",
            winningOptionId: yesOpt.id,
            explanation: "Savings outweigh warranty risk after a pressure test.",
            optionEvaluations: [
              { optionId: yesOpt.id, color: "green", summary: "Best value if boiler passes check" },
              { optionId: yesNo.options[1].id, color: "red", summary: "Overpriced to buy retail" },
            ],
            suggestedCases: [
              {
                optionId: yesOpt.id,
                side: "support",
                text: "Parts are widely available offline",
                rationale: "Easy repairability",
              },
              {
                optionId: yesOpt.id,
                side: "denounce",
                text: "May need immediate descaling service",
                rationale: "Hidden maintenance cost",
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const analyzed = await analyzeGreengoProblem(yesNo.id, yesOpt.id);
    expect(analyzed.verdictColor).toBe("green");
    expect(analyzed.options[0].color).toBe("green");
    expect(analyzed.options[1].color).toBe("red");
    expect(analyzed.pendingSuggestions).toHaveLength(2);

    const afterApprove = await approveGreengoSuggestion(yesNo.id, analyzed.pendingSuggestions[0].id);
    expect(afterApprove!.pendingSuggestions).toHaveLength(1);
    expect(afterApprove!.options[0].cases.some((c) => c.source === "ai_approved")).toBe(true);

    const afterDismiss = await dismissGreengoSuggestion(yesNo.id, afterApprove!.pendingSuggestions[0].id);
    expect(afterDismiss!.pendingSuggestions).toHaveLength(0);
  });

  it("runs Sus-app case creation, sus/not-sus arguments, and Red<->Blue sus-score", async () => {
    const sc = await createSusCase({
      subject: "Instant 400% yield crypto link",
      subjectType: "situation",
      claim: "Claims guaranteed zero-risk daily payouts",
    });
    await addSusArgument(sc.id, { side: "support", text: "Domain registered 2 days ago" });
    await addSusArgument(sc.id, { side: "non_support", text: "Friend says they saw an ad" });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          analysis: {
            susScore: 92,
            reasoning: "Unrealistic guaranteed return plus fresh domain is a classic red flag.",
            suggestedArguments: [
              { side: "support", text: "No verifiable audit or team identity", rationale: "Opacity risk" },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const scored = await analyzeSusCase(sc.id);
    expect(scored.susScore).toBe(92);
    expect(scored.scoreBand).toBe("red_flag");
    expect(scored.pendingSuggestions).toHaveLength(1);

    const approved = await approveSusSuggestion(sc.id, scored.pendingSuggestions[0].id);
    expect(approved!.arguments).toHaveLength(3);
    expect(approved!.pendingSuggestions).toHaveLength(0);

    // Clear low-score band check
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          analysis: {
            susScore: 14,
            reasoning: "Verified official domain and receipts.",
            suggestedArguments: [
              { side: "non_support", text: "Signed receipt matches invoice", rationale: "Authentic proof" },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    const cool = await analyzeSusCase(sc.id);
    expect(cool.scoreBand).toBe("clear");
    expect(cool.pendingSuggestions).toHaveLength(1);
    const dismissed = await dismissSusSuggestion(sc.id, cool.pendingSuggestions[0].id);
    expect(dismissed!.pendingSuggestions).toHaveLength(0);
  });

  it("auto-defines vocabulary from built-in offline lexicon, caches AI lookups, and resolves offline pending words on sync", async () => {
    expect(getOfflineLexiconSize()).toBeGreaterThanOrEqual(150);
    expect(lookupOfflineLexicon("denounced")?.word).toBe("denounce");

    // Offline auto-definition via built-in core lexicon
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true, writable: true });
    const offlineSaved = await saveVocabWord({ word: "candor", notes: "From team retro" });
    expect(offlineSaved.definitionStatus).toBe("ready");
    expect(offlineSaved.source).toBe("offline_lexicon");
    expect(offlineSaved.meaning.length).toBeGreaterThan(10);

    // Unknown word while offline -> pending fallback
    const pendingWord = await saveVocabWord({ word: "zephyrine" });
    expect(pendingWord.definitionStatus).toBe("pending");
    expect(pendingWord.source).toBe("pending");

    // Back online -> syncPendingVocabMeanings populates meaning & caches locally
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true, writable: true });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          definition: {
            word: "zephyrine",
            partOfSpeech: "adjective",
            meaning: "Resembling or carried by a gentle west breeze.",
            examples: ["A zephyrine draft cooled the porch."],
            synonyms: ["breezy", "gentle"],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const synced = await syncPendingVocabMeanings();
    expect(synced).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Subsequent offline lookup hits local IndexedDB cache without network
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true, writable: true });
    const cachedLookup = await lookupDictionary("zephyrine", { allowAi: false });
    expect(cachedLookup?.source).toBe("local_cache");
    expect(cachedLookup?.meaning).toContain("gentle west breeze");
  });

  it("handles acronyms, custom coined words, edited meanings, and AI re-definitions for new word senses", async () => {
    const { updateVocabEntry, retryVocabDefinition, searchDictionary } = await import("../pangaApps");
    const { normalizeDictWord } = await import("../pangaAppsLexicon");

    expect(normalizeDictWord("C++")).toBe("c++");
    expect(normalizeDictWord("TL;DR!")).toBe("tl;dr");

    // Save a custom coined/trend term offline and verify it enters offline dictionary search immediately
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true, writable: true });
    const coined = await saveVocabWord({
      word: "vibe coding",
      partOfSpeech: "trend",
      meaning: "Building software primarily by guiding AI prompts iteratively.",
      notes: "2025 tech trend",
    });
    expect(coined.source).toBe("user");
    expect(coined.definitionStatus).toBe("ready");

    const foundOffline = await searchDictionary("vibe coding", 10);
    expect(foundOffline.some((r) => r.word === "vibe coding" && r.meaning.includes("AI prompts"))).toBe(true);

    // Edit meaning and verify offline dictionary reflects the edited meaning
    const edited = await updateVocabEntry(coined.id, {
      meaning: "Rapidly prototyping apps via conversational AI prompts and iterative testing.",
    });
    expect(edited?.meaning).toContain("conversational AI prompts");
    const refreshedSearch = await lookupDictionary("vibe coding", { allowAi: false });
    expect(refreshedSearch?.meaning).toContain("conversational AI prompts");

    // New meaning of an existing word via forceAi re-definition
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true, writable: true });
    const cook = await saveVocabWord({
      word: "cook",
      partOfSpeech: "verb",
      meaning: "To prepare food with heat.",
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          definition: {
            word: "cook",
            partOfSpeech: "slang",
            meaning: "To perform effortlessly well or create something impressive.",
            examples: ["Let her cook on the final presentation."],
            synonyms: ["excel", "dominate"],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    const updatedSense = await retryVocabDefinition(cook.id, {
      forceAi: true,
      context: "modern internet slang meaning",
    });
    expect(updatedSense.partOfSpeech).toBe("slang");
    expect(updatedSense.meaning).toContain("perform effortlessly well");
  });

  it("organizes vocabulary per workspace, supports Global aggregation, move, search, snapshot round-trip, and legacy migration", async () => {
    const g = await createGreengoProblem({ statement: "Relocate workshop?", mode: "yes_no" });
    const s = await createSusCase({ subject: "Supplier B", subjectType: "product", claim: "Suspiciously cheap copper" });
    const mainVocab = await saveVocabWord({ word: "acumen" });

    const ws = await createWorkspace("Side Studio");
    try {
      await switchWorkspace(ws.id);
      expect((await listGreengoProblems()).map((x) => x.id)).toContain(g.id);
      expect((await listSusCases()).map((x) => x.id)).toContain(s.id);
      // Isolated inside Side Studio: Main word is not in Side Studio's log
      expect(await listVocabEntries()).toHaveLength(0);

      const studioVocab = await saveVocabWord({ word: "candor" });
      expect((await listVocabEntries()).map((x) => x.word)).toEqual(["candor"]);

      // Back in Main (Global): listVocabEntries() sees Main only, while collectGlobalVocabGroups() sees all logs per workspace
      await switchWorkspace(DEFAULT_WORKSPACE_ID);
      expect((await listVocabEntries()).map((x) => x.word)).toEqual(["acumen"]);

      const globalGroups = await collectGlobalVocabGroups();
      expect(globalGroups).toHaveLength(2);
      expect(globalGroups.find((grp) => grp.isMain)?.entries.map((v) => v.word)).toEqual(["acumen"]);
      expect(globalGroups.find((grp) => grp.workspace.id === ws.id)?.entries.map((v) => v.word)).toEqual(["candor"]);

      // Cross-workspace search and reference index attach owning workspaceId
      const hits = await globalSearch("candor");
      expect(hits.some((h) => h.title === "candor" && h.workspaceId === ws.id && !h.skipWorkspaceSwitch)).toBe(true);
      const refIdx = await loadReferenceIndex();
      expect(refIdx.byKey.get(`vocab:${studioVocab.id}`)?.workspaceId).toBe(ws.id);

      // Move vocabulary entry from Main to Side Studio
      const moved = await moveItemToWorkspace({
        kind: "vocab",
        id: mainVocab.id,
        sourceWorkspaceId: DEFAULT_WORKSPACE_ID,
        targetWorkspaceId: ws.id,
      });
      expect(moved).toBe(true);
      expect(await listVocabEntries()).toHaveLength(0);
      expect((await listVocabEntries(ws.id)).map((x) => x.word).sort()).toEqual(["acumen", "candor"]);

      // Snapshot export/import preserves per-workspace vocabulary
      const snap = await exportSnapshot();
      expect(snap.accountData?.greengoProblems).toHaveLength(1);
      expect(snap.accountData?.susCases).toHaveLength(1);
      expect(snap.accountData?.vocabEntries).toBeUndefined();

      await accountDb.greengoProblems.clear();
      await accountDb.susCases.clear();
      await runInWorkspaceDb(ws.id, (conn) => conn.vocabEntries.clear());
      await importSnapshot(snap);
      expect(await listGreengoProblems()).toHaveLength(1);
      expect(await listSusCases()).toHaveLength(1);
      expect((await listVocabEntries(ws.id)).map((x) => x.word).sort()).toEqual(["acumen", "candor"]);

      // Legacy accountData.vocabEntries in an older remote backup automatically migrates into Main on merge + import
      const remoteSnap = structuredClone(snap);
      remoteSnap.accountData!.vocabEntries = [
        {
          id: "remote-legacy-v1",
          word: "corroborate",
          normalizedWord: "corroborate",
          partOfSpeech: "verb",
          meaning: "Confirm or give support to.",
          examples: [],
          synonyms: ["verify"],
          notes: "",
          source: "offline_lexicon",
          definitionStatus: "ready",
          learnedDate: "2026-12-06",
          createdAt: Date.now(),
          updatedAt: Date.now(),
          syncStatus: "synced",
        },
      ];
      const merged = mergeSnapshots(snap, remoteSnap);
      expect(merged.accountData?.vocabEntries).toBeUndefined();
      const mergedMainVocab = merged.workspaces?.items.find((w) => w.id === DEFAULT_WORKSPACE_ID)?.data.vocabEntries;
      expect(mergedMainVocab?.some((v) => v.word === "corroborate")).toBe(true);

      // Legacy rows in accountDb.vocabEntries auto-migrate to Main
      await accountDb.vocabEntries.put({
        id: "legacy-local-v1",
        word: "lucid",
        normalizedWord: "lucid",
        partOfSpeech: "adjective",
        meaning: "Expressed clearly.",
        examples: [],
        synonyms: ["clear"],
        notes: "",
        source: "offline_lexicon",
        definitionStatus: "ready",
        learnedDate: "2026-12-06",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        syncStatus: "synced",
      });
      const mainAfterMigration = await listVocabEntries(DEFAULT_WORKSPACE_ID);
      expect(mainAfterMigration.some((v) => v.word === "lucid")).toBe(true);
      expect(await accountDb.vocabEntries.count()).toBe(0);
    } finally {
      await switchWorkspace(DEFAULT_WORKSPACE_ID);
      await deleteWorkspace(ws.id);
    }
  });

  it("integrates Greengo, Sus-app, and Vocabulary with AI assistant READ, UI, and confirmation ACTION + Undo", async () => {
    const createG = await executeAgentAction({
      type: "create_greengo_problem",
      description: "Create decision",
      data: { statement: "Adopt new ERP?", mode: "yes_no" },
    });
    const problem = (await listGreengoProblems())[0];
    expect(problem.statement).toBe("Adopt new ERP?");

    const addOpt = await executeAgentAction({
      type: "add_greengo_option",
      description: "Add pilot option",
      data: { problemId: problem.id, title: "30-day pilot" },
    });
    expect((await getGreengoProblem(problem.id))!.options).toHaveLength(3);
    await addOpt.undo!();
    expect((await getGreengoProblem(problem.id))!.options).toHaveLength(2);

    const createS = await executeAgentAction({
      type: "create_sus_case",
      description: "Create Sus case",
      data: { subject: "Caller ID 000", subjectType: "person", claim: "Asks for PIN over phone" },
    });
    const susCase = (await listSusCases())[0];
    await executeAgentAction({
      type: "add_sus_argument",
      description: "Add red flag",
      data: { caseId: susCase.id, side: "support", text: "Banks never request PINs" },
    });
    expect((await getSusCase(susCase.id))!.arguments).toHaveLength(1);

    const saveV = await executeAgentAction({
      type: "save_vocab_word",
      description: "Save dichotomy",
      data: { word: "dichotomy" },
    });
    expect((await listVocabEntries())[0].meaning.length).toBeGreaterThan(10);

    const readOut = await executeReadCalls([
      { tool: "list_greengo_problems" },
      { tool: "list_sus_cases" },
      { tool: "list_vocabulary" },
      { tool: "lookup_dictionary", word: "acuity" },
    ]);
    expect(readOut).toContain("Adopt new ERP?");
    expect(readOut).toContain("Caller ID 000");
    expect(readOut).toContain("dichotomy");
    expect(readOut).toContain("Sharpness or keenness");

    const nav = vi.fn();
    const uiRes = executeUiCalls(
      [
        { tool: "navigate", tab: "Wheel Typer" },
        { tool: "navigate", tab: "Vocabulary" },
      ],
      nav
    );
    expect(uiRes).toEqual(["Opened Wheel Typer", "Opened Vocabulary"]);
    expect(nav).toHaveBeenNthCalledWith(1, "/home?tab=Wheel%20Typer");
    expect(nav).toHaveBeenNthCalledWith(2, "/home?tab=Vocabulary");

    await saveV.undo!();
    await createS.undo!();
    await createG.undo!();
    expect(await listVocabEntries()).toHaveLength(0);
    expect(await listSusCases()).toHaveLength(0);
    expect(await listGreengoProblems()).toHaveLength(0);
  });

  it("never caches cut-off AI definitions, replaces bad cached entries, and keeps pending queue moving except on rate limits (E.1-E.5)", async () => {
    await setAIProvider("openai");
    await setAIApiKey("openai", "sk-test");
    await setAIModel("openai", "gpt-4o-mini");

    // E.1: Cut-off JSON reply fails cleanly with user-friendly message and is NOT cached
    const cutOffSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"word":"adversary","partOfSpeech":"noun","meaning":"One who' } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    await expect(lookupDictionary("adversary", { allowAi: true })).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof IncompleteAiDefinitionError &&
        err.message === INCOMPLETE_AI_DEFINITION_MESSAGE
    );
    expect(cutOffSpy).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("panga.ai.define_cache.v1")).toBeNull();
    expect(await accountDb.dictionaryCache.get("adversary")).toBeUndefined();

    // E.2: A bad entry previously stored in panga.ai.define_cache.v1 is deleted and replaced by a good one
    vi.restoreAllMocks();
    localStorage.setItem(
      "panga.ai.define_cache.v1",
      JSON.stringify({
        "define:adversary::": {
          res: {
            text: '{"word":"adversary","meaning":"Unterminated',
            provider: "openai",
            model: "gpt-4o-mini",
          },
          ts: Date.now(),
        },
      })
    );
    const replaceSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  word: "adversary",
                  partOfSpeech: "noun",
                  meaning: "One's opponent in a contest, conflict, or dispute.",
                  examples: ["She respected her longtime adversary on the court."],
                  synonyms: ["opponent", "rival", "foe"],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const defined = await lookupDictionary("adversary", { forceAi: true });
    expect(defined?.meaning).toContain("opponent");
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    const savedCacheRaw = localStorage.getItem("panga.ai.define_cache.v1") ?? "";
    expect(savedCacheRaw).toContain("opponent in a contest");
    expect(savedCacheRaw).not.toContain("Unterminated");

    // E.3: With three pending words and the first failing with an incomplete reply, the other two are defined
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true, writable: true });
    const w1 = await saveVocabWord({ word: "quixoticx" });
    const w2 = await saveVocabWord({ word: "ephemeralx" });
    const w3 = await saveVocabWord({ word: "taciturnx" });
    expect([w1.definitionStatus, w2.definitionStatus, w3.definitionStatus]).toEqual([
      "pending",
      "pending",
      "pending",
    ]);

    vi.restoreAllMocks();
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true, writable: true });
    const queueSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ role?: string; content: string }>;
      };
      const prompt =
        body.messages.find((m) => m.role === "user")?.content ??
        body.messages.map((m) => m.content).join("\n");
      if (prompt.includes('"quixoticx"')) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"word":"quixoticx","meaning":"cut off' } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (prompt.includes('"ephemeralx"')) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    word: "ephemeralx",
                    partOfSpeech: "adjective",
                    meaning: "Lasting for a very short time.",
                    examples: ["Dew is ephemeralx in morning sun."],
                    synonyms: ["fleeting", "brief"],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  word: "taciturnx",
                  partOfSpeech: "adjective",
                  meaning: "Reserved or uncommunicative in speech.",
                  examples: ["A taciturnx witness answered briefly."],
                  synonyms: ["quiet", "reticent"],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const synced = await syncPendingVocabMeanings();
    expect(synced).toBe(2);
    expect(queueSpy).toHaveBeenCalledTimes(3);

    const allAfterQueue = await listVocabEntries();
    const after1 = allAfterQueue.find((v) => v.id === w1.id)!;
    const after2 = allAfterQueue.find((v) => v.id === w2.id)!;
    const after3 = allAfterQueue.find((v) => v.id === w3.id)!;
    expect(after1.definitionStatus).toBe("pending");
    expect(after2.definitionStatus).toBe("ready");
    expect(after2.meaning).toContain("short time");
    expect(after3.definitionStatus).toBe("ready");
    expect(after3.meaning).toContain("uncommunicative");

    // E.4: A rate limit still stops the run immediately
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true, writable: true });
    await saveVocabWord({ word: "languidx" });
    await saveVocabWord({ word: "alacrityx" });
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true, writable: true });

    vi.restoreAllMocks();
    const rlSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "Requests per day (RPD) limit reached" } }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "3600" },
      })
    );

    const syncedOnRateLimit = await syncPendingVocabMeanings();
    expect(syncedOnRateLimit).toBe(0);
    // Only the first pending word hits fetch; remaining words are not requested after 429
    expect(rlSpy).toHaveBeenCalledTimes(1);

    // E.5: A word found in an installed pack makes no AI request
    const fixtureLines = readFileSync(
      path.resolve(__dirname, "../../dict/__tests__/fixtures/oewn-excerpt.ndjson"),
      "utf8"
    )
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const packText = `${fixtureLines.join("\n")}\n`;
    const packGz = gzipSync(new TextEncoder().encode(packText));
    const packSha = await sha256Hex(packGz);
    const packManifest: DictPackManifest = {
      id: "oewn-en",
      version: "2024",
      title: "English (Open English WordNet)",
      domain: "language",
      lang: "en",
      entries: fixtureLines.length,
      bytes: packGz.byteLength,
      installedBytes: packText.length,
      license: {
        name: "CC BY 4.0",
        url: "https://creativecommons.org/licenses/by/4.0/",
        attribution: "Open English WordNet contributors (CC BY 4.0)",
      },
      baseUrl: "https://example.invalid/dict",
      chunks: [{ file: "oewn-en/chunk-000.ndjson.gz", bytes: packGz.byteLength, sha256: packSha }],
    };
    await installPackFromManifest(packManifest, {
      useWorker: false,
      bypassWifiCheck: true,
      fetchChunk: async () => packGz,
    });

    vi.restoreAllMocks();
    const noAiSpy = vi.spyOn(globalThis, "fetch");
    const packLookup = await lookupDictionary("photosynthesis", { allowAi: true });
    expect(packLookup?.source).toBe("pack");
    expect(packLookup?.meaning).toMatch(/carbon dioxide/i);
    const savedFromPack = await saveVocabWord({ word: "barometer" });
    expect(savedFromPack.definitionStatus).toBe("ready");
    expect(noAiSpy).not.toHaveBeenCalled();
  });
});
