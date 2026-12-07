import { createHash } from "node:crypto";
import type { PageRecognitionResult } from "./page-recognition.js";
import { auditedSourceTableHeaders } from "./confirmed-source-table-headers.js";

export const THERMAL_PAGE_FIELDS = ["thicknessMm", "productThermalResistance", "totalThermalResistance", "kValue"] as const;
export type ThermalPageField = typeof THERMAL_PAGE_FIELDS[number];

/** 兼容旧确认字段：只接受整个systemName就是封闭构造编码，不从描述文字猜编号。 */
export function confirmedConstructionCode(system: { constructionCode?: string | null; systemName?: string | null }) {
  if (system.constructionCode) return system.constructionCode;
  const text = system.systemName?.normalize("NFKC").replace(/\s/g, "");
  return text && /^(?:外墙)?[A-Z]{1,4}\d+(?:-\d+)+$/i.test(text) ? text : system.constructionCode;
}
export interface PageReferenceHighlight {
  confirmedRevision?: string;
  pageId: string;
  constructionId: string;
  optionId: string;
  fieldKeys: ThermalPageField[];
  /** 清除引用标记后的回答字符位置，用于段落关联。 */
  answerOffset?: number;
}
type Layer = NonNullable<PageRecognitionResult["systems"][number]["layers"]>[number];
type Option = NonNullable<PageRecognitionResult["systems"][number]["options"]>[number];
type System = PageRecognitionResult["systems"][number];
export interface KnowledgePageRenderModel {
  confirmedRevision?: string;
  schemaVersion?: 2;
  pageTitle?: string | null;
  pageLabel?: string | null;
  constructions: (Pick<System, "rawConstructionLabel" | "applicationPart" | "roofForm" | "placement" | "waterproofGrade" | "sourceColumns" | "sourceTableHeaders" | "diagramNotes"> & {
    constructionId: string;
    constructionCode?: string | null;
    systemName?: string | null;
    specClass?: "I" | "II" | "III" | null;
    baseMaterial?: string | null;
    baseThicknessMm?: number | null;
    layers: (Layer & { layerId: string; variable?: boolean })[];
    material?: { name: string; lambda?: number | null; alpha?: number | null };
    options: (Pick<Option, ThermalPageField | "sourceRowLabel" | "fieldEvidence" | "layerValues"> & { optionId: string })[];
    /** 仅表示经原表核对的物理列布局，不改变任何热阻字段的事实口径。 */
    sourceTableLayout?: { resistance: "SHARED_LAYER_OPTION" };
    /** 显示专用；sourceColumns仍为原确认语义，查询/证据验证不得使用本字段。 */
    sourceDisplayColumns?: System["sourceColumns"];
  })[];
  notes?: string[];
  warnings?: string[];
}

/** 已确认快照的只读投影；原表头校正仅命中核对过的内容指纹，不补算或修改识别数据。 */
export function buildKnowledgePageRenderModel(pageId: string, data: PageRecognitionResult | null | undefined): KnowledgePageRenderModel | null {
  if (!data) return null;
  // 快照变化后标识变化，旧引用不能误标新数据中的相同行序。
  const revision = createHash("sha256").update(JSON.stringify([pageId, data])).digest("hex").slice(0, 24);
  const sourceHeaders = auditedSourceTableHeaders(data);
  return {
    ...(data.schemaVersion === 2 ? { schemaVersion: data.schemaVersion, confirmedRevision: revision } : {}),
    pageTitle: data.pageTitle, pageLabel: data.pageLabel,
    constructions: data.systems.map((system, systemIndex) => {
      const constructionId = `kp-${revision}-${systemIndex}`;
      const constructionCode = data.schemaVersion === 2 ? system.constructionCode : confirmedConstructionCode(system);
      const canonical = (value: string | null | undefined) => value?.normalize("NFKC").replace(/\s/g, "").replace(/^外墙/, "").toUpperCase();
      const codeOnlyName = !system.constructionCode && system.systemName && constructionCode && canonical(system.systemName) === canonical(constructionCode);
      const options = system.options ?? [];
      const layers = system.layers ?? [];
      /**
       * 可变层（保温层）：逐档变化的那个材料层，前端靠它把 options 展开成档位行。
       *
       * 当量页里该层厚度是空的（thicknessMm == null），严格条件能命中。
       * 分层页的同一层会带上一个具体厚度（如 15mm），严格条件就漏掉了——
       * 结果前端认不出可变层，退化成「每层一行」的构造层表
       * （实测 2026-12-01：当量显示档位表、分层显示层构造表，客户要求两者一致）。
       *
       * 所以分两步：先按严格条件（厚度为空）找；找不到再放宽到「有 λ/α、无 rValue」，
       * 并且仍然要求候选唯一，避免把多个材料层误判成可变层。
       * 当量页 strict 一定命中，不会走到放宽分支，行为不变。
       */
      const strictVariable = layers.filter(layer => layer.sourceRegion !== "DIAGRAM" && layer.thicknessMm == null && layer.rValue == null && layer.lambda != null && layer.alpha != null);
      const looseVariable = layers.filter(layer => layer.sourceRegion !== "DIAGRAM" && layer.rValue == null && layer.lambda != null && layer.alpha != null);
      const variableLayer = strictVariable.length === 1
        ? strictVariable[0]
        : (strictVariable.length === 0 && looseVariable.length === 1 ? looseVariable[0] : undefined);
      const variable = options.length > 1 ? variableLayer : undefined;
      return {
        constructionId, constructionCode, systemName: codeOnlyName ? data.pageTitle : system.systemName,
        rawConstructionLabel: system.rawConstructionLabel, applicationPart: system.applicationPart, roofForm: system.roofForm,
        placement: system.placement, waterproofGrade: system.waterproofGrade,
        sourceColumns: system.sourceColumns,
        ...(sourceHeaders ? { sourceDisplayColumns: sourceHeaders.columns.map(column => ({ ...column })) } : {}),
        sourceTableHeaders: sourceHeaders ? { ...sourceHeaders.tableHeaders } : system.sourceTableHeaders, diagramNotes: system.diagramNotes,
        ...(sourceHeaders ? { sourceTableLayout: { resistance: "SHARED_LAYER_OPTION" as const } } : {}),
        specClass: system.specClass, baseMaterial: system.baseMaterial, baseThicknessMm: system.baseThicknessMm,
        layers: layers.map((layer, index) => ({ ...layer, layerId: `${constructionId}-l${index}`, ...(layer === variable ? { variable: true } : {}) })),
        ...(variable ? { material: { name: variable.name, lambda: variable.lambda, alpha: variable.alpha } } : {}),
        options: options.map((option, index) => ({ optionId: `${constructionId}-o${index}`, thicknessMm: option.thicknessMm,
          productThermalResistance: option.productThermalResistance, totalThermalResistance: option.totalThermalResistance, kValue: option.kValue,
          sourceRowLabel: option.sourceRowLabel, fieldEvidence: option.fieldEvidence, layerValues: option.layerValues }))
      };
    }), notes: data.notes, warnings: data.warnings
  };
}
