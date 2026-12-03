import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as claimPost } from "@/app/api/claim-review/route";
import { POST as biasPost } from "@/app/api/bias-review/route";
import { reviewClaim } from "@/review/orchestrator";
import { GPTAdapter } from "@/providers/gpt";
import { auditScheduler } from "@/security/auditScheduler";
import { resetRequestPolicyState } from "@/security/requestPolicy";

vi.mock("@/review/orchestrator", () => ({ reviewClaim: vi.fn() }));
vi.mock("@/retrieval/dbLoader", () => ({ getKbVersion: () => "test-kb" }));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(next => { resolve = next; });
  return { promise, resolve };
}
const emptyLayer = { status: "no_evidence", evidence: [], missing_evidence: [], limitations: [] };
function claimResult() {
  return { claim: "A claim", classification: "unknown", risk_level: "low", legal_layer: emptyLayer,
    enterprise_layer: emptyLayer, humanities_layer: emptyLayer, verdict: "insufficient_evidence",
    applicable_rules: [], reasoning: "No verified facts.", requires_human_review: false, provider_used: "gpt",
    model_used: "mock", review_explanation: { text: "No verified facts.", suggested_revision: null, language: "en", origin: "guard" },
    enterprise_web_evidence: { provider: "gpt", query: "", status: "not_requested", evidence: [], rejected: [], warnings: [], usage: null, model: "mock" },
    citation_roles: { supporting_chunk_ids: [], conflicting_chunk_ids: [], contextual_chunk_ids: [] },
    trace: { rounds: 1, normalized_queries: [], tool_calls: [], filtered_counts: {},
      citation_validation: { total_cited: 0, valid: 0, dropped_not_returned: 0, dropped_quote_mismatch: 0, dropped_length: 0 },
      stop_reason: "complete", provider_usage: null } } as Awaited<ReturnType<typeof reviewClaim>>;
}
const claimBody = { claim: "A claim", jurisdiction: "CN", claimDate: null, companyName: "Acme", language: "en",
  includeHumanitiesContext: false, includeEnterpriseWebEvidence: false, provider: "openai_codex_compatible" };
function claimRequest(body = claimBody, signal?: AbortSignal) {
  return new NextRequest("http://localhost/api/claim-review", { method: "POST", body: JSON.stringify(body), signal });
}
function biasRequest(signal?: AbortSignal) {
  return new NextRequest("http://localhost/api/bias-review", { method: "POST", body: JSON.stringify({
    code: "const greeting = 'Hello';", programmingLanguage: null, productContext: null, targetUsers: null,
    provider: "openai_codex_compatible",
  }), signal });
}
async function flush() { for (let index = 0; index < 40; index++) await Promise.resolve(); }

