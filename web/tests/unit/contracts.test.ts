import { describe, it, expect } from "vitest";
import {
  chineseOrdinalToInt,
  provisionKey,
  cnSourceId,
  documentId,
  chunkId,
} from "@contracts/ids";
import { tokenize, buildFts5Match, TOKENIZER_VERSION } from "@contracts/tokenize";

// ─── ids.ts ──────────────────────────────────────────────────────────────────

describe("chineseOrdinalToInt", () => {
  it("converts single-digit Chinese numbers", () => {
    expect(chineseOrdinalToInt("一")).toBe(1);
    expect(chineseOrdinalToInt("九")).toBe(9);
  });
  it("handles Arabic numerals passed directly", () => {
    expect(chineseOrdinalToInt("9")).toBe(9);
    expect(chineseOrdinalToInt("1260")).toBe(1260);
  });
  it("converts 十x patterns", () => {
    expect(chineseOrdinalToInt("十")).toBe(10);
    expect(chineseOrdinalToInt("二十")).toBe(20);
    expect(chineseOrdinalToInt("二十八")).toBe(28);
  });
  it("converts three-digit numbers", () => {
    expect(chineseOrdinalToInt("一百一十九")).toBe(119);
    expect(chineseOrdinalToInt("二百")).toBe(200);
  });
  it("converts large numbers", () => {
    expect(chineseOrdinalToInt("一千二百六十")).toBe(1260);
    expect(chineseOrdinalToInt("九百九十九")).toBe(999);
  });
  it("returns null for empty string", () => {
    expect(chineseOrdinalToInt("")).toBe(null);
  });
});

describe("provisionKey", () => {
  it("normalises Chinese article references", () => {
    expect(provisionKey("第九条")).toBe("art-9");
    expect(provisionKey("第一千二百六十条")).toBe("art-1260");
    expect(provisionKey("第二十八条")).toBe("art-28");
  });
  it("normalises EU article references", () => {
    expect(provisionKey("Article 50")).toBe("art-50");
    expect(provisionKey("Art. 5")).toBe("art-5");
  });
  it("normalises CFR section references", () => {
    expect(provisionKey("§ 465.3")).toBe("sec-465.3");
    expect(provisionKey("Section 5")).toBe("sec-5");
  });
  it("normalises recital references", () => {
    expect(provisionKey("Recital 42")).toBe("rct-42");
  });
  it("normalises annex references", () => {
    expect(provisionKey("Annex I")).toBe("anx-i");
  });
  it("slugifies unknown text as fallback", () => {
    expect(provisionKey("some unknown text")).toBe("some-unknown-text");
  });
});

describe("ID builders", () => {
  it("builds cnSourceId correctly", () => {
    expect(cnSourceId("advertising_law", 2021)).toBe("cn_advertising_law_2021");
  });
  it("builds documentId correctly", () => {
    expect(documentId("cn_advertising_law_2021", "html")).toBe("cn_advertising_law_2021__html");
    expect(documentId("eu_ai_act", "xhtml")).toBe("eu_ai_act__xhtml");
  });
  it("builds chunkId without suffix", () => {
    expect(chunkId("cn_advertising_law_2021__html", "art-9")).toBe(
      "cn_advertising_law_2021__html::art-9"
    );
  });
  it("builds chunkId with suffix > 0", () => {
    expect(chunkId("doc", "art-9", 2)).toBe("doc::art-9.2");
  });
  it("does NOT append suffix when suffix is 0", () => {
    expect(chunkId("doc", "art-9", 0)).toBe("doc::art-9");
  });
});

// ─── tokenize.ts ─────────────────────────────────────────────────────────────

describe("tokenize", () => {
  it("splits Latin text into lowercase words", () => {
    const tokens = tokenize("Hello World", "query");
    expect(tokens).toContain("hello");
    expect(tokens).toContain("world");
  });

  it("emits CJK unigrams in query mode", () => {
    const tokens = tokenize("广告", "query");
    expect(tokens).toContain("广");
    expect(tokens).toContain("告");
  });

  it("emits CJK bigrams in index mode", () => {
    const tokens = tokenize("广告法", "index");
    expect(tokens).toContain("广");
    expect(tokens).toContain("告");
    expect(tokens).toContain("法");
    expect(tokens).toContain("广告");
    expect(tokens).toContain("告法");
  });

  it("does NOT emit bigrams in query mode", () => {
    const tokens = tokenize("广告", "query");
    expect(tokens).not.toContain("广告");
  });

  it("handles mixed CJK and Latin", () => {
    const tokens = tokenize("GDPR合规", "query");
    expect(tokens).toContain("gdpr");
    expect(tokens).toContain("合");
    expect(tokens).toContain("规");
  });

  it("TOKENIZER_VERSION is set", () => {
    expect(TOKENIZER_VERSION).toBeTruthy();
    expect(typeof TOKENIZER_VERSION).toBe("string");
  });
});

describe("buildFts5Match", () => {
  it("quotes each token", () => {
    const m = buildFts5Match(["广告", "合规"]);
    expect(m).toBe('"广告" OR "合规"');
  });

  it("escapes embedded double quotes", () => {
    const m = buildFts5Match(['a"b']);
    expect(m).toBe('"a""b"');
  });

  it("caps at 64 tokens", () => {
    const tokens = Array.from({ length: 100 }, (_, i) => `t${i}`);
    const m = buildFts5Match(tokens);
    const parts = m.split(" OR ");
    expect(parts.length).toBe(64);
  });

  it("returns empty string for empty input", () => {
    expect(buildFts5Match([])).toBe("");
  });
});
