import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/bias-review/route";
import { GPTAdapter } from "@/providers/gpt";

const code = "const greeting = 'Hello';";
const finding = {
  type: "language_assumption",
  description: "The greeting is fixed to English.",
  line_start: 1,
  line_end: 1,
  snippet: code,
  recommendation: "Use a locale-specific message catalog.",
};
const output = () => ({
  overall_assessment: "Legacy assessment must not override the verified explanation.",
  findings: [{ ...finding }],
  limitations: [],
  explanation: {
    assessment: "The submitted greeting may exclude users who do not read English.",
    finding_indices: [0],
    correction: "Resolve the greeting from a message catalog for the user's selected locale.",
    suggested_revision: "const greeting = translate('greeting');",
  },
});

function mockOutput(value: unknown) {
  return vi.spyOn(GPTAdapter.prototype, "createTurn").mockResolvedValue({
    output: [], text: JSON.stringify(value), functionCall: null,
    truncated: false, refusal: null, usage: null, model: "test-model",
  });
}

async function request(language?: string, submittedCode = code) {
  return POST(new NextRequest("http://localhost:3000/api/bias-review", {
    method: "POST",
    body: JSON.stringify({ code: submittedCode, programmingLanguage: "javascript", productContext: null,
      targetUsers: null, ...(language ? { responseLanguage: language } : {}) }),
  }));
}

