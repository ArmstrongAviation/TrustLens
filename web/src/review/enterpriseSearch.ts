import "server-only";

import { createHash } from "node:crypto";
import type {
  EnterpriseWebEvidenceResult,
  RemoteEnterpriseEvidence,
  RemoteEnterpriseEvidenceStatus,
  LayerResult,
} from "@/contracts/evidence";
import { getBochaSearchConfig, getWebSearchBackend, type ProviderConfig } from "@/providers/config";
import {
  searchEnterpriseWebEvidence,
  enterpriseSearchDomains,
  type WebSearchProvider,
} from "@/providers/webSearch";
import { searchBochaEnterpriseWebEvidence } from "@/providers/bochaSearch";
import { selectEnterpriseEvidence } from "./enterpriseSelection";
import { ProviderConfigurationError } from "@/providers/config";
import { ProviderError } from "@/providers/transport";

const CACHE_TTL_MS = 10 * 60 * 1000;
const FAILURE_CACHE_TTL_MS = 30 * 1000;
const CACHE_MAX_ENTRIES = 128;
const CACHE_MAX_BYTES = 2 * 1024 * 1024;
const MAX_RESULTS = 6;
const MAX_DAILY_SEARCH_CALLS = 32;

export interface EnterpriseSearchRequest {
  enabled: boolean;
  companyName: string | null;
  claim: string;
  claimDate: string | null;
  provider: ProviderConfig;
  deadlineMs?: number;
  signal?: AbortSignal;
}

export type EnterpriseSearchStatus = "not_requested" | RemoteEnterpriseEvidenceStatus;

export interface EnterpriseSearchOutcome extends Omit<EnterpriseWebEvidenceResult, "status"> {
  status: EnterpriseSearchStatus;
  cache_hit: boolean;
  deduplicated: boolean;
  /** This audit's new supplier attempts; cached/shared deliveries make no new call. */
  provider_calls: 0 | 1;
  /** Original supplier usage retained as provenance, not incremental cost. */
  source_call_usage: EnterpriseWebEvidenceResult["usage"];
  enrichment_calls?: 0 | 1;
}

interface CacheEntry {
  expiresAt: number;
  outcome: EnterpriseSearchOutcome;
  bytes: number;
}

interface SearchFlight {
  controller: AbortController;
  promise: Promise<EnterpriseSearchOutcome>;
  subscribers: Set<symbol>;
  settled: boolean;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, SearchFlight>();
let cacheBytes = 0;
let dailyBudgetKey = "";
let dailyCalls = 0;

function dailyBudget(): { limit: number; invalid: boolean } {
  const raw = process.env.WEB_SEARCH_DAILY_CALL_LIMIT;
  if (raw === undefined) return { limit: MAX_DAILY_SEARCH_CALLS, invalid: false };
  if (!/^\d+$/u.test(raw.trim())) return { limit: 0, invalid: true };
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return { limit: 0, invalid: true };
  return { limit: Math.min(parsed, MAX_DAILY_SEARCH_CALLS), invalid: false };
}

function canSpendDailyCall(): boolean {
  const key = new Date().toISOString().slice(0, 10);
  if (dailyBudgetKey !== key) {
    dailyBudgetKey = key;
    dailyCalls = 0;
  }
  return dailyCalls < dailyBudget().limit;
}

function spendDailyCall(): void {
  const key = new Date().toISOString().slice(0, 10);
  if (dailyBudgetKey !== key) {
    dailyBudgetKey = key;
    dailyCalls = 0;
  }
  dailyCalls += 1;
}

function emptyOutcome(provider: ProviderConfig, status: EnterpriseSearchStatus): EnterpriseSearchOutcome {
  return {
    provider: provider.name as WebSearchProvider,
    search_backend: getWebSearchBackend(),
    query: "",
    status,
    evidence: [],
    rejected: [],
    warnings: [],
    usage: null,
    model: provider.modelName,
    cache_hit: false,
    deduplicated: false,
    provider_calls: 0,
    source_call_usage: null,
    enrichment_calls: 0,
  };
}

function cacheKey(request: EnterpriseSearchRequest): string {
  const raw = JSON.stringify({
    backend: getWebSearchBackend(),
    bocha_base: getBochaSearchConfig().apiBaseUrl,
    bocha_max_results: getBochaSearchConfig().maxResults,
    search_scope: getWebSearchBackend() === "bocha" ? enterpriseSearchDomains(request.companyName ?? "") : null,
    provider: request.provider.name,
    model: request.provider.modelName,
    base: request.provider.apiBaseUrl,
    web_search_tool: request.provider.webSearchTool ?? "web_search",
    web_search_capability: request.provider.capabilities.web_search,
    web_search_status: request.provider.capabilities.web_search_status ?? "unknown",
    company: request.companyName?.trim().toLocaleLowerCase() ?? null,
    claim: request.claim.trim(),
    claim_date: request.claimDate,
    policy: "enterprise-web-v3-scoped-https",
  });
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

function estimateBytes(outcome: EnterpriseSearchOutcome): number {
  return Buffer.byteLength(JSON.stringify(outcome), "utf8");
}

function removeExpired(now = Date.now()): void {
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) {
      cache.delete(key);
      cacheBytes -= entry.bytes;
    }
  }
  if (cacheBytes < 0) cacheBytes = 0;
}

