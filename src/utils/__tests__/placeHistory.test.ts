import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearPlaceHistory,
  consumeBackPlace,
  getPlaceHistoryStack,
  MAX_PLACE_HISTORY,
  peekBackPlace,
  PLACE_HISTORY_STORAGE_KEY,
  recordPlaceNavigation,
  resetPlaceHistoryCacheForTests,
  resolvePlace,
} from "../placeHistory";

beforeEach(() => {
  sessionStorage.clear();
  clearPlaceHistory();
  resetPlaceHistoryCacheForTests();
});

describe("placeHistory", () => {
  it("normalizes /home bare URL as Home and keeps item deep links on TaskFlow", () => {
    expect(resolvePlace("/home", "")).toEqual({
      key: "home:Home",
      label: "Home",
      url: "/home",
    });
    expect(resolvePlace("/home", "?task=t1")).toEqual({
      key: "home:TaskFlow",
      label: "TaskFlow",
      url: "/home?task=t1",
    });
    expect(resolvePlace("/home", "?tab=TaskFlow&folder=f1")).toEqual({
      key: "home:TaskFlow",
      label: "TaskFlow",
      url: "/home?tab=TaskFlow&folder=f1",
    });
    expect(resolvePlace("/home", "?tab=Home")).toEqual({
      key: "home:Home",
      label: "Home",
      url: "/home?tab=Home",
    });
    expect(resolvePlace("/settings", "?section=ai")).toEqual({
      key: "settings",
      label: "Settings",
      url: "/settings?section=ai",
    });
    expect(resolvePlace("/")).toBeNull();
  });

  it("handles Vocabulary -> Settings -> Back -> Vocabulary and earlier place without ping-pong", () => {
    recordPlaceNavigation("/home", "?tab=Notes&folder=f1");
    recordPlaceNavigation("/home", "?tab=Vocabulary&list=v2");
    recordPlaceNavigation("/settings", "?section=ai");

    expect(peekBackPlace()).toEqual({
      key: "home:Vocabulary",
      label: "Vocabulary",
      url: "/home?tab=Vocabulary&list=v2",
    });

    const firstBack = consumeBackPlace();
    expect(firstBack?.url).toBe("/home?tab=Vocabulary&list=v2");
    // Landing back on Vocabulary does not push Settings back onto the stack (no ping-pong).
    recordPlaceNavigation("/home", "?tab=Vocabulary&list=v2");
    expect(peekBackPlace()).toEqual({
      key: "home:Notes",
      label: "Notes",
      url: "/home?tab=Notes&folder=f1",
    });

    const secondBack = consumeBackPlace();
    expect(secondBack?.url).toBe("/home?tab=Notes&folder=f1");
    recordPlaceNavigation("/home", "?tab=Notes&folder=f1");
    expect(peekBackPlace()).toBeNull();
  });

  it("updates same-place parameters in place without pushing a duplicate entry", () => {
    recordPlaceNavigation("/home", "?tab=Vocabulary");
    recordPlaceNavigation("/home", "?tab=Vocabulary&folder=root");
    recordPlaceNavigation("/home", "?tab=Vocabulary&folder=sub&view=saved");
    expect(getPlaceHistoryStack()).toEqual([]);

    recordPlaceNavigation("/settings");
    recordPlaceNavigation("/settings", "?section=ai");
    expect(getPlaceHistoryStack()).toEqual([
      {
        key: "home:Vocabulary",
        label: "Vocabulary",
        url: "/home?tab=Vocabulary&folder=sub&view=saved",
      },
    ]);
  });

  it("caps the stack at 20 places and preserves stack across simulated page reload", () => {
    const places = [
      "/home?tab=Home",
      "/home?tab=TaskFlow",
      "/home?tab=Notes",
      "/home?tab=Lists",
      "/home?tab=Links",
      "/home?tab=Clipboard",
      "/home?tab=Media",
      "/home?tab=Vocabulary",
      "/home?tab=Wheel%20Typer",
      "/home?tab=Daily%20insights",
      "/home?tab=Track%20record",
      "/settings",
      "/profile",
      "/customize",
    ];
    for (let i = 0; i < 25; i++) {
      const target = places[i % places.length];
      const [pathname, search = ""] = target.split("?");
      recordPlaceNavigation(pathname, search ? `?${search}` : "");
    }
    expect(getPlaceHistoryStack().length).toBe(MAX_PLACE_HISTORY);
    expect(sessionStorage.getItem(PLACE_HISTORY_STORAGE_KEY)).toBeTruthy();

    // Simulate reload: clear memory cache, re-record current route, stack remains intact.
    const topBeforeReload = peekBackPlace();
    resetPlaceHistoryCacheForTests();
    const cur = places[24 % places.length];
    const [curPath, curSearch = ""] = cur.split("?");
    recordPlaceNavigation(curPath, curSearch ? `?${curSearch}` : "");
    expect(peekBackPlace()).toEqual(topBeforeReload);
    expect(getPlaceHistoryStack().length).toBe(MAX_PLACE_HISTORY);

    clearPlaceHistory();
    expect(peekBackPlace()).toBeNull();
    expect(sessionStorage.getItem(PLACE_HISTORY_STORAGE_KEY)).toBeNull();
  });
});
