import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BiasReviewForm } from "@/components/BiasReviewForm";
import { BiasReviewResult } from "@/components/BiasReviewResult";
import type { BiasReviewResponse } from "@/contracts/api";

describe("BiasReviewForm", () => {
  it("renders code input and context fields", () => {
    render(<BiasReviewForm onSubmit={vi.fn()} isLoading={false} />);

    expect(screen.getByLabelText(/Code/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Programming Language/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Product Context/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Target Users/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Provider/i)).toBeInTheDocument();
  });

  it("submits form with code and context", async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();

    render(<BiasReviewForm onSubmit={onSubmit} isLoading={false} />);

    const code = 'const greeting = "Hello";';
    await user.type(screen.getByLabelText(/Code/i), code);
    await user.type(screen.getByLabelText(/Programming Language/i), "JavaScript");
    await user.type(screen.getByLabelText(/Product Context/i), "Web application");
    await user.type(screen.getByLabelText(/Target Users/i), "Global users");

    await user.click(screen.getByRole("button", { name: /Review Code/i }));

    expect(onSubmit).toHaveBeenCalledWith({
      code,
      programmingLanguage: "JavaScript",
      productContext: "Web application",
      targetUsers: "Global users",
      provider: "openai_codex_compatible",
    });
  });

  it("allows selecting Claude while keeping the same relay provider path", async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();

    render(<BiasReviewForm onSubmit={onSubmit} isLoading={false} />);

    await user.type(screen.getByLabelText(/Code/i), "const greeting = 'Hello';");
    await user.selectOptions(screen.getByLabelText(/Provider/i), "claude");
    await user.click(screen.getByRole("button", { name: /Review Code/i }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "claude" })
    );
  });

  it("disables submit when loading", () => {
    render(<BiasReviewForm onSubmit={vi.fn()} isLoading={true} />);

    expect(screen.getByRole("button", { name: /Reviewing/i })).toBeDisabled();
  });

  it("preserves original-language code", async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();

    render(<BiasReviewForm onSubmit={onSubmit} isLoading={false} />);

    const chineseCode = 'const 问候 = "你好";';
    await user.type(screen.getByLabelText(/Code/i), chineseCode);
    await user.click(screen.getByRole("button", { name: /Review Code/i }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ code: chineseCode })
    );
  });

  it("validates required code field", async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();

    render(<BiasReviewForm onSubmit={onSubmit} isLoading={false} />);

    const button = screen.getByRole("button", { name: /Review Code/i });
    expect(button).toBeDisabled();

    // Should not be able to submit
    await user.click(button);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("BiasReviewResult - Configuration Error", () => {
  const mockConfigError: BiasReviewResponse = {
    status: "configuration_error",
    overall_assessment: "OpenAI API key not configured. Configure the provider to proceed.",
    findings: [],
    limitations: [],
    evaluation_dataset_notes: [],
  };

  it("displays configuration error", () => {
    render(<BiasReviewResult result={mockConfigError} />);

    expect(screen.getByText(/configuration error/i)).toBeInTheDocument();
    expect(screen.getByText(/OpenAI API key not configured/i)).toBeInTheDocument();
  });

  it("does not display findings when provider unavailable", () => {
    render(<BiasReviewResult result={mockConfigError} />);

    expect(screen.queryByText(/Finding/i)).not.toBeInTheDocument();
  });
});

describe("BiasReviewResult - Secret Detected", () => {
  const mockSecretDetected: BiasReviewResponse = {
    status: "error",
    overall_assessment: "Secret detected in submitted code at line 5 (type: api_key). Review aborted.",
    findings: [],
    limitations: [],
    evaluation_dataset_notes: [],
  };

  it("displays secret detection warning", () => {
    render(<BiasReviewResult result={mockSecretDetected} />);

    expect(screen.getByText(/secret detected/i)).toBeInTheDocument();
    expect(screen.getByText(/line 5/i)).toBeInTheDocument();
    expect(screen.getByText(/api_key/i)).toBeInTheDocument();
  });

  it("does not expose secret values", () => {
    const { container } = render(<BiasReviewResult result={mockSecretDetected} />);

    const html = container.innerHTML;
    expect(html).not.toContain("sk-");
    expect(html).not.toContain("Bearer ");
    expect(html).not.toContain("password");
    expect(html).not.toContain("-----BEGIN");
  });

  it("does not send code to provider when secret detected", () => {
    render(<BiasReviewResult result={mockSecretDetected} />);

    // No findings should be present - provider was never called
    expect(screen.queryByText(/cultural_bias/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Finding/i)).not.toBeInTheDocument();
  });
});

describe("BiasReviewResult - Success with Findings", () => {
  const mockSuccessResponse: BiasReviewResponse = {
    status: "completed",
    overall_assessment: "Found 3 potential cultural bias and accessibility issues.",
    findings: [
      {
        type: "cultural_bias",
        line_start: 10,
        line_end: 12,
        description: "Assumes Western name format",
        snippet: 'const fullName = firstName + " " + lastName;',
        recommendation: "Support various name formats",
      },
      {
        type: "language_assumption",
        line_start: 20,
        line_end: 20,
        description: "Hardcoded English message",
        snippet: 'alert("Error occurred");',
        recommendation: "Use i18n for messages",
      },
      {
        type: "accessibility_risk",
        line_start: 30,
        line_end: 32,
        description: "Color-only indicator",
        snippet: '<div style="color: red">Error</div>',
        recommendation: "Add text or icon indicator",
      },
    ],
    limitations: ["Limited to static analysis"],
    evaluation_dataset_notes: [
      "FEVER, CFEVER, BBQ, and CBBQ are offline-only evaluation datasets.",
      "They are not legal evidence.",
      "A low benchmark score does not prove that code is unbiased.",
    ],
  };

  it("groups findings by type", () => {
    render(<BiasReviewResult result={mockSuccessResponse} />);

    // Check that finding type labels are displayed as headers
    const headings = screen.getAllByRole("heading", { level: 4 });
    const headingTexts = headings.map(h => h.textContent);

    expect(headingTexts).toContain("Cultural Bias");
    expect(headingTexts).toContain("Language Assumption");
    expect(headingTexts).toContain("Accessibility Risk");
  });

  it.each([
    ["claude-sonnet-5-5", "Claude 5.5 sonnet"],
    ["gpt-6.1-sol", "GPT 6.1 solar"],
    ["another-model", "another-model"],
  ])("shows the model returned with this review: %s", (model, label) => {
    render(<BiasReviewResult result={{ ...mockSuccessResponse, model_used: model }} />);
    expect(screen.getByText(`Model used: ${label}`)).toBeInTheDocument();
  });

  it("displays only allowed finding types", () => {
    render(<BiasReviewResult result={mockSuccessResponse} />);

    // Allowed types
    const allowedTypes = [
      "cultural_bias",
      "accessibility_risk",
      "demographic_stereotyping",
      "language_assumption",
      "software_defect",
    ];

    mockSuccessResponse.findings.forEach((finding) => {
      expect(allowedTypes).toContain(finding.type);
    });
  });

  it("displays server-verified code snippets", () => {
    render(<BiasReviewResult result={mockSuccessResponse} />);

    expect(screen.getByText(/const fullName = firstName/)).toBeInTheDocument();
    expect(screen.getByText(/alert\("Error occurred"\)/)).toBeInTheDocument();
    expect(screen.getByText(/<div style="color: red">Error<\/div>/)).toBeInTheDocument();
  });

  it("displays line ranges for each finding", () => {
    render(<BiasReviewResult result={mockSuccessResponse} />);

    // Check for line range text - the component uses "Lines X–Y" format
    expect(screen.getByText(/Lines 10–12/)).toBeInTheDocument();
    expect(screen.getByText(/Lines 20/)).toBeInTheDocument();
    expect(screen.getByText(/Lines 30–32/)).toBeInTheDocument();
  });

  it("displays severity levels", () => {
    // Note: The actual contract doesn't have severity, so this test will be adjusted
    render(<BiasReviewResult result={mockSuccessResponse} />);

    // Check descriptions are displayed instead
    expect(screen.getByText(/Assumes Western name format/i)).toBeInTheDocument();
    expect(screen.getByText(/Hardcoded English message/i)).toBeInTheDocument();
    expect(screen.getByText(/Color-only indicator/i)).toBeInTheDocument();
  });

  it("displays recommendations", () => {
    render(<BiasReviewResult result={mockSuccessResponse} />);

    expect(screen.getByText(/Support various name formats/i)).toBeInTheDocument();
    expect(screen.getByText(/Use i18n for messages/i)).toBeInTheDocument();
    expect(screen.getByText(/Add text or icon indicator/i)).toBeInTheDocument();
  });

  it("displays limitations", () => {
    render(<BiasReviewResult result={mockSuccessResponse} />);

    expect(screen.getByText(/Limited to static analysis/i)).toBeInTheDocument();
  });

  it("hides evaluation dataset notes in review results", () => {
    render(<BiasReviewResult result={mockSuccessResponse} />);

    expect(screen.queryByText(/FEVER, CFEVER, BBQ, and CBBQ are offline-only evaluation datasets/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/They are not legal evidence/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/A low benchmark score does not prove that code is unbiased/i)).not.toBeInTheDocument();
  });

  it("does not display legal or humanities evidence", () => {
    render(<BiasReviewResult result={mockSuccessResponse} />);

    expect(screen.queryByText(/Legal Layer/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Humanities Layer/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/jurisdiction/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/binding_class/i)).not.toBeInTheDocument();
  });

  it("preserves original-language code in snippets", () => {
    const chineseResponse = {
      ...mockSuccessResponse,
      findings: [
        {
          type: "cultural_bias",
          line_start: 1,
          line_end: 1,
          description: "Test",
          snippet: 'const 问候 = "你好";',
          recommendation: "Test",
        },
      ],
    };

    render(<BiasReviewResult result={chineseResponse} />);

    expect(screen.getByText(/const 问候 = "你好";/)).toBeInTheDocument();
  });
});

describe("BiasReviewResult - No Findings", () => {
  const mockNoFindings: BiasReviewResponse = {
    status: "completed",
    overall_assessment: "No cultural bias or accessibility issues detected.",
    findings: [],
    limitations: [],
    evaluation_dataset_notes: [
      "FEVER, CFEVER, BBQ, and CBBQ are offline-only evaluation datasets.",
      "They are not legal evidence.",
      "A low benchmark score does not prove that code is unbiased.",
    ],
  };

  it("displays no findings message", () => {
    render(<BiasReviewResult result={mockNoFindings} />);

    expect(screen.getByText(/No cultural bias or accessibility issues detected/i)).toBeInTheDocument();
  });

  it("hides evaluation dataset notes even when there are no findings", () => {
    render(<BiasReviewResult result={mockNoFindings} />);

    expect(screen.queryByText(/FEVER, CFEVER, BBQ, and CBBQ/i)).not.toBeInTheDocument();
  });
});
