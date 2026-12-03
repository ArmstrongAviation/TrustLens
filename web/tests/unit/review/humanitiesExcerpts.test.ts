import { beforeEach, describe, expect, it, vi } from "vitest";
import { extractHumanities, prepareSentences } from "@/review/humanitiesExcerpts";
import { requestResponses } from "@/providers/responses";
import { ProviderError } from "@/providers/transport";
import type { EvidenceItem } from "@/contracts/evidence";
import type { ProviderConfig } from "@/providers/config";

vi.mock("@/providers/responses", () => ({ requestResponses: vi.fn() }));
const candidate = (text = "守信才能取得信任。\n承诺需要兑现。Other context.", id = "h1") => ({
  chunk_id: id, source_id: "humanities_trust", layer: "humanities", integrity: "verified", text,
  locator: "Chapter 1", title: "Trust", binding_class: null,
} as EvidenceItem);
const config = { name: "grok", modelName: "grok-4.7" } as ProviderConfig;
const turn = (value: unknown) => ({ id: "r", model: "actual-model", output: [], text: JSON.stringify(value),
  functionCall: null, truncated: false, refusal: null, usage: null });
const run = (evidence = [candidate()], enabled = true, deadlineMs = Date.now() + 120_000) =>
  extractHumanities({ query: "守信", evidence, enabled, config, deadlineMs });
beforeEach(() => vi.mocked(requestResponses).mockResolvedValue(turn({ selections: [["0:0", "0:1"]] })));

describe("query-focused humanities selection", () => {
  it("restores consecutive selected sentences verbatim, including original whitespace", async () => {
    const result = await run();
    expect(result).toMatchObject({ status: "selected", model_used: "actual-model", excerpts: [
      { chunk_id: "h1", start: 0, end: 17, text: "守信才能取得信任。\n承诺需要兑现。" },
    ] });
    expect(candidate().text).toContain("Other context.");
  });
  it("passes only bounded humanities sentences and the query in a no-tool request", async () => {
    await run([candidate(), { ...candidate("LEGAL PRIVATE", "law"), layer: "legal" }]);
    const input = vi.mocked(requestResponses).mock.calls[0]![1];
    expect(input.toolChoice).toBe("none"); expect(input.tools).toBeUndefined();
    expect(input.includeReasoning).toBe(false);
    expect(JSON.stringify(input)).not.toContain("LEGAL PRIVATE");
    expect(JSON.stringify(input)).not.toContain("apiKey");
    expect(input.deadlineMs).toBeLessThanOrEqual(Date.now() + 120_000);
  });
  it("makes no call when disabled or without eligible candidates", async () => {
    expect((await run(undefined, false)).status).toBe("not_requested");
    expect((await run([])).status).toBe("no_candidates");
    expect((await run([{ ...candidate(), integrity: "mismatch" }])).status).toBe("no_candidates");
    expect(requestResponses).not.toHaveBeenCalled();
  });
  it("separates no selection from an operational failure", async () => {
    vi.mocked(requestResponses).mockResolvedValueOnce(turn({ selections: [] }));
    expect((await run()).status).toBe("no_selection");
    vi.mocked(requestResponses).mockRejectedValueOnce(new ProviderError("grok", "PROVIDER_TIMEOUT", "private details"));
    const result = await run();
    expect(result).toMatchObject({ status: "failed", reason: "timeout", excerpts: [] });
    expect(JSON.stringify(result)).not.toContain("private details");
  });
  it.each([
    [["unknown"]], [["0:0", "0:0"]], [["0:0", "0:2"]], [["0:1", "0:0"]],
    [["0:0", "1:0"]], [["0:0"], ["0:0"]], [["0:0", "0:1", "0:2"]],
  ])("rejects fabricated, duplicate, reversed, cross-candidate or nonconsecutive IDs: %j", async selections => {
    vi.mocked(requestResponses).mockResolvedValueOnce(turn({ selections }));
    expect(await run([candidate(), candidate("Another sentence.", "h2")])).toMatchObject({ status: "failed", reason: "invalid_selection", excerpts: [] });
  });
  it("rejects paraphrases, malformed envelopes, refusals and truncation", async () => {
    for (const response of [turn({ selections: [["0:0"]], paraphrase: "new text" }),
      { ...turn({}), text: "not json" }, { ...turn({}), refusal: "refused" }, { ...turn({}), truncated: true },
      { ...turn({}), functionCall: { call_id: "x", name: "tool", arguments: "{}" } }]) {
      vi.mocked(requestResponses).mockResolvedValueOnce(response);
      expect((await run()).status).toBe("failed");
    }
  });
  it("does not cut oversized sentences and enforces group and total output limits", async () => {
    expect(prepareSentences([candidate("x".repeat(12001) + ".")])).toEqual([]);
    vi.mocked(requestResponses).mockResolvedValueOnce(turn({ selections: [["0:0"]] }));
    expect((await run([candidate("x".repeat(601) + ".")])).status).toBe("failed");
    vi.mocked(requestResponses).mockResolvedValueOnce(turn({ selections: [["0:0"], ["1:0"], ["2:0"]] }));
    expect((await run([candidate("a".repeat(510) + "."), candidate("b".repeat(510) + ".", "h2"), candidate("c".repeat(510) + ".", "h3")])).status).toBe("failed");
  });
  it("bounds input by five candidates and 12000 characters without breaking sentences", () => {
    const sentences = prepareSentences(Array.from({ length: 6 }, (_, i) => candidate("A sentence. ".repeat(250), `h${i}`)));
    expect(sentences.reduce((n, s) => n + s.text.length, 0)).toBeLessThanOrEqual(12000);
    expect(sentences.some(s => s.chunk_id === "h5")).toBe(false);
    expect(sentences.every(s => s.text.trim().endsWith("."))).toBe(true);
  });
  it("uses the remaining request deadline and skips calls after expiry", async () => {
    const deadline = Date.now() + 2000;
    await run(undefined, true, deadline);
    expect(vi.mocked(requestResponses).mock.calls[0]![1].deadlineMs).toBe(deadline);
    vi.mocked(requestResponses).mockClear();
    expect(await run(undefined, true, Date.now() - 1)).toMatchObject({ status: "failed", reason: "timeout" });
    expect(requestResponses).not.toHaveBeenCalled();
  });
});