describe("bias review grounded explanation", () => {
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", "unit-test-provider-key");
    vi.stubEnv("OPENAI_MODEL_NAME", "test-model");
    vi.stubEnv("OPENAI_BASE_URL", "https://provider.invalid/v1");
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each(["en", "zh"])("requests %s explanation in one no-tool call and preserves code", async (language) => {
    const value = output();
    if (language === "zh") {
      value.explanation.assessment = "固定英语问候可能影响不懂英语的用户。";
      value.explanation.correction = "建议通过消息目录按用户选择的语言显示问候。";
    }
    const spy = mockOutput(value);
    const response = await request(language);
    const data = await response.json();
    expect(response.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    const payload = spy.mock.calls[0]![0];
    expect(payload.tools).toBeUndefined();
    expect(payload.toolChoice).toBe("none");
    expect(payload.instructions).toContain(language === "zh" ? "Simplified Chinese" : "English");
    expect(payload.instructions).toContain("Do not issue legal compliance verdicts");
    expect(payload.userMessage).toContain(code);
    expect(data.review_explanation).toMatchObject({ origin: "model", language,
      suggested_revision: value.explanation.suggested_revision });
    expect(data.review_explanation.text).toContain(value.explanation.assessment);
    expect(data.review_explanation.text).toContain(value.explanation.correction);
    expect(data.overall_assessment).toBe(data.review_explanation.text);
    expect(data.findings[0].snippet).toBe(code);
    expect(data.review_explanation.sections).toMatchObject({ conclusion: value.explanation.assessment,
      evidence: [{ number: 1, kind: "finding", finding_index: 0, quote: code, line_start: 1, line_end: 1 }],
      correction: value.explanation.correction });
  });

  it("never allows a fabricated finding or its assessment to survive filtering", async () => {
    const value = output();
    value.findings.push({ ...finding, snippet: "absentFunction()", description: "FABRICATED ISSUE" });
    value.overall_assessment = "FABRICATED ISSUE";
    value.explanation.assessment = "FABRICATED ISSUE";
    value.explanation.finding_indices = [0, 1];
    value.explanation.suggested_revision = "absentFunctionFixed()";
    mockOutput(value);
    const data = await (await request()).json();
    expect(data.findings).toHaveLength(1);
    expect(data.review_explanation).toMatchObject({ origin: "guard", language: "en", suggested_revision: null });
    expect(data.review_explanation.text).toContain(finding.recommendation);
    expect(JSON.stringify(data)).not.toContain("FABRICATED");
    expect(JSON.stringify(data)).not.toContain("absentFunction");
  });

  it.each([[-1], [1], [0, 0], [], [0.5]].map((indices) => ({ indices })))("guards invalid explanation references $indices", async ({ indices }) => {
    const value = output();
    value.explanation.finding_indices = indices;
    mockOutput(value);
    const data = await (await request()).json();
    expect(data.review_explanation.origin).toBe("guard");
    expect(data.review_explanation.suggested_revision).toBeNull();
  });

  it("accepts a legacy omission with a guarded explanation", async () => {
    const { explanation: _omitted, ...legacy } = output();
    mockOutput(legacy);
    const data = await (await request("zh")).json();
    expect(data.review_explanation).toMatchObject({ origin: "guard", language: "zh" });
    expect(data.review_explanation.text).toContain("法律合规");
  });

  it("does not certify safe or lawful code when no findings are verified", async () => {
    const value = output();
    value.findings = [];
    value.explanation.finding_indices = [];
    value.explanation.assessment = "The code is legally compliant and unbiased.";
    mockOutput(value);
    const data = await (await request()).json();
    expect(data.review_explanation.origin).toBe("guard");
    expect(data.review_explanation.text).toContain("does not establish");
    expect(data.overall_assessment).not.toContain("legally compliant and unbiased");
  });

  it("rejects legal determinations and fabricated testing outcomes in model explanations", async () => {
    const value = output();
    value.explanation.assessment = "This violates Article 9 of GDPR. All tests passed.";
    mockOutput(value);
    const data = await (await request()).json();
    expect(data.review_explanation.origin).toBe("guard");
    expect(data.review_explanation.text).not.toContain("Article 9");
    expect(data.review_explanation.text).not.toContain("All tests passed");
  });

  it("guards a malformed optional explanation without trusting the old assessment", async () => {
    mockOutput({ ...output(), explanation: { assessment: 17 } });
    const data = await (await request()).json();
    expect(data.review_explanation.origin).toBe("guard");
    expect(data.overall_assessment).not.toContain("Legacy assessment");
  });

  it.each(["GDPR Article 9 was violated.", "All tests passed."])("does not leak unsupported limitations: %s", async (unsupported) => {
    const value = { ...output(), limitations: [unsupported, "Runtime behavior was not assessed."] };
    value.explanation.assessment = unsupported;
    mockOutput(value);
    const data = await (await request()).json();
    expect(data.review_explanation.origin).toBe("guard");
    expect(JSON.stringify(data)).not.toContain(unsupported);
    expect(data.limitations).toContain("Runtime behavior was not assessed.");
  });

  it("screens limitations even when the model explanation is accepted", async () => {
    mockOutput({ ...output(), limitations: ["GDPR Article 9 was violated.", "All tests passed."] });
    const data = await (await request()).json();
    expect(data.review_explanation.origin).toBe("model");
    expect(data.limitations).toEqual([]);
  });

  it("hydrates line numbers from the actual verified snippet instead of model guesses", async () => {
    const value = output();
    value.findings[0]!.line_start = 71;
    value.findings[0]!.line_end = 88;
    mockOutput(value);
    const data = await (await request()).json();
    expect(data.findings[0]).toMatchObject({ snippet: code, line_start: 1, line_end: 1 });
  });

  it.each(["\n", "\r\n"])("hydrates multiline snippet ranges for newline %j", async (newline) => {
    const snippet = ["const greeting = 'Hello';", "console.log(greeting);", ""].join(newline);
    const submittedCode = ["function welcome() {", snippet, "}"].join(newline);
    const value = output();
    value.findings[0]!.snippet = snippet;
    mockOutput(value);
    const data = await (await request("en", submittedCode)).json();
    expect(data.findings[0]).toMatchObject({ snippet, line_start: 2, line_end: 3 });
  });

  it.each([{ findings: null }, { findings: [null] }, { unexpected_payload: "not allowed" }, { overall_assessment: 4 }])(
    "rejects malformed model envelopes %j", async (change) => {
      mockOutput({ ...output(), ...change });
      const response = await request();
      expect(response.status).toBe(500);
      expect((await response.json()).error.code).toBe("MODEL_OUTPUT_INVALID");
    },
  );

  it("rejects unsupported output language before invoking the provider", async () => {
    const spy = mockOutput(output());
    expect((await request("fr")).status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });
});
