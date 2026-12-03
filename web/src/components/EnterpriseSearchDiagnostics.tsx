"use client";

import type { EnterpriseWebEvidenceResult, RemoteEnterpriseEvidenceRejection } from "@/contracts/evidence";
import { useI18n } from "./UiPreferences";

const REASONS: Record<RemoteEnterpriseEvidenceRejection["reason"], string> = {
  missing_citation: "Missing source citation", citation_mismatch: "Citation metadata mismatch",
  non_https_url: "Non-HTTPS or unreviewed HTTP URL", invalid_url: "Invalid source URL",
  unsupported_source: "Source is not an allowed first-party source", subject_mismatch: "Company subject mismatch",
  missing_date: "Publication date missing", invalid_date: "Invalid publication date", date_after_claim: "Published after the claim date",
  missing_title: "Source title missing", missing_excerpt: "Search summary missing", excerpt_mismatch: "Search summary exceeds validation limits",
  duplicate_url: "Duplicate source URL", max_results: "Result limit exceeded",
};

export function EnterpriseSearchDiagnostics({ result }: { result: EnterpriseWebEvidenceResult }) {
  const { t } = useI18n();
  if (result.status === "not_requested") return null;
  const accepted = result.evidence.length;
  const received = result.received_count ?? accepted + result.rejected.length;
  const selected = new Set((result.enrichment?.selected_evidence_ids ?? [])
    .filter(id => result.evidence.some(evidence => evidence.evidence_id === id))).size;
  const counts = new Map<string, number>();
  for (const rejection of result.rejected) {
    const label = REASONS[rejection.reason] ?? "Unknown validation reason";
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const countText = t("Returned: {returned}; accepted: {accepted}; model-selected: {selected}")
    .replace("{returned}", String(received)).replace("{accepted}", String(accepted)).replace("{selected}", String(selected));
  return <div style={{ marginBottom: "var(--space-md)", fontSize: "0.875rem" }}>
    <h4>{t("Enterprise search diagnostics")}</h4>
    <p>{countText}</p>
    {result.status === "validation_failed" && <p>{t(received > 0
      ? "Search returned candidates, but none passed the evidence checks. This is not a network failure."
      : "No usable candidates were returned. This does not prove that no evidence exists.")}</p>}
    {result.error_code && <p>{t("Error code:")} { /^[A-Za-z0-9_]{1,64}$/u.test(result.error_code) ? result.error_code : "SEARCH_ERROR" }</p>}
    {counts.size > 0 && <ul>{[...counts].map(([label, count]) => <li key={label}>{t("{reason}: {count}")
      .replace("{reason}", t(label)).replace("{count}", String(count))}</li>)}</ul>}
    {result.search_scope && <details>
      <summary>{t("Search restricted to vetted source domains")}</summary>
      <p style={{ overflowWrap: "anywhere" }}>{result.search_scope.domains.join(", ")}</p>
      <p>{t("An unknown company's official domain is not guessed; coverage may be limited to configured institutions.")}</p>
    </details>}
  </div>;
}
