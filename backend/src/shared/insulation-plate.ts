/**
 * 保温板成品的「固定层」厚度：保温板总厚 = 芯材厚度 + 固定层。
 *
 * 为什么需要这张表：
 * 图集和系统里存的是**芯材**厚度（真空绝热板 / 石墨聚苯板 / 岩棉），
 * 而客户标准表 H 列写的是**保温板成品厚度**（含包覆浆料、VICP 板、抗裂砂浆等定值层）。
 * 当量口径下如果直接把芯材报给客户，客户拿标准表一对就以为不达标：
 * 例如外模板 Ⅰ 型「最薄 25mm」，标准表写 40，实际 25 + 25 = 50mm 是合规的。
 *
 * 数据来源：客户《热工计算汇总表中按标准当量计算和分层计算系统说明》。
 * 固定层由该表 H 列（当量最小板厚）反推，并用知识库分层页的层厚交叉核对：
 *   H列 = 芯材最小厚度 + 固定层
 * 十套体系全部能对上，故按定值固化，不在运行时去猜。
 *
 *  Ⅰ型外模板     40 = 15 + 25   （包覆浆料 12.5×2）
 *  Ⅱ型外模板     40 = 10 + 30   （包覆浆料 15×2）
 *  Ⅲ型外模板     50 = 15 + 35   （包覆浆料 17.5×2）
 *  Y型外模板     58 = 30 + 28   （VICP 板 15 + 抗裂与粘结砂浆 13）
 *  G型外模板     65 = 40 + 25   （VICP 板 15 + 抗裂与粘结砂浆 10）
 *  CB型外模板    93 = 40 + 53   （VICP 板 50 + 抗裂砂浆 3）
 *  超低能耗Y型   93 = 40 + 53   （VICP 板 40 + 砂浆 13）
 *  超低能耗G型   90 = 40 + 50   （VICP 板 40 + 砂浆 10）
 *  薄抹灰        15 =  5 + 10   （包覆浆料 5×2）
 *  金属面夹心板  65 = 15 + 50   （标准表 65 − 芯材 15）
 *
 * 注意：比例里左边那个数是**实际最薄档位**（Y 型岩棉 30、G 型聚苯板 40），
 * 不是标准表反推出来的「芯材最小厚度」（27/37）。早期拿反推值校准，
 * 把 Y/G 的固定层算成了 31/28，实际档位一算就多出 3mm。
 * VICP 复合外模板按图集分层页是 15mm（标准表备注写的 18mm 与总数对不上，以图集为准）。
 *
 * 维护要求：标准表改值时这里必须同步，`insulation-plate.test.ts` 会拿标准表逐行校验。
 */

type FixedLayerRule = {
  /** 匹配系统全名，按数组顺序优先（超低能耗要排在同类之前） */
  match: RegExp;
  fixedMm: number;
  /** 固定层的构成，写进报告里供客户核对 */
  composition: string;
  /** 分层口径下的固定层（Y/G型当量页按15mm外模板，分层页按5+8+5=18mm外模板，差3mm） */
  layeredFixedMm?: number;
  layeredComposition?: string;
  /** 当量页原表/库里存的也是可变芯材厚度（复合外模板 CB/Y/G/超低能耗Y/G） */
  equivalentStoresCore?: boolean;
};

