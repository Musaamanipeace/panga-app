import { describe, expect, it } from "vitest";
import { type Action, current, initialState, reduce, type State } from "../core";

const run = (s: State, ...actions: Action[]) => actions.reduce(reduce, s);

describe("wheel core", () => {
  it("wraps movement both ways", () => {
    expect(current(run(initialState("x"), { type: "move", steps: -1 }))).toBe("z");
    expect(current(run(initialState("x"), { type: "move", steps: 27 }))).toBe("b");
  });

  it("capitalises sentence starts only", () => {
    for (const t of ["", "Hi. ", "Hi\n"]) expect(current(initialState(t))).toBe("A");
    for (const t of ["Hi ", "3."]) expect(current(initialState(t))).toBe("a");
  });

  it("inserts at the cursor", () => {
    const s = run(initialState("ac", 1), { type: "select" }, { type: "space" }, { type: "newline" });
    expect(s.text).toBe("aa \nc");
    expect(s.cursor).toBe(4);
  });

  it("cycles layers and resets the highlight", () => {
    const s = run(initialState(), { type: "move", steps: 3 }, { type: "layer", steps: -1 });
    expect([s.layer, s.index]).toEqual(["emoji", 0]);
  });

  it("deletes a whole emoji and is safe at the start", () => {
    expect(reduce(initialState("a❤️"), { type: "delete" }).text).toBe("a");
    expect(reduce(initialState("a👍b", 3), { type: "delete" }).text).toBe("ab");
    expect(reduce(initialState("ab", 0), { type: "delete" }).text).toBe("ab");
  });

  it("clamps the cursor", () => {
    expect(initialState("ab", 9).cursor).toBe(2);
  });

  it("accepts a suggestion one notch back and lets punctuation replace its space", () => {
    let s = reduce(initialState("Ha"), { type: "suggest", words: ["habari"], start: "b" });
    s = reduce(reduce(s, { type: "move", steps: -1 }), { type: "select" });
    expect(s.text).toBe("Habari ");
    s = reduce({ ...s, layer: "symbols", index: 0, words: [] }, { type: "select" });
    expect(s.text).toBe("Habari. ");
  });

  it("moves the cursor left and right across graphemes, clamps bounds, and clears suggestion pick", () => {
    let s = reduce(initialState("a👍b", 4), { type: "suggest", words: ["hello"] });
    s = reduce(s, { type: "move", steps: -1 });
    expect(s.pick).toBe(1);

    // Step left across 'b' -> cursor at index 3, pick cleared
    s = reduce(s, { type: "cursor", steps: -1 });
    expect(s.cursor).toBe(3);
    expect(s.pick).toBe(0);

    // Step left across multi-code-unit emoji '👍' -> cursor at index 1
    s = reduce(s, { type: "cursor", steps: -1 });
    expect(s.cursor).toBe(1);

    // Clamps cleanly at 0 and at text.length
    expect(reduce(s, { type: "cursor", steps: -5 }).cursor).toBe(0);
    expect(reduce(s, { type: "cursor", steps: 10 }).cursor).toBe(4);
    expect(reduce(s, { type: "cursor", steps: 0 })).toBe(s);
  });
});
