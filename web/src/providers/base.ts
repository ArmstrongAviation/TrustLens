import "server-only";
import type {
  ProviderAdapter,
  ProviderTurnInput,
  NormalizedTurn,
  ProviderCapabilityError,
} from "@/contracts/provider";
import type { EvidencePack, EvidenceItem } from "@/contracts/evidence";

/**
 * Base error for provider failures.
 */
export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly retryable: boolean = false
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

/**
 * Shared fetch wrapper with timeout and error handling.
 */
export async function fetchWithTimeout(
  url: string,
  options: RequestInit & { timeout?: number }
): Promise<Response> {
  const { timeout = 60000, ...fetchOptions } = options;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, {
      ...fetchOptions,
      signal: controller.signal,
    });
    return response;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new ProviderError("Request timeout", "TIMEOUT", true);
    }
    throw new ProviderError(
      `Network error: ${err instanceof Error ? err.message : String(err)}`,
      "NETWORK_ERROR",
      true
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Validate that the provider supports required capabilities.
 */
export function validateCapabilities(
  required: {
    supportsJsonSchema?: boolean;
    strictTools?: boolean;
  },
  provided: {
    supportsJsonSchema: boolean;
    strictTools: boolean;
  }
): ProviderCapabilityError | null {
  const missing: string[] = [];

  if (required.supportsJsonSchema && !provided.supportsJsonSchema) {
    missing.push("JSON schema output");
  }

  if (required.strictTools && !provided.strictTools) {
    missing.push("strict tool definitions");
  }

  if (missing.length === 0) return null;

  return {
    code: "PROVIDER_CAPABILITY",
    message: `Provider does not support: ${missing.join(", ")}`,
  };
}

/**
 * Normalize provider response into NormalizedTurn.
 */
export function normalizeResponse(
  rawResponse: unknown,
  stopReason: string,
  usage: { inputTokens: number; outputTokens: number }
): NormalizedTurn {
  // This will be implemented per provider
  throw new Error("normalizeResponse must be implemented by adapter");
}

/**
 * Build evidence pack from tool results.
 */
export function buildEvidencePack(
  toolResults: Array<{ name: string; result: unknown }>
): EvidencePack {
  // Extract evidence from search tool results
  const searchResults = toolResults.filter(
    (t) => t.name === "search_local_legal_knowledge_base"
  );

  if (searchResults.length === 0) {
    return {
      items: [],
      total_tokens_estimate: 0,
      dedup_count: 0,
      suppressed_alternate_count: 0,
    };
  }

  // Parse the first search result
  const firstResult = searchResults[0]!.result as {
    items: Array<unknown>;
    total_tokens_estimate: number;
    dedup_count: number;
    suppressed_alternate_count: number;
  };

  return {
    items: firstResult.items as EvidenceItem[],
    total_tokens_estimate: firstResult.total_tokens_estimate,
    dedup_count: firstResult.dedup_count,
    suppressed_alternate_count: firstResult.suppressed_alternate_count,
  };
}
