#!/usr/bin/env node
/**
 * 一次性补数据：为 VICP「热阻分层计算」构造新增 35mm（产品总厚）产品规格，并把该构造的
 * 产品选项与参考行重绑到 35mm 规格上，消除「参考行 35mm 却挂在 25mm 规格」的口径矛盾。
 *
 * 约束：
 * - 幂等：重复执行结果一致（已存在则只补参数 / 修正绑定，不重复插规格）；
 * - 只动 VICP-BOARD 系列与 VICP-LAYERED 构造，不碰 25mm 规格、整体构造与历史计算记录快照；
 * - 新规格直接给 PUBLISHED + published_at（与种子数据口径一致：客户 Excel 已确认值）。
 *
 * 用法：node scripts/ensure-vicp-35mm.mjs（读取 .env 的 DATABASE_URL）
 */
import "dotenv/config";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL 未配置");
const sql = postgres(url, { max: 1, idle_timeout: 5, connect_timeout: 15 });

const EVIDENCE = { evidenceSource: "VICP热工计算表格公式", evidenceRef: "Sheet1", evidenceLevel: "A" };

const [series] = await sql`SELECT id, code, name FROM product_series WHERE code = 'VICP-BOARD' LIMIT 1`;
const [catalog] = await sql`SELECT id FROM catalog_products WHERE name = 'VICP复合保温板' LIMIT 1`;
if (!series) throw new Error("未找到产品系列 VICP-BOARD，请先执行 npm run db:seed");

const [layered] = await sql`
  SELECT cs.id, cs.name FROM construction_schemes cs
  JOIN insulation_systems s ON s.id = cs.system_id
  WHERE cs.scheme_code = 'VICP-LAYERED' LIMIT 1`;
if (!layered) throw new Error("未找到构造方案 VICP-LAYERED，请先执行 npm run db:seed");

// 1) 35mm 规格（产品总厚 = 包覆 10 + 芯材 15 + 包覆 10）
let [spec35] = await sql`
  SELECT id, thickness_mm, status FROM product_specs
  WHERE series_id = ${series.id} AND spec_code = 'VICP-BOARD-35' LIMIT 1`;
if (!spec35) {
  const [created] = await sql`
    INSERT INTO product_specs (
      series_id, catalog_product_id, spec_code, spec_class, thickness_mm,
      status, published_at, evidence_source, evidence_ref, evidence_level, created_at, updated_at
    ) VALUES (
      ${series.id}, ${catalog?.id ?? null}, 'VICP-BOARD-35', NULL, 35,
      'PUBLISHED', now(), ${EVIDENCE.evidenceSource}, ${EVIDENCE.evidenceRef}, ${EVIDENCE.evidenceLevel},
      now(), now()
    ) RETURNING id, thickness_mm, status`;
  spec35 = created;
  console.log(`[新增] 产品规格 VICP-BOARD-35（35mm，PUBLISHED）id=${spec35.id}`);
}
else {
  console.log(`[已存在] 产品规格 VICP-BOARD-35（${spec35.thickness_mm}mm，${spec35.status}）id=${spec35.id}`);
}

// 2) 产品参数：整体当量法需要的 λ_eq / a_eq（与 25mm 档一致）
for (const [code, name, value, unit] of [
  ["lambda_eq", "当量导热系数", 0.005, "W/(m·K)"],
  ["a_eq", "修正系数", 1.25, null],
]) {
  const [existing] = await sql`
    SELECT id FROM product_parameters WHERE spec_id = ${spec35.id} AND parameter_code = ${code} LIMIT 1`;
  if (existing) {
    continue;
  }
  await sql`
    INSERT INTO product_parameters (
      spec_id, parameter_code, parameter_name, param_source, value, unit,
      status, published_at, evidence_source, evidence_ref, evidence_level, created_at, updated_at
    ) VALUES (
      ${spec35.id}, ${code}, ${name}, 'ATLAS', ${value}, ${unit},
      'PUBLISHED', now(), ${EVIDENCE.evidenceSource}, ${EVIDENCE.evidenceRef}, ${EVIDENCE.evidenceLevel},
      now(), now()
    )`;
  console.log(`[新增] 产品参数 ${code} = ${value}（VICP-BOARD-35）`);
}

