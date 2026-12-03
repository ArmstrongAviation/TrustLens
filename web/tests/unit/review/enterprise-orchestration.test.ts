import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reviewClaim } from "@/review/orchestrator";
import { runEnterpriseSearch } from "@/review/enterpriseSearch";
import { callProvider } from "@/providers/adapter";
import { requestResponses } from "@/providers/responses";
import { getGPTConfig } from "@/providers/config";
import { retrieve } from "@/retrieval/orchestrator";
import { AuditScheduler } from "@/security/auditScheduler";
import type { EvidenceItem } from "@/contracts/evidence";

vi.mock("@/review/enterpriseSearch", async original => ({ ...await original<object>(), runEnterpriseSearch: vi.fn() }));
vi.mock("@/providers/adapter", async original => ({ ...await original<object>(), callProvider: vi.fn() }));
vi.mock("@/providers/responses", () => ({ requestResponses: vi.fn() }));
vi.mock("@/retrieval/orchestrator", () => ({ retrieve: vi.fn() }));
vi.mock("@/retrieval/dbLoader", () => ({ getRetrievalDbs: () => ({ legal: { db: { prepare: () => ({ get: () => null }) } } }) }));
const outcome = () => ({ provider: "gpt", query: "Acme: claim", status: "search_unavailable", evidence: [], rejected: [], warnings: [],
  usage: null, model: "mock", cache_hit: false, deduplicated: false, provider_calls: 1, source_call_usage: null } as Awaited<ReturnType<typeof runEnterpriseSearch>>);
const final = () => ({ id: "mock", model: "mock", response_output: [], choices: [{ message: {
  role: "assistant", content: JSON.stringify({ status: "insufficient_evidence", risk_level: "low", requires_enterprise_facts: false, citations: [] }),
}, finish_reason: "stop" }] } as Awaited<ReturnType<typeof callProvider>>);
const claim = { claim: "A claim", company_name: "Acme", provider: "gpt", include_enterprise_web_evidence: true } as const;
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(next => { resolve = next; }); return { promise, resolve }; }
async function flush() { for (let index = 0; index < 30; index++) await Promise.resolve(); }

describe("enterprise stage and parallel branch settlement", () => {
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", "test-only"); vi.stubEnv("OPENAI_WEB_SEARCH_ENABLED", "true");
    vi.mocked(runEnterpriseSearch).mockResolvedValue(outcome());
    vi.mocked(retrieve).mockResolvedValue({ evidence: [], trace: {} } as never);
    vi.mocked(callProvider).mockResolvedValue(final());
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it("ends the search at ninety seconds and leaves thirty seconds for legal review", async () => {
    vi.useFakeTimers(); const started = Date.now();
    vi.mocked(runEnterpriseSearch).mockImplementation(async request => {
      await new Promise(resolve => setTimeout(resolve, request.deadlineMs! - Date.now()));
      return { ...outcome(), error_code: "timeout" };
    });
    const pending = reviewClaim(claim, getGPTConfig(), started + 120_000).catch(error => error);
    await vi.advanceTimersByTimeAsync(90_000);
    const searchDeadline = vi.mocked(runEnterpriseSearch).mock.calls[0]![0].deadlineMs;
    await vi.advanceTimersByTimeAsync(30_000);
    const completed = await pending;
    expect(searchDeadline).toBe(started + 90_000);
    expect(completed).toMatchObject({ verdict: "insufficient_evidence", enterprise_web_evidence: { error_code: "timeout" } });
    expect(callProvider).toHaveBeenCalledTimes(1);
  });

  it("skips search when less than the legal reservation remains", async () => {
    const completed = await reviewClaim(claim, getGPTConfig(), Date.now() + 25_000);
    expect(runEnterpriseSearch).not.toHaveBeenCalled();
    expect(completed.enterprise_web_evidence).toMatchObject({ status: "search_unavailable", error_code: "WEB_SEARCH_TIME_BUDGET" });
    expect(callProvider).toHaveBeenCalledTimes(1);
  });

  it("rechecks cancellation immediately after enterprise search before local retrieval", async () => {
    const caller = new AbortController();
    vi.mocked(runEnterpriseSearch).mockImplementation(async () => { caller.abort(); return outcome(); });
    await expect(reviewClaim(claim, getGPTConfig(), Date.now() + 90_000, caller.signal)).rejects.toMatchObject({ code: "aborted" });
    expect(retrieve).not.toHaveBeenCalled(); expect(callProvider).not.toHaveBeenCalled();
  });

  it("retains the audit slot until pending humanities work settles after a legal error", async () => {
    const humanities = { chunk_id: "h:1", document_id: "h", source_id: "h", layer: "humanities", text: "Trust matters.",
      integrity: "verified", curated: false, retrieval_role: "retrieval", manifestation: "canonical" } as EvidenceItem;
    vi.mocked(retrieve).mockImplementation(async request => ({ evidence: request.layer === "humanities" ? [humanities] : [], trace: {} }) as never);
    const gate = deferred<Awaited<ReturnType<typeof requestResponses>>>();
    vi.mocked(requestResponses).mockImplementation(async () => gate.promise);
    vi.mocked(callProvider).mockRejectedValue(new Error("mock legal failure"));
    const scheduler = new AuditScheduler({ maxActive: 1, maxWaiting: 1 });
    const first = scheduler.run(signal => reviewClaim({ ...claim, include_humanities_context: true }, getGPTConfig(), Date.now() + 90_000, signal));
    const caught = first.catch(error => error);
    let nextStarted = false; const next = scheduler.run(async () => { nextStarted = true; });
    await flush(); const beforeSettlement = { nextStarted, ...scheduler.snapshot() };
    gate.resolve({ id: "humanities", model: "mock", output: [], text: '{"selections":[]}', functionCall: null, truncated: false, refusal: null, usage: null });
    await caught; await next; scheduler.dispose();
    expect(beforeSettlement).toMatchObject({ nextStarted: false, active: 1, waiting: 1 });
  });

  it("rejects settled branch results when the overall review deadline has expired", async () => {
    vi.useFakeTimers(); const started = Date.now();
    const humanities = { chunk_id: "h:1", document_id: "h", source_id: "h", layer: "humanities", text: "Trust matters.",
      integrity: "verified", curated: false, retrieval_role: "retrieval", manifestation: "canonical" } as EvidenceItem;
    vi.mocked(retrieve).mockImplementation(async request => ({ evidence: request.layer === "humanities" ? [humanities] : [], trace: {} }) as never);
    const gate = deferred<Awaited<ReturnType<typeof requestResponses>>>();
    vi.mocked(requestResponses).mockImplementation(async () => gate.promise);
    const operation = reviewClaim({ ...claim, include_humanities_context: true }, getGPTConfig(), started + 120_000).catch(error => error);
    await flush(); await vi.advanceTimersByTimeAsync(120_000);
    gate.resolve({ id: "humanities", model: "mock", output: [], text: '{"selections":[]}', functionCall: null, truncated: false, refusal: null, usage: null });
    expect(await operation).toMatchObject({ code: "timeout" });
    expect(callProvider).toHaveBeenCalledTimes(1);
  });
});
