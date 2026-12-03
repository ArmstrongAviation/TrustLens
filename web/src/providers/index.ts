import "server-only";
import { GrokAdapter } from "./grok";
import { GPTAdapter } from "./gpt";
import { ClaudeAdapter } from "./claude";
import type { ProviderAdapter } from "@/contracts/provider";

/**
 * Get the configured provider adapter by name.
 */
export async function getProvider(name: "grok" | "gpt"): Promise<ProviderAdapter> {
  let adapter: ProviderAdapter;

  if (name === "grok") {
    adapter = new GrokAdapter();
  } else if (name === "gpt") {
    adapter = new GPTAdapter();
  } else {
    throw new Error(`Unknown provider: ${name}`);
  }

  // Check capabilities before returning
  const capabilityError = await adapter.checkCapabilities();
  if (capabilityError) {
    throw new Error(`${capabilityError.code}: ${capabilityError.message}`);
  }

  return adapter;
}

export { GrokAdapter, GPTAdapter };
export { ClaudeAdapter };
export type { ProviderAdapter };
export { isProviderConfigured, getClaudeConfig, getGrokConfig, getGPTConfig } from "./config";