/** 兼容历史脏数据：该列可能被写成 JSON 字符串（"…"）而非数组 */
function toNumberArray(value) {
  if (Array.isArray(value)) return value.map(Number).filter(item => Number.isFinite(item));
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map(Number).filter(item => Number.isFinite(item));
    }
    catch { /* 不是 JSON 就按空处理 */ }
  }
  return [];
}

// 3) 产品目录的厚度选项 = 该系列已发布规格的厚度并集（含 35），修历史脏值
if (catalog) {
  const [row] = await sql`SELECT thickness_options_mm FROM catalog_products WHERE id = ${catalog.id}`;
  const current = toNumberArray(row?.thickness_options_mm);
  const specRows = await sql`
    SELECT thickness_mm FROM product_specs WHERE series_id = ${series.id} AND status = 'PUBLISHED'`;
  const merged = [...new Set([...current, ...specRows.map(item => Number(item.thickness_mm))])].sort((a, b) => a - b);
  if (JSON.stringify(merged) !== JSON.stringify(current)) {
    await sql`
      UPDATE catalog_products SET thickness_options_mm = to_jsonb(${merged}::int[]), updated_at = now()
      WHERE id = ${catalog.id}`;
    console.log(`[修正] 产品目录厚度选项：${JSON.stringify(current)} → ${JSON.stringify(merged)}`);
  }
}

// 4) 分层构造的产品选项重绑 35mm 规格（15–35 是芯材区间，保持不变）
const [optionRow] = await sql`
  SELECT id, product_spec_id FROM scheme_product_options WHERE scheme_id = ${layered.id} LIMIT 1`;
if (!optionRow) {
  await sql`
    INSERT INTO scheme_product_options (
      scheme_id, product_spec_id, min_thickness, max_thickness, default_thickness,
      evidence_source, evidence_ref, evidence_level, created_at, updated_at
    ) VALUES (
      ${layered.id}, ${spec35.id}, 15, 35, 15,
      ${EVIDENCE.evidenceSource}, ${EVIDENCE.evidenceRef}, ${EVIDENCE.evidenceLevel}, now(), now()
    )`;
  console.log("[新增] 分层构造产品选项 → VICP-BOARD-35（15–35mm）");
}
else if (optionRow.product_spec_id !== spec35.id) {
  await sql`
    UPDATE scheme_product_options SET product_spec_id = ${spec35.id}, updated_at = now()
    WHERE scheme_id = ${layered.id}`;
  console.log(`[修正] 分层构造产品选项：${optionRow.product_spec_id} → ${spec35.id}`);
}

// 5) 分层构造的参考行（thickness=35）重绑 35mm 规格
const [refRow] = await sql`
  SELECT id, product_spec_id, thickness_mm FROM thermal_reference_rows
  WHERE scheme_id = ${layered.id} AND thickness_mm = 35 LIMIT 1`;
if (refRow && refRow.product_spec_id !== spec35.id) {
  await sql`
    UPDATE thermal_reference_rows SET product_spec_id = ${spec35.id}, updated_at = now()
    WHERE id = ${refRow.id}`;
  console.log(`[修正] 分层参考行（35mm）：${refRow.product_spec_id} → ${spec35.id}`);
}
else if (refRow) {
  console.log("[已一致] 分层参考行（35mm）已绑 35mm 规格");
}
else {
  console.log("[警告] 未找到分层参考行（35mm），请检查参考集数据");
}

// 6) 结果核对
const specs = await sql`
  SELECT p.spec_code, p.thickness_mm, p.status, s.name AS series_name
  FROM product_specs p JOIN product_series s ON s.id = p.series_id
  WHERE p.series_id = ${series.id} ORDER BY p.thickness_mm`;
console.log("\n当前 VICP 系列规格：");
for (const item of specs) {
  console.log(`  ${item.spec_code}  ${item.thickness_mm}mm  ${item.status}  ${item.series_name}`);
}
const bound = await sql`
  SELECT sp.product_spec_id, p.spec_code FROM scheme_product_options sp
  JOIN product_specs p ON p.id = sp.product_spec_id WHERE sp.scheme_id = ${layered.id}`;
console.log("分层构造已绑定：", bound.map(item => item.spec_code).join(", ") || "无");

await sql.end();
