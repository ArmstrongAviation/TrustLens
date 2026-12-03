import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render as renderUI, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import HomePage from "@/app/page";
import { UiPreferencesProvider } from "@/components/UiPreferences";
import type { ClaimReviewResponse, BiasReviewResponse } from "@/contracts/api";
const render = (ui: React.ReactNode) => renderUI(<UiPreferencesProvider>{ui}</UiPreferencesProvider>);

// Mock fetch
global.fetch = vi.fn();

describe("HomePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Clear localStorage
    localStorage.clear();

    // Mock health endpoint
    (global.fetch as any).mockImplementation((url: string) => {
      if (url === "/api/health") {
        return Promise.resolve({
          json: () => Promise.resolve({
            status: "healthy",
            retrieval: {
              pointer: {
                data_root_name: "legal_20240101_v1",
                built_at: "2024-01-01T00:00:00Z",
              },
            },
          }),
        });
      }
      return Promise.reject(new Error("Unhandled URL"));
    });
  });

  it("opens disclaimer modal on first visit", async () => {
    render(<HomePage />);

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });
  });

  it("marks workspace as inert when modal is open", async () => {
    render(<HomePage />);

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    // Find the main workspace container (not the modal)
    const workspace = document.querySelector('.workspace-shell[inert]');
    expect(workspace).toBeInTheDocument();
  });

  it("removes inert from workspace after accepting disclaimer", async () => {
    const user = userEvent.setup();
    render(<HomePage />);

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    const acceptButton = screen.getByRole("button", { name: /I understand/i });
    await user.click(acceptButton);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    const workspace = document.querySelector('.workspace-shell[inert]');
    expect(workspace).not.toBeInTheDocument();
  });

  it("requires acknowledgement again on a new visit and does not persist it", async () => {
    const user = userEvent.setup();
    const firstVisit = render(<HomePage />);

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    const acceptButton = screen.getByRole("button", { name: /I understand/i });
    await user.click(acceptButton);

    expect(localStorage.getItem("trustlens_disclaimer_accepted")).toBeNull();
    firstVisit.unmount();
    render(<HomePage />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("ignores acknowledgement saved by an earlier version", async () => {
    localStorage.setItem("trustlens_disclaimer_accepted", JSON.stringify({ accepted: true }));
    render(<HomePage />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/health"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(document.querySelector("[inert]")).toBeInTheDocument();
  });

  it("requires acknowledgement after browser back-forward cache restoration", async () => {
    render(<HomePage />);
    await userEvent.click(screen.getByRole("button", { name: /I understand/i }));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
  });

  it("does not store claims or code in localStorage", async () => {
    const user = userEvent.setup();

    // Accept disclaimer first
    localStorage.setItem(
      "trustlens_disclaimer_accepted",
      JSON.stringify({ accepted: true, kbVersion: "legal_20240101_v1" })
    );

    render(<HomePage />);

    await userEvent.click(screen.getByRole("button", { name: /I understand/i }));

    // Type a claim (use the correct label from the component)
    await user.click(screen.getByRole("tab", { name: "Claim Lens" }));
    const claimInput = screen.getByRole("textbox", { name: /Claim/i });
    await user.type(claimInput, "This product cures cancer");

    expect(Object.keys(localStorage)).toHaveLength(0);
  });

  it("starts at home with three linked, accessible panels", async () => {
    localStorage.setItem(
      "trustlens_disclaimer_accepted",
      JSON.stringify({ accepted: true, kbVersion: "legal_20240101_v1" })
    );

    render(<HomePage />);

    await userEvent.click(screen.getByRole("button", { name: /I understand/i }));

    const tabs = screen.getAllByRole("tab");
    expect(tabs.map(tab => tab.textContent)).toEqual(["Home", "Claim Lens", "Code Lens"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Home" })).toHaveAttribute("id", "home-panel");
    expect(screen.queryByRole("textbox", { name: "Claim", exact: true })).not.toBeInTheDocument();
    for (const tab of tabs) {
      expect(document.getElementById(tab.getAttribute("aria-controls")!)!).toHaveAttribute("aria-labelledby", tab.id);
    }
  });

  it("switches tabs when clicked", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "trustlens_disclaimer_accepted",
      JSON.stringify({ accepted: true, kbVersion: "legal_20240101_v1" })
    );

    render(<HomePage />);

    await userEvent.click(screen.getByRole("button", { name: /I understand/i }));

    expect(screen.getByRole("tab", { name: "Home" })).toHaveAttribute("aria-selected", "true");

    // Click bias tab
    const biasTab = screen.getByRole("tab", { name: "Code Lens" });
    await user.click(biasTab);

    expect(biasTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Claim Lens" })).toHaveAttribute("aria-selected", "false");
  });

  it("displays the short legal notice in workspace", async () => {
    localStorage.setItem(
      "trustlens_disclaimer_accepted",
      JSON.stringify({ accepted: true, kbVersion: "legal_20240101_v1" })
    );

    render(<HomePage />);

    await userEvent.click(screen.getByRole("button", { name: /I understand/i }));

    const notices = screen.getAllByText(/This tool provides evidence-oriented research assistance, not legal advice/);
    expect(notices.length).toBeGreaterThan(0);
  });

  it("displays Evidence and Trust explanation in English", async () => {
    localStorage.setItem(
      "trustlens_disclaimer_accepted",
      JSON.stringify({ accepted: true, kbVersion: "legal_20240101_v1" })
    );

    render(<HomePage />);

    await userEvent.click(screen.getByRole("button", { name: /I understand/i }));

    expect(screen.getByText(/Evidence and Trust/i)).toBeInTheDocument();
  });

  it("displays footer with exact text", async () => {
    localStorage.setItem(
      "trustlens_disclaimer_accepted",
      JSON.stringify({ accepted: true, kbVersion: "legal_20240101_v1" })
    );

    render(<HomePage />);

    await waitFor(() => {
      expect(screen.getByText("This website was developed with assistance from Codex and Claude.")).toBeInTheDocument();
    });
  });

  it("fetches KB info on mount", async () => {
    render(<HomePage />);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith("/api/health");
    });
  });

  it.each(["cancel", "unmount"] as const)("aborts the pending audit on %s without another provider request", async action => {
    const user = userEvent.setup();
    let auditSignal: AbortSignal | undefined;
    const fetchMock = vi.mocked(global.fetch);
    const initial = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((...args) => {
      if (args[0] !== "/api/claim-review") return initial(...args);
      auditSignal = args[1]?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        auditSignal?.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true });
      });
    });
    const page = render(<HomePage />);
    await user.click(screen.getByRole("button", { name: /I understand/i }));
    await user.click(screen.getByRole("tab", { name: "Claim Lens" }));
    await user.type(screen.getByRole("textbox", { name: /Claim/i }), "Synthetic audit input");
    await user.click(screen.getByRole("button", { name: /Review Claim/i }));
    expect(auditSignal?.aborted).toBe(false);
    if (action === "cancel") await user.click(screen.getByRole("button", { name: "Cancel" }));
    else page.unmount();
    expect(auditSignal?.aborted).toBe(true);
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/claim-review")).toHaveLength(1);
    if (action === "cancel") {
      await waitFor(() => expect(screen.getByRole("button", { name: /Review Claim/i })).toBeEnabled());
    }
  });

  it("ignores obsolete dark preferences and offers only the language switch", async () => {
    localStorage.setItem("trustlens_theme", '"dark"');
    render(<HomePage />);
    await userEvent.click(screen.getByRole("button", { name: /I understand/i }));
    expect(document.documentElement.dataset.theme).not.toBe("dark");
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    expect(screen.getByRole("switch", { name: "Switch to Chinese" })).toBeInTheDocument();
  });

  it("navigates with full-area tiles, Enter/Space and roving arrow/Home/End keys without POST", async () => {
    const user = userEvent.setup();
    render(<HomePage />);
    await user.click(screen.getByRole("button", { name: "I understand" }));
    const claimTile = screen.getByRole("button", { name: /Open Claim Lens/ });
    claimTile.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("tabpanel", { name: "Claim Lens" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Claim Lens" })).toHaveFocus();
    const homeTab = screen.getByRole("tab", { name: "Home" });
    await user.click(homeTab);
    const codeTile = screen.getByRole("button", { name: /Open Code Lens/ });
    codeTile.focus();
    await user.keyboard(" ");
    expect(screen.getByRole("tabpanel", { name: "Code Lens" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Code Lens" })).toHaveFocus();
    const codeTab = screen.getByRole("tab", { name: "Code Lens" });
    codeTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(homeTab).toHaveFocus();
    await user.keyboard("{End}");
    expect(codeTab).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Claim Lens" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(homeTab).toHaveFocus();
    expect(screen.getAllByRole("tab").filter(tab => tab.tabIndex === 0)).toHaveLength(1);
    expect(vi.mocked(fetch).mock.calls.every(([url]) => url === "/api/health")).toBe(true);
  });

  it("pauses homepage breathing behind the notice and when leaving Home", async () => {
    render(<HomePage />);
    expect(document.querySelector(".hero-linework")).not.toHaveClass("hero-breathe");
    expect(document.querySelector(".feature-claim .lucide-scan-text")).not.toHaveClass("retrieval-breathe");
    await userEvent.click(screen.getByRole("button", { name: "I understand" }));
    expect(document.querySelector(".hero-linework")).toHaveClass("hero-breathe");
    expect(document.querySelector(".feature-claim .lucide-scan-text")).toHaveClass("retrieval-breathe");
    await userEvent.click(screen.getByRole("button", { name: /Open Claim Lens/ }));
    expect(document.querySelector(".hero-linework")).not.toHaveClass("hero-breathe");
    expect(document.querySelector(".feature-claim .lucide-scan-text")).not.toHaveClass("retrieval-breathe");
    await userEvent.click(screen.getByRole("tab", { name: "Home" }));
    expect(document.querySelector(".hero-linework")).toHaveClass("hero-breathe");
    expect(vi.mocked(fetch).mock.calls.every(([url]) => url === "/api/health")).toBe(true);
  });

  it.each(["claim", "bias"] as const)("preserves %s inputs and options across sections, but resets on remount", async kind => {
    const user = userEvent.setup();
    const page = render(<HomePage />);
    await user.click(screen.getByRole("button", { name: "I understand" }));
    await user.click(screen.getByRole("tab", { name: kind === "claim" ? "Claim Lens" : "Code Lens" }));
    await fillWorkflow(user, kind);
    await user.click(screen.getByRole("tab", { name: "Home" }));
    await user.click(screen.getByRole("tab", { name: kind === "claim" ? "Code Lens" : "Claim Lens" }));
    await user.click(screen.getByRole("tab", { name: kind === "claim" ? "Claim Lens" : "Code Lens" }));
    assertWorkflowInputs(kind);
    expect(Object.keys(localStorage)).toHaveLength(0);
    page.unmount();
    render(<HomePage />);
    await user.click(screen.getByRole("button", { name: "I understand" }));
    await user.click(screen.getByRole("tab", { name: kind === "claim" ? "Claim Lens" : "Code Lens" }));
    expect(screen.getByRole("textbox", { name: kind === "claim" ? "Claim" : "Code", exact: true })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Provider" })).toHaveValue(kind === "claim" ? "grok" : "openai_codex_compatible");
  });

  it.each([
    ["claim", "success"], ["claim", "error"], ["claim", "configuration"],
    ["bias", "success"], ["bias", "error"], ["bias", "configuration"],
  ] as const)("keeps one pending %s request and its %s result when completed away", async (kind, outcome) => {
    const user = userEvent.setup();
    let resolve!: (response: Response) => void;
    let signal: AbortSignal | undefined;
    const initial = vi.mocked(fetch).getMockImplementation()!;
    const endpoint = kind === "claim" ? "/api/claim-review" : "/api/bias-review";
    vi.mocked(fetch).mockImplementation((...args) => {
      if (args[0] !== endpoint) return initial(...args);
      signal = args[1]?.signal ?? undefined;
      return new Promise<Response>(done => { resolve = done; });
    });
    render(<HomePage />);
    await user.click(screen.getByRole("button", { name: "I understand" }));
    const tabName = kind === "claim" ? "Claim Lens" : "Code Lens";
    await user.click(screen.getByRole("tab", { name: tabName }));
    await fillWorkflow(user, kind);
    await user.click(screen.getByRole("button", { name: kind === "claim" ? "Review Claim" : "Review Code" }));
    await user.click(screen.getByRole("tab", { name: "Home" }));
    await user.click(screen.getByRole("tab", { name: kind === "claim" ? "Code Lens" : "Claim Lens" }));
    await user.click(screen.getByRole("tab", { name: tabName }));
    assertWorkflowInputs(kind);
    expect(screen.getByRole("button", { name: "Reviewing..." })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: kind === "claim" ? "Claim" : "Code", exact: true })).toBeDisabled();
    if (kind === "claim") expect(signal?.aborted).toBe(false);
    await user.click(screen.getByRole("tab", { name: "Home" }));
    const text = `${kind} ${outcome} retained`;
    const data = outcome === "success" ? (kind === "claim" ? claimSuccess(text) : biasResponse("completed", text))
      : outcome === "configuration" ? (kind === "claim" ? {
        error: { code: "PROVIDER_NOT_CONFIGURED", message: text, request_id: "test" }, preview: null, mockFixturesAvailable: true,
      } : biasResponse("configuration_error", text))
      : { error: { code: "PROVIDER_ERROR", message: text, request_id: "test" } };
    await act(async () => resolve({ ok: outcome === "success", status: outcome === "success" ? 200 : outcome === "configuration" ? 503 : 502, json: async () => data } as Response));
    await user.click(screen.getByRole("tab", { name: tabName }));
    expect(screen.getByText(outcome === "error" && kind === "claim" ? `${text} (PROVIDER_ERROR)` : text)).toBeVisible();
    expect(screen.getByRole("button", { name: kind === "claim" ? "Review Claim" : "Review Code" })).toBeEnabled();
    assertWorkflowInputs(kind);
    const calls = vi.mocked(fetch).mock.calls.filter(([url]) => url === endpoint);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]![1]!.body as string)).toMatchObject(kind === "claim" ? {
      claim: "Claim preserved", jurisdiction: "EU", claimDate: "2026-01-01", companyName: "Example company", language: "en", provider: "openai_codex_compatible", includeHumanitiesContext: true, includeEnterpriseWebEvidence: true, responseLanguage: "en",
    } : { code: "const preserved = true;", programmingLanguage: "JavaScript", targetUsers: "Global users", productContext: "Checkout", provider: "claude", responseLanguage: "en" });
    if (kind === "claim") expect(signal?.aborted).toBe(false);
  });
});

