"use client";

import { useI18n } from "@/components/UiPreferences";

import type { BiasReviewResponse } from "@/contracts/api";
import { ModelLabel } from "./ModelLabel";
import { ReviewExplanation } from "./ReviewExplanation";
import { findingAnchor } from "./evidenceAnchors";
import { FINDING_TYPE_LABELS } from "./findingTypes";

interface BiasReviewResultProps {
  result: BiasReviewResponse;
}

export function BiasReviewResult({ result }: BiasReviewResultProps) {
  const { t } = useI18n();
  if (result.status === "configuration_error") {
    return (
      <div
        style={{
          background: "var(--surface-2)",
          border: "1px solid var(--accent-muted)",
          borderRadius: "var(--radius-md)",
          padding: "var(--space-lg)",
        }}
      >
        <h3 style={{ marginBottom: "var(--space-md)", color: "var(--accent)" }}>
          {t("Configuration Error")}
        </h3>
        <p>{result.overall_assessment}</p>
      </div>
    );
  }

  if (result.status === "error") {
    return (
      <div
        style={{
          background: "var(--surface-2)",
          border: "1px solid #523a1e",
          borderRadius: "var(--radius-md)",
          padding: "var(--space-lg)",
        }}
      >
        <h3 style={{ marginBottom: "var(--space-md)" }}>
          {t("Error")}
        </h3>
        <p>{result.overall_assessment}</p>
      </div>
    );
  }

  // Group findings by type
  const findingsByType = result.findings.reduce((acc, finding) => {
    const type = finding.type || "other";
    if (!acc[type]) acc[type] = [];
    acc[type].push(finding);
    return acc;
  }, {} as Record<string, typeof result.findings>);

  return (
    <div style={{ display: "grid", gap: "var(--space-lg)" }}>
      {/* Overall Assessment */}
      {result.review_explanation ? (
        <ReviewExplanation explanation={result.review_explanation} revisionKind="code" model={result.model_used} />
      ) : <div
        style={{
          background: "var(--surface-2)",
          border: "1px solid var(--surface-4)",
          borderRadius: "var(--radius-md)",
          padding: "var(--space-lg)",
        }}
      >
        <h3 style={{ marginBottom: "var(--space-md)" }}>
          {t("Overall Assessment")}
        </h3>
        <p>{result.overall_assessment}</p>
        <ModelLabel model={result.model_used} />
      </div>}

      {/* Findings */}
      {result.findings.length > 0 ? (
        <section
          style={{
            background: "var(--surface-2)",
            border: "1px solid var(--surface-4)",
            borderRadius: "var(--radius-md)",
            padding: "var(--space-lg)",
          }}
        >
          <h3 style={{ marginBottom: "var(--space-lg)" }}>
            {t("Findings")}
          </h3>
          {Object.entries(findingsByType).map(([type, findings]) => (
            <div key={type} style={{ marginBottom: "var(--space-xl)" }}>
              <h4
                style={{
                  fontSize: "1.125rem",
                  marginBottom: "var(--space-md)",
                  color: "var(--accent)",
                }}
              >
                {t(FINDING_TYPE_LABELS[type] || type)}
              </h4>
              <div style={{ display: "grid", gap: "var(--space-md)" }}>
                {findings.map((finding, idx) => (
                  <div
                    id={findingAnchor(result.findings.indexOf(finding))}
                    tabIndex={-1}
                    key={idx}
                    style={{
                      background: "var(--surface-3)",
                      padding: "var(--space-md)",
                      borderRadius: "var(--radius-sm)",
                      border: "1px solid var(--surface-4)",
                    }}
                  >
                    <p style={{ marginBottom: "var(--space-sm)" }}>
                      {finding.description}
                    </p>

                    {finding.line_start !== null && (
                      <div
                        style={{
                          fontSize: "0.75rem",
                          color: "var(--text-tertiary)",
                          marginBottom: "var(--space-sm)",
                        }}
                      >{t("Lines")}{" "}{finding.line_start}
                        {finding.line_end !== null &&
                          finding.line_end !== finding.line_start &&
                          `–${finding.line_end}`}
                      </div>
                    )}

                    {finding.snippet && (
                      <pre
                        style={{
                          background: "var(--surface-1)",
                          padding: "var(--space-sm)",
                          borderRadius: "var(--radius-sm)",
                          overflow: "auto",
                          fontSize: "0.875rem",
                          fontFamily: "var(--font-mono)",
                          marginBottom: "var(--space-sm)",
                        }}
                      >
                        {finding.snippet}
                      </pre>
                    )}

                    <div
                      style={{
                        fontSize: "0.875rem",
                        color: "var(--text-secondary)",
                        paddingTop: "var(--space-sm)",
                        borderTop: "1px solid var(--surface-4)",
                      }}
                    >
                      <strong>
                        {t("Recommendation:")}
                      </strong> {finding.recommendation}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      ) : (
        <div
          style={{
            background: "var(--surface-2)",
            border: "1px solid var(--surface-4)",
            borderRadius: "var(--radius-md)",
            padding: "var(--space-lg)",
            textAlign: "center",
            color: "var(--text-secondary)",
          }}
        >
          {t("No findings identified")}
        </div>
      )}

      {/* Limitations */}
      {result.limitations.length > 0 && (
        <section
          style={{
            background: "var(--surface-2)",
            border: "1px solid var(--surface-4)",
            borderRadius: "var(--radius-md)",
            padding: "var(--space-lg)",
          }}
        >
          <h3 style={{ marginBottom: "var(--space-md)" }}>
            {t("Limitations")}
          </h3>
          <ul style={{ listStyle: "none", display: "grid", gap: "var(--space-xs)" }}>
            {result.limitations.map((limitation, idx) => (
              <li key={idx} style={{ fontSize: "0.875rem", color: "var(--text-secondary)" }}>
                • {limitation}
              </li>
            ))}
          </ul>
        </section>
      )}

    </div>
  );
}
