"use client";

import { useId } from "react";
import type { ReviewExplanation as Explanation } from "@/contracts/api";
import { useI18n } from "@/components/UiPreferences";
import { ModelLabel } from "./ModelLabel";
import { legalEvidenceAnchor, findingAnchor } from "./evidenceAnchors";
import { FINDING_TYPE_LABELS } from "./findingTypes";

interface ReviewExplanationProps {
  explanation: Explanation;
  revisionKind?: "claim" | "code";
  model?: string | null;
}

export function ReviewExplanation({ explanation, revisionKind = "claim", model }: ReviewExplanationProps) {
  const { t, locale } = useI18n();
  const headingId = useId();
  const language = explanation.language === "zh" ? "zh-Hans" : "en";
  const revisionStyle = {
    whiteSpace: "pre-wrap" as const,
    overflowWrap: "anywhere" as const,
    lineHeight: 1.7,
    padding: "var(--space-md)",
    background: "var(--surface-3)",
    borderRadius: "var(--radius-sm)",
    marginTop: "var(--space-sm)",
    fontSize: "0.875rem",
  };

  return (
    <section aria-labelledby={headingId} style={{
      background: "var(--surface-2)", border: "1px solid var(--surface-4)",
      borderRadius: "var(--radius-md)", padding: "var(--space-lg)",
    }}>
      <h3 id={headingId} style={{ marginBottom: "var(--space-sm)" }}>
        {t("Review conclusion and suggestions")}
      </h3>
      <p style={{ fontSize: "0.75rem", color: "var(--text-secondary)", marginBottom: "var(--space-md)" }}>
        {t(explanation.origin === "guard" ? "Verification notice" : "Evidence-based AI explanation")}
      </p>
      {explanation.sections ? <div className="review-sections" lang={language}>
        <h4>{t("Conclusion")}</h4>
        <p>{explanation.sections.conclusion}</p>
        <h4>{t("Evidence")}</h4>
        {explanation.sections.evidence.length ? <ol className="explanation-evidence">
          {explanation.sections.evidence.map(item => <li key={item.number} value={item.number}>
            <a href={`#${item.kind === "legal" ? legalEvidenceAnchor(item.chunk_id) : findingAnchor(item.finding_index)}`}>
              {item.number}. {item.kind === "finding" ? t(FINDING_TYPE_LABELS[item.title] ?? item.title) : item.title}
            </a>
            <p>{item.explanation}</p>
            {item.kind === "finding" && item.line_start !== null && <p>{t("Lines")} {item.line_start}–{item.line_end}</p>}
            {item.kind === "finding" ? <pre><code>{item.quote}</code></pre> : <blockquote>{item.quote}</blockquote>}
          </li>)}
        </ol> : <p>{t("No verified evidence for this explanation.")}</p>}
        <h4>{t("Suggested corrections")}</h4>
        <p>{explanation.sections.correction}</p>
        <p className="explanation-caveat">{explanation.sections.caveat}</p>
      </div> : <p lang={language} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.8 }}>
        {explanation.text}
      </p>}
      {explanation.suggested_revision && (
        <div style={{ marginTop: "var(--space-lg)" }}>
          <h4 style={{ fontSize: "1rem" }}>{t("Suggested revision")}</h4>
          {revisionKind === "code" ? (
            <pre style={{ ...revisionStyle, fontFamily: "var(--font-mono)" }}>
              <code>{explanation.suggested_revision}</code>
            </pre>
          ) : (
            <p lang={language} style={revisionStyle}>{explanation.suggested_revision}</p>
          )}
        </div>
      )}
      {locale !== explanation.language && (
        <p style={{ marginTop: "var(--space-md)", fontSize: "0.75rem", color: "var(--text-secondary)" }}>
          {t(explanation.language === "zh" ? "Analysis language: Chinese" : "Analysis language: English")}
        </p>
      )}
      <ModelLabel model={model} />
    </section>
  );
}
