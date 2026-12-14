import { describe, expect, it, vi } from "vitest"

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgres://postgres:postgres@127.0.0.1:5432/lg_vicp_test"
  process.env.JWT_SECRET ??= "test-jwt-secret-1234567890"
  process.env.AI_CONFIG_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef"
  process.env.STORAGE_ACCESS_KEY ??= "test-access-key"
  process.env.STORAGE_SECRET_KEY ??= "test-secret-key"
  process.env.BOOTSTRAP_ADMIN_PASSWORD ??= "test-admin-password"
})

import {
  normalizeReportCodeKey,
  normalizeReportSystemKey,
  selectKnowledgePageLayers
} from "./solution-scheme-report.service.js"

const MOCK_ROWS = [
  {
    metadata: {
      confirmedStructuredData: {
        pageTitle: "建筑外墙热工计算参考选用表（Ⅰ型VICP薄抹灰外保温系统）",
        systems: [
          {
            constructionCode: "A1-1",
            systemName: "外墙A1-1",
            layers: [
              { name: "混合砂浆", thicknessMm: 20, lambda: 0.87, alpha: 1 },
              { name: "钢筋混凝土", thicknessMm: 200, lambda: 1.74, alpha: 1 },
              { name: "找平层", thicknessMm: 15, lambda: 0.93, alpha: 1 },
              { name: "粘结砂浆", thicknessMm: 5, lambda: 0.93, alpha: 1 },
              { name: "Ⅰ型VIPC复合保温板", thicknessMm: null, lambda: 0.005, alpha: 1.25 },
              { name: "抹面胶浆", thicknessMm: 5, lambda: 0.93, alpha: 1 }
            ]
          }
        ]
      }
    }
  },
  {
    metadata: {
      confirmedStructuredData: {
        pageTitle: "建筑外墙热工计算参考选用表（I型VIPC薄抹灰外保温系统）",
        systems: [
          {
            constructionCode: "A1-1",
            systemName: "外墙A1-1",
            layers: [
              { name: "混合砂浆", thicknessMm: 20, lambda: 0.87, alpha: 1 },
              { name: "钢筋混凝土", thicknessMm: 200, lambda: 1.74, alpha: 1 },
              { name: "找平层", thicknessMm: 15, lambda: 0.93, alpha: 1 },
              { name: "粘结砂浆", thicknessMm: 5, lambda: 0.93, alpha: 1 },
              { name: "包覆浆料", thicknessMm: 5, lambda: 0.08, alpha: 1.25 },
              { name: "真空绝热板", thicknessMm: null, lambda: 0.0025, alpha: 1.25 },
              { name: "包覆浆料", thicknessMm: 5, lambda: 0.08, alpha: 1.25 },
              { name: "抹面胶浆", thicknessMm: 5, lambda: 0.93, alpha: 1 }
            ]
          }
        ]
      }
    }
  },
  {
    metadata: {
      confirmedStructuredData: {
        pageTitle: "建筑外墙热工计算参考选用表（Ⅱ型VICP薄抹灰外保温系统）",
        systems: [
          {
            constructionCode: "A1-1",
            systemName: "外墙A1-1",
            layers: [
              { name: "Ⅱ型VICP复合保温板", thicknessMm: null, lambda: 0.008, alpha: 1.25 }
            ]
          }
        ]
      }
    }
  },
  {
    metadata: {
      confirmedStructuredData: {
        pageTitle: "III型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统",
        systems: [
          {
            constructionCode: "",
            systemName: "外墙A1-3",
            layers: [
              { name: "混合砂浆", thicknessMm: 20, lambda: 0.87, alpha: 1 },
              { name: "III型VICP复合保温板", thicknessMm: 15, lambda: 0.012, alpha: 1.25 },
              { name: "热固复合聚苯板（G型）", thicknessMm: null, lambda: 0.055, alpha: 1.1 }
            ]
          }
        ]
      }
    }
  },
  {
    metadata: {
      confirmedStructuredData: {
        pageTitle: "建筑屋面热工计算参考选用表（I型VICP屋面保温系统）",
        systems: [
          {
            constructionCode: null,
            systemName: "平屋面（正置，级防水）",
            layers: [
              { name: "钢筋混凝土楼板", thicknessMm: 120, lambda: 1.74, alpha: 1 },
              { name: "I型VICP复合保温板", thicknessMm: null, lambda: null, alpha: null }
            ]
          }
        ]
      }
    }
  },
  {
    metadata: {
      confirmedStructuredData: {
        pageTitle: "建筑屋面热工计算参考选用表（I型VICP屋面保温系统）",
        systems: [
          {
            constructionCode: null,
            systemName: "平屋面（正置，Ⅰ级防水）",
            layers: [
              { name: "钢筋混凝土楼板", thicknessMm: 120, lambda: 1.74, alpha: 1 },
              { name: "水泥砂浆找平层", thicknessMm: 20, lambda: 0.93, alpha: 1 },
              { name: "保温层：Ⅰ型VICP复合保温板", thicknessMm: null, lambda: 0.005, alpha: 1.25 }
            ]
          }
        ]
      }
    }
  }
]

