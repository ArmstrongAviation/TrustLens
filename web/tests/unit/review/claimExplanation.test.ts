import { describe, expect, it } from "vitest";
import { buildClaimExplanation } from "@/review/claimExplanation";
import type { EvidenceItem } from "@/contracts/evidence";
import type { ModelClaimOutput } from "@/contracts/modelOutput";

const evidence = {
  chunk_id: "law:art-9", document_id: "law__html", source_id: "law", text: "Advertisements must not contain false information.",
  locator: "Article 9", layer: "legal", integrity: "verified", binding_class: "binding_law",
  curated: false, retrieval_role: "retrieval", manifestation: "canonical",
} as EvidenceItem;
const model = {
  status: "partially_supported", requires_enterprise_facts: false,
  citations: [{ chunk_id: evidence.chunk_id, quote: "must not contain false information", role: "conflicting" }],
  explanation: { assessment: "The wording raises a risk of misleading readers.",
    legal_basis: [{ chunk_id: evidence.chunk_id, explanation: "The unqualified promise needs substantiation." }],
    correction: "Remove the promise and describe only documented conditions.", suggested_revision: "See the documented conditions before use." },
} as ModelClaimOutput;
const context = {
  model, verdict: model.status, language: "en" as const, needsEnterpriseFacts: false,
  evidence: [evidence],
  resolveCitation: () => ({ title: "Advertising Law", locator: "Article 9", source_id: "law",
    document_id: evidence.document_id, text: evidence.text, integrity: "verified" as const,
    retrieval_role: "retrieval" as const, manifestation: "canonical" as const, curated: false }),
};

