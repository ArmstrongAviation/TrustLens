import "server-only";
import type { ClaimType } from "@/contracts/roles";

/**
 * Classify claim type based on content analysis.
 * Deterministic rules without model calls.
 */
export function classifyClaim(claimText: string): {
  type: ClaimType;
  reasoning: string;
} {
  const isSecurityArrangement =
    /最高(?:债权额|额)|第一顺位/.test(claimText) &&
    /抵押|保证人|债权人|担保财产|债务人|债权/.test(claimText);
  // Finance terminology can contain the same extreme words used by advertising rules.
  // Mask only those terms so independent promotion elsewhere in the sentence remains visible.
  const classificationClaim = isSecurityArrangement
    ? claimText.replace(/最高(?:债权额|额)|第一顺位/g, "")
    : claimText;

  // Rule 1: Absolute advertising claims
  if (
    /第一|最[好佳优大高强]|唯一|最佳|独家|顶级|领先/.test(classificationClaim) ||
    /first|best|only|leading|top|number one|#1|premier/i.test(classificationClaim)
  ) {
    return {
      type: "absolute_advertising",
      reasoning: "Contains absolute/superlative advertising language (第一/最/best/only/leading)",
    };
  }

  // Rule 2: Certification/qualification claims
  if (
    /认证|资质|证书|许可|批准|授权|注册商标/.test(classificationClaim) ||
    /certified|certification|qualified|qualification|licensed|approved|authorized|registered trademark/i.test(
      classificationClaim
    )
  ) {
    return {
      type: "certification_qualification",
      reasoning: "References certifications, qualifications, or authorizations",
    };
  }

  // Rule 3: Quantitative performance claims
  if (
    /[\d一二三四五六七八九十百千万亿]+%|增长|提升|降低|减少|提高|改善/.test(classificationClaim) ||
    /\d+%|increase|improve|reduce|decrease|enhance|boost|growth|performance/i.test(classificationClaim)
  ) {
    return {
      type: "quantitative_performance",
      reasoning: "Contains quantitative metrics or performance indicators",
    };
  }

  // Rule 4: Default to legal compliance
  return {
    type: "legal_compliance",
    reasoning: "General compliance or legal statement",
  };
}

/**
 * Check if a claim type requires enterprise facts to verify.
 */
export function requiresEnterpriseFacts(type: ClaimType): boolean {
  return (
    type === "absolute_advertising" ||
    type === "quantitative_performance" ||
    type === "certification_qualification"
  );
}
