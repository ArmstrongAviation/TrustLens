import { beforeEach, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClaimReviewResult } from "@/components/ClaimReviewResult";
import { BiasReviewResult } from "@/components/BiasReviewResult";
import { UiPreferencesProvider } from "@/components/UiPreferences";
import { DisplayControls } from "@/components/DisplayControls";
import type { BiasReviewResponse, ClaimReviewResponse, ClaimConfigErrorResponse } from "@/contracts/api";
import type { EvidenceItem } from "@/contracts/evidence";

const layer = { status: "no_evidence" as const, evidence: [], missing_evidence: [], limitations: [] };
const claim: ClaimReviewResponse = {
  status: "insufficient_evidence", risk_level: "informational", claim_type: "general_claim",
  claim: "Original claim", jurisdiction: "CN", as_of_date: null, summary: "Legacy claim summary",
  layers: { legal: layer, enterprise: layer, humanities: layer }, supporting_evidence: [],
  conflicting_evidence: [], missing_evidence: [], applicable_rules: [], human_review_actions: [],
  limitations: [], knowledge_base_version: "test",
  retrieval_trace: { rounds: 1, normalized_queries: [], tool_calls: [], filtered_counts: {},
    citation_validation: { total_cited: 0, valid: 0, dropped_not_returned: 0, dropped_quote_mismatch: 0, dropped_length: 0 },
    stop_reason: "final_answer", provider_usage: null },
};
const bias: BiasReviewResponse = {
  status: "completed", overall_assessment: "Legacy code assessment", findings: [], limitations: [], evaluation_dataset_notes: [],
};

beforeEach(() => localStorage.clear());

it("renders structured sections and anchors numbered evidence to the legal card", () => {
  const evidence = { chunk_id: "law:9", title: "Law", locator: "Article 9", text: "Original provision.",
    layer: "legal", source_id: "law", integrity: "verified" } as EvidenceItem;
  const { container } = render(<ClaimReviewResult isConfigError={false} result={{ ...claim,
    layers: { ...claim.layers, legal: { ...layer, evidence: [evidence] } },
    review_explanation: { text: "Legacy flattened prose", language: "en", origin: "model", suggested_revision: null,
      sections: { conclusion: "A cautious conclusion.", correction: "A concrete correction.", caveat: "Not legal advice.",
        evidence: [{ number: 1, kind: "legal", chunk_id: "law:9", title: "Law — Article 9", quote: evidence.text, explanation: "Relevant to the wording." }] } },
  }} />);
  for (const name of ["Conclusion", "Suggested corrections"]) expect(screen.getByRole("heading", { name })).toBeInTheDocument();
  const region = screen.getByRole("region", { name: "Review conclusion and suggestions" });
  expect(within(region).getByRole("heading", { name: "Evidence" })).toBeInTheDocument();
  const link = within(region).getByRole("link", { name: "1. Law — Article 9" });
  expect(container.querySelector(`[id="${link.getAttribute("href")!.slice(1)}"]`)).toHaveTextContent("Original provision.");
  expect(screen.queryByText("Legacy flattened prose")).not.toBeInTheDocument();
});

it("preserves finding references after grouping by type", () => {
  const findings = ["language_assumption", "software_defect", "language_assumption"].map((type, index) => ({
    type, description: `Finding ${index}`, snippet: `code${index}`, line_start: index + 1, line_end: index + 1, recommendation: "Review this." }));
  const { container } = render(<BiasReviewResult result={{ ...bias, findings, review_explanation: {
    text: "legacy", language: "en", origin: "model", suggested_revision: null, sections: {
      conclusion: "Potential issues.", correction: "Check changes.", caveat: "Static analysis only.",
      evidence: findings.map((f, i) => ({ kind: "finding", number: i + 1, finding_index: i,
        title: f.type, explanation: f.description, quote: f.snippet, line_start: f.line_start, line_end: f.line_end })),
    },
  } }} />);
  const links = within(screen.getByRole("region", { name: "Review conclusion and suggestions" })).getAllByRole("link");
  links.forEach((link, i) => expect(container.querySelector(`[id="${link.getAttribute("href")!.slice(1)}"]`)).toHaveTextContent(`code${i}`));
});

it.each(["selected", "failed", "no_selection", "not_requested"] as const)("shows humanities %s separately with collapsed originals", async status => {
  const original = "A short relevant sentence. A longer original context.";
  const evidence = { chunk_id: "h1", text: original, title: "Humanities text", source_id: "humanities", locator: "Chapter 1",
    layer: "humanities", integrity: "verified" } as EvidenceItem;
  render(<ClaimReviewResult isConfigError={false} result={{ ...claim, layers: { ...claim.layers, humanities: {
    ...layer, evidence: [evidence], excerpt_selection: { status, ...(status === "failed" ? { reason: "timeout" as const } : {}),
      model_used: "grok-4.7", excerpts: status === "selected" ? [{ chunk_id: "h1", start: 0, end: 26, text: "A short relevant sentence." }] : [] },
  } } }} />);
  const originalNode = screen.getByText(original);
  expect(originalNode.closest("details")).not.toHaveAttribute("open");
  if (status === "selected") expect(screen.getByText("A short relevant sentence.")).toBeVisible();
  if (status === "failed") expect(screen.getByText("Humanities selection timed out.")).toBeInTheDocument();
  await userEvent.click(screen.getByText("View original passage"));
  expect(originalNode.closest("details")).toHaveAttribute("open");
});

