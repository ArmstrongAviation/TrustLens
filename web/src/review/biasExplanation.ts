import { z } from "zod";
import type { ReviewExplanation, ExplanationEvidence } from "@/contracts/api";

const paragraph = z.string().trim().min(1).max(4000);
const findingSchema = z.object({
  type: z.string().min(1).max(100),
  description: paragraph,
  line_start: z.number().int().positive().nullable(),
  line_end: z.number().int().positive().nullable(),
  snippet: z.string().max(40000),
  recommendation: paragraph,
}).strict();

const explanationSchema = z.object({
  assessment: paragraph,
  finding_indices: z.array(z.number().int().nonnegative()).max(50),
  correction: paragraph,
  suggested_revision: z.string().trim().min(1).max(12000).nullable(),
}).strict();

/** Validate the envelope first; an optional invalid explanation is discarded safely. */
export const biasModelOutputSchema = z.object({
  overall_assessment: paragraph,
  findings: z.array(findingSchema).max(50),
  limitations: z.array(z.string().max(2000)).max(30),
  explanation: explanationSchema.optional().catch(undefined),
}).strict();

type BiasOutput = z.infer<typeof biasModelOutputSchema>;
type Finding = BiasOutput["findings"][number];

// Conservative screen for unsupported legal declarations and invented execution results.
// This is not a semantic verification of model prose; snippet/reference validation below
// is the grounding boundary and the fixed caveat states its limits explicitly.
function hasUnsupportedClaim(text: string): boolean {
  return /\b(?:article|section)\s+\d|§\s*\d|第[一二三四五六七八九十百千万\d]+条|\b(?:GDPR|U\.S\.C\.|legally compliant|illegal|unlawful)\b|\bviolat(?:es?|ion|ing)\b.{0,60}\b(?:law|act|regulation)\b|(?:违法|违反.{0,20}(?:法|条例)|完全合规|已通过.{0,12}测试|测试(?:全部)?通过)|\b(?:all tests pass(?:ed)?|tests (?:have )?passed|(?:I|we) (?:have )?(?:tested|executed))\b/i.test(text);
}

/** Limitations are also model-authored prose and cannot bypass the explanation screen. */
export function filterBiasLimitations(limitations: string[]): string[] {
  return limitations.filter((limitation) => !hasUnsupportedClaim(limitation));
}

const allowedTypes = new Set([
  "cultural_bias", "accessibility_risk", "demographic_stereotyping",
  "language_assumption", "software_defect",
]);

function isVerifiedFinding(finding: Finding, code: string): boolean {
  return allowedTypes.has(finding.type)
    && finding.snippet.trim().length >= 3
    && code.includes(finding.snippet)
    && !hasUnsupportedClaim(`${finding.description} ${finding.recommendation}`);
}

function hydrateFindingLocation(finding: Finding, code: string): Finding {
  const offset = code.indexOf(finding.snippet);
  const lineAt = (position: number) => code.slice(0, position).split(/\r\n|\r|\n/).length;
  return {
    ...finding,
    line_start: lineAt(offset),
    line_end: lineAt(offset + finding.snippet.trimEnd().length),
  };
}

/** Compose only after code-snippet checks; never reuse a contaminated overall assessment. */
export function buildBiasExplanation(
  output: BiasOutput,
  code: string,
  language: "zh" | "en",
): { findings: Finding[]; explanation: ReviewExplanation; droppedCount: number } {
  const findings = output.findings
    .filter((finding) => isVerifiedFinding(finding, code))
    .map((finding) => hydrateFindingLocation(finding, code));
  const droppedCount = output.findings.length - findings.length;
  const evidence: ExplanationEvidence[] = findings.map((finding, index) => ({
    kind: "finding", number: index + 1, finding_index: index, title: finding.type,
    explanation: finding.description, quote: finding.snippet,
    line_start: finding.line_start, line_end: finding.line_end,
  }));
  const candidate = output.explanation;
  const caveat = language === "zh"
    ? "这仅是基于所提交代码的静态风险审查，不能据此判断法律合规或证明代码没有偏见；建议尚未执行或测试。"
    : "This is a static risk review of the submitted code; it does not establish legal compliance or prove absence of bias. Suggested changes have not been executed or tested.";
  const referencesValid = candidate !== undefined
    && candidate.finding_indices.length === findings.length
    && new Set(candidate.finding_indices).size === findings.length
    && candidate.finding_indices.every((index) => output.findings[index] !== undefined);

  if (candidate && droppedCount === 0 && findings.length > 0 && referencesValid
      && !hasUnsupportedClaim(`${candidate.assessment} ${candidate.correction} ${candidate.suggested_revision ?? ""}`)) {
    return {
      findings, droppedCount,
      explanation: {
        text: `${candidate.assessment} ${candidate.correction} ${caveat}`,
        suggested_revision: candidate.suggested_revision,
        language,
        origin: "model",
        sections: { conclusion: candidate.assessment, evidence, correction: candidate.correction, caveat },
      },
    };
  }

  const points = findings.slice(0, 3).map((finding) => `${finding.description} ${finding.recommendation}`).join(" ");
  const intro = language === "zh"
    ? findings.length > 0
      ? `本次审查保留了 ${findings.length} 项可在提交代码中定位的风险提示。`
      : "本次未保留可在提交代码中定位的问题；这不代表代码已经安全、无偏见或满足所有要求。建议结合实际用户、语言环境和无障碍需求继续测试。"
    : findings.length > 0
      ? `The review retained ${findings.length} potential issue(s) linked to snippets in the submitted code.`
      : "No issue with a verified submitted-code snippet was retained. This does not establish that the code is safe, unbiased, or meets every requirement. Check real user contexts, locales, and accessibility needs through further testing.";

  return {
    findings, droppedCount,
    explanation: { text: [intro, points, caveat].filter(Boolean).join(" "),
      sections: { conclusion: intro, evidence,
        correction: findings.length ? findings.map(f => f.recommendation).join(" ") : language === "zh"
          ? "请结合用户、语言环境和无障碍需求继续测试。" : "Test with real user contexts, locales and accessibility needs.", caveat },
      suggested_revision: null, language, origin: "guard" },
  };
}
