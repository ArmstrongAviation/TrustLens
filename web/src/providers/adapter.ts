/**
 * Internal claim-review compatibility layer backed exclusively by native Responses.
 * Internal messages/choices are not sent to the provider.
 */
import "server-only";
import type { ProviderConfig } from "./config";
import { SEARCH_TOOL_DEFINITION, SEARCH_TOOL_NAME, SEARCH_TOOL_SCHEMA } from "@/contracts/tool";
import type { ResponseItem } from "@/contracts/provider";
import { requestResponses } from "./responses";
import { ProviderError, PROVIDER_TIMEOUT_MS } from "./transport";
export type { ProviderConfig };
export { ProviderConfigurationError } from "./config";
export { ProviderError } from "./transport";

export interface ProviderMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
  /** Opaque native output replay, including reasoning and provider call IDs. */
  response_output?: ResponseItem[];
}
export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}
export interface ProviderRequest {
  model: string;
  messages: ProviderMessage[];
  tools?: ProviderTool[];
  temperature?: number;
  max_tokens?: number;
  store?: boolean;
  tool_choice?: "required" | "none" | "auto";
  parallel_tool_calls?: boolean;
  signal?: AbortSignal;
}
export interface ProviderTool {
  type: "function";
  function: { name: string; description: string; parameters: object };
}
export interface ProviderResponse {
  id: string;
  model: string;
  response_output: ResponseItem[];
  choices: Array<{
    message: { role: "assistant"; content: string | null; tool_calls?: ToolCall[] };
    finish_reason: "stop" | "length" | "tool_calls" | "content_filter";
  }>;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

export async function callProvider(
  config: ProviderConfig, request: ProviderRequest, timeoutMs = PROVIDER_TIMEOUT_MS,
): Promise<ProviderResponse> {
  if (config.name === "claude") throw new ProviderError(config.name, "PROVIDER_CAPABILITY", "Claim review uses GPT or Grok Responses");
  const input: ResponseItem[] = [];
  const instructions: string[] = [];
  for (const message of request.messages) {
    if (message.role === "system") {
      instructions.push(message.content);
    } else if (message.role === "tool") {
      if (!message.tool_call_id) throw new ProviderError(config.name, "PROVIDER_POLICY_VIOLATION", "Tool result missing call_id");
      input.push({ type: "function_call_output", call_id: message.tool_call_id, output: message.content });
    } else if (message.role === "assistant" && message.response_output) {
      input.push(...message.response_output);
    } else if (message.role === "assistant" && message.tool_calls?.length) {
      // Tool turns must carry their full original Responses items; don't reconstruct reasoning.
      throw new ProviderError(config.name, "PROVIDER_POLICY_VIOLATION", "Missing native output for tool continuation");
    } else {
      input.push({ type: "message", role: message.role, content: message.content });
    }
  }
  const turn = await requestResponses({ ...config, modelName: request.model }, {
    instructions: instructions.join("\n\n"), input, tools: request.tools,
    toolChoice: request.tool_choice, maxOutputTokens: request.max_tokens,
    includeReasoning: config.includeReasoning ?? true,
    deadlineMs: Date.now() + timeoutMs,
    signal: request.signal,
  });
  if (turn.truncated) throw new ProviderError(config.name, "MODEL_OUTPUT_TRUNCATED", "Provider response was incomplete");
  if (turn.refusal) throw new ProviderError(config.name, "PROVIDER_ERROR", "Provider declined the request");
  const calls: ToolCall[] = [];
  for (const item of turn.output) {
    if (item.type === "function_call") calls.push({
      id: item.call_id as string, type: "function",
      function: { name: item.name as string, arguments: item.arguments as string },
    });
  }
  const usage = turn.usage ? {
    prompt_tokens: turn.usage.input_tokens ?? 0, completion_tokens: turn.usage.output_tokens ?? 0,
    total_tokens: (turn.usage.input_tokens ?? 0) + (turn.usage.output_tokens ?? 0),
  } : undefined;
  return {
    id: turn.id, model: turn.model, response_output: turn.output,
    choices: [{ message: { role: "assistant", content: turn.text, ...(calls.length ? { tool_calls: calls } : {}) },
      finish_reason: calls.length ? "tool_calls" : "stop" }],
    usage,
  };
}

export function buildLocalRetrievalTool(): ProviderTool {
  return { type: "function", function: {
    name: SEARCH_TOOL_NAME, description: SEARCH_TOOL_DEFINITION.description, parameters: SEARCH_TOOL_SCHEMA,
  } };
}
