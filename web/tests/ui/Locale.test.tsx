import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import HomePage from "@/app/page";
import PrivacyPage from "@/app/privacy/page";
import NotFound from "@/app/not-found";
import { UiPreferencesProvider } from "@/components/UiPreferences";
import { BiasReviewResult } from "@/components/BiasReviewResult";
import { DisplayControls } from "@/components/DisplayControls";

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ json: async () => ({ status: "healthy", retrieval: { pointer: { data_root_name: "test", built_at: "2026-01-01" } } }) }));
});
afterEach(() => vi.unstubAllGlobals());

it("keeps keyboard focus within the modal, including its language switch", async () => {
  render(<UiPreferencesProvider><HomePage /></UiPreferencesProvider>);
  const user = userEvent.setup();
  const accept = screen.getByRole("button", { name: "I understand" });
  expect(accept).toHaveFocus();
  await user.tab();
  expect(within(screen.getByRole("dialog")).getByRole("switch")).toHaveFocus();
  await user.tab({ shift: true });
  expect(accept).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

it("switches the modal and workspace to Chinese without losing form content or calling providers", async () => {
  const user = userEvent.setup();
  render(<UiPreferencesProvider><HomePage /></UiPreferencesProvider>);
  await user.click(within(screen.getByRole("dialog")).getByRole("switch", { name: "Switch to Chinese" }));
  expect(screen.getByRole("heading", { name: "法律声明" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "我已知悉" }));
  expect(document.documentElement.lang).toBe("zh-Hans");
  expect(localStorage.getItem("trustlens_locale")).toBe('"zh"');
  expect(screen.getByRole("heading", { name: "TrustLens 立信审计台" })).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "声明透镜" }));
  await user.type(screen.getByRole("textbox", { name: "声明内容", exact: true }), "保留原文 ABC");
  await user.click(screen.getByRole("switch", { name: "切换为英文" }));
  expect(screen.getByRole("textbox", { name: "Claim", exact: true })).toHaveValue("保留原文 ABC");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "Code Lens" }));
  await user.type(screen.getByRole("textbox", { name: "Code", exact: true }), 'const 中文 = "hello";');
  await user.click(screen.getByRole("switch", { name: "Switch to Chinese" }));
  expect(screen.getByRole("textbox", { name: "代码", exact: true })).toHaveValue('const 中文 = "hello";');
  expect(screen.getByRole("button", { name: "审查代码" })).toBeInTheDocument();
  expect(vi.mocked(fetch).mock.calls.every(([url]) => url === "/api/health")).toBe(true);
});

it("restores language while ignoring the obsolete theme and preserving the notice", async () => {
  localStorage.setItem("trustlens_locale", '"zh"');
  localStorage.setItem("trustlens_theme", '"dark"');
  render(<UiPreferencesProvider><HomePage /></UiPreferencesProvider>);
  await userEvent.click(await screen.findByRole("button", { name: "我已知悉" }));
  const controls = screen.getAllByRole("switch");
  expect(controls.map(el => el.getAttribute("aria-label"))).toEqual(["切换为英文"]);
  await userEvent.click(controls[0]!);
  expect(document.documentElement.dataset.theme).not.toBe("dark");
  expect(document.documentElement.lang).toBe("en");
});

it("localizes result labels while preserving returned analysis, snippets and model identity", async () => {
  render(<UiPreferencesProvider><DisplayControls /><BiasReviewResult result={{ status: "completed", overall_assessment: "Original model text", model_used: "claude-sonnet-5-5", findings: [{ type: "language_assumption", description: "Original finding", line_start: 1, line_end: 1, snippet: 'const 语言 = "English";', recommendation: "Original recommendation" }], limitations: ["Original limitation"], evaluation_dataset_notes: ["offline-only"] }} /></UiPreferencesProvider>);
  await userEvent.click(screen.getByRole("switch", { name: "Switch to Chinese" }));
  expect(screen.getByRole("heading", { name: "总体评估" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "语言假设" })).toBeInTheDocument();
  expect(screen.getByText('const 语言 = "English";')).toBeInTheDocument();
  expect(screen.getByText("Original model text")).toBeInTheDocument();
  expect(screen.getByText("调用模型： Claude 5.5 sonnet")).toBeInTheDocument();
});

it.each([[PrivacyPage, "隐私与数据处理"], [NotFound, "404"]] as const)("localizes public page %s", async (Page, title) => {
  render(<UiPreferencesProvider><Page /></UiPreferencesProvider>);
  await userEvent.click(screen.getByRole("switch", { name: "Switch to Chinese" }));
  expect(screen.getByRole("heading", { name: title, exact: true })).toBeInTheDocument();
  expect(screen.getByText("本网站由 Codex 与 Claude 辅助开发。")).toBeInTheDocument();
});

it("captures each submission's interface language separately from the original claim language and code", async () => {
  vi.mocked(fetch).mockImplementation(async (url) => ({
    ok: true, status: 200,
    json: async () => url === "/api/health" ? { status: "healthy" }
      : url === "/api/claim-review" ? { error: { code: "PROVIDER_NOT_CONFIGURED", message: "Not configured" }, preview: null }
      : { status: "completed", overall_assessment: "Code assessment", findings: [], limitations: [], evaluation_dataset_notes: [],
          review_explanation: { text: "English response stays in English", suggested_revision: null, language: "en", origin: "model" } },
    ...(url === "/api/claim-review" ? { ok: false, status: 503 } : {}),
  }) as Response);
  const user = userEvent.setup();
  render(<UiPreferencesProvider><HomePage /></UiPreferencesProvider>);
  await user.click(screen.getByRole("button", { name: "I understand" }));
  await user.click(screen.getByRole("tab", { name: "Claim Lens" }));
  await user.type(screen.getByRole("textbox", { name: "Claim", exact: true }), "This product may help.");
  await user.selectOptions(screen.getByRole("combobox", { name: "Language", exact: true }), "en");
  await user.click(screen.getByRole("switch", { name: "Switch to Chinese" }));
  await user.click(screen.getByRole("button", { name: "审查声明" }));
  await waitFor(() => expect(screen.getByText("Not configured")).toBeInTheDocument());
  const claimCall = vi.mocked(fetch).mock.calls.find(([url]) => url === "/api/claim-review")!;
  expect(JSON.parse(claimCall[1]!.body as string)).toMatchObject({
    claim: "This product may help.", language: "en", responseLanguage: "zh",
  });
  await user.click(screen.getByRole("tab", { name: "代码透镜" }));
  const originalCode = '// 保留原文\nconst 语言 = "中文";';
  await user.type(screen.getByRole("textbox", { name: "代码", exact: true }), originalCode);
  await user.click(screen.getByRole("switch", { name: "切换为英文" }));
  await user.click(screen.getByRole("button", { name: "Review Code" }));
  await screen.findByText("English response stays in English");
  const biasCall = vi.mocked(fetch).mock.calls.find(([url]) => url === "/api/bias-review")!;
  expect(JSON.parse(biasCall[1]!.body as string)).toMatchObject({ code: originalCode, responseLanguage: "en" });
  const callsBeforeLocaleChange = vi.mocked(fetch).mock.calls.length;
  await user.click(screen.getByRole("switch", { name: "Switch to Chinese" }));
  expect(screen.getByText("English response stays in English")).toBeInTheDocument();
  expect(vi.mocked(fetch).mock.calls).toHaveLength(callsBeforeLocaleChange);
});
