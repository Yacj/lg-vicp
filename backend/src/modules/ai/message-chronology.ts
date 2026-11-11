import { asc, desc, sql } from "drizzle-orm";
import { aiMessages } from "../../db/schema.js";

/** 同事务问答共享createdAt；角色先后表达轮次关系，UUID仅作最终稳定排序。逆序读取必须完全对称。 */
export function messageChronology(direction: "ASC" | "DESC") {
  const order = direction === "ASC" ? asc : desc;
  const roleOrder = sql<number>`case ${aiMessages.role} when 'SYSTEM' then 0 when 'USER' then 1 when 'ASSISTANT' then 2 else 3 end`;
  return [order(aiMessages.createdAt), order(roleOrder), order(aiMessages.finishedAt), order(aiMessages.id)];
}

/**
 * 重新生成后，被打回的那条回答及其之后的对话只做隐藏、不物理删除
 * （report_sources 对消息是 RESTRICT，删了会连带报告报错）。
 * 所有「展示」和「拼上下文」的查询都要带上这个条件，否则新答案会被旧对话干扰。
 */
export function notHidden() {
  return sql`coalesce((${aiMessages.metadata} ->> 'hiddenFromList')::boolean, false) = false`;
}
