/**
 * Provider configuration for Grok and GPT.
 *
 * Per-provider base URLs override the legacy shared API_BASE_URL fallback.
 * No silent substitution between providers.
 */

import "server-only";

export interface ProviderConfig {
  name: "grok" | "gpt" | "claude";
  /** Active GPT-compatible relay, when name is "gpt". */
  providerVariant?: "aizex" | "scitrace";
  apiKey: string | null;
  modelName: string;
  apiBaseUrl: string;
  authMode?: "bearer" | "api_key";
  headers?: Record<string, string>;
  includeReasoning?: boolean;
  /** Native Responses web-search tool kind. Unknown capability must fail closed. */
  webSearchTool?: "web_search" | "web_search_preview";
  capabilities: {
    structured_output: boolean;
    tool_calls: boolean;
    web_search: boolean;
    web_search_status?: "configured" | "disabled" | "unknown";
  };
}

export type WebSearchBackend = "native" | "bocha";

export interface BochaSearchConfig {
  apiKey: string | null;
  apiBaseUrl: string;
  maxResults: number;
}

function webSearchConfiguration(enabled: string | undefined, tool: string | undefined): {
  tool: ProviderConfig["webSearchTool"];
  enabled: boolean;
  status: "configured" | "disabled" | "unknown";
} {
  const selected = tool ?? "web_search";
  if (selected !== "web_search" && selected !== "web_search_preview") {
    return { tool: undefined, enabled: false, status: "unknown" };
  }
  return { tool: selected, enabled: enabled === "true", status: enabled === undefined
    ? "unknown" : enabled === "true" ? "configured" : "disabled" };
}

export function getWebSearchBackend(): WebSearchBackend {
  return process.env.WEB_SEARCH_BACKEND === "bocha" ? "bocha" : "native";
}

export function getBochaSearchConfig(): BochaSearchConfig {
  const rawMaxResults = Number(process.env.BOCHA_MAX_RESULTS ?? "6");
  return {
    apiKey: process.env.BOCHA_API_KEY || null,
    apiBaseUrl: (process.env.BOCHA_BASE_URL || "https://api.bocha.cn/v1").replace(/\/+$/u, ""),
    maxResults: Number.isSafeInteger(rawMaxResults) ? Math.max(1, Math.min(6, rawMaxResults)) : 6,
  };
}

/**
 * Get Grok provider configuration.
 * Returns null apiKey if GROK_API_KEY is not set.
 */
export function getGrokConfig(): ProviderConfig {
  const webSearch = webSearchConfiguration(process.env.GROK_WEB_SEARCH_ENABLED, process.env.GROK_WEB_SEARCH_TOOL);
  return {
    name: "grok",
    apiKey: process.env.GROK_API_KEY || null,
    modelName: process.env.GROK_MODEL || process.env.GROK_MODEL_NAME || "grok-beta",
    apiBaseUrl: process.env.GROK_BASE_URL || process.env.API_BASE_URL || "https://api.x.ai/v1",
    includeReasoning: process.env.GROK_REASONING_INCLUDE !== "false",
    webSearchTool: webSearch.tool,
    capabilities: {
      structured_output: true,
      tool_calls: true,
      web_search: webSearch.enabled,
      web_search_status: webSearch.status,
    },
  };
}

export type GPTProviderVariant = "aizex" | "scitrace";

/** The GPT relay is Aizex by default; Scitrace is opt-in backup only. */
export function getGPTProviderVariant(): GPTProviderVariant {
  return process.env.OPENAI_PROVIDER === "scitrace" ? "scitrace" : "aizex";
}

function buildGPTConfig(variant: GPTProviderVariant): ProviderConfig {
  const isScitrace = variant === "scitrace";
  const webSearch = isScitrace
    ? webSearchConfiguration(process.env.SCITRACE_WEB_SEARCH_ENABLED, process.env.SCITRACE_WEB_SEARCH_TOOL)
    : webSearchConfiguration(process.env.OPENAI_WEB_SEARCH_ENABLED, process.env.OPENAI_WEB_SEARCH_TOOL);
  return {
    name: "gpt",
    providerVariant: variant,
    apiKey: (isScitrace ? process.env.OPENAI_BACKUP_API_KEY : process.env.OPENAI_API_KEY) || null,
    modelName: (isScitrace ? process.env.OPENAI_BACKUP_MODEL : undefined)
      || process.env.OPENAI_MODEL || process.env.OPENAI_MODEL_NAME || "gpt-6.1-sol",
    apiBaseUrl: isScitrace
      ? process.env.OPENAI_BACKUP_BASE_URL || process.env.OPENAI_BASE_URL || process.env.API_BASE_URL || "https://sub.scitrace.cc"
      : process.env.AIZEX_BASE_URL || process.env.OPENAI_BASE_URL || process.env.API_BASE_URL || "https://ca.memofun.net/v1",
    includeReasoning: process.env.OPENAI_REASONING_INCLUDE !== "false",
    webSearchTool: webSearch.tool,
    headers: process.env.OPENAI_ACTOR_AUTHORIZATION
      ? { "x-openai-actor-authorization": process.env.OPENAI_ACTOR_AUTHORIZATION }
      : {},
    capabilities: {
      structured_output: true,
      tool_calls: true,
      web_search: webSearch.enabled,
      web_search_status: webSearch.status,
    },
  };
}

/**
 * Get the active GPT provider configuration.
 * The default is Aizex; set OPENAI_PROVIDER=scitrace to use the backup relay.
 */
export function getGPTConfig(): ProviderConfig {
  return buildGPTConfig(getGPTProviderVariant());
}

/** Build the Scitrace backup configuration without changing the active mode. */
export function getGPTBackupConfig(): ProviderConfig {
  return buildGPTConfig("scitrace");
}

/** Native Anthropic Messages; AUTH_TOKEN uses Bearer, API_KEY uses x-api-key. */
export function getClaudeConfig(): ProviderConfig {
  return {
    name: "claude",
    apiKey: process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY || null,
    modelName: process.env.CLAUDE_MODEL || "claude-sonnet-4-5",
    apiBaseUrl: process.env.ANTHROPIC_BASE_URL || process.env.API_BASE_URL || "https://api.anthropic.com",
    authMode: process.env.ANTHROPIC_AUTH_TOKEN ? "bearer" : "api_key",
    capabilities: {
      structured_output: true,
      tool_calls: false,
      web_search: false,
      web_search_status: "disabled",
    },
  };
}

/**
 * Check if a provider is configured (has an API key).
 * Accepts either a provider name or a ProviderConfig object.
 */
export function isProviderConfigured(
  provider: "grok" | "gpt" | "claude" | ProviderConfig
): boolean {
  let config: ProviderConfig;

  if (typeof provider === "string") {
    config = provider === "grok" ? getGrokConfig() : provider === "claude" ? getClaudeConfig() : getGPTConfig();
  } else {
    config = provider;
  }

  return config.apiKey !== null && config.apiKey.length > 0;
}

/**
 * Get the provider configuration for a given provider name.
 */
export function getProviderConfig(provider: "grok" | "gpt" | "claude"): ProviderConfig {
  return provider === "grok" ? getGrokConfig() : provider === "claude" ? getClaudeConfig() : getGPTConfig();
}

/**
 * Structured error for missing provider configuration.
 */
export class ProviderConfigurationError extends Error {
  constructor(
    public provider: "grok" | "gpt" | "claude",
    public reason: string
  ) {
    super(`${provider} configuration error: ${reason}`);
    this.name = "ProviderConfigurationError";
  }
}
