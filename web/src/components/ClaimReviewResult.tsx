"use client";

import { useI18n } from "@/components/UiPreferences";

import type {
  ClaimReviewResponse,
  ClaimConfigErrorResponse,
  ApplicableRule,
} from "@/contracts/api";
import type { EnterpriseEvidenceSelection, EnterpriseWebEvidenceResult, EvidenceItem, LayerResult, RemoteEnterpriseEvidence } from "@/contracts/evidence";
import { EnterpriseSearchDiagnostics } from "./EnterpriseSearchDiagnostics";

import { ModelLabel } from "./ModelLabel";
import { ReviewExplanation } from "./ReviewExplanation";
import { legalEvidenceAnchor } from "./evidenceAnchors";
import { getEvidenceStatus, type EvidenceLayer, type CitationRoleCounts } from "./evidenceStatus";
import { humanitiesDisplayLayer } from "./humanitiesDisplay";

interface ClaimReviewResultProps {
  result: ClaimReviewResponse | ClaimConfigErrorResponse;
  isConfigError: boolean;
}

export function ClaimReviewResult({ result, isConfigError }: ClaimReviewResultProps) {
  const { t } = useI18n();
  if (isConfigError) {
    const configError = result as ClaimConfigErrorResponse;
    return (
      <div style={{ display: "grid", gap: "var(--space-lg)" }}>
        <div
          style={{
            background: "var(--surface-2)",
            border: "1px solid var(--accent-muted)",
            borderRadius: "var(--radius-md)",
            padding: "var(--space-lg)",
          }}
        >
          <h3 style={{ marginBottom: "var(--space-md)", color: "var(--accent)" }}>
            {t("Provider Configuration Error")}
          </h3>
          <p style={{ marginBottom: "var(--space-sm)" }}>
            {t(configError.error.message)}
          </p>
          <p style={{ fontSize: "0.875rem", color: "var(--text-secondary)" }}>{t("Error code:")}{" "}{configError.error.code}
          </p>
        </div>

        {configError.preview && (
          <div
            style={{
              background: "var(--surface-2)",
              border: "1px solid var(--surface-4)",
              borderRadius: "var(--radius-md)",
              padding: "var(--space-lg)",
            }}
          >
            <h3 style={{ marginBottom: "var(--space-sm)" }}>
              {t(configError.preview.label)}
            </h3>
            <p
              style={{
                fontSize: "0.875rem",
                color: "var(--text-secondary)",
                marginBottom: "var(--space-md)",
              }}
            >
              {t("Local BM25 retrieval results only. No AI model judgment.")}
            </p>
            {configError.preview.results.length > 0 ? (
              <div style={{ display: "grid", gap: "var(--space-sm)" }}>
                {configError.preview.results.map((item, idx) => (
                  <div
                    key={idx}
                    style={{
                      background: "var(--surface-3)",
                      padding: "var(--space-md)",
                      borderRadius: "var(--radius-sm)",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "0.75rem",
                        color: "var(--text-tertiary)",
                        marginBottom: "var(--space-xs)",
                      }}
                    >{t("Chunk ID:")}{" "}{item.chunk_id}
                    </div>
                    <p style={{ fontSize: "0.875rem" }}>{item.text}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p style={{ color: "var(--text-secondary)" }}>
                {t("No retrieval results")}
              </p>
            )}
          </div>
        )}
      </div>
    );
  }

  const review = result as ClaimReviewResponse;

  // Count only server-validated roles for legal evidence in this response.
  const validCitationRoles = {
    supporting: 0,
    conflicting: 0,
  };

  // Count supporting and conflicting citations from legal layer evidence
  review.layers.legal.evidence.filter(e => e.layer === "legal").forEach((evidence) => {
    // Check if this evidence is in supporting_evidence (server validated as supporting)
    const isSupporting = review.supporting_evidence.some(e => e.layer === "legal" && e.chunk_id === evidence.chunk_id);
    // Check if this evidence is in conflicting_evidence (server validated as conflicting)
    const isConflicting = review.conflicting_evidence.some(e => e.layer === "legal" && e.chunk_id === evidence.chunk_id);

    if (isSupporting) validCitationRoles.supporting++;
    if (isConflicting) validCitationRoles.conflicting++;
  });

  return (
    <div style={{ display: "grid", gap: "var(--space-lg)" }}>
      {/* Status Banner */}
      <div
        style={{
          background: getStatusColor(review.status),
          padding: "var(--space-lg)",
          borderRadius: "var(--radius-md)",
        }}
      >
        <h3 style={{
          marginBottom: "var(--space-sm)",
          fontSize: "1.5rem",
          fontWeight: 600,
        }}>
          {t("Status:")}{" "}{t(formatStatus(review.status))}
        </h3>
        {!review.review_explanation && <p style={{ marginBottom: "var(--space-sm)" }}>{review.summary}</p>}
        <ModelLabel model={review.model_used} />
        <div style={{ fontSize: "0.875rem", color: "var(--text-secondary)" }}>{t("Risk Level:")}{" "}{t(review.risk_level)}{" "}{t("· Type:")}{" "}{t(formatClaimType(review.claim_type))}
        </div>
      </div>

      {review.review_explanation && <ReviewExplanation explanation={review.review_explanation} />}

      {/* Legal Layer - pass citation roles for status determination */}
      <LayerSection
        title="Legal Layer"
        kind="legal"
        retrievalFailed={review.retrieval_trace.tool_calls.some(call => call.status === "error")}
        layer={review.layers.legal}
        validCitationRoles={validCitationRoles}
      />

      {/* Enterprise Layer */}
      <LayerSection kind="enterprise" title="Enterprise Layer" layer={review.layers.enterprise} webEvidence={review.enterprise_web_evidence} />

      {/* Humanities Layer */}
      <LayerSection kind="humanities" title="Humanities Layer" layer={review.layers.humanities} />

      {/* Applicable Rules */}
      {review.applicable_rules.length > 0 && (
        <section
          style={{
            background: "var(--surface-2)",
            border: "1px solid var(--surface-4)",
            borderRadius: "var(--radius-md)",
            padding: "var(--space-lg)",
          }}
        >
          <h3 style={{ marginBottom: "var(--space-md)" }}>
            {t("Applicable Rules")}
          </h3>
          <div style={{ display: "grid", gap: "var(--space-sm)" }}>
            {review.applicable_rules.map((rule, idx) => (
              <ApplicableRuleCard key={idx} rule={rule} />
            ))}
          </div>
        </section>
      )}

      {/* Human Review Actions */}
      {review.human_review_actions.length > 0 && (
        <section
          style={{
            background: "var(--surface-2)",
            border: "1px solid var(--accent-muted)",
            borderRadius: "var(--radius-md)",
            padding: "var(--space-lg)",
          }}
        >
          <h3 style={{ marginBottom: "var(--space-md)" }}>
            {t("Human Review Required")}
          </h3>
          <ul style={{ listStyle: "none", display: "grid", gap: "var(--space-xs)" }}>
            {review.human_review_actions.map((action, idx) => (
              <li key={idx} style={{ fontSize: "0.875rem" }}>
                • {action}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Retrieval Trace */}
      <details
        style={{
          background: "var(--surface-2)",
          border: "1px solid var(--surface-4)",
          borderRadius: "var(--radius-md)",
          padding: "var(--space-lg)",
        }}
      >
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>
          {t("Retrieval Trace")}
        </summary>
        <div style={{ marginTop: "var(--space-md)", fontSize: "0.875rem" }}>
          <p style={{ marginBottom: "var(--space-xs)" }}>{t("Rounds:")}{" "}{review.retrieval_trace.rounds}
          </p>
          <p style={{ marginBottom: "var(--space-xs)" }}>{t("Stop reason:")}{" "}{t(review.retrieval_trace.stop_reason)}
          </p>
          <p>{t("Citations:")}{" "}{review.retrieval_trace.citation_validation.valid}{" "}{t("valid /")}{" "}
            {review.retrieval_trace.citation_validation.total_cited}{" "}{t("total")}</p>
        </div>
      </details>
    </div>
  );
}

function LayerSection({
  title,
  layer: rawLayer,
  validCitationRoles,
  kind,
  retrievalFailed = false,
  webEvidence,
}: {
  title: string;
  layer: LayerResult;
  validCitationRoles?: CitationRoleCounts;
  kind: EvidenceLayer;
  retrievalFailed?: boolean;
  webEvidence?: EnterpriseWebEvidenceResult;
}) {
  const { t } = useI18n();
  const layer = kind === "humanities" ? humanitiesDisplayLayer(rawLayer) : rawLayer;
  const evidenceStatus = getEvidenceStatus(kind, layer, validCitationRoles, retrievalFailed);

  return (
    <section
      style={{
        background: "var(--surface-2)",
        border: "1px solid var(--surface-4)",
        borderRadius: "var(--radius-md)",
        padding: "var(--space-lg)",
      }}
    >
      <h3 style={{
        marginBottom: "var(--space-md)",
        fontSize: "1.5rem",
        fontWeight: 600,
      }}>
        {t(title)}
      </h3>

      {/* Evidence status line with increased prominence */}
      <div style={{ fontSize: "1.125rem", fontWeight: 600, marginBottom: "var(--space-md)", color: evidenceStatus.statusColor }}>
        {t(evidenceStatus.statusLabel)}
      </div>

      {kind === "humanities" && layer.evidence.some(
        item => item.official_url?.startsWith("https://www.gutenberg.org/ebooks/")
      ) && (
        <p lang="en" style={{ fontSize: "0.875rem", marginBottom: "var(--space-md)" }}>
          This eBook is for the use of anyone anywhere in the United States and most other parts of the world at no cost and with almost no restrictions whatsoever. You may copy it, give it away or re-use it under the terms of the <a href="/notices/gutenberg-license.txt">Project Gutenberg License</a> included with this eBook or online at <a href="https://www.gutenberg.org">www.gutenberg.org</a>. If you are not located in the United States, you’ll have to check the laws of the country where you are located before using this ebook.
        </p>
      )}

      {kind === "humanities" && rawLayer.evidence.some(item =>
        layer.evidence.find(visible => visible.chunk_id === item.chunk_id)?.text !== item.text) && (
        <p style={{ fontSize: "0.875rem", color: "var(--text-secondary)", marginBottom: "var(--space-sm)" }}>
          {t("Source and publication notes are hidden in this view.")}
        </p>
      )}

      {kind === "enterprise" && webEvidence && <EnterpriseSearchDiagnostics result={webEvidence} />}
      {kind === "enterprise" && layer.enterprise_selection && (
        <EnterpriseSelectionNote selection={layer.enterprise_selection} />
      )}

      {kind === "humanities" && layer.excerpt_selection ? <HumanitiesEvidence layer={layer} /> : kind === "enterprise" && layer.remote_evidence?.length ? <RemoteEnterpriseEvidenceCards evidence={layer.remote_evidence} /> : layer.evidence.length > 0 ? (
        <div style={{ display: "grid", gap: "var(--space-md)", marginBottom: "var(--space-md)" }}>
          <h4 style={{
            fontSize: "1.125rem",
            fontWeight: 600,
          }}>
            {t("Evidence")}
          </h4>
          {layer.evidence.map((item, idx) => (
            <EvidenceCard key={idx} evidence={item} />
          ))}
        </div>
      ) : (
        <p style={{ marginBottom: "var(--space-md)", color: "var(--text-secondary)" }}>
          {t("No evidence available")}
        </p>
      )}

      {layer.missing_evidence.length > 0 && (
        <div style={{ marginBottom: "var(--space-md)" }}>
          <h4 style={{ fontSize: "1rem", marginBottom: "var(--space-sm)" }}>
            {t("Missing Evidence")}
          </h4>
          <ul style={{ listStyle: "none", display: "grid", gap: "var(--space-xs)" }}>
            {layer.missing_evidence.map((item, idx) => (
              <li key={idx} style={{ fontSize: "0.875rem", color: "var(--text-secondary)" }}>
                • {kind === "enterprise" ? t(item) : item}
              </li>
            ))}
          </ul>
        </div>
      )}

      {layer.limitations.length > 0 && (
        <div>
          <h4 style={{ fontSize: "1rem", marginBottom: "var(--space-sm)" }}>
            {t("Limitations")}
          </h4>
          <ul style={{ listStyle: "none", display: "grid", gap: "var(--space-xs)" }}>
            {layer.limitations.map((item, idx) => (
              <li key={idx} style={{ fontSize: "0.875rem", color: "var(--text-secondary)" }}>
                • {kind === "enterprise" ? t(item) : item}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function RemoteEnterpriseEvidenceCards({ evidence }: { evidence: RemoteEnterpriseEvidence[] }) {
  const { t } = useI18n();
  const fromBocha = evidence.some(item => item.search_backend === "bocha");
  return (
    <div style={{ display: "grid", gap: "var(--space-md)", marginBottom: "var(--space-md)" }}>
      <h4 style={{ fontSize: "1.125rem", fontWeight: 600 }}>{t(fromBocha ? "Search API evidence" : "Provider-attested web evidence")}</h4>
      {evidence.map((item) => (
        <article key={item.evidence_id} className="evidence-card" style={{ background: "var(--surface-3)", padding: "var(--space-md)", borderRadius: "var(--radius-sm)", border: "1px solid var(--surface-4)" }}>
          <h5 style={{ fontSize: "1.05rem", marginBottom: "var(--space-sm)" }}>{item.title}</h5>
          <p style={{ lineHeight: 1.6, marginBottom: "var(--space-sm)" }}>{item.excerpt}</p>
          <div style={{ display: "grid", gap: "var(--space-xs)", fontSize: "0.75rem", color: "var(--text-tertiary)" }}>
            <span>{t("Source:")} {item.publisher || item.source_type}</span>
            <span>{t("Subject:")} {item.subject}</span>
            <span>{t("Published:")} {item.published_date || t("Not provided")}</span>
            <span>{t("Validation:")} {item.validation_status}</span>
            {item.original_url && <span style={{ overflowWrap: "anywhere" }}>{t("Original search URL:")} {item.original_url}</span>}
            {item.url_normalization && <span>{t("HTTPS link uses an operator-checked redirect mapping; the search excerpt was not independently verified.")}</span>}
            <a href={item.url} target="_blank" rel="noopener noreferrer" style={{ wordBreak: "break-all" }}>{item.url}</a>
          </div>
        </article>
      ))}
      <p style={{ color: "var(--text-secondary)", fontSize: "0.875rem" }}>
        {t(fromBocha ? "Search API evidence is display-only. TrustLens did not fetch or independently verify the source, and it does not change the legal verdict." : "Provider-attested evidence is display-only. TrustLens did not fetch or independently verify the source, and it does not change the legal verdict.")}
      </p>
    </div>
  );
}

function EnterpriseSelectionNote({ selection }: { selection: EnterpriseEvidenceSelection }) {
  const { t } = useI18n();
  if (selection.status === "unavailable") {
    return <p style={{ color: "var(--text-secondary)", fontSize: "0.875rem" }}>{t("Model evidence selection was unavailable; validated search results remain visible.")}</p>;
  }
  if (selection.status === "no_selection") {
    return <p style={{ color: "var(--text-secondary)", fontSize: "0.875rem" }}>{t("The selected model did not select a relevant search result.")}</p>;
  }
  return selection.summary ? (
    <div style={{ background: "var(--surface-3)", padding: "var(--space-md)", borderRadius: "var(--radius-sm)" }}>
      <h4 style={{ fontSize: "1rem", marginBottom: "var(--space-xs)" }}>{t("Model selection of search results")}</h4>
      <p style={{ lineHeight: 1.6 }}>{selection.summary}</p>
      {selection.uncertainty && <p style={{ color: "var(--text-secondary)", fontSize: "0.875rem", marginTop: "var(--space-xs)" }}>{selection.uncertainty}</p>}
    </div>
  ) : null;
}

function EvidenceCard({ evidence }: { evidence: EvidenceItem; }) {
  const { t } = useI18n();
  return (
    <div
      id={evidence.layer === "legal" ? legalEvidenceAnchor(evidence.chunk_id) : undefined}
      tabIndex={-1}
      className="evidence-card"
      style={{
        background: "var(--surface-3)",
        padding: "var(--space-md)",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--surface-4)",
      }}
    >
      {/* For legal evidence: show law name and provision heading prominently */}
      {evidence.layer === "legal" && (
        <h5 style={{ fontSize: "1.25rem", fontWeight: 600, marginBottom: "var(--space-sm)", color: "var(--text-primary)" }}>
          <span>{evidence.title?.trim() || t("Law name unavailable")}</span>
          {" — "}<span>{evidence.locator || t("Not provided")}</span>
        </h5>
      )}

      {/* Original legal text - always displayed */}
      <p style={{ fontSize: "0.9375rem", lineHeight: 1.6, marginBottom: "var(--space-md)", whiteSpace: evidence.layer === "humanities" ? "pre-wrap" : undefined }}>
        {evidence.text}
      </p>

      {/* Metadata section */}
      <div className="evidence-metadata"
        style={{
          display: "grid",
          gap: "var(--space-xs) var(--space-md)",
          fontSize: "0.75rem",
          color: "var(--text-tertiary)",
        }}
      >
        {/* For legal evidence: show only the 5 required fields */}
        {evidence.layer === "legal" ? (
          <>
            <span>{t("Source ID:")}</span>
            <span>{evidence.source_id}</span>

            <span>{t("Locator:")}</span>
            <span>{evidence.locator || t("Not provided")}</span>

            <span>{t("Official URL:")}</span>
            {evidence.official_url && /^https?:\/\//i.test(evidence.official_url) ? (
              <a href={evidence.official_url} target="_blank" rel="noopener noreferrer" style={{ wordBreak: "break-all" }}>
                {evidence.official_url}
              </a>
            ) : <span>{t("Not provided")}</span>}
            <span>{t("Jurisdiction:")}</span>
            <span>{evidence.jurisdiction || t("Not provided")}</span>

            <span>{t("Integrity:")}</span>
            <span>{evidence.integrity}</span>
          </>
        ) : (
          /* For humanities evidence: show all metadata as before */
          <>
            <span>{t("Chunk ID:")}</span>
            <span>{evidence.chunk_id}</span>

            <span>{t("Source ID:")}</span>
            <span>{evidence.source_id}</span>

            {evidence.locator && (
              <>
                <span>{t("Locator:")}</span>
                <span>{evidence.locator || t("Not provided")}</span>
              </>
            )}

            {evidence.official_url && (
              <>
                <span>{t("Official URL:")}</span>
                <a
                  href={evidence.official_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ wordBreak: "break-all" }}
                >
                  {evidence.official_url}
                </a>
              </>
            )}

            {evidence.jurisdiction && (
              <>
                <span>{t("Jurisdiction:")}</span>
                <span>{evidence.jurisdiction}</span>
              </>
            )}

            <span>{t("Integrity:")}</span>
            <span>{evidence.integrity}</span>
          </>
        )}
      </div>
    </div>
  );
}

function HumanitiesEvidence({ layer }: { layer: LayerResult }) {
  const { t } = useI18n();
  const selection = layer.excerpt_selection!;
  const labels = {
    not_requested: "Humanities sentence selection was not requested.",
    no_candidates: "No eligible humanities candidates were retrieved.",
    no_selection: "The model selected no relevant sentences.",
    selected: "Model-selected humanities excerpts — relevance has not been independently verified.",
    failed: "Humanities sentence selection failed. Original candidates remain available.",
  };
  const reasons = {
    timeout: "Humanities selection timed out.", refusal: "The provider declined sentence selection.",
    truncated: "The provider returned an incomplete selection.", invalid_selection: "The selection did not pass original-text and format checks.",
    provider_error: "The humanities selection provider request failed.", input_budget: "No complete sentences fit the input budget.",
    retrieval_error: "Humanities retrieval failed.",
  };
  return <div className="humanities-excerpts">
    <p>{t(selection.status === "selected" && !selection.excerpts.length
      ? "Selected excerpts contained only source or publication notes and are hidden."
      : labels[selection.status])}</p>
    {selection.reason && <p>{t(reasons[selection.reason])}</p>}
    <ModelLabel model={selection.model_used} />
    {!layer.evidence.length && <p>{t("No evidence available")}</p>}
    {layer.evidence.map(item => <article key={item.chunk_id}>
      <h4>{item.title || item.source_id} — {item.locator}</h4>
      {selection.excerpts.filter(excerpt => excerpt.chunk_id === item.chunk_id).map(excerpt =>
        <blockquote key={`${excerpt.start}:${excerpt.end}`}>{excerpt.text}</blockquote>)}
      <details>
        <summary>{t("View original passage")}</summary>
        <EvidenceCard evidence={item} />
      </details>
    </article>)}
  </div>;
}

function ApplicableRuleCard({ rule }: { rule: ApplicableRule; }) {
  const { t } = useI18n();
  return (
    <div
      style={{
        background: "var(--surface-3)",
        padding: "var(--space-md)",
        borderRadius: "var(--radius-sm)",
      }}
    >
      <div style={{ fontSize: "0.875rem", marginBottom: "var(--space-xs)" }}>
        {rule.title}
      </div>
      <div style={{ fontSize: "0.75rem", color: "var(--text-tertiary)" }}>
        {rule.locator} · {rule.source_id}
        {rule.jurisdiction && ` · ${rule.jurisdiction}`}
        {rule.binding_class && ` · ${rule.binding_class}`}
      </div>
      {rule.official_url && (
        <a
          href={rule.official_url}
          target="_blank"
          rel="noopener noreferrer"
          style={{ fontSize: "0.75rem", marginTop: "var(--space-xs)", display: "block" }}
        >
          {t("Official source")}
        </a>
      )}
    </div>
  );
}

function getStatusColor(status: string): string {
  switch (status) {
    case "supported":
      return "var(--surface-3)";
    case "partially_supported":
      return "var(--accent-muted)";
    case "conflicting_evidence":
      return "#523a1e";
    case "insufficient_evidence":
      return "var(--surface-3)";
    case "human_legal_review_required":
      return "var(--accent-muted)";
    default:
      return "var(--surface-2)";
  }
}

function formatStatus(status: string): string {
  return status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatClaimType(type: string): string {
  return type.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
