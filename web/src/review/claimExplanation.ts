import "server-only";
import { z } from "zod";
import type { ReviewExplanation, ExplanationEvidence } from "@/contracts/api";
import type { ModelClaimOutput } from "@/contracts/modelOutput";
import type { EvidenceItem } from "@/contracts/evidence";
import type { ClaimStatus } from "@/contracts/roles";
import { isLegalCitationEligible } from "./verdictGuard";

const Paragraph = z.string().trim().min(1).max(2400);
export const ClaimExplanationSchema = z.object({
  assessment: Paragraph,
  legal_basis: z.array(z.object({
    chunk_id: z.string().min(1).max(512), explanation: Paragraph,
  }).strict()).min(1).max(12),
  correction: Paragraph,
  suggested_revision: z.string().trim().min(1).max(4000).nullable(),
}).strict();

export interface LegalCitationRecord {
  title: string;
  locator: string;
  source_id: string;
  document_id: string;
  text: string;
  integrity: EvidenceItem["integrity"];
  retrieval_role: EvidenceItem["retrieval_role"];
  manifestation: EvidenceItem["manifestation"];
  curated: boolean;
}

interface ExplanationContext {
  model: ModelClaimOutput;
  verdict: ClaimStatus;
  language: "en" | "zh";
  needsEnterpriseFacts: boolean;
  evidence: EvidenceItem[];
  resolveCitation: (chunkId: string) => LegalCitationRecord | null;
}

const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

// Law names and provision locators are inserted by the server, never supplied in prose.
// This catches explicit citation forms, not arbitrary semantic mistakes in an explanation.
function containsUnhydratedReference(text: string): boolean {
  return /《|》|第[零〇一二三四五六七八九十百千万两\d]+(?:条|章|款)|\b(?:article|section|regulation|directive)\s+[\dIVX]|§|\bU\.?S\.?C\.?\b|\b(?:GDPR|CCPA|HIPAA)\b/i.test(text)
    || /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,6}\s+(?:Act|Law|Code|Regulations|Convention|Directive|Charter)\b/.test(text);
}

/** Build prose only after the verdict and every referenced quotation are checked. */
export function buildClaimExplanation(context: ExplanationContext): ReviewExplanation {
  const { model, verdict, language, needsEnterpriseFacts, evidence } = context;
  const zh = language === "zh";
  const fallback: ReviewExplanation = {
    origin: "guard", language, suggested_revision: null,
    text: zh
      ? "目前证据不足，或模型解释未通过引用与结论校验，无法确认该声明合规，也不能认定违反了具体法律条款。" +
        (needsEnterpriseFacts ? "产品效果、认证或其他企业事实尚未核实。" : "") +
        "建议先删除无法证实的承诺，补充适用条件及可核查的依据，再核对最新官方法律文本并请法律专业人士复核。"
      : "The evidence is insufficient, or the explanation did not pass citation and verdict checks. Compliance cannot be confirmed and no specific legal violation can be established. " +
        (needsEnterpriseFacts ? "Product performance, qualifications or other enterprise facts remain unverified. " : "") +
        "Remove unsubstantiated promises, specify applicable conditions and obtain verifiable supporting records, then check current official law with qualified counsel.",
  };
  const parsed = ClaimExplanationSchema.safeParse(model.explanation);
  fallback.sections = {
    conclusion: zh ? "目前证据不足，或模型解释未通过引用与结论校验，无法确认该声明合规，也不能认定违反了具体法律条款。" : "The evidence is insufficient, or the explanation did not pass citation and verdict checks. Compliance cannot be confirmed and no specific legal violation can be established.",
    evidence: [],
    correction: zh ? "删除无法证实的承诺，补充适用条件及可核查依据，并请法律专业人士复核。" : "Remove unsubstantiated promises, specify applicable conditions, obtain verifiable records and consult qualified counsel.",
    caveat: zh ? "企业事实尚未核实；本结果不构成法律意见。" : "Enterprise facts remain unverified; this is not legal advice.",
  };
  if (!parsed.success || model.status !== verdict) return fallback;
  const prose = [parsed.data.assessment, parsed.data.correction, parsed.data.suggested_revision ?? "",
    ...parsed.data.legal_basis.map(b => b.explanation)];
  if (prose.some(containsUnhydratedReference)) return fallback;
  // The model may acknowledge unavailable facts; it may never clear them itself.
  if ((needsEnterpriseFacts || model.requires_enterprise_facts) && verdict !== "insufficient_evidence") return fallback;
  const citations = new Map(model.citations.map(c => [c.chunk_id, c]));
  // Do not let Map deduplication hide an invalid quote behind a later valid one.
  if (citations.size !== model.citations.length) return fallback;
  const returned = new Map(evidence.map(e => [e.chunk_id, e]));
  const basis: string[] = [];
  const structuredEvidence: ExplanationEvidence[] = [];
  const seen = new Set<string>();
  for (const reference of parsed.data.legal_basis) {
    const item = returned.get(reference.chunk_id);
    const citation = citations.get(reference.chunk_id);
    const quote = citation?.quote.trim() ?? "";
    if (!item || !isLegalCitationEligible(item) ||
      !["binding_law", "regulation", "directive"].includes(item.binding_class ?? "") ||
      !quote || !item.text.includes(quote)) return fallback;
    const row = context.resolveCitation(item.chunk_id);
    if (!row?.title?.trim() || !row.locator?.trim() || row.source_id !== item.source_id ||
      row.document_id !== item.document_id || row.locator !== item.locator ||
      normalize(row.text) !== normalize(item.text) || row.integrity !== item.integrity ||
      (row.retrieval_role ?? null) !== (item.retrieval_role ?? null) ||
      (row.manifestation ?? null) !== (item.manifestation ?? null) ||
      row.curated !== item.curated) return fallback;
    if (seen.has(item.chunk_id)) return fallback;
    seen.add(item.chunk_id);
    structuredEvidence.push({ number: structuredEvidence.length + 1, kind: "legal", chunk_id: item.chunk_id,
      title: `${row.title} — ${row.locator}`, explanation: reference.explanation, quote: row.text });
    basis.push(`${row.title} — ${row.locator}${zh ? "：" : ": "}${reference.explanation}`);
  }
  // A discarded citation must not remain indirectly asserted by the assessment.
  if (model.citations.some(c => !seen.has(c.chunk_id))) return fallback;
  const boundary = zh
    ? "以上仅基于本次检索的法律快照，不构成整体合规保证或法律意见。"
    : "This assessment uses only the retrieved legal snapshots; it is not a guarantee of overall compliance or legal advice.";
  const facts = needsEnterpriseFacts || model.requires_enterprise_facts
    ? (zh ? "企业事实尚未核实，无法确认整体合规。" : "Enterprise facts remain unverified, so overall compliance cannot be confirmed.")
    : "";
  return {
    origin: "model", language,
    text: [facts, parsed.data.assessment, ...basis, parsed.data.correction, boundary].filter(Boolean).join(" "),
    suggested_revision: parsed.data.suggested_revision,
    sections: { conclusion: [facts, parsed.data.assessment].filter(Boolean).join(" "), evidence: structuredEvidence,
      correction: parsed.data.correction, caveat: boundary },
  };
}