async function fillWorkflow(user: ReturnType<typeof userEvent.setup>, kind: "claim" | "bias") {
  await user.type(screen.getByRole("textbox", { name: kind === "claim" ? "Claim" : "Code", exact: true }), kind === "claim" ? "Claim preserved" : "const preserved = true;");
  await user.selectOptions(screen.getByRole("combobox", { name: "Provider" }), kind === "claim" ? "openai_codex_compatible" : "claude");
  if (kind === "claim") {
    await user.selectOptions(screen.getByRole("combobox", { name: "Jurisdiction" }), "EU");
    await user.type(screen.getByLabelText("Claim Date (optional)"), "2026-01-01");
    await user.type(screen.getByRole("textbox", { name: "Company Name (optional)" }), "Example company");
    await user.selectOptions(screen.getByRole("combobox", { name: "Language" }), "en");
    await user.click(screen.getByRole("checkbox", { name: /Include humanities context/ }));
    await user.click(screen.getByRole("checkbox", { name: "Search public web for enterprise evidence" }));
  } else {
    await user.type(screen.getByRole("textbox", { name: "Programming Language (optional)" }), "JavaScript");
    await user.type(screen.getByRole("textbox", { name: "Target Users (optional)" }), "Global users");
    await user.type(screen.getByRole("textbox", { name: "Product Context (optional)" }), "Checkout");
  }
}

