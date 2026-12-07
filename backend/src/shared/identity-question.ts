/**
 * 客户在问「你是谁 / 你能干什么」这类身份与能力问题。
 *
 * 这类问题不该进入选型：会话里只要挂着一个没做完的选型任务，
 * 旧逻辑会把任何一句话都当成在补条件，最后用「还缺城市」把自我介绍盖掉——
 * 线上实测「介绍下自己」「你好 你是谁」在有任务的会话里都答成「要更好地为你推荐…」。
 *
 * 判定只看身份/能力本身：出现工程词（保温、外墙、K 值…）就不算。
 * 「你能做什么保温」问的是业务能力，仍可能带条件，不能抢答成自我介绍。
 */
const IDENTITY_PATTERNS: RegExp[] = [
  /你是谁|你叫什么|你的名字/,
  /^你是什么(呀|啊)?[?？]?$/,
  /你(是|做)(干)?(什么|啥)的/,
  /你是.{0,4}(ai|AI|机器人|助手|模型)/,
  /(介绍|说说|讲讲)(一下|下|一)?(你|你自己|自己)/,
  /你(能|会|可以)(做|干|帮|提供|支持)(些|点|一下)?(什么|啥)/,
  /你(都)?(有|具备)(什么|哪些)(功能|能力|作用|用处)/,
  /你(能|可以)帮我(做)?(什么|啥)/,
  /怎么(用|使用)你|你(怎么|如何)(用|使用)/
];

/** 出现这些词说明客户在问业务，不是在问助手本身 */
const BUSINESS_HINTS = /保温|外墙|屋面|传热|热阻|导热|构造|方案|选型|项目|报告|标准|价格|报价|施工|材料|产品|厚度|地区|城市|[Kk]\s*值/;

export function isIdentityOrCapabilityQuestion(message: string | null | undefined): boolean {
  const text = String(message ?? "").trim();
  // 长句通常是带着业务一起问，交给正常流程判断
  if (!text || text.length > 40) return false;
  if (BUSINESS_HINTS.test(text)) return false;
  return IDENTITY_PATTERNS.some(pattern => pattern.test(text));
}
