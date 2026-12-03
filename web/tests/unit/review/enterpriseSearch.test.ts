import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EnterpriseWebEvidenceResult } from "@/contracts/evidence";
import { getGPTConfig } from "@/providers/config";
import { searchEnterpriseWebEvidence } from "@/providers/webSearch";
import { searchBochaEnterpriseWebEvidence } from "@/providers/bochaSearch";
import {
  clearEnterpriseSearchCache,
  toEnterpriseLayer,
  runEnterpriseSearch,
} from "@/review/enterpriseSearch";
import { AuditScheduler } from "@/security/auditScheduler";

vi.mock("@/providers/webSearch", async () => {
  const actual = await vi.importActual<typeof import("@/providers/webSearch")>("@/providers/webSearch");
  return { ...actual, searchEnterpriseWebEvidence: vi.fn() };
});
vi.mock("@/providers/bochaSearch", async () => {
  const actual = await vi.importActual<typeof import("@/providers/bochaSearch")>("@/providers/bochaSearch");
  return { ...actual, searchBochaEnterpriseWebEvidence: vi.fn() };
});

const searchMock = vi.mocked(searchEnterpriseWebEvidence);
const bochaSearchMock = vi.mocked(searchBochaEnterpriseWebEvidence);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => { resolve = next; });
  return { promise, resolve };
}

const request = () => ({
  enabled: true, companyName: "Acme Corporation", claim: "Acme reported revenue",
  claimDate: null, provider: getGPTConfig(), deadlineMs: Date.now() + 120_000,
});

function result(overrides: Partial<EnterpriseWebEvidenceResult> = {}): EnterpriseWebEvidenceResult {
  return {
    provider: "gpt",
    query: "Acme: revenue claim",
    status: "provider_attested",
    evidence: [{
      evidence_id: "gpt:cite_1",
      provider: "gpt",
      citation_id: "cite_1",
      url: "https://acme.example.com/results",
      title: "Acme results",
      publisher: "Acme Corporation",
      source_type: "company_official",
      subject: "Acme Corporation",
      published_date: "2025-01-01",
      excerpt: "Acme Corporation reported revenue.",
      provider_excerpt: "Acme Corporation reported revenue.",
      raw_excerpt: "Acme Corporation reported revenue.",
      validation_status: "provider_attested",
      validation_reasons: [],
      retrieved_at: "2025-01-01T00:00:00.000Z",
    }],
    rejected: [],
    warnings: [],
    usage: { input_tokens: 10, output_tokens: 20 },
    model: "gpt-search",
    ...overrides,
  };
}

