import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { resetGuestSession } from "../auth/session";
import { addClip, clearClips } from "../data/clips";
import { listAvailableShortcutTargets, matchesShortcutFilter } from "../data/shortcuts";
import { globalSearch } from "../search/search";
import { readFileSync } from "node:fs";
import { HOME_TABS, homeTabRoute, normalizeHomeTabId, resolveHomeTab } from "../shortcuts";

describe("home tabs & routes registry", () => {
  it("lists every Home tab and resolves canonical tab names and routes", () => {
    expect(HOME_TABS.map((t) => t.id)).toEqual([
      "Assistant",
      "TaskFlow",
      "Notes",
      "Thoughts",
      "Lists",
      "Links",
      "Clipboard",
      "Media",
      "Vocabulary",
      "Wheel Typer",
      "Daily insights",
      "Track record",
      "People",
    ]);

    expect(homeTabRoute("Home")).toBe("/home?tab=Home");
    expect(homeTabRoute("Assistant")).toBe("/home?tab=Assistant");
    expect(homeTabRoute("TaskFlow")).toBe("/home?tab=TaskFlow");
    expect(homeTabRoute("Task lists")).toBe("/home?tab=TaskFlow");
    expect(homeTabRoute("Reminders")).toBe("/home?tab=TaskFlow&view=reminders");
    expect(homeTabRoute("Thoughts")).toBe("/home?tab=Thoughts");
    expect(homeTabRoute("Lists")).toBe("/home?tab=Lists");
    expect(homeTabRoute("Links")).toBe("/home?tab=Links");
    expect(homeTabRoute("Notes")).toBe("/home?tab=Notes");
    expect(normalizeHomeTabId("Task lists")).toBe("TaskFlow");
    expect(normalizeHomeTabId("Reminders")).toBe("TaskFlow");
    expect(normalizeHomeTabId("thought train")).toBe("Thoughts");
    expect(normalizeHomeTabId("Lists")).toBe("Lists");
  });

  it("resolves bare /home to Home overview while keeping item deep links on TaskFlow and sets PWA start_url to Home", () => {
    expect(resolveHomeTab(new URLSearchParams(""))).toBe("Home");
    expect(resolveHomeTab(new URLSearchParams("capture=1"))).toBe("Home");
    expect(resolveHomeTab(new URLSearchParams("tab=Home"))).toBe("Home");
    expect(resolveHomeTab(new URLSearchParams("tab=TaskFlow"))).toBe("TaskFlow");
    expect(resolveHomeTab(new URLSearchParams("tab=Notes&note=n1"))).toBe("Notes");
    expect(resolveHomeTab(new URLSearchParams("thought=t1"))).toBe("Thoughts");
    for (const key of ["task", "note", "link", "reminder", "list", "folder", "media", "clip", "vocab", "id", "view"]) {
      expect(resolveHomeTab(new URLSearchParams(`${key}=123`))).toBe("TaskFlow");
    }

    const viteConfigText = readFileSync("vite.config.ts", "utf8");
    expect(viteConfigText).toMatch(/start_url:\s*"\/home\?tab=Home"/);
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
