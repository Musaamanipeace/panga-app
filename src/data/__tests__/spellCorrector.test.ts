import { describe, expect, it } from "vitest";
import {
  correctTextOffline,
  correctWordAtCaretOffline,
  findOfflineMisspellings,
  isKnownWordOffline,
  suggestOfflineCorrections,
} from "../spellCorrector";

describe("Offline spell correction engine", () => {
  it("recognizes inflected English words, contractions, and Panga terms", () => {
    expect(isKnownWordOffline("running")).toBe(true);
    expect(isKnownWordOffline("workspaces")).toBe(true);
    expect(isKnownWordOffline("don't")).toBe(true);
    expect(isKnownWordOffline("teh")).toBe(false);
    expect(isKnownWordOffline("definately")).toBe(false);
  });

  it("fixes misspellings offline while preserving case and leaving URLs, links, and emails untouched", () => {
    const input =
      "Teh meetng starts tommorow at https://example.com/teh [[note:n1|teh]] test@teh.org — definately dont forget!";
    const res = correctTextOffline(input);
    expect(res.fixedCount).toBeGreaterThanOrEqual(4);
    expect(res.correctedText).toContain("The");
    expect(res.correctedText).toContain("tomorrow");
    expect(res.correctedText).toContain("definitely");
    expect(res.correctedText).toContain("don't");
    // Preserved untouched spans:
    expect(res.correctedText).toContain("https://example.com/teh");
    expect(res.correctedText).toContain("[[note:n1|teh]]");
    expect(res.correctedText).toContain("test@teh.org");
  });

  it("corrects the word at caret or falls back to full text via correctWordAtCaretOffline", () => {
    const text = "I recieve teh update today";
    // Caret inside "recieve"
    const r1 = correctWordAtCaretOffline(text, 4, 4);
    expect(r1.nextText).toBe("I receive teh update today");
    expect(r1.corrected[0]).toEqual({ from: "recieve", to: "receive" });

    // Caret on already-valid "update" falls back to fixing remaining typos ("teh")
    const r2 = correctWordAtCaretOffline(r1.nextText, 16, 16);
    expect(r2.nextText).toBe("I receive the update today");

    expect(findOfflineMisspellings("writting")).toHaveLength(1);
    expect(suggestOfflineCorrections("Freind")[0]).toBe("Friend");
  });
});
