import { z } from "zod";
import { paginationQuerySchema } from "../../shared/pagination.js";
import { PROJECT_VISIBILITY } from "../../shared/constants.js";

/** 可写入的可见范围：私有 / 公开给全部已登录用户 / 按部门公开。 */
const writeVisibility = z.enum([
  PROJECT_VISIBILITY.PRIVATE,
  PROJECT_VISIBILITY.PUBLIC,
  PROJECT_VISIBILITY.DEPARTMENT
]);
/** 列表过滤值（含历史数据展示兼容）。 */
const listVisibility = z.enum([
  PROJECT_VISIBILITY.PRIVATE,
  PROJECT_VISIBILITY.DEPARTMENT,
  PROJECT_VISIBILITY.PUBLIC
]);

/**
 * C 端列表视图过滤：ALL 只是视图，不是存储权限类型。
 * ALL=可访问合集，PUBLIC=全局公开及本人可访问的部门公开，PRIVATE=本人私有。
 */
export const PROJECT_LIST_SCOPES = ["ALL", "PUBLIC", "PRIVATE"] as const;
export const projectListScopeSchema = z.enum(PROJECT_LIST_SCOPES);
export type ProjectListScope = z.infer<typeof projectListScopeSchema>;

function assertVisibilityShape(
  value: { visibility: string; visibleDepartmentId?: string | null },
  context: z.RefinementCtx
) {
  if (value.visibility === PROJECT_VISIBILITY.DEPARTMENT && !value.visibleDepartmentId) {
    context.addIssue({ code: "custom", path: ["visibleDepartmentId"], message: "部门可见项目必须选择可见部门" });
  }
  if (value.visibility !== PROJECT_VISIBILITY.DEPARTMENT && value.visibleDepartmentId) {
    context.addIssue({ code: "custom", path: ["visibleDepartmentId"], message: "只有部门可见项目可以设置可见部门" });
  }
}

export const createProjectBodySchema = z.object({
  name: z.string().trim().min(1, "请输入项目名称").max(120, "项目名称不能超过 120 个字符"),
  description: z.string().max(2000, "项目描述不能超过 2000 个字符").optional(),
  region: z.string().trim().max(80, "地区不能超过 80 个字符").optional(),
  buildingType: z.string().trim().max(80, "建筑类型不能超过 80 个字符").optional(),
  regionCode: z.string().trim().min(1).max(64).nullable().optional(),
  buildingTypeCode: z.enum(["RESIDENTIAL", "PUBLIC"]).nullable().optional(),
  visibility: writeVisibility.default(PROJECT_VISIBILITY.PRIVATE),
  visibleDepartmentId: z.uuid("部门 ID 格式不正确").nullable().optional(),
  includeChildDepartments: z.boolean().optional()
}).superRefine((value, context) => assertVisibilityShape(value, context));

export const clientProjectListQuerySchema = paginationQuerySchema.extend({
  /**
   * 不传时保持历史语义：只返回本人创建的项目（可用 visibility 再过滤）。
   * 传 ALL/PUBLIC/PRIVATE 时按当前用户授权范围过滤，过滤在 SQL 完成。
   */
  scope: projectListScopeSchema.optional(),
  visibility: listVisibility.optional(),
  keyword: z.string().trim().max(120, "搜索关键词不能超过 120 个字符").optional()
});

export const projectParamsSchema = z.object({
  id: z.uuid("项目 ID 格式不正确")
});

export const updateProjectBodySchema = z.object({
  name: z.string().trim().min(1, "请输入项目名称").max(120, "项目名称不能超过 120 个字符").optional(),
  description: z.string().max(2000, "项目描述不能超过 2000 个字符").optional(),
  region: z.string().trim().max(80, "地区不能超过 80 个字符").optional(),
  buildingType: z.string().trim().max(80, "建筑类型不能超过 80 个字符").optional(),
  regionCode: z.string().trim().min(1).max(64).nullable().optional(),
  buildingTypeCode: z.enum(["RESIDENTIAL", "PUBLIC"]).nullable().optional()
}).refine((value) => Object.keys(value).length > 0, "至少需要修改一个字段");

export const updateVisibilityBodySchema = z.object({
  visibility: writeVisibility,
  visibleDepartmentId: z.uuid("部门 ID 格式不正确").nullable().optional(),
  includeChildDepartments: z.boolean().optional()
}).superRefine((value, context) => assertVisibilityShape(value, context));

export const platformProjectListQuerySchema = paginationQuerySchema.extend({
  visibility: listVisibility.optional(),
  keyword: z.string().trim().max(120).optional()
});
