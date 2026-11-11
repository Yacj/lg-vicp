import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AUTH_CLIENTS } from "../../shared/constants.js";
import { requireClient } from "../../shared/client-guard.js";
import { getCurrentUser } from "../../shared/current-user.js";
import { BusinessError, ForbiddenError } from "../../shared/errors.js";
import { MD_PERMISSIONS } from "../../shared/md-permissions.js";
import { ok } from "../../shared/response.js";
import {
  catalogProductListQuerySchema,
  replaceThicknessSpecsBodySchema,
  catalogProductParamsSchema,
  createCatalogProductBodySchema,
  productCompareBodySchema,
  vicpVsTraditionalBodySchema,
  updateCatalogProductBodySchema
} from "./product.schemas.js";
import {
  compareCatalogProducts,
  listKnowledgeProductCandidates,
  createCatalogProduct,
  deleteCatalogProduct,
  getCatalogProduct,
  listCatalogProducts,
  listProductThicknessSpecs,
  replaceProductThicknessSpecs,
  updateCatalogProduct
} from "./product.service.js";
import { compareProductSources, compareVicpWithTraditional } from "./product-compare.service.js";

const TAG = "B端 / 平台 / 产品管理";

function requirePermission(request: Parameters<typeof getCurrentUser>[0], permissionCode: string) {
  const user = getCurrentUser(request);
  if (user.role !== "SUPER_ADMIN" && !(user.permissionCodes ?? []).includes(permissionCode)) {
    throw new ForbiddenError("当前账号没有产品管理权限");
  }
  return user;
}

export async function productRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();
  const preAdmin = [app.authenticate, requireClient(AUTH_CLIENTS.B_ADMIN)];

  route.get("/", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "产品最小骨架列表", querystring: catalogProductListQuerySchema }
  }, async (request) => {
    requirePermission(request, MD_PERMISSIONS.PRODUCT_LIST);
    return ok(request, await listCatalogProducts(app.db, request.query));
  });

  route.post("/", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "新增产品", body: createCatalogProductBodySchema }
  }, async (request) => {
    const actor = requirePermission(request, MD_PERMISSIONS.PRODUCT_CREATE);
    return ok(request, {
      message: "产品已创建",
      product: await createCatalogProduct(app.db, request, actor, request.body)
    });
  });

  route.get("/:id/thickness-specs", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "产品逐厚度规格", params: catalogProductParamsSchema }
  }, async (request) => {
    requirePermission(request, MD_PERMISSIONS.PRODUCT_LIST);
    return ok(request, { items: await listProductThicknessSpecs(app.db, request.params.id) });
  });

  route.put("/:id/thickness-specs", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG], summary: "整表替换产品逐厚度规格", params: catalogProductParamsSchema,
      body: replaceThicknessSpecsBodySchema
    }
  }, async (request) => {
    const actor = requirePermission(request, MD_PERMISSIONS.PRODUCT_UPDATE);
    return ok(request, { items: await replaceProductThicknessSpecs(app.db, request, actor, request.params.id, request.body.items) });
  });

  route.post("/compare", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "对比 2~N 个产品的已确认字段", body: productCompareBodySchema }
  }, async (request) => {
    const actor = requirePermission(request, MD_PERMISSIONS.PRODUCT_LIST);
    // 新口径：产品与知识库构造混选；没传 sources 时仍走旧的产品对比
    if (request.body.sources?.length) {
      return ok(request, await compareProductSources(app.db, request, actor, request.body.sources, request.body.explainWithAi));
    }
    if (!request.body.productIds?.length) throw new BusinessError("至少选择 2 个对比对象");
    return ok(request, await compareCatalogProducts(
      app.db,
      request,
      actor,
      request.body.productIds,
      request.body.explainWithAi
    ));
  });

  /**
   * 产品对比的本意：左边我们的 VICP 产品/构造，右边传统保温材料，
   * 比同一个目标 K 下各自需要的厚度。与 AI 对话里那张对比表同口径。
   */
  route.post("/compare-traditional", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "VICP 与传统材料在同一目标 K 下的厚度对比", body: vicpVsTraditionalBodySchema }
  }, async (request) => {
    const actor = requirePermission(request, MD_PERMISSIONS.PRODUCT_LIST);
    return ok(request, await compareVicpWithTraditional(app.db, request, actor, request.body));
  });

  route.get("/knowledge-candidates", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "列出知识库中的产品候选（图集构造档位）" }
  }, async (request) => {
    requirePermission(request, MD_PERMISSIONS.PRODUCT_LIST);
    return ok(request, { items: await listKnowledgeProductCandidates(app.db) });
  });

  route.get("/:id", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "产品详情", params: catalogProductParamsSchema }
  }, async (request) => {
    requirePermission(request, MD_PERMISSIONS.PRODUCT_LIST);
    return ok(request, await getCatalogProduct(app.db, request.params.id));
  });

  route.put("/:id", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "修改产品", params: catalogProductParamsSchema, body: updateCatalogProductBodySchema }
  }, async (request) => {
    const actor = requirePermission(request, MD_PERMISSIONS.PRODUCT_UPDATE);
    return ok(request, {
      message: "产品已更新",
      product: await updateCatalogProduct(app.db, request, actor, request.params.id, request.body)
    });
  });

  route.delete("/:id", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "删除产品", params: catalogProductParamsSchema }
  }, async (request) => {
    const actor = requirePermission(request, MD_PERMISSIONS.PRODUCT_DELETE);
    await deleteCatalogProduct(app.db, request, actor, request.params.id);
    return ok(request, { message: "产品已删除" });
  });
}