describe("legal review explanation", () => {
  it("does not let a valid duplicate hide an invalid citation to the same chunk", () => {
    const result = buildClaimExplanation({ ...context, model: { ...model, citations: [
      { ...model.citations[0]!, quote: "fabricated quotation" }, model.citations[0]!,
    ] } });
    expect(result.origin).toBe("guard");
    expect(result.sections?.evidence).toEqual([]);
    expect(result.suggested_revision).toBeNull();
  });
  it("numbers validated references in model order and discards the whole narrative if a middle reference fails", () => {
    const items = ["one", "two", "three"].map(id => ({ ...evidence, chunk_id: id }));
    const value = { ...model, citations: items.map(e => ({ ...model.citations[0]!, chunk_id: e.chunk_id })),
      explanation: { ...model.explanation!, legal_basis: items.map(e => ({ chunk_id: e.chunk_id, explanation: "Relevant wording." })) } };
    const valid = buildClaimExplanation({ ...context, model: value, evidence: items });
    expect(valid.sections?.evidence.map(e => [e.number, e.kind === "legal" && e.chunk_id])).toEqual([[1, "one"], [2, "two"], [3, "three"]]);
    const invalid = buildClaimExplanation({ ...context, model: value, evidence: [items[0]!, items[2]!] });
    expect(invalid.origin).toBe("guard");
    expect(invalid.sections?.evidence).toEqual([]);
    expect(JSON.stringify(invalid)).not.toContain(value.explanation.assessment);
    expect(invalid.suggested_revision).toBeNull();
  });
  it("accepts up to twelve selected legal bases matching the tool candidate bound", () => {
    const items = Array.from({ length: 12 }, (_, index) => ({ ...evidence, chunk_id: `law:art-${index + 1}` }));
    const selected = { ...model,
      citations: items.map(item => ({ ...model.citations[0]!, chunk_id: item.chunk_id })),
      explanation: { ...model.explanation!, legal_basis: items.map(item => ({
        chunk_id: item.chunk_id, explanation: "The provision bears on the wording.",
      })) },
    };
    const result = buildClaimExplanation({ ...context, model: selected, evidence: items });
    expect(result.origin).toBe("model");
    expect(result.sections?.evidence).toHaveLength(12);
  });
  it("assembles model prose with law names and locators hydrated by the server", () => {
    const result = buildClaimExplanation(context);
    expect(result.origin).toBe("model");
    expect(result.sections).toMatchObject({
      conclusion: model.explanation!.assessment,
      evidence: [{ number: 1, kind: "legal", chunk_id: "law:art-9", title: "Advertising Law — Article 9", quote: evidence.text }],
      correction: model.explanation!.correction,
    });
    expect(result.text).toContain("Advertising Law — Article 9");
    expect(result.text).toContain(model.explanation!.assessment);
    expect(result.text).toContain(model.explanation!.correction);
    expect(result.suggested_revision).toBe(model.explanation!.suggested_revision);
  });
  it.each(["unseen-id", "humanities:art-9"])("does not expose an unverified basis %s", (chunk_id) => {
    const result = buildClaimExplanation({ ...context, model: { ...model, explanation: { ...model.explanation!, legal_basis: [{ chunk_id, explanation: "fabricated" }] } } });
    expect(result.origin).toBe("guard");
    expect(result.text).not.toContain("fabricated");
    expect(result.suggested_revision).toBeNull();
  });
  it.each(["", "fake quote not in source"])("requires a nonempty exact quotation: %s", (quote) => {
    const result = buildClaimExplanation({ ...context, model: { ...model, citations: [{ ...model.citations[0]!, quote }] } });
    expect(result.origin).toBe("guard");
  });
  it("suppresses contradictory model prose after the deterministic verdict changes", () => {
    const result = buildClaimExplanation({ ...context, verdict: "insufficient_evidence", needsEnterpriseFacts: true, language: "zh" });
    expect(result.origin).toBe("guard");
    expect(result.text).toContain("企业事实");
    expect(result.sections?.evidence).toEqual([]);
    expect(result.text).not.toContain(model.explanation!.assessment);
    expect(result.suggested_revision).toBeNull();
  });
  it("cannot conclude compliance without legal evidence", () => {
    const result = buildClaimExplanation({ ...context, evidence: [], language: "zh", verdict: "insufficient_evidence" });
    expect(result.text).toContain("证据不足");
    expect(result.text).not.toContain("Advertising Law");
  });
  it.each([
    { title: "", locator: "Article 9", source_id: "law", text: evidence.text },
    { title: "Other law", locator: "Article 9", source_id: "other", text: evidence.text },
    { title: "Advertising Law", locator: "Article 9", source_id: "law", text: "Changed text" },
    null,
  ])("refuses missing or mismatched database metadata", (row) => {
    expect(buildClaimExplanation({ ...context, resolveCitation: () => row }).origin).toBe("guard");
  });
  it("never treats humanities as legal basis or unverified guidance as proof of violation", () => {
    for (const change of [{ layer: "humanities" }, { integrity: "mismatch" }, { binding_class: "official_guidance" }]) {
      expect(buildClaimExplanation({ ...context, evidence: [{ ...evidence, ...change } as EvidenceItem] }).origin).toBe("guard");
    }
  });
  it.each([
    { retrieval_role: "provenance", manifestation: "canonical", curated: false },
    { retrieval_role: "curated_support", manifestation: "curated_excerpt", curated: true },
  ])("does not build legal prose from a non-authoritative carrier", carrier => {
    const result = buildClaimExplanation({ ...context, evidence: [{ ...evidence, ...carrier } as EvidenceItem] });
    expect(result.origin).toBe("guard");
    expect(result.sections?.evidence).toEqual([]);
  });
  it("keeps legacy or malformed model explanations safe", () => {
    for (const explanation of [undefined, { assessment: 7 }, { ...model.explanation!, legal_basis: [] }]) {
      expect(buildClaimExplanation({ ...context, model: { ...model, explanation } as ModelClaimOutput }).origin).toBe("guard");
    }
  });
  it.each(["assessment", "correction", "suggested_revision"] as const)("withholds invented law references in %s", (field) => {
    const result = buildClaimExplanation({ ...context, model: { ...model,
      explanation: { ...model.explanation!, [field]: "根据《刑法》第5000条，这已违法。" } } });
    expect(result.origin).toBe("guard");
    expect(JSON.stringify(result)).not.toContain("5000");
  });
  it.each(["Article 5000 applies.", "section 5000 applies.", "Article 5000 of the Imaginary Act applies."])("withholds invented provision: %s", (text) => {
    const result = buildClaimExplanation({ ...context, model: { ...model, explanation: { ...model.explanation!,
      legal_basis: [{ chunk_id: evidence.chunk_id, explanation: text }] } } });
    expect(result.origin).toBe("guard");
  });
});