describe("enterprise web-search orchestration", () => {
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", "test-only");
    vi.stubEnv("OPENAI_WEB_SEARCH_ENABLED", "true");
  });
  afterEach(() => {
    clearEnterpriseSearchCache();
    searchMock.mockReset();
    bochaSearchMock.mockReset();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("does not call a provider when the user has not opted in", async () => {
    const output = await runEnterpriseSearch({
      enabled: false,
      companyName: "Acme Corporation",
      claim: "Acme reported revenue",
      claimDate: null,
      provider: getGPTConfig(),
    });

    expect(output.status).toBe("not_requested");
    expect(searchMock).not.toHaveBeenCalled();
  });

  it("uses Bocha as the only search backend and never falls back to native web_search", async () => {
    vi.stubEnv("WEB_SEARCH_BACKEND", "bocha");
    vi.stubEnv("BOCHA_API_KEY", "test-bocha-key");
    bochaSearchMock.mockResolvedValue(result({ status: "search_unavailable", evidence: [], search_backend: "bocha", error_code: "http_400" }));

    const output = await runEnterpriseSearch(request());

    expect(output.error_code).toBe("http_400");
    expect(bochaSearchMock).toHaveBeenCalledTimes(1);
    expect(searchMock).not.toHaveBeenCalled();
  });

  it("fails closed when Bocha is selected without an API key", async () => {
    vi.stubEnv("WEB_SEARCH_BACKEND", "bocha");
    vi.stubEnv("BOCHA_API_KEY", "");

    const output = await runEnterpriseSearch(request());

    expect(output).toMatchObject({ status: "search_unavailable", error_code: "BOCHA_NOT_CONFIGURED", provider_calls: 0 });
    expect(bochaSearchMock).not.toHaveBeenCalled();
    expect(searchMock).not.toHaveBeenCalled();
  });

  it("deduplicates concurrent identical searches and returns the same result", async () => {
    searchMock.mockResolvedValue(result());
    const request = {
      enabled: true,
      companyName: "Acme Corporation",
      claim: "Acme reported revenue",
      claimDate: "2025-12-31",
      provider: getGPTConfig(),
    } as const;

    const [first, second] = await Promise.all([
      runEnterpriseSearch(request),
      runEnterpriseSearch(request),
    ]);

    expect(searchMock).toHaveBeenCalledTimes(1);
    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(true);
    expect(first.cache_hit).toBe(false);
  });

  it("returns a bounded cache hit after the first completed search", async () => {
    searchMock.mockResolvedValue(result());
    const request = {
      enabled: true,
      companyName: "Acme Corporation",
      claim: "Acme reported revenue",
      claimDate: null,
      provider: getGPTConfig(),
    } as const;

    await runEnterpriseSearch(request);
    const cached = await runEnterpriseSearch(request);

    expect(searchMock).toHaveBeenCalledTimes(1);
    expect(cached.cache_hit).toBe(true);
    expect(cached.status).toBe("provider_attested");
  });

  it("marks unavailable provider results without turning them into evidence", async () => {
    searchMock.mockResolvedValue(result({ status: "search_unavailable", evidence: [] }));
    const output = await runEnterpriseSearch({
      enabled: true,
      companyName: "Acme Corporation",
      claim: "Acme reported revenue",
      claimDate: null,
      provider: getGPTConfig(),
    });

    expect(output.status).toBe("search_unavailable");
    expect(output.evidence).toEqual([]);
    expect(output.cache_hit).toBe(false);
  });

  it("briefly caches completed provider failures to avoid repeated paid retries", async () => {
    searchMock.mockResolvedValue(result({ status: "search_unavailable", evidence: [] }));
    const request = {
      enabled: true, companyName: "Acme Corporation", claim: "Acme reported revenue",
      claimDate: null, provider: getGPTConfig(),
    } as const;

    await runEnterpriseSearch(request);
    const second = await runEnterpriseSearch(request);

    expect(searchMock).toHaveBeenCalledTimes(1);
    expect(second.cache_hit).toBe(true);
    expect(second.status).toBe("search_unavailable");
  });

  it("builds a display-only enterprise layer without changing fact requirements", async () => {
    const output = result();
    const layer = toEnterpriseLayer(output, true);

    expect(layer.status).toBe("provider_attested");
    expect(layer.evidence).toEqual([]);
    expect(layer.remote_evidence).toHaveLength(1);
    expect(layer.missing_evidence.some(item => item.includes("Enterprise facts remain unverified"))).toBe(true);
    expect(layer.limitations.join(" ")).toMatch(/provider-attested/i);
  });

  it("stops new provider calls after the configured UTC daily search budget", async () => {
    vi.stubEnv("WEB_SEARCH_DAILY_CALL_LIMIT", "1");
    searchMock.mockResolvedValue(result());
    const base = {
      enabled: true,
      companyName: "Acme Corporation",
      claimDate: null,
      provider: getGPTConfig(),
    } as const;

    await runEnterpriseSearch({ ...base, claim: "Acme reported revenue" });
    const blocked = await runEnterpriseSearch({ ...base, claim: "Acme disclosed headcount" });

    expect(searchMock).toHaveBeenCalledTimes(1);
    expect(blocked.status).toBe("search_unavailable");
    expect(blocked.error_code).toBe("WEB_SEARCH_DAILY_LIMIT");
  });

  it("treats zero as a disabled budget and caps oversized budgets", async () => {
    vi.stubEnv("WEB_SEARCH_DAILY_CALL_LIMIT", "0");
    searchMock.mockResolvedValue(result());
    const disabled = await runEnterpriseSearch({
      enabled: true, companyName: "Acme Corporation", claim: "Acme reported revenue",
      claimDate: null, provider: getGPTConfig(),
    });
    expect(disabled.error_code).toBe("WEB_SEARCH_DAILY_LIMIT");
    expect(searchMock).not.toHaveBeenCalled();

    clearEnterpriseSearchCache();
    vi.stubEnv("WEB_SEARCH_DAILY_CALL_LIMIT", "999999");
    await runEnterpriseSearch({
      enabled: true, companyName: "Acme Corporation", claim: "Acme reported revenue",
      claimDate: null, provider: getGPTConfig(),
    });
    expect(searchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["first", "second"] as const)("cancels the %s subscriber without cancelling the other", async cancelled => {
    const gate = deferred<EnterpriseWebEvidenceResult>();
    let supplierSignal!: AbortSignal;
    searchMock.mockImplementation(async (_config, input) => {
      supplierSignal = input.signal!;
      return gate.promise;
    });
    const first = new AbortController();
    const second = new AbortController();
    const a = runEnterpriseSearch({ ...request(), signal: first.signal });
    const b = runEnterpriseSearch({ ...request(), signal: second.signal });
    const rejected = cancelled === "first" ? a : b;
    const rejection = rejected.catch(error => error);
    (cancelled === "first" ? first : second).abort();
    let settled = false;
    void rejection.then(() => { settled = true; });
    for (let index = 0; index < 20; index++) await Promise.resolve();
    const beforeRelease = { settled, aborted: supplierSignal.aborted };
    gate.resolve(result());
    const [error, remaining] = await Promise.all([rejection, cancelled === "first" ? b : a]);
    expect(beforeRelease).toEqual({ settled: true, aborted: false });
    expect(error).toMatchObject({ code: "aborted" });
    expect(remaining.status).toBe("provider_attested");
    expect(searchMock).toHaveBeenCalledTimes(1);
  });

  it("waits for supplier settlement after the last subscriber cancels and does not cache it", async () => {
    const gate = deferred<EnterpriseWebEvidenceResult>();
    let supplierSignal!: AbortSignal;
    searchMock.mockImplementationOnce(async (_config, input) => {
      supplierSignal = input.signal!; return gate.promise;
    }).mockResolvedValue(result());
    const caller = new AbortController();
    const pending = runEnterpriseSearch({ ...request(), signal: caller.signal });
    const rejected = pending.catch(error => error);
    caller.abort();
    let settled = false;
    void rejected.then(() => { settled = true; });
    await Promise.resolve(); await Promise.resolve();
    const beforeRelease = { settled, aborted: supplierSignal.aborted };
    gate.resolve(result({ status: "search_unavailable", evidence: [], error_code: "aborted" }));
    expect(await rejected).toMatchObject({ code: "aborted" });
    expect(beforeRelease).toEqual({ settled: false, aborted: true });
    const retry = await runEnterpriseSearch(request());
    expect(retry.cache_hit).toBe(false);
    expect(retry.status).toBe("provider_attested");
    expect(searchMock).toHaveBeenCalledTimes(2);
  });

  it("refuses pre-aborted subscribers even when a cached result exists", async () => {
    searchMock.mockResolvedValue(result());
    await runEnterpriseSearch(request());
    const caller = new AbortController(); caller.abort();
    await expect(runEnterpriseSearch({ ...request(), signal: caller.signal })).rejects.toMatchObject({ code: "aborted" });
    expect(searchMock).toHaveBeenCalledTimes(1);
  });

  it("does not reuse a flight whose last consumer has cancelled", async () => {
    const gate = deferred<EnterpriseWebEvidenceResult>();
    searchMock.mockImplementationOnce(async () => gate.promise).mockResolvedValue(result());
    const caller = new AbortController();
    const first = runEnterpriseSearch({ ...request(), signal: caller.signal }).catch(error => error);
    caller.abort();
    const next = runEnterpriseSearch(request());
    gate.resolve(result({ status: "search_unavailable", evidence: [], error_code: "aborted" }));
    expect(await first).toMatchObject({ code: "aborted" });
    expect(await next).toMatchObject({ status: "provider_attested", deduplicated: false });
    expect(searchMock).toHaveBeenCalledTimes(2);
  });

  it("charges only the original search and preserves source usage on cache and dedup deliveries", async () => {
    const gate = deferred<EnterpriseWebEvidenceResult>();
    searchMock.mockImplementation(async () => gate.promise);
    const first = runEnterpriseSearch(request());
    const shared = runEnterpriseSearch(request());
    gate.resolve(result());
    const [original, reused] = await Promise.all([first, shared]);
    const cached = await runEnterpriseSearch(request());
    expect(original).toMatchObject({ provider_calls: 1, usage: { input_tokens: 10, output_tokens: 20 },
      source_call_usage: { input_tokens: 10, output_tokens: 20 } });
    for (const delivery of [reused, cached]) {
      expect(delivery).toMatchObject({ provider_calls: 0, usage: null, source_call_usage: { input_tokens: 10, output_tokens: 20 } });
    }
  });

  it("does not spend the daily reservation for disabled, keyless, or expired requests", async () => {
    vi.stubEnv("WEB_SEARCH_DAILY_CALL_LIMIT", "1");
    searchMock.mockResolvedValue(result());
    const base = request();
    const disabled = await runEnterpriseSearch({ ...base, provider: { ...base.provider,
      capabilities: { ...base.provider.capabilities, web_search: false } } });
    const keyless = await runEnterpriseSearch({ ...base, provider: { ...base.provider, apiKey: null } });
    const expired = await runEnterpriseSearch({ ...base, deadlineMs: Date.now() - 1 });
    expect([disabled, keyless, expired].map(item => item.provider_calls)).toEqual([0, 0, 0]);
    expect(await runEnterpriseSearch(request())).toMatchObject({ status: "provider_attested", provider_calls: 1 });
    expect(searchMock).toHaveBeenCalledTimes(1);
  });

  it("counts cancelled supplier attempts against the daily reservation", async () => {
    vi.stubEnv("WEB_SEARCH_DAILY_CALL_LIMIT", "1");
    const gate = deferred<EnterpriseWebEvidenceResult>();
    searchMock.mockImplementation(async () => gate.promise);
    const caller = new AbortController();
    const pending = runEnterpriseSearch({ ...request(), signal: caller.signal }).catch(error => error);
    caller.abort(); gate.resolve(result({ status: "search_unavailable", evidence: [], error_code: "aborted" }));
    await pending;
    expect(await runEnterpriseSearch({ ...request(), claim: "A different claim" })).toMatchObject({ error_code: "WEB_SEARCH_DAILY_LIMIT" });
    expect(searchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the last cancelled shared supplier inside an active audit slot until settlement", async () => {
    const gate = deferred<EnterpriseWebEvidenceResult>();
    let supplierSignal!: AbortSignal;
    searchMock.mockImplementation(async (_config, input) => { supplierSignal = input.signal!; return gate.promise; });
    const scheduler = new AuditScheduler({ maxActive: 2, maxWaiting: 1 });
    const first = new AbortController(); const second = new AbortController();
    const a = scheduler.run(signal => runEnterpriseSearch({ ...request(), signal }), { signal: first.signal }).catch(error => error);
    const b = scheduler.run(signal => runEnterpriseSearch({ ...request(), signal }), { signal: second.signal }).catch(error => error);
    for (let index = 0; index < 30; index++) await Promise.resolve();
    first.abort(); await a;
    expect(supplierSignal.aborted).toBe(false);
    second.abort(); for (let index = 0; index < 20; index++) await Promise.resolve();
    const pendingSlot = scheduler.snapshot().active;
    gate.resolve(result({ status: "search_unavailable", evidence: [], error_code: "aborted" }));
    expect(await b).toMatchObject({ code: "aborted" });
    expect(pendingSlot).toBe(1); expect(supplierSignal.aborted).toBe(true);
    expect(scheduler.snapshot().active).toBe(0); scheduler.dispose();
  });

  it("reopens the process budget at UTC midnight", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-07T23:59:59Z"));
    vi.stubEnv("WEB_SEARCH_DAILY_CALL_LIMIT", "1"); searchMock.mockResolvedValue(result());
    await runEnterpriseSearch(request());
    expect(await runEnterpriseSearch({ ...request(), claim: "Another claim" })).toMatchObject({ error_code: "WEB_SEARCH_DAILY_LIMIT" });
    vi.setSystemTime(new Date("2026-10-08T00:00:00Z"));
    expect(await runEnterpriseSearch({ ...request(), claim: "Another claim" })).toMatchObject({ provider_calls: 1 });
    expect(searchMock).toHaveBeenCalledTimes(2);
  });

  it("includes UTF-8 query bytes when enforcing the full 2 MiB cache cap", async () => {
    searchMock.mockResolvedValue(result({ query: "中".repeat(710_000) }));
    await runEnterpriseSearch(request());
    const repeated = await runEnterpriseSearch(request());
    expect(repeated.cache_hit).toBe(false);
    expect(searchMock).toHaveBeenCalledTimes(2);
  });

  it("prevents a consumer from mutating the evidence retained by the cache", async () => {
    searchMock.mockResolvedValue(result());
    const original = await runEnterpriseSearch(request());
    original.evidence[0]!.title = "CORRUPTED"; original.warnings.push("CORRUPTED");
    const next = await runEnterpriseSearch(request());
    expect(next.evidence[0]!.title).toBe("Acme results");
    expect(next.warnings).toEqual([]);
  });

  it("expires success after ten minutes and failure after thirty seconds", async () => {
    vi.useFakeTimers(); searchMock.mockResolvedValue(result());
    await runEnterpriseSearch(request());
    await vi.advanceTimersByTimeAsync(599_999);
    expect((await runEnterpriseSearch(request())).cache_hit).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect((await runEnterpriseSearch(request())).cache_hit).toBe(false);
    clearEnterpriseSearchCache();
    searchMock.mockResolvedValue(result({ status: "validation_failed", evidence: [] }));
    await runEnterpriseSearch(request());
    await vi.advanceTimersByTimeAsync(29_999);
    expect((await runEnterpriseSearch(request())).cache_hit).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect((await runEnterpriseSearch(request())).cache_hit).toBe(false);
  });

  it("evicts the least recently used outcome when the retained UTF-8 payload cap is reached", async () => {
    searchMock.mockResolvedValue(result({ query: "中".repeat(210_000) }));
    for (let index = 0; index < 3; index++) await runEnterpriseSearch({ ...request(), claim: `claim-${index}` });
    expect((await runEnterpriseSearch({ ...request(), claim: "claim-0" })).cache_hit).toBe(true);
    await runEnterpriseSearch({ ...request(), claim: "claim-3" });
    expect((await runEnterpriseSearch({ ...request(), claim: "claim-0" })).cache_hit).toBe(true);
    expect((await runEnterpriseSearch({ ...request(), claim: "claim-1" })).cache_hit).toBe(false);
  });

  it("caps an oversized configured budget at thirty-two real attempts", async () => {
    vi.stubEnv("WEB_SEARCH_DAILY_CALL_LIMIT", "999999"); searchMock.mockResolvedValue(result());
    for (let index = 0; index < 32; index++) await runEnterpriseSearch({ ...request(), claim: `claim-${index}` });
    expect(await runEnterpriseSearch({ ...request(), claim: "claim-32" })).toMatchObject({
      status: "search_unavailable", error_code: "WEB_SEARCH_DAILY_LIMIT", provider_calls: 0,
    });
    expect(searchMock).toHaveBeenCalledTimes(32);
  });

  it.each(["-1", "invalid", "1.5"])("fails closed on invalid daily budget %s", async budget => {
    vi.stubEnv("WEB_SEARCH_DAILY_CALL_LIMIT", budget); searchMock.mockResolvedValue(result());
    expect(await runEnterpriseSearch(request())).toMatchObject({ error_code: "WEB_SEARCH_BUDGET_CONFIG_INVALID", provider_calls: 0 });
    expect(searchMock).not.toHaveBeenCalled();
  });
});
