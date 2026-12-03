import { afterAll, describe, expect, it } from "vitest";
import { closeDbs } from "@/retrieval/dbLoader";
import { retrieve } from "@/retrieval/orchestrator";

afterAll(() => closeDbs());

describe("B3 legal candidate relevance", () => {
  it("surfaces the complete advertising superlative rule for the reported wording", async () => {
    const result = await retrieve({
      query: "本产品是最好的产品",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 10,
    });

    expect(result.evidence.slice(0, 5).some((item) =>
      item.source_id === "cn_advertising_law_2021" && item.provision_key === "art-9" &&
      item.chunk_id.includes("__html::art-9") && item.text.includes("损害国家的尊严")
    )).toBe(true);
    expect(result.trace.query_expansion.applied).toBe(true);
  });

  it("puts the complete applicable rule first with a one-item budget", async () => {
    const result = await retrieve({
      query: "本产品是最好的产品",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 1,
    });

    expect(result.evidence.map((item) => item.chunk_id)).toEqual([
      "cn_advertising_law_2021__html::art-9",
    ]);
    expect(result.trace.query_expansion.unique_candidates).toBeLessThanOrEqual(60);
  });

  it("surfaces the advertising superlative rule for a promotional promise", async () => {
    const result = await retrieve({
      query: "本产品国家级最高级最佳，保证满意，不满意全额退款",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 10,
    });

    expect(result.evidence.slice(0, 5).some((item) =>
      item.source_id === "cn_advertising_law_2021" && item.provision_key === "art-9" &&
      item.text.includes("损害国家的尊严")
    )).toBe(true);
    expect(result.evidence.slice(0, 5)
      .filter((item) => item.source_id === "cn_civil_code_2020" &&
        ["art-420", "art-681", "art-690"].includes(item.provision_key ?? ""))
      .map((item) => item.provision_key)).toEqual([]);
    expect(result.trace.query_expansion.applied).toBe(true);
    expect(result.trace.query_expansion.query_count).toBeLessThanOrEqual(3);
    expect(result.trace.query_expansion.unique_candidates).toBeLessThanOrEqual(60);
    expect(result.trace.rerank.curated_boosted).toBe(0);
    expect(new Set(result.evidence.map((item) => item.chunk_id)).size).toBe(result.evidence.length);
  });

  it("uses the original claim as promotional context for a narrower tool query", async () => {
    const result = await retrieve({
      query: "保证满意 全额退款",
      claim_context: "本产品是国家级、最高级、最佳，保证满意，不满意全额退款",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 10,
    });

    expect(result.evidence.some((item) =>
      item.source_id === "cn_advertising_law_2021" && item.provision_key === "art-9"
    )).toBe(true);
  });

  it("keeps a real creditor-guarantor contract and maximum mortgage retrievable", async () => {
    const guarantee = await retrieve({
      query: "债权人与保证人订立最高额保证合同，为连续发生的债权提供保证",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 10,
    });
    const mortgage = await retrieve({
      query: "债务人以不动产设立最高额抵押，担保连续发生的债权并优先受偿",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 10,
    });

    expect(guarantee.evidence.some((item) => item.source_id === "cn_civil_code_2020" && item.provision_key === "art-690")).toBe(true);
    expect(mortgage.evidence.some((item) => item.source_id === "cn_civil_code_2020" && item.provision_key === "art-420")).toBe(true);
    expect(guarantee.trace.query_expansion.applied).toBe(false);
    expect(mortgage.trace.query_expansion.applied).toBe(false);
  });

  it("does not turn first-priority mortgage debt into a promotional claim", async () => {
    const result = await retrieve({
      query: "第一顺位抵押权的销售、清偿和债务履行",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 10,
    });

    expect(result.trace.query_expansion.applied).toBe(false);
    expect(result.evidence.some((item) => item.source_id === "cn_civil_code_2020")).toBe(true);
  });

  it("still recognizes explicit product promotion that mentions financing", async () => {
    const result = await retrieve({
      query: "本产品是最好的产品，帮助客户办理抵押和债务清偿",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 10,
    });

    expect(result.trace.query_expansion.applied).toBe(true);
  });

  it("honors a focused mortgage tool query despite promotional claim context", async () => {
    const result = await retrieve({
      query: "最高额抵押 连续发生债权 优先受偿",
      claim_context: "本产品是国家级、最高级、最佳，保证满意，不满意全额退款",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 10,
    });

    expect(result.trace.query_expansion.applied).toBe(false);
    expect(result.evidence.some((item) =>
      item.source_id === "cn_civil_code_2020" && item.provision_key === "art-420"
    )).toBe(true);
  });

  it("does not expand an unrelated tool query from promotional claim context", async () => {
    const result = await retrieve({
      query: "zzXXzz__nonexistent__zzXXzz",
      claim_context: "本产品是国家级、最高级、最佳",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 10,
    });

    expect(result.trace.query_expansion.applied).toBe(false);
    expect(result.evidence).toHaveLength(0);
  });

  it.each([-1, 0, Infinity, NaN, 1.5, 101])("rejects an invalid result limit %s", async (limit) => {
    await expect(retrieve({ query: "民法", layer: "legal", limit })).rejects.toThrow(/limit/i);
  });

  it("keeps hard jurisdiction scope for expanded searches", async () => {
    const result = await retrieve({
      query: "deceptive advertising claim",
      claim_context: "本产品国家级最高级最佳，保证满意，不满意全额退款",
      layer: "legal",
      scope_filter: { jurisdictions: ["US"] },
      limit: 10,
    });

    expect(result.evidence.length).toBeGreaterThan(0);
    expect(result.evidence.every((item) => item.jurisdiction === "US")).toBe(true);
    expect(result.trace.query_expansion.applied).toBe(true);
  });

  it("does not expand or invent evidence for an unmatched claim", async () => {
    const result = await retrieve({
      query: "zzXXzz__nonexistent__zzXXzz",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 10,
    });

    expect(result.evidence).toHaveLength(0);
    expect(result.trace.query_expansion.applied).toBe(false);
  });
});