function store(key: string, outcome: EnterpriseSearchOutcome, ttlMs = CACHE_TTL_MS): void {
  const bytes = estimateBytes(outcome);
  if (bytes > CACHE_MAX_BYTES) return;
  removeExpired();
  const replaced = cache.get(key);
  if (replaced) { cache.delete(key); cacheBytes -= replaced.bytes; }
  while (cache.size >= CACHE_MAX_ENTRIES || cacheBytes + bytes > CACHE_MAX_BYTES) {
    const oldest = cache.keys().next().value as string | undefined;
    if (!oldest) break;
    const removed = cache.get(oldest);
    cache.delete(oldest);
    cacheBytes -= removed?.bytes ?? 0;
  }
  cache.set(key, { expiresAt: Date.now() + ttlMs, outcome: structuredClone(outcome), bytes });
  cacheBytes += bytes;
}

function cached(key: string): EnterpriseSearchOutcome | null {
  removeExpired();
  const entry = cache.get(key);
  if (!entry) return null;
  // Refresh LRU insertion order without extending the TTL.
  cache.delete(key);
  cache.set(key, entry);
  return deliver(entry.outcome, true, false);
}

function deliver(outcome: EnterpriseSearchOutcome, cacheHit: boolean, deduplicated: boolean): EnterpriseSearchOutcome {
  const clone = structuredClone(outcome);
  return { ...clone, cache_hit: cacheHit, deduplicated,
    ...(cacheHit || deduplicated ? { provider_calls: 0, enrichment_calls: 0, usage: null } : {}) };
}

function unavailable(provider: ProviderConfig, code: string, message: string): EnterpriseSearchOutcome {
  const output = emptyOutcome(provider, "search_unavailable");
  output.error_code = code;
  output.warnings.push(message);
  return output;
}

function preflight(request: EnterpriseSearchRequest): EnterpriseSearchOutcome | null {
  if (getWebSearchBackend() === "bocha") {
    if (!getBochaSearchConfig().apiKey) return unavailable(request.provider, "BOCHA_NOT_CONFIGURED", "Bocha search API key is not configured.");
  } else {
    if (!request.provider.apiKey) return unavailable(request.provider, "PROVIDER_NOT_CONFIGURED", "Provider web search is not configured.");
    if (!request.provider.capabilities.web_search ||
      !["web_search", "web_search_preview"].includes(request.provider.webSearchTool ?? "web_search")) {
      return unavailable(request.provider, "PROVIDER_CAPABILITY", "Native web search is not enabled.");
    }
  }
  if (request.deadlineMs !== undefined && request.deadlineMs <= Date.now()) {
    return unavailable(request.provider, "timeout", "The enterprise search deadline has expired.");
  }
  return null;
}

