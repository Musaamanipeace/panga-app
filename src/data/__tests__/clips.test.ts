import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { addClip, clearClips, clipTitle, hasCustomClipTitle, listClips, updateClip } from "../clips";

describe("clipboard history", () => {
  beforeEach(async () => {
    await clearClips();
  });
  it("saves text, skips empty text and skips an immediate duplicate", async () => {
    expect(await addClip("   ")).toBe("empty");
    expect(await addClip("hello world")).toBe("saved");
    expect(await addClip("hello world")).toBe("duplicate");
    expect(await addClip("second")).toBe("saved");
    const clips = await listClips();
    expect(clips.map((c) => c.body)).toEqual(["second", "hello world"]);
    expect(clips.every((c) => c.category === "clipboard")).toBe(true);
  });

  it("supports optional custom titles, updateClip editing, and title-aware duplicate checks", async () => {
    expect(await addClip("[[ref:app:greengo|Greengo]]", { title: "Greengo shortcut" })).toBe("saved");
    // Same text + same title is duplicate
    expect(await addClip("[[ref:app:greengo|Greengo]]", { title: "Greengo shortcut" })).toBe("duplicate");
    // Same text + distinct custom title saves a distinct titled clip
    expect(await addClip("[[ref:app:greengo|Greengo]]", { title: "Launch Greengo" })).toBe("saved");

    const clips = await listClips();
    expect(clips).toHaveLength(2);
    expect(clips[0].title).toBe("Launch Greengo");
    expect(hasCustomClipTitle(clips[0])).toBe(true);

    await updateClip(clips[0].id, {
      title: "Greengo Daily",
      body: "[[ref:app:greengo|Greengo]]",
    });
    const updated = (await listClips()).find((c) => c.id === clips[0].id);
    expect(updated?.title).toBe("Greengo Daily");
    expect(hasCustomClipTitle(updated!)).toBe(true);

    // Clearing custom title reverts to auto-generated clipTitle(body)
    await updateClip(clips[0].id, { title: "   ", body: "Plain text body" });
    const untitled = (await listClips()).find((c) => c.id === clips[0].id);
    expect(untitled?.title).toBe("Plain text body");
    expect(hasCustomClipTitle(untitled!)).toBe(false);
  });

  it("makes short titles from the first line", () => {
    expect(clipTitle("line one\nline two")).toBe("line one");
    expect(clipTitle("x".repeat(100)).length).toBe(58);
  });
});
