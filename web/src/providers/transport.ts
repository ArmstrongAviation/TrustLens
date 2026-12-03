import "server-only";
import type { ProviderConfig } from "./config";
import { ProviderConfigurationError } from "./config";

export class ProviderError extends Error {
  constructor(public provider: string, public code: string, message: string) {
    super(`${provider} error [${code}]: ${message}`);
    this.name = "ProviderError";
  }
}

export const MAX_PROVIDER_RESPONSE_BYTES = 2 * 1024 * 1024;
/** Single HTTP attempt, including headers and full response-body consumption. */
export const PROVIDER_TIMEOUT_MS = 120_000;

async function readBoundedResponseText(response: Response, provider: string, signal: AbortSignal): Promise<string> {
  const contentLength = response.headers.get("content-length");
  if (contentLength && /^\d+$/u.test(contentLength.trim()) &&
    Number(contentLength.trim()) > MAX_PROVIDER_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new ProviderError(provider, "response_too_large", "Provider response exceeded the size limit");
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > MAX_PROVIDER_RESPONSE_BYTES) {
      throw new ProviderError(provider, "response_too_large", "Provider response exceeded the size limit");
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  const onAbort = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    if (signal.aborted) {
      await reader.cancel().catch(() => undefined);
      throw new DOMException("Request aborted", "AbortError");
    }
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new DOMException("Request aborted", "AbortError");
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_PROVIDER_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new ProviderError(provider, "response_too_large", "Provider response exceeded the size limit");
      }
      chunks.push(chunk);
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), totalBytes).toString("utf8");
}

/** Shared HTTP transport only. Each native adapter constructs its own wire body. */
export async function postProviderJson(
  config: ProviderConfig, url: string, body: object, deadlineMs: number, externalSignal?: AbortSignal,
): Promise<unknown> {
  if (!config.apiKey) throw new ProviderConfigurationError(config.name, "API key not configured");
  const remaining = Math.min(PROVIDER_TIMEOUT_MS, deadlineMs - Date.now());
  if (remaining <= 0) throw new ProviderError(config.name, "timeout", "Request deadline exceeded");
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(config.headers ?? {}) };
  if (config.name === "claude") {
    headers["anthropic-version"] = "2023-06-01";
    if (config.authMode === "api_key") headers["x-api-key"] = config.apiKey;
    else headers.Authorization = `Bearer ${config.apiKey}`;
  } else {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }
  const controller = new AbortController();
  let abortedByCaller = externalSignal?.aborted ?? false;
  const onExternalAbort = () => {
    abortedByCaller = true;
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) onExternalAbort();
    else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), remaining);
  try {
    if (abortedByCaller) throw new ProviderError(config.name, "aborted", "Request cancelled");
    const response = await fetch(url, {
      method: "POST", headers, body: JSON.stringify(body),
      signal: controller.signal, redirect: "error",
    });
    // Never propagate a gateway's raw error body (it can echo credentials or prompts).
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderError(config.name, `http_${response.status}`, `HTTP ${response.status}`);
    }
    try {
      const text = await readBoundedResponseText(response, config.name, controller.signal);
      return JSON.parse(text);
    }
    catch (error) {
      if (error instanceof ProviderError) throw error;
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
      throw new ProviderError(config.name, "malformed_response", "Provider returned invalid JSON");
    }
  } catch (error) {
    if (abortedByCaller) {
      throw new ProviderError(config.name, "aborted", "Request cancelled");
    }
    if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
      throw new ProviderError(config.name, "timeout", "Request deadline exceeded");
    }
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(config.name, "network_error", "Provider request failed");
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}
