import { beforeEach, describe, expect, it } from "vitest";
import { loadPack, predict } from "../predict";
import {
  clearWheelStorage,
  learnWord,
  loadDraft,
  loadLearned,
  saveDraft,
} from "../storage";

const pack = { words: ["the", "habari", "hapa", "hello"], next: { za: ["leo"] } };

describe("wheel predictor", () => {
  beforeEach(() => localStorage.clear());

  it("completes a partial word and picks the next letter", () => {
    expect(predict(pack, "Ha")).toEqual({ words: ["habari", "hapa"], start: "b" });
  });

  it("suggests the following word after a space", () => {
    expect(predict(pack, "habari za ").words).toEqual(["leo"]);
  });

  it("ranks learned words first", () => {
    learnWord("sw", "hodi");
    learnWord("sw", "hodi");
    expect(predict(pack, "h", loadLearned("sw")).words[0]).toBe("hodi");
    expect(loadLearned("en")).toEqual({});
  });

  it("loads both language packs", async () => {
    expect((await loadPack("en")).words.length).toBeGreaterThan(100);
    expect((await loadPack("sw")).words.length).toBeGreaterThan(100);
  });

  it("keeps drafts apart per slot and per account", () => {
    saveDraft("tab", "one");
    expect(loadDraft("window")).toBe("");
    localStorage.setItem("panga_session_user_id", "someone-else");
    expect(loadDraft("tab")).toBe("");
    saveDraft("tab", "two");
    clearWheelStorage();
    expect(loadDraft("tab")).toBe("");
    localStorage.removeItem("panga_session_user_id");
    expect(loadDraft("tab")).toBe("one");
  });
});