describe("audit route admission and queue deadlines", () => {
  const gates: ReturnType<typeof deferred>[] = [];
  const pending: Promise<unknown>[] = [];
  beforeEach(() => {
    resetRequestPolicyState();
    vi.stubEnv("OPENAI_API_KEY", "test-only");
    vi.stubEnv("PUBLIC_ORIGIN", "");
    vi.stubEnv("TRUST_PROXY", "false");
  });
  afterEach(async () => {
    for (const gate of gates.splice(0)) gate.resolve();
    await Promise.allSettled(pending.splice(0));
    expect(auditScheduler.snapshot()).toMatchObject({ active: 0, waiting: 0 });
    vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); resetRequestPolicyState();
  });

  it.each(["claim", "bias"] as const)("returns QUEUE_FULL for the ninth same-IP %s request", async kind => {
    const gate = deferred(); gates.push(gate);
    vi.mocked(reviewClaim).mockImplementation(async () => { await gate.promise; return claimResult(); });
    vi.spyOn(GPTAdapter.prototype, "createTurn").mockImplementation(async () => {
      await gate.promise;
      return { output: [], text: JSON.stringify({ overall_assessment: "No established issue.", findings: [], limitations: [] }),
        functionCall: null, refusal: null, truncated: false, usage: null };
    });
    const post = () => kind === "claim" ? claimPost(claimRequest()) : biasPost(biasRequest());
    for (let index = 0; index < 8; index++) pending.push(post());
    await flush();
    expect(auditScheduler.snapshot()).toMatchObject({ active: 2, waiting: 6 });
    const ninth = await post();
    expect(ninth.status).toBe(429);
    expect(ninth.headers.get("Retry-After")).not.toBeNull();
    expect(await ninth.json()).toMatchObject({ error: { code: "QUEUE_FULL", queue_depth: 6 } });
  });

  it("uses one global queue for claim and bias requests together", async () => {
    const gate = deferred(); gates.push(gate);
    vi.mocked(reviewClaim).mockImplementation(async () => { await gate.promise; return claimResult(); });
    vi.spyOn(GPTAdapter.prototype, "createTurn").mockImplementation(async () => {
      await gate.promise;
      return { output: [], text: JSON.stringify({ overall_assessment: "No established issue.", findings: [], limitations: [] }),
        functionCall: null, refusal: null, truncated: false, usage: null };
    });
    for (let index = 0; index < 8; index++) pending.push(index % 2 ? biasPost(biasRequest()) : claimPost(claimRequest()));
    await flush(); expect(auditScheduler.snapshot()).toMatchObject({ active: 2, waiting: 6 });
    const ninth = await claimPost(claimRequest());
    expect(ninth.status).toBe(429);
    expect(await ninth.json()).toMatchObject({ error: { code: "QUEUE_FULL" } });
  });

  it("preserves a safe queue error from another route bundle's error constructor", async () => {
    const foreignBundleError = Object.assign(new Error("The audit queue is full"), {
      name: "RequestPolicyError", code: "QUEUE_FULL", status: 429, queueDepth: 6, retryAfterSeconds: 2,
    });
    vi.mocked(reviewClaim).mockRejectedValue(foreignBundleError);
    const response = await claimPost(claimRequest());
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: { code: "QUEUE_FULL", queue_depth: 6 } });
  });

  it("uses the enqueue-time claim deadline after waiting", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-07T00:00:00Z"));
    const started = Date.now(); const gate = deferred(); gates.push(gate);
    pending.push(auditScheduler.run(async () => gate.promise), auditScheduler.run(async () => gate.promise));
    vi.mocked(reviewClaim).mockResolvedValue(claimResult());
    const queued = claimPost(claimRequest()); pending.push(queued);
    await flush(); expect(auditScheduler.snapshot().waiting).toBe(1);
    await vi.advanceTimersByTimeAsync(5_000); gate.resolve();
    expect((await queued).status).toBe(200);
    expect(vi.mocked(reviewClaim).mock.calls[0]![2]).toBe(started + 120_000);
  });

  it("times out a waiting claim without running its review", async () => {
    vi.useFakeTimers();
    const gate = deferred(); gates.push(gate);
    pending.push(auditScheduler.run(async () => gate.promise), auditScheduler.run(async () => gate.promise));
    const queued = claimPost(claimRequest()); pending.push(queued); await flush();
    await vi.advanceTimersByTimeAsync(120_000);
    const response = await queued;
    expect(response.status).toBe(504);
    expect(await response.json()).toMatchObject({ error: { code: "REQUEST_TIMEOUT" } });
    expect(reviewClaim).not.toHaveBeenCalled();
  });

  it("uses the enqueue-time bias deadline after waiting", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-07T00:00:00Z"));
    const started = Date.now(); const gate = deferred(); gates.push(gate);
    pending.push(auditScheduler.run(async () => gate.promise), auditScheduler.run(async () => gate.promise));
    const adapter = vi.spyOn(GPTAdapter.prototype, "createTurn").mockResolvedValue({ output: [],
      text: JSON.stringify({ overall_assessment: "No established issue.", findings: [], limitations: [] }),
      functionCall: null, refusal: null, truncated: false, usage: null });
    const queued = biasPost(biasRequest()); pending.push(queued); await flush();
    expect(auditScheduler.snapshot().waiting).toBe(1);
    await vi.advanceTimersByTimeAsync(5_000); gate.resolve();
    expect((await queued).status).toBe(200);
    expect(adapter.mock.calls[0]![0].deadlineMs).toBe(started + 120_000);
  });

  it("removes a cancelled queued claim without calling review", async () => {
    const gate = deferred(); gates.push(gate);
    pending.push(auditScheduler.run(async () => gate.promise), auditScheduler.run(async () => gate.promise));
    const caller = new AbortController(); const queued = claimPost(claimRequest(claimBody, caller.signal));
    pending.push(queued); await flush(); expect(auditScheduler.snapshot().waiting).toBe(1);
    caller.abort(); const response = await queued;
    expect(response.status).toBe(499); expect(auditScheduler.snapshot().waiting).toBe(0);
    expect(reviewClaim).not.toHaveBeenCalled();
  });

  it("retains active audit admission until cancelled work really settles", async () => {
    const gate = deferred(); gates.push(gate);
    vi.mocked(reviewClaim).mockImplementation(async (_request, _config, _deadline, signal) => {
      await gate.promise;
      if (signal?.aborted) throw Object.assign(new Error("cancelled"), { name: "AbortError" });
      return claimResult();
    });
    const caller = new AbortController(); const active = claimPost(claimRequest(claimBody, caller.signal));
    pending.push(active); await flush(); caller.abort(); await flush();
    expect(auditScheduler.snapshot().active).toBe(1);
    gate.resolve(); expect((await active).status).toBe(499);
    expect(auditScheduler.snapshot().active).toBe(0);
  });

  it.each(["claim", "bias"] as const)("rejects a successful %s result delivered after caller cancellation", async kind => {
    const gate = deferred(); gates.push(gate);
    vi.mocked(reviewClaim).mockImplementation(async () => { await gate.promise; return claimResult(); });
    vi.spyOn(GPTAdapter.prototype, "createTurn").mockImplementation(async () => {
      await gate.promise;
      return { output: [], text: JSON.stringify({ overall_assessment: "No established issue.", findings: [], limitations: [] }),
        functionCall: null, refusal: null, truncated: false, usage: null };
    });
    const caller = new AbortController();
    const operation = kind === "claim" ? claimPost(claimRequest(claimBody, caller.signal)) : biasPost(biasRequest(caller.signal));
    pending.push(operation); await flush(); caller.abort(); await flush();
    expect(auditScheduler.snapshot().active).toBe(1);
    gate.resolve(); const response = await operation; const data = await response.json();
    expect(response.status).toBe(499); expect(data).toMatchObject({ error: { code: "REQUEST_ABORTED" } });
    expect(data.layers).toBeUndefined(); expect(data.status).not.toBe("completed");
  });

  it.each([
    { kind: "claim", timeout: 120_000, timerFired: true }, { kind: "bias", timeout: 120_000, timerFired: true },
    { kind: "claim", timeout: 120_000, timerFired: false }, { kind: "bias", timeout: 120_000, timerFired: false },
  ])(
    "rejects a successful $kind result after the deadline (timer fired: $timerFired)", async ({ kind, timeout, timerFired }) => {
      vi.useFakeTimers(); const gate = deferred(); gates.push(gate);
      vi.mocked(reviewClaim).mockImplementation(async () => { await gate.promise; return claimResult(); });
      vi.spyOn(GPTAdapter.prototype, "createTurn").mockImplementation(async () => {
        await gate.promise;
        return { output: [], text: JSON.stringify({ overall_assessment: "No established issue.", findings: [], limitations: [] }),
          functionCall: null, refusal: null, truncated: false, usage: null };
      });
      const operation = kind === "claim" ? claimPost(claimRequest()) : biasPost(biasRequest());
      pending.push(operation); await flush();
      if (timerFired) await vi.advanceTimersByTimeAsync(timeout);
      else vi.setSystemTime(Date.now() + timeout);
      expect(auditScheduler.snapshot().active).toBe(1);
      gate.resolve(); const response = await operation; const data = await response.json();
      expect(response.status).toBe(504); expect(data).toMatchObject({ error: { code: "REQUEST_TIMEOUT" } });
      expect(data.layers).toBeUndefined(); expect(data.status).not.toBe("completed");
    },
  );

  it("accepts a code review completed at one hundred seconds", async () => {
    vi.useFakeTimers();
    const gate = deferred(); gates.push(gate);
    vi.spyOn(GPTAdapter.prototype, "createTurn").mockImplementation(async () => {
      await gate.promise;
      return { output: [], text: JSON.stringify({ overall_assessment: "No established issue.", findings: [], limitations: [] }),
        functionCall: null, refusal: null, truncated: false, usage: null };
    });
    const operation = biasPost(biasRequest()); pending.push(operation); await flush();
    await vi.advanceTimersByTimeAsync(100_000); gate.resolve();
    const response = await operation;
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "completed" });
  });

  it("times out a waiting code review at one hundred twenty seconds without starting a provider call", async () => {
    vi.useFakeTimers();
    const gate = deferred(); gates.push(gate);
    pending.push(auditScheduler.run(async () => gate.promise), auditScheduler.run(async () => gate.promise));
    const adapter = vi.spyOn(GPTAdapter.prototype, "createTurn");
    const queued = biasPost(biasRequest()); pending.push(queued); await flush();
    await vi.advanceTimersByTimeAsync(119_999);
    expect(auditScheduler.snapshot().waiting).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    const response = await queued;
    expect(response.status).toBe(504);
    expect(await response.json()).toMatchObject({ error: { code: "REQUEST_TIMEOUT" } });
    expect(adapter).not.toHaveBeenCalled();
  });

  it("keeps foreign origins and oversized bodies outside the full queue", async () => {
    const gate = deferred(); gates.push(gate);
    for (let index = 0; index < 8; index++) pending.push(auditScheduler.run(async () => gate.promise));
    const foreign = await claimPost(new NextRequest("http://localhost/api/claim-review", {
      method: "POST", headers: { Origin: "https://foreign.invalid" }, body: JSON.stringify(claimBody),
    }));
    const tooLarge = await claimPost(new NextRequest("http://localhost/api/claim-review", {
      method: "POST", headers: { "Content-Length": "65537" }, body: JSON.stringify(claimBody),
    }));
    expect(foreign.status).toBe(403); expect(tooLarge.status).toBe(413);
    expect(reviewClaim).not.toHaveBeenCalled();
  });

  it.each([{ claim: "   " }, { companyName: "x".repeat(201) }])("rejects bounded claim metadata before scheduling: %j", async override => {
    const response = await claimPost(claimRequest({ ...claimBody, ...override }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    expect(reviewClaim).not.toHaveBeenCalled();
  });
});
