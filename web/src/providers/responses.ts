import "server-only";
import { z } from "zod";
import type { NormalizedTurn, ProviderTurnInput, ResponseItem } from "@/contracts/provider";
import { SEARCH_TOOL_NAME } from "@/contracts/tool";
import type { ProviderConfig } from "./config";
import { postProviderJson, ProviderError } from "./transport";

const ToolSchema = z.object({
  type: z.literal("function"), name: z.literal(SEARCH_TOOL_NAME),
  description: z.string(), parameters: z.record(z.string(), z.unknown()),
});
const OutputSchema = z.array(z.object({ type: z.string() }).passthrough());
const ResponseSchema = z.object({
  id: z.string().optional(), model: z.string().optional(), status: z.string(),
  output: OutputSchema,
  usage: z.object({
    input_tokens: z.number().nonnegative(), output_tokens: z.number().nonnegative(),
  }).nullable().optional(),
});
const CallSchema = z.object({
  type: z.literal("function_call"), id: z.string(), call_id: z.string(),
  name: z.literal(SEARCH_TOOL_NAME), arguments: z.string(),
});
const MessageSchema = z.object({
  type: z.literal("message"),
  content: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("output_text"), text: z.string() }),
    z.object({ type: z.literal("refusal"), refusal: z.string() }),
  ])),
});

function nativeTools(tools: unknown[]): object[] {
  return tools.map((tool) => {
    const value = tool as { function?: unknown };
    const parsed = ToolSchema.parse(value.function
      ? { type: "function", ...value.function as object }
      : tool);
    return { ...parsed, strict: true };
  });
}

export interface ResponsesInput {
  instructions: string;
  input: ResponseItem[];
  tools?: unknown[];
  toolChoice?: "required" | "none" | "auto";
  jsonSchema?: object | null;
  includeReasoning?: boolean;
  maxOutputTokens?: number;
  deadlineMs: number;
  signal?: AbortSignal;
}
export interface ResponsesTurn extends NormalizedTurn { id: string; model: string }

/** Stateless native Responses: replay output items, never previous_response_id. */
export async function requestResponses(config: ProviderConfig, input: ResponsesInput): Promise<ResponsesTurn> {
  const tools = nativeTools(input.tools ?? []);
  const body = {
    model: config.modelName,
    instructions: input.instructions,
    input: input.input,
    store: false, stream: false,
    max_output_tokens: input.maxOutputTokens ?? 8192,
    ...(tools.length ? { tools, tool_choice: input.toolChoice ?? "auto", parallel_tool_calls: false } : {}),
    ...(input.includeReasoning ? { include: ["reasoning.encrypted_content"] } : {}),
    ...(input.jsonSchema ? {
      text: { format: { type: "json_schema", name: "trustlens_output", strict: true, schema: input.jsonSchema } },
    } : {}),
  };
  const url = `${config.apiBaseUrl.replace(/\/+$/, "")}/responses`;
  const raw = await postProviderJson(config, url, body, input.deadlineMs, input.signal);
  const parsed = ResponseSchema.safeParse(raw);
  if (!parsed.success || !["completed", "incomplete"].includes(parsed.data.status)) {
    throw new ProviderError(config.name, "malformed_response", "Invalid native Responses result");
  }
  const data = parsed.data;
  const text: string[] = [];
  const refusals: string[] = [];
  let functionCall: NormalizedTurn["functionCall"] = null;
  for (const item of data.output) {
    if (item.type === "message") {
      const msg = MessageSchema.safeParse(item);
      if (!msg.success) throw new ProviderError(config.name, "malformed_response", "Invalid output message");
      for (const part of msg.data.content) {
        if (part.type === "output_text") text.push(part.text);
        else refusals.push(part.refusal);
      }
    } else if (item.type === "function_call") {
      const call = CallSchema.safeParse(item);
      if (!call.success || !tools.length) {
        throw new ProviderError(config.name, "PROVIDER_POLICY_VIOLATION", "Unexpected tool call");
      }
      functionCall ??= { call_id: call.data.call_id, name: call.data.name, arguments: call.data.arguments };
    } else if (item.type !== "reasoning") {
      throw new ProviderError(config.name, "PROVIDER_POLICY_VIOLATION", "Unexpected provider output type");
    }
  }
  if (!text.length && !refusals.length && !functionCall && data.status !== "incomplete") {
    throw new ProviderError(config.name, "malformed_response", "No response text or local tool call");
  }
  return {
    id: data.id ?? "", model: data.model ?? config.modelName,
    output: data.output as ResponseItem[],
    text: text.length ? text.join("\n") : null,
    refusal: refusals.length ? refusals.join("\n") : null,
    functionCall, truncated: data.status === "incomplete", usage: data.usage ?? null,
  };
}

export function createResponsesTurn(config: ProviderConfig, input: ProviderTurnInput): Promise<NormalizedTurn> {
  return requestResponses(config, {
    instructions: input.instructions,
    // The original user input precedes the replayed response/tool result items.
    input: [{ role: "user", content: input.userMessage, type: "message" }, ...input.previousOutput],
    tools: input.tools, toolChoice: input.toolChoice, jsonSchema: input.jsonSchema,
    includeReasoning: input.includeReasoning || config.includeReasoning,
    deadlineMs: input.deadlineMs,
    signal: input.signal,
  });
}
