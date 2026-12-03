/**
 * Provider-neutral interface: Responses output items and normalized Messages output.
 * Frozen at M0.
 */
import type { ErrorCode } from "./roles";

/** A single item in the Responses API output array. */
export type ResponseItem =
  | {
      type: "message";
      content: Array<
        | { type: "output_text"; text: string }
        | { type: "refusal"; refusal: string }
      >;
    }
  | {
      type: "function_call";
      id: string;
      call_id: string;
      name: string;
      arguments: string;
    }
  | { type: "function_call_output"; call_id: string; output: string }
  | { type: "reasoning"; id: string; encrypted_content?: string }
  | { type: string; [key: string]: unknown };

export interface NormalizedTurn {
  /** Provider-reported model ID, falling back to the model sent with this turn. */
  model?: string;
  /** The full output array for the turn — pass back on the next round. */
  output: ResponseItem[];
  /** Convenience: text of the first message item, if present. */
  text: string | null;
  /** Convenience: the first function call, if present. */
  functionCall: {
    call_id: string;
    name: string;
    arguments: string;
  } | null;
  /** Whether the model signalled it was cut short (status: "incomplete"). */
  truncated: boolean;
  /** Refusal message, if any. */
  refusal: string | null;
  usage: { input_tokens?: number; output_tokens?: number } | null;
}

export interface ProviderTurnInput {
  /** Verbatim system prompt. */
  instructions: string;
  /** Accumulated output items from all previous rounds (passed back for continuation). */
  previousOutput: ResponseItem[];
  /** The new user message (JSON-encoded claim or code). */
  userMessage: string;
  /** Tool definitions array. Optional for bias-review which uses no tools. */
  tools?: unknown[];
  /** "required" on turn 1; "auto" on turns 2..N; "none" on forced final turn. */
  toolChoice: "required" | "none" | "auto";
  /** Responses only: request replayable encrypted reasoning. */
  includeReasoning: boolean;
  /** JSON Schema for text.format structured output, or null for plain JSON. */
  jsonSchema: object | null;
  /** Absolute deadline: Date.now() + requestTimeoutMs */
  deadlineMs: number;
  /** Caller cancellation, propagated to the provider transport. */
  signal?: AbortSignal;
}

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  supportsJsonSchema: boolean;
  supportsStrictTools: boolean;
  includeReasoning: boolean;
  maxRounds: number;
  requestTimeoutMs: number;
  maxContextTokens: number;
}

export interface ProviderCapabilityError {
  code: Extract<
    ErrorCode,
    | "PROVIDER_NOT_CONFIGURED"
    | "PROVIDER_CAPABILITY"
    | "PROVIDER_POLICY_VIOLATION"
    | "PROVIDER_TIMEOUT"
    | "PROVIDER_ERROR"
  >;
  message: string;
}

export interface ProviderAdapter {
  readonly name: string;
  createTurn(input: ProviderTurnInput): Promise<NormalizedTurn>;
  /** Returns null if capabilities look OK, or an error if misconfigured/uncallable. */
  checkCapabilities(): Promise<ProviderCapabilityError | null>;
}