it("displays a claim explanation above evidence and labels a guard notice truthfully", () => {
  render(<ClaimReviewResult isConfigError={false} result={{ ...claim,
    model_used: "grok-4.7", review_explanation: { text: "The evidence is insufficient to establish compliance.",
      suggested_revision: null, language: "en", origin: "guard" } }} />);
  const explanation = screen.getByRole("region", { name: "Review conclusion and suggestions" });
  expect(within(explanation).getByText("Verification notice")).toBeInTheDocument();
  expect(within(explanation).getByText("The evidence is insufficient to establish compliance.")).toBeInTheDocument();
  expect(screen.queryByText("Legacy claim summary")).not.toBeInTheDocument();
  expect(screen.getAllByText("Model used: Grok 4.7")).toHaveLength(1);
  expect(explanation.compareDocumentPosition(screen.getByRole("heading", { name: "Legal Layer" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText("Suggested revision")).not.toBeInTheDocument();
});

it("renders model prose and code revision as escaped text with exact whitespace", () => {
  const prose = 'Review <img src=x onerror="alert(1)"> as code, not markup.';
  const revision = 'function greet() {\n  return "<script>alert(1)</script>";\n}';
  const { container } = render(<BiasReviewResult result={{ ...bias, model_used: "claude-sonnet-5-5",
    review_explanation: { text: prose, suggested_revision: revision, language: "en", origin: "model" } }} />);
  const explanation = screen.getByRole("region", { name: "Review conclusion and suggestions" });
  expect(within(explanation).getByText("Evidence-based AI explanation")).toBeInTheDocument();
  expect(within(explanation).getByText(prose)).toBeInTheDocument();
  expect(within(explanation).getByText("Suggested revision")).toBeInTheDocument();
  expect(container.querySelector("pre")?.textContent).toBe(revision);
  expect(container.querySelector("img, script")).toBeNull();
  expect(screen.queryByText("Legacy code assessment")).not.toBeInTheDocument();
  expect(screen.getAllByText("Model used: Claude 5.5 sonnet")).toHaveLength(1);
});

it("changes labels without translating the returned explanation or revision", async () => {
  render(<UiPreferencesProvider><DisplayControls /><BiasReviewResult result={{ ...bias,
    review_explanation: { text: "Original returned analysis", suggested_revision: "Original revision",
      language: "en", origin: "model" } }} /></UiPreferencesProvider>);
  await userEvent.click(screen.getByRole("switch", { name: "Switch to Chinese" }));
  const explanation = screen.getByRole("region", { name: "审查结论与修改建议" });
  expect(within(explanation).getByText("基于证据的 AI 说明")).toBeInTheDocument();
  expect(within(explanation).getByText("修改示例")).toBeInTheDocument();
  expect(within(explanation).getByText("Original returned analysis")).toHaveAttribute("lang", "en");
  expect(within(explanation).getByText("Original revision")).toBeInTheDocument();
  expect(within(explanation).getByText("说明语言：英文")).toBeInTheDocument();
});

it("preserves legacy summaries when no explanation was returned", () => {
  render(<><ClaimReviewResult result={claim} isConfigError={false} /><BiasReviewResult result={bias} /></>);
  expect(screen.getByText("Legacy claim summary")).toBeInTheDocument();
  expect(screen.getByText("Legacy code assessment")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Review conclusion and suggestions" })).not.toBeInTheDocument();
});

it("never synthesizes a narrative for configuration errors or retrieval previews", () => {
  const preview: ClaimConfigErrorResponse = {
    error: { code: "PROVIDER_NOT_CONFIGURED", message: "Grok API key not configured", request_id: "test" },
    preview: { type: "retrieval_preview_no_model_judgment", label: "retrieval preview — no model judgment",
      claim_type: "general_claim", results: [{ chunk_id: "local", source_id: "source", locator: "Article 7", text: "Preview text" }] },
    mockFixturesAvailable: true,
  };
  render(<><ClaimReviewResult result={preview} isConfigError={true} /><BiasReviewResult result={{ ...bias,
    status: "configuration_error", review_explanation: { text: "Must not appear", suggested_revision: null, language: "en", origin: "model" } }} /></>);
  expect(screen.getByText("Preview text")).toBeInTheDocument();
  expect(screen.getByText("Local BM25 retrieval results only. No AI model judgment.")).toBeInTheDocument();
  expect(screen.queryByText("Must not appear")).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Review conclusion and suggestions" })).not.toBeInTheDocument();
});
