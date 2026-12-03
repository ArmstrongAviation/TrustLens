import "server-only";
import type {
  ProviderAdapter,
  ProviderTurnInput,
  NormalizedTurn,
  ProviderCapabilityError,
} from "@/contracts/provider";
import { getGPTConfig } from "./config";
import { createResponsesTurn } from "./responses";

/**
 * GPT adapter for Responses API (OpenAI-compatible provider).
 * Separate from Grok — no silent substitution.
 */
export class GPTAdapter implements ProviderAdapter {
  readonly name = "gpt";

  private getConfig() {
    return getGPTConfig();
  }

  async checkCapabilities(): Promise<ProviderCapabilityError | null> {
    const config = this.getConfig();
    const keyName = config.providerVariant === "scitrace" ? "OPENAI_BACKUP_API_KEY" : "OPENAI_API_KEY";
    if (!config.apiKey) {
      return {
        code: "PROVIDER_NOT_CONFIGURED",
        message: `${keyName} not configured`,
      };
    }
    // GPT supports JSON schema and strict tools per env config
    return null;
  }

  async createTurn(input: ProviderTurnInput): Promise<NormalizedTurn> {
    const config = this.getConfig();
    const keyName = config.providerVariant === "scitrace" ? "OPENAI_BACKUP_API_KEY" : "OPENAI_API_KEY";

    if (!config.apiKey) {
      throw new Error(`${keyName} not configured`);
    }

    return createResponsesTurn(config, input);
  }
}
