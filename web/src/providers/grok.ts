import "server-only";
import type {
  ProviderAdapter,
  ProviderTurnInput,
  NormalizedTurn,
  ProviderCapabilityError,
} from "@/contracts/provider";
import { getGrokConfig } from "./config";
import { createResponsesTurn } from "./responses";

/**
 * Grok adapter for Responses API (xAI provider).
 * Separate from GPT — no silent substitution.
 */
export class GrokAdapter implements ProviderAdapter {
  readonly name = "grok";

  async checkCapabilities(): Promise<ProviderCapabilityError | null> {
    const config = getGrokConfig();
    if (!config.apiKey) {
      return {
        code: "PROVIDER_NOT_CONFIGURED",
        message: "GROK_API_KEY not configured",
      };
    }
    // Grok supports JSON schema and strict tools per env config
    return null;
  }

  async createTurn(input: ProviderTurnInput): Promise<NormalizedTurn> {
    const config = getGrokConfig();

    if (!config.apiKey) {
      throw new Error("GROK_API_KEY not configured");
    }

    return createResponsesTurn(config, input);
  }
}
