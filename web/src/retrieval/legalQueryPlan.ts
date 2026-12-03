/** Small, deterministic recall expansion for promotional superlative claims. */
export interface LegalQueryPlan {
  promotional: boolean;
  alternatives: string[];
}

const SUPERLATIVE = /国家级|最高级|最佳|最好|最优|100%|百分之百|(?:销量|销售额|排名|行业|市场|全国|品牌|业界).{0,3}第一|第一(?:品牌|产品|选择|名)/;
const PROMOTION = /广告|宣传|促销|本产品|商品|服务|效果|满意|退款|退货|营销|销售|本店/;
const FINANCING = /抵押|债权|债务|清偿|保证合同|保证人|优先受偿|担保物权/;
const EXPLICIT_PROMOTION = /广告|宣传|促销|本产品|商品|服务|满意|退款|退货|营销|本店/;
const COMPATIBLE_TOOL_QUERY = /广告|宣传|促销|产品|商品|服务|满意|退款|退货|营销|销售|国家级|最高级|最佳|最好|最优|advertis|deceptive|promotion/i;

export function planLegalQuery(query: string, claimContext?: string): LegalQueryPlan {
  const intent = claimContext || query;
  if (!SUPERLATIVE.test(intent) || !PROMOTION.test(intent) ||
      (claimContext && !COMPATIBLE_TOOL_QUERY.test(query)) ||
      (FINANCING.test(query) && !EXPLICIT_PROMOTION.test(query))) {
    return { promotional: false, alternatives: [] };
  }

  return {
    promotional: true,
    alternatives: [
      "广告 国家级 最高级 最佳",
      "虚假广告 商品 服务 宣传 允诺",
    ],
  };
}
