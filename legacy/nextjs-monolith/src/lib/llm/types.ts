import type { ChatCompletionMessageParam } from "groq-sdk/resources/chat/completions";

/**
 * Shared message type. Lives here (rather than in llm.ts) so the mock backend
 * can use it without importing the live client.
 */
export type ChatMessage = ChatCompletionMessageParam;