function failureOutcome(
  provider: ProviderConfig,
  error: unknown,
): EnterpriseSearchOutcome {
  const output = emptyOutcome(provider, "search_unavailable");
  output.provider_calls = 1;
  output.warnings.push("Provider web search was unavailable.");
  if (error instanceof ProviderError || error instanceof ProviderConfigurationError) {
    output.error_code = error instanceof ProviderError ? error.code : "PROVIDER_NOT_CONFIGURED";
  } else {
    output.error_code = "PROVIDER_ERROR";
  }
  return output;
}

async function runUncached(request: EnterpriseSearchRequest, key: string): Promise<EnterpriseSearchOutcome> {
  if (!request.enabled) return emptyOutcome(request.provider, "not_requested");
  if (!request.companyName?.trim() || !request.claim.trim()) {
    const invalid = emptyOutcome(request.provider, "validation_failed");
    invalid.warnings.push("Company name and claim are required for enterprise web search.");
    return invalid;
  }

  const budget = dailyBudget();
  if (budget.invalid) {
    const invalid = emptyOutcome(request.provider, "search_unavailable");
    invalid.error_code = "WEB_SEARCH_BUDGET_CONFIG_INVALID";
    invalid.warnings.push("The web-search daily budget configuration is invalid.");
    return invalid;
  }

  if (!canSpendDailyCall()) {
    const limited = emptyOutcome(request.provider, "search_unavailable");
    limited.error_code = "WEB_SEARCH_DAILY_LIMIT";
    limited.warnings.push("The process-wide daily web-search budget has been exhausted.");
    return limited;
  }
  spendDailyCall();

  let result: EnterpriseWebEvidenceResult;
  try {
    result = getWebSearchBackend() === "bocha"
      ? await searchBochaEnterpriseWebEvidence(request.provider, {
          companyName: request.companyName,
          claim: request.claim,
          claimDate: request.claimDate,
          maxResults: MAX_RESULTS,
          deadlineMs: request.deadlineMs,
          signal: request.signal,
        })
      : await searchEnterpriseWebEvidence(request.provider, {
          companyName: request.companyName,
          claim: request.claim,
          claimDate: request.claimDate,
          maxResults: MAX_RESULTS,
          deadlineMs: request.deadlineMs,
          signal: request.signal,
        });
  } catch (error) {
    const failure = failureOutcome(request.provider, error);
    if (!request.signal?.aborted && failure.error_code !== "aborted") store(key, failure, FAILURE_CACHE_TTL_MS);
    return failure;
  }

  const outcome: EnterpriseSearchOutcome = {
    ...result,
    cache_hit: false,
    deduplicated: false,
    provider_calls: 1,
    source_call_usage: result.usage,
    enrichment_calls: 0,
  };
  if (getWebSearchBackend() === "bocha" && outcome.status === "search_api_attested" && outcome.evidence.length &&
    !request.signal?.aborted && request.deadlineMs !== undefined && request.deadlineMs > Date.now()) {
    const enrichment = await selectEnterpriseEvidence(request.provider, {
      companyName: request.companyName,
      claim: request.claim,
      evidence: outcome.evidence,
      deadlineMs: request.deadlineMs,
      signal: request.signal,
    });
    outcome.enrichment = enrichment;
    outcome.enrichment_calls = enrichment.status === "unavailable" && enrichment.error_code === "timeout" ? 0 : 1;
  }
  if (!request.signal?.aborted && outcome.error_code !== "aborted" && outcome.status !== "not_requested") {
    store(key, outcome, ["provider_attested", "search_api_attested"].includes(outcome.status) ? CACHE_TTL_MS : FAILURE_CACHE_TTL_MS);
  }
  return outcome;
}

/** Execute one bounded enterprise search with in-flight deduplication and TTL caching. */
export async function runEnterpriseSearch(request: EnterpriseSearchRequest): Promise<EnterpriseSearchOutcome> {
  if (request.signal?.aborted) throw new ProviderError(request.provider.name, "aborted", "Request cancelled");
  if (!request.enabled) return emptyOutcome(request.provider, "not_requested");
  const unavailableResult = preflight(request);
  if (unavailableResult) return unavailableResult;
  const key = cacheKey(request);
  const hit = cached(key);
  if (hit) return hit;

  const existing = inFlight.get(key);
  if (existing && !existing.controller.signal.aborted) {
    return subscribe(existing, request, true);
  }

  const flight: SearchFlight = { controller: new AbortController(), subscribers: new Set(), settled: false,
    promise: undefined as unknown as Promise<EnterpriseSearchOutcome> };
  flight.promise = runUncached({ ...request, signal: flight.controller.signal }, key).finally(() => {
    flight.settled = true;
    if (inFlight.get(key) === flight) inFlight.delete(key);
  });
  inFlight.set(key, flight);
  return subscribe(flight, request, false);
}

