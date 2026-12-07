/**
 * 「这套做不到，换哪套能做」——零命中时的替代建议。
 *
 * 客户选了一套体系、K 又提得比较严，结果这套所有档位都不达标。
 * 以前只回一句「可以放宽传热系数，或者换一套系统我再查」，
 * 客户既不知道该换哪套，也不知道换了有没有用，只能自己一个个试。
 *
 * 这里在**同部位、同算法口径**下找一套真能达标的体系，取最薄的那档，
 * 一句话给到「换成 X 可以做 40mm」。查不到就返回 null，不编。
 */
import { and, asc, eq, lte, notInArray } from "drizzle-orm";
import type { DbExecutor } from "../../db/client.js";
import { constructionSchemes, insulationSystems, thermalReferenceRows } from "../../db/schema.js";
import { familyOfSystemName } from "./system-families.js";

export interface AlternativeSystemInput {
  part: "EXTERNAL_WALL" | "ROOF";
  mode: "EQUIVALENT" | "LAYERED";
  targetK: number;
  /** 当前已选体系，不能把自己推荐给自己 */
  excludeSystemIds: readonly string[];
  /**
   * 当前已选体系的名字。给同族留出优先权：
   * I 型做不到时，先建议同族的 II 型（构造、做法都接近，客户换起来成本最低），
   * 而不是跳到一个完全不同的系统族去。
   */
  currentSystemNames?: readonly string[];
}

export interface AlternativeSystemResult {
  systemId: string;
  systemName: string;
  thicknessMm: number;
  kValue: number;
  /** 与当前体系同族（I 型做不到、II 型能做的情况），回话里可以少解释一句 */
  sameFamily: boolean;
}

/** 部位 → 体系表里的 systemType 取值（历史数据里外墙是中文枚举） */
function systemTypeOf(part: "EXTERNAL_WALL" | "ROOF") {
  return part === "ROOF" ? "EXTERNAL_ROOF" : "外墙外保温";
}

export async function findAlternativeSystem(
  db: DbExecutor,
  input: AlternativeSystemInput
): Promise<AlternativeSystemResult | null> {
  if (!(input.targetK > 0)) return null;
  const excluded = [...new Set(input.excludeSystemIds.filter(Boolean))];
  try {
    const rows = await db
      .select({
        systemId: insulationSystems.id,
        systemName: insulationSystems.name,
        thicknessMm: thermalReferenceRows.thicknessMm,
        kValue: thermalReferenceRows.kValue
      })
      .from(thermalReferenceRows)
      .innerJoin(constructionSchemes, eq(constructionSchemes.id, thermalReferenceRows.schemeId))
      .innerJoin(insulationSystems, eq(insulationSystems.id, constructionSchemes.systemId))
      .where(and(
        eq(insulationSystems.status, "PUBLISHED"),
        eq(insulationSystems.systemType, systemTypeOf(input.part)),
        eq(thermalReferenceRows.calculationMode, input.mode),
        lte(thermalReferenceRows.kValue, input.targetK),
        excluded.length ? notInArray(insulationSystems.id, excluded) : undefined
      ))
      // 越薄越省空间、越便宜，客户最关心这个
      .orderBy(asc(thermalReferenceRows.thicknessMm))
      .limit(40);
    if (!rows.length) return null;
    const currentFamily = (input.currentSystemNames ?? [])
      .map(name => familyOfSystemName(name)?.key)
      .find((key): key is NonNullable<typeof key> => Boolean(key)) ?? null;
    const ranked = [...rows].sort((left, right) => {
      const leftSame = currentFamily && familyOfSystemName(left.systemName)?.key === currentFamily ? 0 : 1;
      const rightSame = currentFamily && familyOfSystemName(right.systemName)?.key === currentFamily ? 0 : 1;
      if (leftSame !== rightSame) return leftSame - rightSame;
      return Number(left.thicknessMm) - Number(right.thicknessMm);
    });
    const row = ranked[0]!;
    return {
      systemId: row.systemId,
      systemName: row.systemName,
      thicknessMm: Number(row.thicknessMm),
      kValue: Number(row.kValue),
      sameFamily: Boolean(currentFamily && familyOfSystemName(row.systemName)?.key === currentFamily)
    };
  }
  catch {
    // 查询失败就当没有替代方案，回话退回原来的通用建议，不能让整轮回答失败
    return null;
  }
}