function assertWorkflowInputs(kind: "claim" | "bias") {
  const panel = within(screen.getByRole("tabpanel", { name: kind === "claim" ? "Claim Lens" : "Code Lens" }));
  expect(panel.getByRole("textbox", { name: kind === "claim" ? "Claim" : "Code", exact: true })).toHaveValue(kind === "claim" ? "Claim preserved" : "const preserved = true;");
  expect(panel.getByRole("combobox", { name: "Provider" })).toHaveValue(kind === "claim" ? "openai_codex_compatible" : "claude");
  if (kind === "claim") {
    expect(panel.getByRole("combobox", { name: "Jurisdiction" })).toHaveValue("EU");
    expect(panel.getByLabelText("Claim Date (optional)")).toHaveValue("2026-01-01");
    expect(panel.getByRole("textbox", { name: "Company Name (required for web evidence)" })).toHaveValue("Example company");
    expect(panel.getByRole("combobox", { name: "Language" })).toHaveValue("en");
    expect(panel.getAllByRole("checkbox").every(box => (box as HTMLInputElement).checked)).toBe(true);
  } else {
    expect(panel.getByRole("textbox", { name: "Programming Language (optional)" })).toHaveValue("JavaScript");
    expect(panel.getByRole("textbox", { name: "Target Users (optional)" })).toHaveValue("Global users");
    expect(panel.getByRole("textbox", { name: "Product Context (optional)" })).toHaveValue("Checkout");
  }
}

function biasResponse(status: BiasReviewResponse["status"], text: string): BiasReviewResponse {
  return { status, overall_assessment: text, findings: [], limitations: [], evaluation_dataset_notes: [] };
}

function claimSuccess(summary: string): ClaimReviewResponse {
  return {
    status: "insufficient_evidence", risk_level: "medium", claim_type: "other", claim: "Claim preserved", jurisdiction: "EU", as_of_date: "2026-01-01", summary,
    layers: { legal: { status: "not_ready", evidence: [], missing_evidence: [], limitations: [] }, enterprise: { status: "not_ready", evidence: [], missing_evidence: [], limitations: [] }, humanities: { status: "not_ready", evidence: [], missing_evidence: [], limitations: [] } },
    supporting_evidence: [], conflicting_evidence: [], missing_evidence: [], applicable_rules: [], human_review_actions: [], limitations: [], knowledge_base_version: "test",
    retrieval_trace: { rounds: 0, normalized_queries: [], tool_calls: [], filtered_counts: {}, citation_validation: { total_cited: 0, valid: 0, dropped_not_returned: 0, dropped_quote_mismatch: 0, dropped_length: 0 }, stop_reason: "test", provider_usage: null },
  };
}
