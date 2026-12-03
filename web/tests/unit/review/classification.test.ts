/**
 * Claim classification tests.
 * Updated to use current M4 contract claim types.
 */

import { describe, it, expect } from "vitest";
import {
  classifyClaim,
  requiresEnterpriseFacts,
} from "@/review/classification";

describe("Claim classification", () => {
  it("classifies absolute advertising claims with superlatives", () => {
    const result = classifyClaim("We are the best company in the industry");
    expect(result.type).toBe("absolute_advertising");
    expect(result.reasoning).toContain("absolute/superlative");
  });

  it("classifies absolute advertising claims with 'first'", () => {
    const result = classifyClaim("We are the first to offer this service");
    expect(result.type).toBe("absolute_advertising");
  });

  it("classifies absolute advertising claims with 'only'", () => {
    const result = classifyClaim("The only solution you need");
    expect(result.type).toBe("absolute_advertising");
  });

  it("classifies Chinese absolute advertising claims", () => {
    const result = classifyClaim("我们是最好的公司");
    expect(result.type).toBe("absolute_advertising");
  });

  it.each([
    "保证人与债权人约定最高债权额",
    "债务人为连续发生的债权设立最高额抵押",
    "第一顺位抵押权的销售、清偿和债务履行",
  ])("does not mistake a maximum-amount security arrangement for advertising: %s", (claim) => {
    expect(classifyClaim(claim).type).toBe("legal_compliance");
  });

  it("still treats a promotional superlative as advertising when it mentions a guarantee", () => {
    expect(classifyClaim("本产品保证提供最好的服务").type).toBe("absolute_advertising");
  });

  it("classifies promotion after a maximum-amount mortgage as advertising", () => {
    expect(classifyClaim("最高额抵押贷款，回报行业第一").type).toBe("absolute_advertising");
  });

  it("classifies quantitative promotion after a maximum-amount mortgage", () => {
    expect(classifyClaim("最高额抵押安排收益提升100%").type).toBe(
      "quantitative_performance"
    );
  });

  it("classifies certification claims", () => {
    const result = classifyClaim("This product is certified organic");
    expect(result.type).toBe("certification_qualification");
    expect(result.reasoning).toContain("certifications");
  });

  it("classifies certification claims with 'approved'", () => {
    const result = classifyClaim("The treatment is FDA approved");
    expect(result.type).toBe("certification_qualification");
  });

  it("classifies quantitative performance claims with percentages", () => {
    const result = classifyClaim("Products contain at least 90% organic ingredients");
    expect(result.type).toBe("quantitative_performance");
    expect(result.reasoning).toContain("quantitative");
  });

  it("classifies quantitative performance claims with metrics", () => {
    const result = classifyClaim("Improves performance by 30%");
    expect(result.type).toBe("quantitative_performance");
  });

  it("defaults to legal_compliance for general statements", () => {
    const result = classifyClaim("Companies must disclose material terms");
    expect(result.type).toBe("legal_compliance");
    expect(result.reasoning).toContain("General compliance");
  });

  it("defaults to legal_compliance for qualified claims", () => {
    const result = classifyClaim("This product may help with comfort");
    expect(result.type).toBe("legal_compliance");
  });

  it("defaults to legal_compliance for ambiguous claims", () => {
    const result = classifyClaim("This is a statement about something");
    expect(result.type).toBe("legal_compliance");
  });
});

describe("Enterprise facts requirement", () => {
  it("absolute_advertising claims require enterprise facts", () => {
    expect(requiresEnterpriseFacts("absolute_advertising")).toBe(true);
  });

  it("quantitative_performance claims require enterprise facts", () => {
    expect(requiresEnterpriseFacts("quantitative_performance")).toBe(true);
  });

  it("certification_qualification claims require enterprise facts", () => {
    expect(requiresEnterpriseFacts("certification_qualification")).toBe(true);
  });

  it("legal_compliance claims do not require enterprise facts", () => {
    expect(requiresEnterpriseFacts("legal_compliance")).toBe(false);
  });

  it("unknown claims do not require enterprise facts", () => {
    expect(requiresEnterpriseFacts("unknown")).toBe(false);
  });
});
