import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClaimReviewResult } from "@/components/ClaimReviewResult";
import type { ClaimReviewResponse } from "@/contracts/api";
import type { EvidenceItem, LayerResult } from "@/contracts/evidence";

const empty: LayerResult = { status: "no_evidence", evidence: [], limitations: [], missing_evidence: [] };
function item(text: string, id = "h1"): EvidenceItem {
  return { chunk_id: id, document_id: "document", source_id: "source", title: "Humanities text",
    locator: "C23 §3", text, layer: "humanities", integrity: "verified",
    official_url: "https://sunnah.com/bukhari", model_quote: null } as EvidenceItem;
}
function response(evidence: EvidenceItem[], selected = true): ClaimReviewResponse {
  return {
    status: "insufficient_evidence", risk_level: "informational", claim_type: "general_claim",
    claim: "Trust", jurisdiction: "CN", as_of_date: null, summary: "Review unchanged.",
    layers: { legal: empty, enterprise: empty, humanities: { ...empty, status: "evidence_found", evidence,
      ...(selected ? { excerpt_selection: { status: "selected", model_used: "test-model",
        excerpts: evidence.map(e => ({ chunk_id: e.chunk_id, start: 0, end: e.text.length, text: e.text })) } } : {}) } },
    supporting_evidence: [], conflicting_evidence: [], missing_evidence: [], applicable_rules: [],
    human_review_actions: [], limitations: [], knowledge_base_version: "test",
    retrieval_trace: { rounds: 1, normalized_queries: [], tool_calls: [], filtered_counts: {},
      citation_validation: { total_cited: 0, valid: 0, dropped_not_returned: 0, dropped_quote_mismatch: 0, dropped_length: 0 },
      stop_reason: "complete", provider_usage: null },
  };
}
function humanities() { return screen.getByText("Humanities Layer").closest("section")!; }

