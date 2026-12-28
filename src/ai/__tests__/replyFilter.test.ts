import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as chatMod from "../chat";
import { parseAgentReply, runAgentTurn } from "../agent";
import { parseLocalModelReply } from "../local/toolAdapters";
import { setLocalAiModeEnabled } from "../local/models";
import {
  filterAssistantReply,
  filterStreamingPreview,
  UNUSABLE_REPLY_MESSAGE,
  userAskedForJson,
} from "../replyFilter";

afterEach(() => {
  vi.restoreAllMocks();
  setLocalAiModeEnabled(false);
  localStorage.clear();
});

describe("Stage 1: replyFilter (users never see code)", () => {
  // Exact 5 rows from panga-assistant-plan.md
  it("handles bare JSON tool call: hides raw JSON and proposes the action", () => {
    const raw = '{"name":"create_task","arguments":{"title":"Call mum"}}';

    const shared = filterAssistantReply(raw);
    expect(shared.cleanText).toBe("");
    expect(shared.actions).toHaveLength(1);
    expect(shared.actions[0]).toMatchObject({
      type: "create_task",
      data: { title: "Call mum" },
    });

    // Both local and online readers share the exact same behavior.
    const online = parseAgentReply(raw);
    expect(online.cleanText).toBe("");
    expect(online.actions).toHaveLength(1);

    const local = parseLocalModelReply(raw, null, new Set(["create_task"]));
    expect(local.cleanText).toBe("");
    expect(local.actions).toHaveLength(1);
  });

  it('handles bare Pythonic call [create_task(title="Call mum")]: hides raw text and proposes the action', () => {
    const raw = '[create_task(title="Call mum")]';

    const online = parseAgentReply(raw);
    expect(online.cleanText).toBe("");
    expect(online.actions).toHaveLength(1);
    expect(online.actions[0]).toMatchObject({
      type: "create_task",
      data: { title: "Call mum" },
    });

    // Also handles parentheses inside quoted argument values and unbracketed calls.
    const withParens = 'create_task(title="Buy milk (2L)")';
    const local = parseLocalModelReply(withParens, null, new Set(["create_task"]));
    expect(local.cleanText).toBe("");
    expect(local.actions).toHaveLength(1);
    expect(local.actions[0].data.title).toBe("Buy milk (2L)");
  });

  it('unwraps JSON answer {"response":"Hello!"} to plain text with no action', () => {
    const raw = '{"response":"Hello!"}';

    const online = parseAgentReply(raw);
    expect(online.cleanText).toBe("Hello!");
    expect(online.actions).toHaveLength(0);
    expect(online.reads).toHaveLength(0);
    expect(online.uiCalls).toHaveLength(0);

    const fenced = '```json\n{"response":"Hello!"}\n```';
    expect(parseLocalModelReply(fenced, null).cleanText).toBe("Hello!");
  });

  it("hides cut-off <tool_call>{... and performs no action", () => {
    const raw = '<tool_call>{"name":"create_task","arguments":{"title":"Call mum';

    const online = parseAgentReply(raw);
    expect(online.cleanText).toBe("");
    expect(online.actions).toHaveLength(0);
    expect(online.hadToolMarkup).toBe(true);
    expect(online.invalidIssues.length).toBeGreaterThan(0);

    const local = parseLocalModelReply(raw, null, new Set(["create_task"]));
    expect(local.cleanText).toBe("");
    expect(local.actions).toHaveLength(0);
    expect(local.hadToolMarkup).toBe(true);

    // Also catches cut-off <|tool_call_start|>, cut-off bare JSON, and cut-off ACTION:{...
    expect(filterAssistantReply('<|tool_call_start|>[create_task(title="Call').cleanText).toBe("");
    expect(filterAssistantReply('{"name":"create_task","arg').cleanText).toBe("");
    expect(filterAssistantReply('ACTION:{"type":"create_task","data":{"title":"Hi').cleanText).toBe("");
  });

  it("parses ACTION:{...} with nothing raw shown and action proposed", () => {
    const raw = 'ACTION:{"type":"create_task","description":"Add task","data":{"title":"Call mum"}}';

    const online = parseAgentReply(raw);
    expect(online.cleanText).toBe("");
    expect(online.actions).toHaveLength(1);
    expect(online.actions[0].type).toBe("create_task");
  });

  it("hides unrecognised/malformed tool calls and OpenAI wrapper formats", () => {
    expect(parseAgentReply('{"name":"fly_to_mars","arguments":{"speed":9}}').cleanText).toBe("");
    expect(parseAgentReply('[delete_everything(all=true)]').cleanText).toBe("");
    expect(parseAgentReply('ACTION:{"type":"not_a_tool","data":{}}').cleanText).toBe("");
    expect(parseAgentReply('ACTION:{broken json').cleanText).toBe("");

    const openaiWrap = parseAgentReply(
      '{"tool_calls":[{"function":{"name":"create_task","arguments":"{\\"title\\":\\"Buy tea\\"}"}}]}'
    );
    expect(openaiWrap.cleanText).toBe("");
    expect(openaiWrap.actions).toHaveLength(1);
    expect(openaiWrap.actions[0].data.title).toBe("Buy tea");
  });

  it("strips non-tool special tokens while preserving tool markers during parsing", () => {
    const raw =
      '<|im_start|>assistant\n<think>Thinking</think>Sure!\n<|tool_call_start|>[create_task(title="Buy bread")]<|tool_call_end|><|im_end|>';

    const parsed = parseLocalModelReply(raw, null, new Set(["create_task"]));
    expect(parsed.cleanText).toBe("Sure!");
    expect(parsed.actions).toHaveLength(1);
    expect(parsed.actions[0].data.title).toBe("Buy bread");
  });

  it("keeps JSON the user actually asked for, and hides raw tool JSON", () => {
    expect(userAskedForJson("Reply in JSON")).toBe(true);
    expect(userAskedForJson("Give me a JSON example of a user profile")).toBe(true);
    expect(userAskedForJson("Format this as JSON")).toBe(true);
    expect(userAskedForJson("Stop giving me JSON")).toBe(false);
    expect(userAskedForJson("Add a task to call mum")).toBe(false);

    const example = '```json\n{"firstName":"Ada","role":"engineer"}\n```';
    expect(parseAgentReply(example, { allowJson: true }).cleanText).toContain('"firstName":"Ada"');

    const requestedEnvelope = '{"response":"Hello!"}';
    expect(parseAgentReply(requestedEnvelope, { allowJson: true }).cleanText).toBe(requestedEnvelope);
  });

  it("holds back code-like content while streaming", () => {
    expect(filterStreamingPreview("Sure, I can help!")).toBe("Sure, I can help!");
    expect(filterStreamingPreview('Sure! <tool_call>{"name":"create_task')).toBe("Sure!");
    expect(filterStreamingPreview('Adding it now. <|tool_call_start|>[create_task(')).toBe(
      "Adding it now."
    );
    expect(filterStreamingPreview('{"response":"Hello')).toBe("");
    expect(filterStreamingPreview('{"name":"create_task"')).toBe("");
    expect(filterStreamingPreview('[create_task(title="Call')).toBe("");
    expect(filterStreamingPreview("Hello (friend) create_task(title=")).toBe("Hello (friend)");
    expect(filterStreamingPreview("<think>internal reasoning")).toBe("");
    expect(filterStreamingPreview('Sure! ACTION:{"type":"create_task"')).toBe("Sure!");
  });

  it("returns a plain-word retry result when online filtering leaves nothing usable", async () => {
    vi.spyOn(chatMod, "chatCompletion").mockResolvedValue({
      text: '<tool_call>{"name":"create_task","arguments":{"title":"Cut off',
      provider: "openrouter",
      model: "test-model",
    });

    const res = await runAgentTurn(
      [{ role: "user", content: "help me organize" }],
      "/home",
      vi.fn()
    );

    expect(res.cleanText).toBe("");
    expect(res.actions).toHaveLength(0);
    expect(res.needsRetry).toBe(true);
    expect(res.retryMessage).toBe(UNUSABLE_REPLY_MESSAGE);
  });

  it("passes JSON through runAgentTurn when the user explicitly asks for JSON", async () => {
    const jsonExample = '```json\n{"city":"Nairobi","country":"Kenya"}\n```';
    vi.spyOn(chatMod, "chatCompletion").mockResolvedValue({
      text: jsonExample,
      provider: "openrouter",
      model: "test-model",
    });

    const res = await runAgentTurn(
      [{ role: "user", content: "Give me a JSON example of a city" }],
      "/home",
      vi.fn()
    );

    expect(res.needsRetry).toBeUndefined();
    expect(res.cleanText).toContain('"city":"Nairobi"');
  });

  it("strips code from onToken streaming callback in runAgentTurn", async () => {
    setLocalAiModeEnabled(true);
    const seen: string[] = [];

    vi.spyOn(chatMod, "chatCompletion").mockImplementation(async (_msgs, opts) => {
      opts?.onToken?.("Hi ", "Hi ");
      opts?.onToken?.("<tool_call>", "Hi <tool_call>");
      opts?.onToken?.('{"name":"create_task"}', 'Hi <tool_call>{"name":"create_task"}');
      return {
        text: 'Hi <tool_call>{"name":"create_task","arguments":{"title":"Call mum"}}</tool_call>',
        provider: "local",
        model: "test-local",
      };
    });

    const res = await runAgentTurn(
      [{ role: "user", content: "could you track calling mum as a task later this week" }],
      "/home",
      vi.fn(),
      { onToken: (_d, full) => seen.push(full) }
    );

    expect(seen.every((s) => !s.includes("<tool_call>") && !s.includes("create_task"))).toBe(true);
    expect(res.cleanText).toBe("Hi");
    expect(res.actions).toHaveLength(1);
  });
});