const FIXED_LAYER_RULES: FixedLayerRule[] = [
  { match: /超低能耗.*Y型.*外模板/, fixedMm: 53, composition: "VICP复合外模板 40mm + 抗裂与粘结砂浆 13mm", equivalentStoresCore: true },
  { match: /超低能耗.*G型.*外模板/, fixedMm: 50, composition: "VICP复合外模板 40mm + 抗裂与粘结砂浆 10mm", equivalentStoresCore: true },
  { match: /CB型.*外模板/, fixedMm: 53, composition: "VICP复合外模板 50mm + 抗裂砂浆 3mm", equivalentStoresCore: true },
  {
    match: /Y型.*外模板/,
    fixedMm: 28,
    composition: "VICP复合外模板 15mm + 抗裂与粘结砂浆 13mm",
    layeredFixedMm: 31,
    layeredComposition: "VICP复合外模板 18mm（包覆浆料 5mm×2 + 真空板 8mm） + 抗裂与粘结砂浆 13mm",
    equivalentStoresCore: true
  },
  {
    match: /G型.*外模板/,
    fixedMm: 25,
    composition: "VICP复合外模板 15mm + 抗裂与粘结砂浆 10mm",
    layeredFixedMm: 28,
    layeredComposition: "VICP复合外模板 18mm（包覆浆料 5mm×2 + 真空板 8mm） + 抗裂与粘结砂浆 10mm",
    equivalentStoresCore: true
  },
  { match: /Ⅲ型.*外模板/, fixedMm: 35, composition: "包覆浆料 17.5mm×2" },
  { match: /Ⅱ型.*外模板/, fixedMm: 30, composition: "包覆浆料 15mm×2" },
  { match: /[IⅠ]型.*外模板/, fixedMm: 25, composition: "包覆浆料 12.5mm×2" },
  /**
   * 「复合保温板外贴热固复合聚苯板薄抹灰」这条必须排在「薄抹灰」之前：
   * 它名字里也带「薄抹灰」，但构造是 VICP复合保温板 15mm（定值）叠聚苯板，
   * 不是 5+芯材+5 的浆料构造。标准表 55 = 聚苯板 40 + VICP 板 15 印证了这一点。
   */
  { match: /复合保温板外贴/, fixedMm: 15, composition: "VICP复合保温板 15mm（定值）", equivalentStoresCore: true },
  /** 装饰板：按型号区分包覆浆料 5/10/12.5mm×2 */
  { match: /(?:Ⅲ|III|3)型.*装饰板/, fixedMm: 25, composition: "包覆浆料 12.5mm×2" },
  { match: /(?:Ⅱ|II|2)型.*装饰板/, fixedMm: 20, composition: "包覆浆料 10mm×2" },
  { match: /装饰板/, fixedMm: 10, composition: "包覆浆料 5mm×2" },
  /**
   * 加气混凝土板：图集 94/95/96 页，包覆浆料按型号 5/10/12.5（两侧各一倍）。
   * 之前没有映射，保温板厚度一直等于芯材，客户问「加气分层」时给出的 8mm
   * 其实是真空板厚度，成品板是 18mm。
   */
  { match: /Ⅲ型.*加气|III型.*加气|3型.*加气/, fixedMm: 25, composition: "包覆浆料 12.5mm×2" },
  { match: /Ⅱ型.*加气|II型.*加气|2型.*加气/, fixedMm: 20, composition: "包覆浆料 10mm×2" },
  { match: /加气/, fixedMm: 10, composition: "包覆浆料 5mm×2" },
  { match: /金属面/, fixedMm: 50, composition: "VICP 板与金属面板（标准表 65 − 芯材 15）" },
  /** 屋面：按型号区分包覆浆料 5/10/12.5mm×2（图集分层页及客户核对） */
  { match: /(?:Ⅲ|III|3)型.*屋面/, fixedMm: 25, composition: "包覆浆料 12.5mm×2" },
  { match: /(?:Ⅱ|II|2)型.*屋面/, fixedMm: 20, composition: "包覆浆料 10mm×2" },
  { match: /屋面/, fixedMm: 10, composition: "包覆浆料 5mm×2" },
  /** 薄抹灰：按型号区分包覆浆料 5/10/12.5mm×2（图集 P48/P50/P52） */
  { match: /(?:Ⅲ|III|3)型.*薄抹灰/, fixedMm: 25, composition: "包覆浆料 12.5mm×2" },
  { match: /(?:Ⅱ|II|2)型.*薄抹灰/, fixedMm: 20, composition: "包覆浆料 10mm×2" },
  { match: /薄抹灰/, fixedMm: 10, composition: "包覆浆料 5mm×2" }
];

export type PlateThickness = {
  /** 保温板成品厚度（mm） */
  plateMm: number;
  /** 芯材厚度（mm） */
  coreMm: number;
  /** 固定层厚度（mm）；查不到映射时为 0 */
  fixedMm: number;
  /** 固定层构成说明；查不到时为空串 */
  composition: string;
  /** 是否为可核验的定值（false 表示体系没进映射表，数字只是芯材） */
  verified: boolean;
};

/**
 * 由芯材厚度换算保温板成品厚度。
 *
 * 查不到对应体系时**不猜**：原样返回芯材厚度并标 verified=false，
 * 让上层决定是显示「芯材 Xmm」还是提示待核验，绝不悄悄套一个固定层。
 */
export function plateThicknessFor(
  systemName: string,
  coreThicknessMm: number,
  mode?: string | null
): PlateThickness {
  const name = String(systemName ?? "");
  const coreMm = Number(coreThicknessMm);
  const safeCore = Number.isFinite(coreMm) ? coreMm : 0;
  const rule = FIXED_LAYER_RULES.find(item => item.match.test(name));
  if (!rule) {
    return { plateMm: safeCore, coreMm: safeCore, fixedMm: 0, composition: "", verified: false };
  }
  const useLayered = mode === "LAYERED" && rule.layeredFixedMm != null;
  const fixedMm = useLayered ? rule.layeredFixedMm! : rule.fixedMm;
  const composition = useLayered ? (rule.layeredComposition ?? rule.composition) : rule.composition;
  return {
    plateMm: round1(safeCore + fixedMm),
    coreMm: safeCore,
    fixedMm,
    composition,
    verified: true
  };
}

/** 展示用：保温层总厚（含固定层） */
export function formatPlateThickness(systemName: string, coreThicknessMm: number): string {
  const plate = plateThicknessFor(systemName, coreThicknessMm);
  if (!plate.verified) return `${plate.plateMm}mm`;
  return `${plate.plateMm}mm（芯材 ${plate.coreMm}mm）`;
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}

/**
 * 展示用厚度：按计算口径给出「这块保温板有多厚」。
 *
 * **当量档的 thickness 本身就是板厚**（图集当量页 5.Ⅱ型VICP复合保温板 15mm，
 * λ=0.008、α=1.25，R=15/0.008/1.25=1.5 对得上），不能再加浆料；
 * **分层档的 thickness 是真空板芯材**，要加固定层才是成品板厚（分层 5 + 浆料 10 = 当量 15）。
 *
 * 2026-11-30 中午发现：之前两种口径统一换算，当量档被多加了一次固定层
 * （薄抹灰 18mm 被报成 28mm）。这里按口径区分。
 */
export function displayThickness(
  systemName: string,
  thicknessMm: number,
  mode: string | null | undefined
): number {
  const rule = FIXED_LAYER_RULES.find(item => item.match.test(String(systemName ?? "")));
  if (mode !== "LAYERED" && !rule?.equivalentStoresCore) return thicknessMm;
  const plate = plateThicknessFor(systemName, thicknessMm, mode);
  return plate.verified ? plate.plateMm : thicknessMm;
}