describe("humanities display-only block filtering", () => {
  it("removes the entire C23 bibliography from excerpts and the expanded passage", async () => {
    const text = '## 四、与"信"主题的关联（供报告引用）\n\n诚实与守信是信任的基础。\n\n' +
      '================================================================\n# 来源参考\n================================================================\n' +
      '- Sahih al-Bukhari: https://sunnah.com/bukhari （条目 33, 2079）\n' +
      '- 中文译本参考：布哈里圣训实录（祁学义译，宗教文化出版社）\n' +
      '- 《古兰经》马坚译本：https://quran.com/2:282';
    const data = response([item(text)]);
    const before = JSON.stringify(data);
    render(<ClaimReviewResult result={data} isConfigError={false} />);
    const section = humanities();
    await userEvent.click(within(section).getByText("View original passage"));
    expect(section.textContent).toContain("诚实与守信是信任的基础。");
    for (const noise of ["====", "来源参考", "Sahih al-Bukhari:", "中文译本", "祁学义", "宗教文化出版社", "马坚译本", "quran.com"]) {
      expect(section.textContent).not.toContain(noise);
    }
    // Preserve the separately supplied official link and the unmodified API response.
    expect(within(section).getByRole("link")).toHaveAttribute("href", "https://sunnah.com/bukhari");
    expect(JSON.stringify(data)).toBe(before);
  });

  it("removes a whole metadata-only card in both modern and legacy responses", () => {
    const data = response([item("# 来源参考\n\n### 中文译本\n某出版社\n\n### 英文版本\nSome Press", "noise")]);
    const { rerender } = render(<ClaimReviewResult result={data} isConfigError={false} />);
    const check = () => {
      expect(humanities().querySelector("article, .evidence-card")).toBeNull();
      expect(humanities().textContent).not.toContain("Humanities text");
      expect(humanities().textContent).not.toContain("references found");
      expect(within(humanities()).getByText("No evidence available")).toBeInTheDocument();
    };
    check();
    rerender(<ClaimReviewResult result={response(data.layers.humanities.evidence, false)} isConfigError={false} />);
    check();
  });

  it("removes header metadata and publication continuations but preserves following body sections", () => {
    const text = '# 论语\n# 作者: 孔子门徒\n# 数据来源: 某语料库\n# 处理方式: 逐卷合并\n\n=====\n\n' +
      '## 卷 学而\n与朋友交，言而有信。\n\n中文译本参考：某译本\n某出版社\n第二版，2010年\n\n' +
      '## 另一段正文\n信任来自一贯的行为。';
    render(<ClaimReviewResult result={response([item(text)], false)} isConfigError={false} />);
    const content = humanities().textContent!;
    for (const noise of ["# 论语", "作者:", "语料库", "逐卷合并", "=====", "某译本", "某出版社", "2010年"]) expect(content).not.toContain(noise);
    expect(content).toContain("与朋友交，言而有信。");
    expect(content).toContain("信任来自一贯的行为。");
  });

  it("removes a leading bibliography even when metadata and unlabelled entries follow blank lines", () => {
    const text = '# 来源参考\n\n中文译本参考：某译本\n\nSome Book by Someone (2000)';
    render(<ClaimReviewResult result={response([item(text)])} isConfigError={false} />);
    expect(humanities().textContent).not.toContain("Some Book");
    expect(humanities().querySelector("article, .evidence-card")).toBeNull();
  });

  it.each(["参考资料：SEP词条原文（节选）", "译本", "中文译本"])("retains actual quotation content under %s", title => {
    const text = `# ${title}\n\n诚实导人于善，善导人于乐园。`;
    render(<ClaimReviewResult result={response([item(text)])} isConfigError={false} />);
    expect(humanities().textContent).toContain("诚实导人于善，善导人于乐园。");
  });

  it("retains source quotations under a reference heading and prose mentioning a publisher", () => {
    const text = '# 参考：SEP词条原文（节选）\n========\n## 4. Moral Personhood（节选）\n' +
      '"Good character is the essence of the African moral system."\n\n出版社也应诚实守信。';
    render(<ClaimReviewResult result={response([item(text)], false)} isConfigError={false} />);
    expect(humanities().textContent).toContain('"Good character is the essence of the African moral system."');
    expect(humanities().textContent).toContain("出版社也应诚实守信。");
    expect(humanities().textContent).not.toContain("====");
  });

  it("removes unlabelled citation-only paragraphs without removing quotations and inline URLs", () => {
    const text = '诚实待人。\n\n- 中文译本参考：某译者\n某出版社\n\n- Sahih al-Bukhari: https://sunnah.com/bukhari\n\n' +
      '## 正文\nSee https://example.org for the passage about trust.\n"Keep your promises."';
    render(<ClaimReviewResult result={response([item(text)])} isConfigError={false} />);
    expect(humanities().textContent).not.toContain("某译者");
    expect(humanities().textContent).not.toContain("某出版社");
    expect(humanities().textContent).not.toContain("Sahih al-Bukhari:");
    expect(humanities().textContent).toContain("See https://example.org for the passage about trust.");
    expect(humanities().textContent).toContain('"Keep your promises."');
  });

  it("does not allow an excerpt starting inside a removed block to reintroduce its content", () => {
    const text = '正文原句。\n\n## 参考文献\nUnexpected bibliographic words\n\n### 译本\nUnknown Press\n\n## 正文续篇\n另一个正文原句。';
    const data = response([item(text)]);
    const selection = data.layers.humanities.excerpt_selection!;
    const start = text.indexOf("Unexpected");
    selection.excerpts = [{ chunk_id: "h1", start, end: text.length, text: text.slice(start) }];
    render(<ClaimReviewResult result={data} isConfigError={false} />);
    expect(humanities().textContent).not.toContain("Unexpected bibliographic words");
    expect(humanities().textContent).not.toContain("Unknown Press");
    expect(humanities().querySelector("blockquote")).toHaveTextContent("另一个正文原句。");
  });

  it("explains when all selected quotes were hidden without claiming the model selected none", () => {
    const text = '正文可读。\n\n## 参考文献\nReference notes only';
    const data = response([item(text)]);
    const start = text.indexOf("Reference");
    data.layers.humanities.excerpt_selection!.excerpts = [{ chunk_id: "h1", start, end: text.length, text: text.slice(start) }];
    render(<ClaimReviewResult result={data} isConfigError={false} />);
    expect(humanities().querySelector("blockquote")).toBeNull();
    expect(within(humanities()).queryByText("The model selected no relevant sentences.")).not.toBeInTheDocument();
    expect(within(humanities()).getByText("Selected excerpts contained only source or publication notes and are hidden.")).toBeInTheDocument();
  });

  it("never joins separated quotations into one selected quote or modifies legal text", () => {
    const text = 'Before.\r\n\r\nPublication: Some Press\r\nSecond edition\r\n\r\nAfter.';
    const data = response([item(text)]);
    const legal = { ...item("Legal text\n=====\n来源参考：required legal wording", "legal"), layer: "legal" as const };
    data.layers.legal = { ...empty, status: "evidence_found", evidence: [legal] };
    render(<ClaimReviewResult result={data} isConfigError={false} />);
    const quotes = humanities().querySelectorAll("blockquote");
    expect(Array.from(quotes, q => q.textContent)).toEqual(["Before.", "After."]);
    expect(screen.getByText("Legal Layer").closest("section")).toHaveTextContent("===== 来源参考：required legal wording");
  });
});
