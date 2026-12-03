/**
 * Provider adapter tests - Grok and GPT separation, configuration, capabilities.
 * Updated for M4 contract with Responses API.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { GrokAdapter } from "@/providers/grok";
import { GPTAdapter } from "@/providers/gpt";
import { getProvider } from "@/providers";
import { isProviderConfigured, getGrokConfig, getGPTConfig } from "@/providers/config";

describe("Provider configuration separation", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    // Clear env vars
    delete process.env.GROK_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.API_BASE_URL;
    delete process.env.GROK_MODEL_NAME;
    delete process.env.OPENAI_MODEL_NAME;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("GrokAdapter requires GROK_API_KEY", async () => {
    delete process.env.GROK_API_KEY;
    process.env.API_BASE_URL = "https://api.example.com";

    const adapter = new GrokAdapter();
    const error = await adapter.checkCapabilities();

    expect(error).not.toBeNull();
    expect(error!.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(error!.message).toContain("GROK_API_KEY");
  });

  it("GPTAdapter requires OPENAI_API_KEY", async () => {
    delete process.env.OPENAI_API_KEY;
    process.env.API_BASE_URL = "https://api.example.com";

    const adapter = new GPTAdapter();
    const error = await adapter.checkCapabilities();

    expect(error).not.toBeNull();
    expect(error!.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(error!.message).toContain("OPENAI_API_KEY");
  });

  it("Grok and GPT use separate API keys", () => {
    process.env.GROK_API_KEY = "grok-key-123";
    process.env.OPENAI_API_KEY = "openai-key-456";
    process.env.API_BASE_URL = "https://api.example.com";

    const grokConfig = getGrokConfig();
    const gptConfig = getGPTConfig();

    expect(grokConfig.apiKey).toBe("grok-key-123");
    expect(gptConfig.apiKey).toBe("openai-key-456");
    expect(grokConfig.apiKey).not.toBe(gptConfig.apiKey);
  });

  it("Grok and GPT use shared API_BASE_URL", () => {
    process.env.GROK_API_KEY = "grok-key";
    process.env.OPENAI_API_KEY = "openai-key";
    process.env.API_BASE_URL = "https://shared-api.example.com";

    const grokConfig = getGrokConfig();
    const gptConfig = getGPTConfig();

    expect(grokConfig.apiBaseUrl).toBe("https://shared-api.example.com");
    expect(gptConfig.apiBaseUrl).toBe("https://shared-api.example.com");
  });

  it("Grok and GPT have separate model names", () => {
    process.env.GROK_API_KEY = "grok-key";
    process.env.OPENAI_API_KEY = "openai-key";
    process.env.GROK_MODEL_NAME = "grok-beta";
    process.env.OPENAI_MODEL_NAME = "gpt-4o";

    const grokConfig = getGrokConfig();
    const gptConfig = getGPTConfig();

    expect(grokConfig.modelName).toBe("grok-beta");
    expect(gptConfig.modelName).toBe("gpt-4o");
    expect(grokConfig.modelName).not.toBe(gptConfig.modelName);
  });

  it("Grok and GPT have separate capability flags", () => {
    process.env.GROK_API_KEY = "grok-key";
    process.env.OPENAI_API_KEY = "openai-key";

    const grokConfig = getGrokConfig();
    const gptConfig = getGPTConfig();

    // Both support structured output and tool calls in M4
    expect(grokConfig.capabilities.structured_output).toBe(true);
    expect(gptConfig.capabilities.structured_output).toBe(true);
    expect(grokConfig.capabilities.tool_calls).toBe(true);
    expect(gptConfig.capabilities.tool_calls).toBe(true);
  });

  it("isProviderConfigured returns false when keys are missing", () => {
    delete process.env.GROK_API_KEY;
    delete process.env.OPENAI_API_KEY;

    expect(isProviderConfigured("grok")).toBe(false);
    expect(isProviderConfigured("gpt")).toBe(false);
  });

  it("isProviderConfigured returns true when keys are present", () => {
    process.env.GROK_API_KEY = "grok-key";
    process.env.OPENAI_API_KEY = "openai-key";

    expect(isProviderConfigured("grok")).toBe(true);
    expect(isProviderConfigured("gpt")).toBe(true);
  });

  it("getProvider returns correct adapter by name", async () => {
    process.env.GROK_API_KEY = "grok-key";
    process.env.OPENAI_API_KEY = "openai-key";
    process.env.API_BASE_URL = "https://api.example.com";

    const grok = await getProvider("grok");
    const gpt = await getProvider("gpt");

    expect(grok.name).toBe("grok");
    expect(gpt.name).toBe("gpt");
  });

  it("getProvider throws for unknown provider", async () => {
    process.env.GROK_API_KEY = "grok-key";
    process.env.API_BASE_URL = "https://api.example.com";

    await expect(getProvider("unknown" as any)).rejects.toThrow("Unknown provider");
  });
});

describe("Provider capabilities", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.GROK_API_KEY = "grok-key";
    process.env.OPENAI_API_KEY = "openai-key";
    process.env.API_BASE_URL = "https://api.example.com";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("Grok reports correct capabilities", () => {
    const config = getGrokConfig();

    expect(config.capabilities.structured_output).toBe(true);
    expect(config.capabilities.tool_calls).toBe(true);
  });

  it("GPT reports correct capabilities", () => {
    const config = getGPTConfig();

    expect(config.capabilities.structured_output).toBe(true);
    expect(config.capabilities.tool_calls).toBe(true);
  });
});
