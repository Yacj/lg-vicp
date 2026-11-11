/**
 * 用真实库数据验证地区解析器（只读，不写库）。
 * 用法：node --import tsx scripts/check-region-resolver.ts [--db-name=xxx] ["杭州市" "浙江省 · 杭州市" ...]
 * 不带参数时跑一组固定样例，覆盖：全名、省市拼接、短名需确认、歧义风险词、无法核验。
 */
import postgres from "postgres";
import { config } from "dotenv";
import { resolveRegion, type RegionLike } from "../src/modules/geo/region-resolver.js";

config({ quiet: true });
config({ path: ".env.dev", quiet: true });

const DEFAULT_INPUTS = ["杭州市", "浙江省 · 杭州市", "杭州", "北京-北京市", "朝阳", "黔西南", "曼谷", "  "];

async function main() {
  const argv = process.argv.slice(2);
  const dbName = argv.find(arg => arg.startsWith("--db-name="))?.split("=")[1] ?? process.env.DATABASE_DB_NAME ?? "vicp_v1_dev_20261103";
  const inputs = argv.filter(arg => !arg.startsWith("--"));
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${dbName}`;
  const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });
  try {
    const rows = await sql`
      select code, name, short_name as "shortName", province_name as "provinceName",
             climate_zone_code as "climateZoneCode", national_code as "nationalCode",
             lifecycle, superseded_by_code as "supersededByCode", aliases
      from regions where status = 'PUBLISHED'`;
    const regions = rows as unknown as RegionLike[];
    console.log(`已发布地区 ${regions.length} 条（库 ${dbName}）`);
    for (const input of inputs.length ? inputs : DEFAULT_INPUTS) {
      const result = resolveRegion(input, regions);
      if (result.status === "RESOLVED") {
        console.log(`「${input}」→ RESOLVED ${result.code}（${result.name} / ${result.climateZoneCode ?? "无分区"}，${result.matchedBy}${result.needsConfirmation ? "，需确认" : ""}${result.redirectedFrom ? `，来自 ${result.redirectedFrom}` : ""}）`);
      } else if (result.status === "AMBIGUOUS") {
        console.log(`「${input}」→ AMBIGUOUS ${result.candidates.map(item => item.code).join(" / ")}`);
      } else {
        console.log(`「${input}」→ UNVERIFIED（保留原文，不推断任何气候区）`);
      }
    }
  } finally {
    await sql.end();
  }
}

main().catch(error => {
  console.error("检查失败：", error instanceof Error ? error.message : error);
  process.exit(1);
});
