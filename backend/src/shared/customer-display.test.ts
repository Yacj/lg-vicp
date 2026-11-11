import { expect, it } from "vitest";
import { customerCandidateName, customerDateTime, customerEntityText, customerName } from "./customer-display.js";

const id = "c100b31b-22b3-410a-9624-0ac3b3fe2778";
it("展示名称由当前实体元数据决定，不依赖某个模型码的特判", () => {
  for (const code of ["VICP-OVERALL", "MODEL-UNSEEN-2027", "Q7"]) {
    const row = { id, schemeCode: code, constructionCode: code, schemeName: "整体当量法参考做法", systemName: "VICP 外墙系统" };
    expect(customerCandidateName(row)).toBe("整体当量法参考做法");
    expect(customerCandidateName({ ...row, schemeName: code })).toBe("VICP 外墙系统");
    expect(row.schemeCode).toBe(code);
  }
  expect(customerCandidateName({ id, name: id })).toBe("保温参考方案");
  expect(customerName(id)).toBe("未填写");
  expect(customerCandidateName({ sourcePageId: "page", referenceKind: "THERMAL_ROW", constructionCode: "MODEL-INTERNAL", schemeName: "已发布整体法做法" })).toBe("已发布整体法做法");
});
it("原页构造编号和正式产品名保留，发布行的内部编码隐藏", () => {
  expect(customerCandidateName({ sourcePageId: "page", referenceKind: "KNOWLEDGE_PAGE", schemeCode: "A3-1" })).toBe("A3-1");
  expect(customerCandidateName({ referenceKind: "KNOWLEDGE_PAGE", sourcePageId: "page", constructionCode: "A3-1" })).toBe("A3-1");
  expect(customerCandidateName({ schemeCode: "MODEL-A", productName: "Ⅲ型VICP复合保温板" })).toBe("Ⅲ型VICP复合保温板");
});
it("旧说明只替换绑定的内部身份，不改工程数字、页码和原表编号", () => {
  const row = { id, schemeCode: "MODEL-INTERNAL", schemeName: "整体法参考做法" };
  expect(customerEntityText(`${id} MODEL-INTERNAL：25mm，K=0.2322，第37页。`, [row]))
    .toBe("整体法参考做法 整体法参考做法：25mm，K=0.2322，第37页。");
  expect(customerEntityText("A3-1：25mm", [{ referenceKind: "KNOWLEDGE_PAGE", sourcePageId: "page", constructionCode: "A3-1" }])).toBe("A3-1：25mm");
  expect(customerEntityText(`未绑定 ${id}`, [])).not.toContain(id);
  expect(customerEntityText("K=0.1", [{ id: "1", schemeName: "名称" }])).toBe("K=0.1");
});
it("北京时间跨日显示，缺少历史时间时不猜测", () => {
  expect(customerDateTime("2026-10-25T19:12:53.401Z")).toBe("2026-10-26 03:12:53");
  expect(customerDateTime(undefined)).toBe("未记录");
  expect(customerDateTime("bad-date")).toBe("未记录");
});
