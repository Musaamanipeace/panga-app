/**
 * Unified chat completion entry point across providers.
 * Delegates all calls to the central AI gateway.
 */
export type {
  AICooldownRecord,
  AIPriority,
  AITaskType,
  AIUsageRecord,
  ChatCompletionOptions,
  ChatMessage,
  ChatResult,
} from "./gateway";
export {
  ChatHttpError,
  ChatTimeoutError,
  clearAiStatsForTests,
  getActiveAiCooldowns,
  getTodayAiUsage,
  RateLimitCooldownError,
  runGatewayChatCompletion,
} from "./gateway";
import { runGatewayChatCompletion, type ChatCompletionOptions, type ChatMessage, type ChatResult } from "./gateway";

export async function chatCompletion(
  messages: ChatMessage[],
  opts?: ChatCompletionOptions
): Promise<ChatResult> {
  return runGatewayChatCompletion(messages, opts);
}
