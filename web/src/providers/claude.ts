import "server-only";
import { z } from "zod";
import type { ProviderAdapter, ProviderTurnInput, NormalizedTurn, ProviderCapabilityError } from "@/contracts/provider";
import { getClaudeConfig, ProviderConfigurationError } from "./config";
import { postProviderJson, ProviderError } from "./transport";

const MessageSchema = z.object({
  type: z.literal("message"),
  model: z.string().optional(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() }).passthrough()),
  stop_reason: z.string().nullable(),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number() }).optional(),
});

/** Native Anthropic Messages. This application uses Claude only for single-turn code review. */
export class ClaudeAdapter implements ProviderAdapter {
  readonly name = "claude";
  async checkCapabilities(): Promise<ProviderCapabilityError | null> {
    return getClaudeConfig().apiKey ? null : {
      code: "PROVIDER_NOT_CONFIGURED", message: "ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY not configured",
    };
  }
  async createTurn(input: ProviderTurnInput): Promise<NormalizedTurn> {
    const config = getClaudeConfig();
    if (!config.apiKey) throw new ProviderConfigurationError("claude", "ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY not configured");
    if (input.tools?.length || input.previousOutput.length || input.toolChoice !== "none") {
      throw new ProviderError("claude", "PROVIDER_CAPABILITY", "Claude supports single-turn code review without tools in this application");
    }
    const base = config.apiBaseUrl.replace(/\/+$/, "");
    const url = base.endsWith("/v1") ? `${base}/messages` : `${base}/v1/messages`;
    const raw = await postProviderJson(config, url, {
      model: config.modelName, max_tokens: 8192, stream: false,
      system: input.instructions,
      messages: [{ role: "user", content: input.userMessage }],
      ...(input.jsonSchema ? { output_config: { format: { type: "json_schema", schema: input.jsonSchema } } } : {}),
    }, input.deadlineMs);
    const parsed = MessageSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError("claude", "malformed_response", "Invalid native Messages result");
    const data = parsed.data;
    if (data.content.some((part) => !["text", "thinking", "redacted_thinking"].includes(part.type))) {
      throw new ProviderError("claude", "PROVIDER_POLICY_VIOLATION", "Unexpected tool or content block");
    }
    const text = data.content.filter((part) => part.type === "text").map((part) => part.text ?? "").join("\n");
    const refusal = data.stop_reason === "refusal" ? text || "Provider refused the request" : null;
    const truncated = data.stop_reason === "max_tokens";
    if (!text && !refusal && !truncated) throw new ProviderError("claude", "malformed_response", "Missing text output");
    return {
      model: data.model || config.modelName,
      output: [{ type: "message", content: [{ type: "output_text", text }] }],
      text: text || null, functionCall: null, truncated, refusal, usage: data.usage ?? null,
    };
  }
}
