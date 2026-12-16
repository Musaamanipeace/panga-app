import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { resetGuestSession } from "../auth/session";
import { addClip, clearClips } from "../data/clips";
import { listAvailableShortcutTargets, matchesShortcutFilter } from "../data/shortcuts";
import { globalSearch } from "../search/search";
import { readFileSync } from "node:fs";
import { HOME_TABS, homeTabRoute, matchShortcut, normalizeHomeTabId, resolveHomeTab, SHORTCUT_ENTRIES } from "../shortcuts";

function ev(overrides: Partial<Parameters<typeof matchShortcut>[0]>) {
  return {
    code: "",
    key: "",
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    target: null,
    ...overrides,
  };
}

describe("shortcuts registry", () => {
  it("matches every home tab by e.code even if Mac Option key alters e.key", () => {
    const macAltChars: Record<string, string> = {
      KeyT: "†",
      KeyU: "¨",
      KeyL: "¬",
      KeyN: "˜",
      KeyR: "®",
      KeyC: "ç",
      KeyV: "√",
      KeyW: "∑",
    };

    expect(HOME_TABS.map((t) => t.id)).toEqual([
      "TaskFlow",
      "Notes",
      "Lists",
      "Links",
      "Clipboard",
      "Media",
      "Vocabulary",
      "Wheel Typer",
      "Daily insights",
      "Track record",
    ]);

    for (const tab of HOME_TABS) {
      const m = matchShortcut(ev({ altKey: true, code: tab.code, key: macAltChars[tab.code] }));
      expect(m).toEqual({ type: "tab", tabId: tab.id });
    }
    expect(matchShortcut(ev({ altKey: true, code: "KeyR", key: "®" }))).toEqual({
      type: "tab",
      tabId: "TaskFlow",
      route: "/home?tab=TaskFlow&view=reminders",
    });
    expect(homeTabRoute("Home")).toBe("/home?tab=Home");
    expect(homeTabRoute("TaskFlow")).toBe("/home?tab=TaskFlow");
    expect(homeTabRoute("Task lists")).toBe("/home?tab=TaskFlow");
    expect(homeTabRoute("Reminders")).toBe("/home?tab=TaskFlow&view=reminders");
    expect(homeTabRoute("Lists")).toBe("/home?tab=Lists");
    expect(homeTabRoute("Links")).toBe("/home?tab=Links");
    expect(homeTabRoute("Notes")).toBe("/home?tab=Notes");
    expect(normalizeHomeTabId("Task lists")).toBe("TaskFlow");
    expect(normalizeHomeTabId("Reminders")).toBe("TaskFlow");
    expect(normalizeHomeTabId("Lists")).toBe("Lists");
  });

  it("resolves bare /home to Home overview while keeping item deep links on TaskFlow and sets PWA start_url to Home", () => {
    expect(resolveHomeTab(new URLSearchParams(""))).toBe("Home");
    expect(resolveHomeTab(new URLSearchParams("capture=1"))).toBe("Home");
    expect(resolveHomeTab(new URLSearchParams("tab=Home"))).toBe("Home");
    expect(resolveHomeTab(new URLSearchParams("tab=TaskFlow"))).toBe("TaskFlow");
    expect(resolveHomeTab(new URLSearchParams("tab=Notes&note=n1"))).toBe("Notes");
    for (const key of ["task", "note", "link", "reminder", "list", "folder", "media", "clip", "vocab", "id", "view"]) {
      expect(resolveHomeTab(new URLSearchParams(`${key}=123`))).toBe("TaskFlow");
    }

    const viteConfigText = readFileSync("vite.config.ts", "utf8");
    expect(viteConfigText).toMatch(/start_url:\s*"\/home\?tab=Home"/);
  });

  it("matches Ctrl/Cmd+K and Alt+S for search", () => {
    expect(matchShortcut(ev({ ctrlKey: true, code: "KeyK", key: "k" }))).toEqual({ type: "search" });
    expect(matchShortcut(ev({ metaKey: true, code: "KeyK", key: "k" }))).toEqual({ type: "search" });
    expect(matchShortcut(ev({ altKey: true, code: "KeyS", key: "ß" }))).toEqual({ type: "search" });
  });

  it("matches ? for shortcuts only outside editable inputs", () => {
    expect(matchShortcut(ev({ key: "?", shiftKey: true, code: "Slash", target: { tagName: "BODY" } as unknown as EventTarget }))).toEqual({
      type: "shortcuts",
    });
    expect(matchShortcut(ev({ key: "?", shiftKey: true, code: "Slash", target: { tagName: "TEXTAREA" } as unknown as EventTarget }))).toBeNull();
    expect(matchShortcut(ev({ key: "?", shiftKey: true, code: "Slash", target: { tagName: "INPUT" } as unknown as EventTarget }))).toBeNull();
  });

  it("includes Voice dictation and all tabs in SHORTCUT_ENTRIES", () => {
    const keys = SHORTCUT_ENTRIES.map((s) => s.keys);
    expect(keys).toContain("Alt+T");
    expect(keys).toContain("Alt+U");
    expect(keys).not.toContain("Alt+P");
    expect(keys).toContain("Alt+S");
    expect(keys).toContain("Ctrl/Cmd+K");
    expect(keys).toContain("Alt+Shift+M");
    expect(keys).toContain("?");
  });

  it("exposes Vocabulary, Wheel Typer, tabs, Settings sections, and Customize Orb in globalSearch and shortcut targets without separate Panga apps", async () => {
    localStorage.clear();
    await resetGuestSession();
    await clearClips();
    await addClip("Deployment token", { title: "Prod token clip" });

    const vocabHits = await globalSearch("vocabulary");
    expect(
      vocabHits.some(
        (r) =>
          r.type === "tab" &&
          r.title === "Vocabulary" &&
          r.route === "/home?tab=Vocabulary" &&
          r.refToken === "[[ref:tab:Vocabulary|Vocabulary]]"
      )
    ).toBe(true);

    const wheelHits = await globalSearch("wheel typer");
    expect(
      wheelHits.some(
        (r) => r.type === "tab" && r.title === "Wheel Typer" && r.route === "/home?tab=Wheel%20Typer"
      )
    ).toBe(true);

    expect((await globalSearch("greengo")).some((r) => r.title === "Greengo")).toBe(false);
    expect((await globalSearch("sus-app")).some((r) => r.title === "Sus-app")).toBe(false);

    const orbSettingsHits = await globalSearch("orb");
    expect(orbSettingsHits.some((r) => r.type === "settings" && r.route === "/settings?section=orb")).toBe(true);
    expect(orbSettingsHits.some((r) => r.type === "settings" && r.route === "/customize")).toBe(true);

    const tabHits = await globalSearch("clipboard");
    expect(tabHits.some((r) => r.type === "tab" && r.route === "/home?tab=Clipboard")).toBe(true);

    const clipHits = await globalSearch("Prod token clip");
    expect(clipHits.some((r) => r.type === "file" && r.title === "Prod token clip" && r.route.startsWith("/home?tab=Clipboard&clip=") && r.refToken?.startsWith("[[ref:clip:"))).toBe(true);

    const targets = await listAvailableShortcutTargets();
    const tabTargets = targets.filter((t) => matchesShortcutFilter(t.kind, "tabs"));
    expect(tabTargets.map((t) => t.name)).toEqual(
      expect.arrayContaining(["Vocabulary", "Wheel Typer", "Notes", "Lists"])
    );
    expect(targets.map((t) => t.name)).not.toEqual(
      expect.arrayContaining(["Greengo", "Sus-app", "Offended", "Panga apps"])
    );
  });
});
