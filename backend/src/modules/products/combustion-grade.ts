import { and, asc, eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import { dictionaries, dictionaryItems } from "../../db/schema.js";
import { AppError } from "../../shared/errors.js";

export const COMBUSTION_GRADE_DICT = "material_combustion_grade";

export async function listCombustionGradeItems(db: Database) {
  const [dictionary] = await db.select().from(dictionaries)
    .where(and(eq(dictionaries.code, COMBUSTION_GRADE_DICT), eq(dictionaries.enabled, true)))
    .limit(1);
  if (!dictionary) return [];
  return db.select().from(dictionaryItems).where(and(
    eq(dictionaryItems.dictionaryId, dictionary.id),
    eq(dictionaryItems.enabled, true)
  )).orderBy(asc(dictionaryItems.sortOrder), asc(dictionaryItems.value));
}

/** 防火等级必须是字典 material_combustion_grade 里已启用的项。空值表示未填。 */
export async function assertCombustionGradeCode(db: Database, code: string | null | undefined) {
  if (!code) return;
  const items = await listCombustionGradeItems(db);
  if (!items.some(item => item.value === code)) {
    throw new AppError("COMBUSTION_GRADE_INVALID", "防火等级必须选自字典 material_combustion_grade", 400);
  }
}

export async function combustionGradeLabel(db: Database, code: string | null | undefined) {
  if (!code) return "未知";
  const items = await listCombustionGradeItems(db);
  return items.find(item => item.value === code)?.label ?? code;
}