describe("报告构造层归一化匹配", () => {
  it("罗马数字、ASCII 与 OCR 误拼 VIPC 能正确归一化", () => {
    expect(normalizeReportSystemKey("Ⅰ型VICP薄抹灰外保温系统")).toBe(normalizeReportSystemKey("I型VIPC薄抹灰外保温系统"))
    expect(normalizeReportCodeKey("外墙A1-1")).toBe("A1-1")
  })

  it("当量口径优先返回当量页整板层数据，并将 VIPC 纠正为 VICP", () => {
    const layers = selectKnowledgePageLayers(MOCK_ROWS, "I型VICP薄抹灰外保温系统", "外墙A1-1", "EQUIVALENT")
    expect(layers).not.toBeNull()
    expect(layers!.some(l => String(l.name).includes("包覆浆料"))).toBe(false)
    expect(layers!.find(l => String(l.name).includes("复合保温板"))?.name).toBe("Ⅰ型VICP复合保温板")
  })

  it("分层口径优先返回带包覆浆料的分层页数据", () => {
    const layers = selectKnowledgePageLayers(MOCK_ROWS, "I型VICP薄抹灰外保温系统", "外墙A1-1", "LAYERED")
    expect(layers).not.toBeNull()
    expect(layers!.filter(l => String(l.name).includes("包覆浆料"))).toHaveLength(2)
    expect(layers!.some(l => l.name === "真空绝热板")).toBe(true)
  })

  it("constructionCode 为空但 systemName 写着构造编号时也能命中外贴热固", () => {
    const layers = selectKnowledgePageLayers(
      MOCK_ROWS,
      "Ⅲ型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统",
      "外墙A1-3",
      "EQUIVALENT"
    )
    expect(layers).not.toBeNull()
    expect(layers!.some(l => l.name === "热固复合聚苯板（G型）")).toBe(true)
  })

  it("屋面按平屋面正置匹配并优先取带 λ 的页，分层可由当量底板衍生包覆浆料", () => {
    const eqLayers = selectKnowledgePageLayers(MOCK_ROWS, "Ⅰ型VICP屋面保温系统", "屋面Ⅰ-P1", "EQUIVALENT")
    expect(eqLayers).not.toBeNull()
    expect(eqLayers!.find(l => String(l.name).includes("复合保温板"))?.lambda).toBe(0.005)

    const layLayers = selectKnowledgePageLayers(MOCK_ROWS, "Ⅰ型VICP屋面保温系统", "屋面Ⅰ-P1", "LAYERED")
    expect(layLayers).not.toBeNull()
    expect(layLayers!.filter(l => String(l.name).includes("包覆浆料"))).toHaveLength(2)
    expect(layLayers!.some(l => l.name === "真空绝热板")).toBe(true)
    expect(layLayers!.filter(l => String(l.name).includes("包覆浆料")).map(l => l.thicknessMm)).toEqual([5, 5])
  })

  it("屋面Ⅰ/Ⅱ/Ⅲ型分层推导的包覆浆料按型号取 5/10/12.5mm", () => {
    const roof2 = selectKnowledgePageLayers(
      [
        {
          metadata: {
            structuredData: {
              pageTitle: "屋面热工计算参考选用表（Ⅱ型VICP屋面保温系统）",
              systems: [
                {
                  systemName: "屋面Ⅱ-P1（平屋面正置）",
                  layers: [
                    { name: "结构层", thicknessMm: 120, lambda: 1.74, alpha: 1 },
                    { name: "Ⅱ型VICP复合保温板", thicknessMm: null, lambda: 0.008, alpha: 1.25 }
                  ]
                }
              ]
            }
          }
        }
      ],
      "Ⅱ型VICP屋面保温系统",
      "屋面Ⅱ-P1",
      "LAYERED"
    )
    expect(roof2?.filter(l => String(l.name).includes("包覆浆料")).map(l => l.thicknessMm)).toEqual([10, 10])

    const roof3 = selectKnowledgePageLayers(
      [
        {
          metadata: {
            structuredData: {
              pageTitle: "屋面热工计算参考选用表（Ⅲ型VICP屋面保温系统）",
              systems: [
                {
                  systemName: "屋面Ⅲ-P1（平屋面正置）",
                  layers: [
                    { name: "结构层", thicknessMm: 120, lambda: 1.74, alpha: 1 },
                    { name: "Ⅲ型VICP复合保温板", thicknessMm: null, lambda: 0.011, alpha: 1.25 }
                  ]
                }
              ]
            }
          }
        }
      ],
      "Ⅲ型VICP屋面保温系统",
      "屋面Ⅲ-P1",
      "LAYERED"
    )
    expect(roof3?.filter(l => String(l.name).includes("包覆浆料")).map(l => l.thicknessMm)).toEqual([12.5, 12.5])
  })
})
