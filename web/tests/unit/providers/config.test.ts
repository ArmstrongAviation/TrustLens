/**
 * Tests for provider configuration and separation.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { getBochaSearchConfig, getClaudeConfig, getGrokConfig, getGPTBackupConfig, getGPTConfig, getWebSearchBackend, isProviderConfigured, ProviderConfigurationError } from "@/providers/config";

describe("Provider configuration", () => {
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("reads the Bocha backend and keeps its key separate from model providers", () => {
    process.env.WEB_SEARCH_BACKEND = "bocha";
    process.env.BOCHA_BASE_URL = "https://api.bocha.cn/v1";
    process.env.BOCHA_API_KEY = "bocha-test-key";
    process.env.BOCHA_MAX_RESULTS = "6";

    expect(getWebSearchBackend()).toBe("bocha");
    expect(getBochaSearchConfig()).toMatchObject({
      apiBaseUrl: "https://api.bocha.cn/v1",
      apiKey: "bocha-test-key",
      maxResults: 6,
    });
    expect(getBochaSearchConfig().apiKey).not.toBe(process.env.OPENAI_API_KEY);
  });

  describe("Grok configuration", () => {
    it("reads the canonical GROK_MODEL variable used by .env.example", () => {
      process.env.GROK_MODEL = "grok-production-model";
      delete process.env.GROK_MODEL_NAME;
      expect(getGrokConfig().modelName).toBe("grok-production-model");
    });

    it("returns null apiKey when GROK_API_KEY not set", () => {
      delete process.env.GROK_API_KEY;
      const config = getGrokConfig();
      expect(config.apiKey).toBeNull();
      expect(config.name).toBe("grok");
    });

    it("returns configured apiKey when GROK_API_KEY set", () => {
      process.env.GROK_API_KEY = "grok-test-key-123";
      const config = getGrokConfig();
      expect(config.apiKey).toBe("grok-test-key-123");
      expect(config.name).toBe("grok");
    });

    it("uses default model name when GROK_MODEL_NAME not set", () => {
      const config = getGrokConfig();
      expect(config.modelName).toBe("grok-beta");
    });

    it("uses custom model name when GROK_MODEL_NAME set", () => {
      process.env.GROK_MODEL_NAME = "grok-custom";
      const config = getGrokConfig();
      expect(config.modelName).toBe("grok-custom");
    });

    it("uses custom API_BASE_URL when set", () => {
      process.env.API_BASE_URL = "https://custom.api.com/v1";
      const config = getGrokConfig();
      expect(config.apiBaseUrl).toBe("https://custom.api.com/v1");
    });

    it("has correct capabilities", () => {
      const config = getGrokConfig();
      expect(config.capabilities.structured_output).toBe(true);
      expect(config.capabilities.tool_calls).toBe(true);
    });
  });

  describe("GPT configuration", () => {
    it("reads the canonical OPENAI_MODEL variable used by .env.example", () => {
      process.env.OPENAI_MODEL = "gpt-production-model";
      delete process.env.OPENAI_MODEL_NAME;
      expect(getGPTConfig().modelName).toBe("gpt-production-model");
    });

    it("returns null apiKey when OPENAI_API_KEY not set", () => {
      delete process.env.OPENAI_API_KEY;
      const config = getGPTConfig();
      expect(config.apiKey).toBeNull();
      expect(config.name).toBe("gpt");
    });

    it("returns configured apiKey when OPENAI_API_KEY set", () => {
      process.env.OPENAI_API_KEY = "sk-test-key-456";
      const config = getGPTConfig();
      expect(config.apiKey).toBe("sk-test-key-456");
      expect(config.name).toBe("gpt");
    });

    it("uses default model name when OPENAI_MODEL_NAME not set", () => {
      delete process.env.OPENAI_MODEL;
      const config = getGPTConfig();
      expect(config.modelName).toBe("gpt-6.1-sol");
    });

    it("uses custom model name when OPENAI_MODEL_NAME set", () => {
      process.env.OPENAI_MODEL_NAME = "gpt-4o-mini";
      const config = getGPTConfig();
      expect(config.modelName).toBe("gpt-4o-mini");
    });

    it("defaults GPT Responses to the Aizex endpoint", () => {
      delete process.env.OPENAI_PROVIDER;
      delete process.env.OPENAI_BASE_URL;
      delete process.env.API_BASE_URL;
      process.env.OPENAI_API_KEY = "aizex-test-key";
      process.env.OPENAI_MODEL = "gpt-6.1-sol";

      const config = getGPTConfig();

      expect(config.providerVariant).toBe("aizex");
      expect(config.apiBaseUrl).toBe("https://ca.memofun.net/v1");
      expect(config.apiKey).toBe("aizex-test-key");
      expect(config.modelName).toBe("gpt-6.1-sol");
    });

    it("selects Scitrace only when the backup provider is explicitly selected", () => {
      process.env.OPENAI_PROVIDER = "scitrace";
      process.env.OPENAI_BACKUP_BASE_URL = "https://sub.scitrace.cc";
      process.env.OPENAI_BACKUP_API_KEY = "scitrace-test-key";
      process.env.OPENAI_BACKUP_MODEL = "gpt-6.1-sol";

      const config = getGPTConfig();

      expect(config.providerVariant).toBe("scitrace");
      expect(config.apiBaseUrl).toBe("https://sub.scitrace.cc");
      expect(config.apiKey).toBe("scitrace-test-key");
      expect(config.modelName).toBe("gpt-6.1-sol");
    });

    it("keeps Aizex and Scitrace web-search switches independent", () => {
      process.env.OPENAI_WEB_SEARCH_ENABLED = "false";
      process.env.OPENAI_WEB_SEARCH_TOOL = "web_search";
      process.env.SCITRACE_WEB_SEARCH_ENABLED = "true";
      process.env.SCITRACE_WEB_SEARCH_TOOL = "web_search";

      expect(getGPTConfig().capabilities.web_search).toBe(false);
      expect(getGPTConfig().capabilities.web_search_status).toBe("disabled");
      expect(getGPTBackupConfig().capabilities.web_search).toBe(true);
      expect(getGPTBackupConfig().capabilities.web_search_status).toBe("configured");
    });

    it("does not reuse the Aizex key when Scitrace backup is selected", () => {
      process.env.OPENAI_PROVIDER = "scitrace";
      process.env.OPENAI_API_KEY = "aizex-only-key";
      delete process.env.OPENAI_BACKUP_API_KEY;

      expect(getGPTConfig().apiKey).toBeNull();
    });

    it("has correct capabilities", () => {
      const config = getGPTConfig();
      expect(config.capabilities.structured_output).toBe(true);
      expect(config.capabilities.tool_calls).toBe(true);
    });
  });

  describe("Configuration separation", () => {
    it.each([
      ["GROK_WEB_SEARCH_TOOL", "GROK_WEB_SEARCH_ENABLED", getGrokConfig],
      ["OPENAI_WEB_SEARCH_TOOL", "OPENAI_WEB_SEARCH_ENABLED", getGPTConfig],
      ["SCITRACE_WEB_SEARCH_TOOL", "SCITRACE_WEB_SEARCH_ENABLED", getGPTBackupConfig],
    ] as const)("unknown %s disables search without selecting a replacement tool", (tool, enabled, getConfig) => {
      process.env[tool] = "unrecognised_tool";
      process.env[enabled] = "true";
      const config = getConfig();
      expect(config.capabilities.web_search).toBe(false);
      expect(config.capabilities.web_search_status).toBe("unknown");
      expect(config.webSearchTool).toBeUndefined();
    });

    it("Claude uses its own key and the same configured relay URL as GPT", () => {
      process.env.ANTHROPIC_API_KEY = "anthropic-key";
      process.env.OPENAI_API_KEY = "openai-key";
      process.env.API_BASE_URL = "https://unified.api.com/v1";

      const claudeConfig = getClaudeConfig();
      const gptConfig = getGPTConfig();

      expect(claudeConfig.name).toBe("claude");
      expect(claudeConfig.apiKey).toBe("anthropic-key");
      expect(claudeConfig.apiBaseUrl).toBe(gptConfig.apiBaseUrl);
      expect(claudeConfig.apiKey).not.toBe(gptConfig.apiKey);
    });

    it("Grok and GPT use separate API keys", () => {
      process.env.GROK_API_KEY = "grok-key";
      process.env.OPENAI_API_KEY = "openai-key";

      const grokConfig = getGrokConfig();
      const gptConfig = getGPTConfig();

      expect(grokConfig.apiKey).toBe("grok-key");
      expect(gptConfig.apiKey).toBe("openai-key");
      expect(grokConfig.apiKey).not.toBe(gptConfig.apiKey);
    });

    it("Grok and GPT use separate model names", () => {
      process.env.GROK_MODEL_NAME = "grok-beta";
      process.env.OPENAI_MODEL_NAME = "gpt-4o";

      const grokConfig = getGrokConfig();
      const gptConfig = getGPTConfig();

      expect(grokConfig.modelName).toBe("grok-beta");
      expect(gptConfig.modelName).toBe("gpt-4o");
      expect(grokConfig.modelName).not.toBe(gptConfig.modelName);
    });

    it("Grok and GPT can share API_BASE_URL", () => {
      process.env.API_BASE_URL = "https://unified.api.com/v1";

      const grokConfig = getGrokConfig();
      const gptConfig = getGPTConfig();

      expect(grokConfig.apiBaseUrl).toBe("https://unified.api.com/v1");
      expect(gptConfig.apiBaseUrl).toBe("https://unified.api.com/v1");
    });

    it("Grok and GPT have separate default API base URLs", () => {
      delete process.env.API_BASE_URL;

      const grokConfig = getGrokConfig();
      const gptConfig = getGPTConfig();

      expect(grokConfig.apiBaseUrl).toBe("https://api.x.ai/v1");
      expect(gptConfig.apiBaseUrl).toBe("https://ca.memofun.net/v1");
    });
  });

  describe("isProviderConfigured", () => {
    it("returns false when apiKey is null", () => {
      const config = { ...getGrokConfig(), apiKey: null };
      expect(isProviderConfigured(config)).toBe(false);
    });

    it("returns false when apiKey is empty string", () => {
      const config = { ...getGrokConfig(), apiKey: "" };
      expect(isProviderConfigured(config)).toBe(false);
    });

    it("returns true when apiKey is set", () => {
      const config = { ...getGrokConfig(), apiKey: "test-key" };
      expect(isProviderConfigured(config)).toBe(true);
    });
  });

  describe("ProviderConfigurationError", () => {
    it("creates error with provider and reason", () => {
      const error = new ProviderConfigurationError("grok", "API key missing");
      expect(error.provider).toBe("grok");
      expect(error.reason).toBe("API key missing");
      expect(error.message).toContain("grok");
      expect(error.message).toContain("API key missing");
      expect(error.name).toBe("ProviderConfigurationError");
    });
  });
});
