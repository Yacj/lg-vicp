/**
 * 地区与气候区后台权限码（与 src/db/seed.ts 的 permissionSeeds 合并写入，单一事实源）。
 * 命名沿用现有主数据约定：system:md:<实体>:<动作>。
 * 审核发布独立授权：普通运营可编辑草稿，发布必须另有权限。
 */
export const GEO_PERMISSIONS = {
  REGION_LIST: "system:md:region:list",
  REGION_CREATE: "system:md:region:add",
  REGION_UPDATE: "system:md:region:edit",
  REGION_DELETE: "system:md:region:remove",
  REGION_APPROVE: "system:md:region:approve",
  REGION_PUBLISH: "system:md:region:publish",
  REGION_IMPORT: "system:md:region:import",
  CLIMATE_ZONE_LIST: "system:md:climate-zone:list",
  CLIMATE_ZONE_UPDATE: "system:md:climate-zone:edit"
} as const;

export type GeoPermission = (typeof GEO_PERMISSIONS)[keyof typeof GEO_PERMISSIONS];

export const GEO_PERMISSION_SEEDS: ReadonlyArray<{
  code: GeoPermission;
  name: string;
  resource: string;
  action: string;
}> = [
  { code: GEO_PERMISSIONS.REGION_LIST, name: "查看城市与气候区映射", resource: "region", action: "list" },
  { code: GEO_PERMISSIONS.REGION_CREATE, name: "新增城市", resource: "region", action: "add" },
  { code: GEO_PERMISSIONS.REGION_UPDATE, name: "修改城市分区与来源说明", resource: "region", action: "edit" },
  { code: GEO_PERMISSIONS.REGION_DELETE, name: "删除未发布的草稿城市", resource: "region", action: "remove" },
  { code: GEO_PERMISSIONS.REGION_APPROVE, name: "提交审核与驳回城市", resource: "region", action: "approve" },
  { code: GEO_PERMISSIONS.REGION_PUBLISH, name: "发布城市映射供 C 端使用", resource: "region", action: "publish" },
  { code: GEO_PERMISSIONS.REGION_IMPORT, name: "上传甲方 Excel 生成导入草稿", resource: "region", action: "import" },
  { code: GEO_PERMISSIONS.CLIMATE_ZONE_LIST, name: "查看热工分区", resource: "climate-zone", action: "list" },
  { code: GEO_PERMISSIONS.CLIMATE_ZONE_UPDATE, name: "维护分区名称与设计原则", resource: "climate-zone", action: "edit" }
];