function subscribe(flight: SearchFlight, request: EnterpriseSearchRequest, deduplicated: boolean): Promise<EnterpriseSearchOutcome> {
  const subscriber = Symbol("enterprise-search-subscriber");
  flight.subscribers.add(subscriber);
  return new Promise((resolve, reject) => {
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      request.signal?.removeEventListener("abort", onAbort);
      flight.subscribers.delete(subscriber);
    };
    const leave = (cancelled: boolean) => {
      if (finished) return;
      finished = true;
      cleanup();
      const complete = () => cancelled
        ? reject(new ProviderError(request.provider.name, "aborted", "Request cancelled"))
        : resolve({ ...unavailable(request.provider, "timeout", "Enterprise web search timed out."),
            provider_calls: deduplicated ? 0 : 1 });
      if (flight.subscribers.size === 0 && !flight.settled) {
        flight.controller.abort();
        // The last consumer owns the remaining supplier work until it settles.
        void flight.promise.then(complete, complete);
      } else complete();
    };
    const onAbort = () => leave(true);
    request.signal?.addEventListener("abort", onAbort, { once: true });
    if (request.signal?.aborted) onAbort();
    if (!finished && request.deadlineMs !== undefined) {
      timer = setTimeout(() => leave(false), Math.max(0, request.deadlineMs - Date.now()));
      timer.unref?.();
    }
    void flight.promise.then(outcome => {
      if (finished) return;
      finished = true; cleanup(); resolve(deliver(outcome, false, deduplicated));
    }, error => {
      if (finished) return;
      finished = true; cleanup(); reject(error);
    });
  });
}

/** Test-only reset; production never clears the cache during a request. */
export function clearEnterpriseSearchCache(): void {
  cache.clear();
  for (const flight of inFlight.values()) flight.controller.abort();
  inFlight.clear();
  cacheBytes = 0;
  dailyBudgetKey = "";
  dailyCalls = 0;
}

export function enterpriseEvidenceText(evidence: RemoteEnterpriseEvidence[]): string {
  return evidence.map((item) => `${item.title}\n${item.excerpt}`).join("\n");
}

/** Convert the isolated provider result into the API's display-only enterprise layer. */
export function toEnterpriseLayer(
  outcome: EnterpriseSearchOutcome,
  requiresEnterpriseFacts: boolean,
): LayerResult {
  const limitations: string[] = [];
  const missing: string[] = [];
  if (outcome.status === "provider_attested" || outcome.status === "search_api_attested") {
    limitations.push(outcome.search_backend === "bocha"
      ? "Enterprise excerpts are search-API-attested only; TrustLens did not fetch or independently verify the source."
      : "Enterprise excerpts are provider-attested only; TrustLens did not fetch or independently verify the source.");
  } else if (outcome.status === "search_unavailable") {
    limitations.push("The selected provider's web search was unavailable; no remote enterprise evidence was adopted.");
  } else if (outcome.status === "validation_failed") {
    limitations.push("Provider citations did not pass subject, date, source, and excerpt checks.");
  }
  if (outcome.search_backend === "bocha") {
    limitations.push("Results were returned by the Bocha Search API; TrustLens did not fetch the original webpage.");
  }
  if (requiresEnterpriseFacts) {
    missing.push("Enterprise facts remain unverified; provider-attested web evidence does not change the legal verdict.");
  }
  return {
    status: outcome.status,
    evidence: [],
    remote_evidence: outcome.evidence,
    enterprise_selection: outcome.enrichment,
    missing_evidence: missing,
    limitations,
  };
}
