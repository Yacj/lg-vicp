/**
 * 「推荐个产品」这类请求的处理口径。
 *
 * 客户说「给我推荐个产品」，要的是「哪个适合我」，不是「你们都有啥」——
 * 但本轮既没说部位、也没给传热系数时，任何推荐都是猜的。
 * 所以做法是：先按已发布目录简述现有产品，再用一句话请客户补两项最少条件。
 *
 * 只问两项：部位（外墙还是屋面）与目标 K。
 * 城市先不问——限值库还没录入，问了也判不了达标，只会让客户多说一句没用的话。
 */
const RECOMMEND_PATTERN = /推荐|选一?个|挑一?个|哪款|哪个合适|哪种合适|适合我的|用什么好|用哪个好|帮我选/;
const PART_PATTERN = /外墙|屋面|屋顶|墙体|墙面/;
/**
 * 0.30 / 0.3 / K≤0.3 都算给了指标。
 * 只认 0.x 开头的小数：传热系数不会大于 1，「2.5 厚」这种厚度不能当成 K。
 */
const K_PATTERN = /[Kk]\s*(?:值)?\s*[≤<>=]|(?:^|[^0-9])(?:0\.\d{1,3})(?:[^0-9]|$)/;
const ALREADY_ASKS = /哪个部位|外墙还是屋面|多少传热系数|传热系数.{0,6}(是多少|要求)|请补齐|麻烦说明/;

export function isProductRecommendationRequest(message: string | null | undefined): boolean {
  const text = String(message ?? "").trim();
  if (!text || text.length > 40) return false;
  return RECOMMEND_PATTERN.test(text);
}

/** 需要补条件时返回那一句引导；已有部位或指标则返回 null */
export function productRecommendationAsk(message: string | null | undefined): string | null {
  if (!isProductRecommendationRequest(message)) return null;
  const text = String(message ?? "");
  if (PART_PATTERN.test(text) || K_PATTERN.test(text)) return null;
  return "为了更好推荐符合您要求的产品，请补齐这些条件：用在哪个部位（外墙还是屋面）、希望达到多少传热系数 K。有做法编号也可以直接给我。";
}

/** 模型已经问了部位或 K 就不再追加，避免一轮里连问两遍 */
export function shouldAppendRecommendationAsk(answer: string, message: string | null | undefined): boolean {
  if (!productRecommendationAsk(message)) return false;
  return !ALREADY_ASKS.test(answer);
}
