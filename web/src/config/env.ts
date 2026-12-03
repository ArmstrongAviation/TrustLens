import "server-only";
import { z } from "zod";
import path from "path";

// ─── Server-side environment schema ──────────────────────────────────────────
// All env vars are validated at startup. Missing or malformed values cause a
// structured error rather than a silent undefined.

const envSchema = z.object({
  // Shared relay base URL
  API_BASE_URL: z.string().url().optional().or(z.literal("")),
  OPENAI_BASE_URL: z.string().url().optional().or(z.literal("")),
  AIZEX_BASE_URL: z.string().url().optional().or(z.literal("")),
  OPENAI_PROVIDER: z.enum(["aizex", "scitrace"]).default("aizex"),
  OPENAI_BACKUP_BASE_URL: z.string().url().optional().or(z.literal("")),
  OPENAI_BACKUP_API_KEY: z.string().optional(),
  OPENAI_BACKUP_MODEL: z.string().optional(),
  GROK_BASE_URL: z.string().url().optional().or(z.literal("")),
  ANTHROPIC_BASE_URL: z.string().url().optional().or(z.literal("")),
  OPENAI_ACTOR_AUTHORIZATION: z.string().optional(),

  // Grok
  GROK_API_KEY: z.string().optional(),
  GROK_MODEL: z.string().default("grok-4-latest"),
  GROK_SUPPORTS_JSON_SCHEMA: z
    .string()
    .default("true")
    .transform((v) => v === "true"),
  GROK_REASONING_INCLUDE: z
    .string()
    .default("true")
    .transform((v) => v === "true"),
  GROK_STRICT_TOOLS: z
    .string()
    .default("true")
    .transform((v) => v === "true"),

  // Enterprise search backend
  WEB_SEARCH_BACKEND: z.enum(["native", "bocha"]).default("native"),
  BOCHA_BASE_URL: z.string().url().default("https://api.bocha.cn/v1"),
  BOCHA_API_KEY: z.string().optional(),
  BOCHA_MAX_RESULTS: z.coerce.number().int().min(1).max(6).default(6),

  // OpenAI / GPT
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default("gpt-5-latest"),
  OPENAI_SUPPORTS_JSON_SCHEMA: z
    .string()
    .default("true")
    .transform((v) => v === "true"),
  OPENAI_REASONING_INCLUDE: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  OPENAI_STRICT_TOOLS: z
    .string()
    .default("true")
    .transform((v) => v === "true"),

  // Native Anthropic Messages (token Bearer auth or official x-api-key).
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_AUTH_TOKEN: z.string().optional(),
  CLAUDE_MODEL: z.string().default("claude-sonnet-4-5"),

  // Dataset and storage paths
  // Production data package excludes the retired local enterprise evidence tree.
  DATA_ROOT: z.string().default("../upload_datasest"),
  RETRIEVAL_DATA_DIR: z.string().default("./.data/retrieval"),
  SEMANTIC_MODEL_CACHE_DIR: z.string().default("./.cache/models/semantic"),
  SEMANTIC_MODEL_REGISTRY: z
    .string()
    .url()
    .default("https://huggingface.co"),

  // Semantic retrieval
  SEMANTIC_ENABLED: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  SEMANTIC_FALLBACK_POLICY: z
    .enum(["bm25", "error"])
    .default("bm25"),

  // Deployment
  PUBLIC_ORIGIN: z.string().url().optional().or(z.literal("")),
  TRUST_PROXY: z
    .string()
    .default("false")
    .transform((v) => v === "true" || v === "1"),

  // Sample retention
  SAMPLE_RETENTION: z.enum(["enabled", "disabled"]).default("disabled"),
  SAMPLE_RETENTION_DIR: z.string().default("./.data/samples"),

  // Runtime
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
});

export type Env = z.infer<typeof envSchema>;

let _env: Env | null = null;

export function getEnv(): Env {
  if (_env) return _env;
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    // Map issues without leaking secret values
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Environment configuration error:\n${issues.join("\n")}`);
  }
  _env = result.data;
  return _env;
}

// For tests — reset the cached env after mocking process.env
export function _resetEnvCache(): void {
  _env = null;
}

export function isGrokConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.GROK_API_KEY && (env.GROK_BASE_URL || env.API_BASE_URL));
}

export function isOpenAIConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.OPENAI_PROVIDER === "scitrace"
    ? env.OPENAI_BACKUP_API_KEY
    : env.OPENAI_API_KEY);
}

export function isRetentionEnabled(): boolean {
  return getEnv().SAMPLE_RETENTION === "enabled";
}

/** Resolve the data root to an absolute path, anchored at process.cwd() */
export function resolveDataRoot(): string {
  const env = getEnv();
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), env.DATA_ROOT);
}

export function resolveRetrievalDataDir(): string {
  const env = getEnv();
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), env.RETRIEVAL_DATA_DIR);
}

export function resolveSemanticModelCacheDir(): string {
  const env = getEnv();
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), env.SEMANTIC_MODEL_CACHE_DIR);
}
