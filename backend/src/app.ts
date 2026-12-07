import { randomUUID } from "node:crypto";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import fastify, { LogController } from "fastify";
import { sql } from "drizzle-orm";
import {
  serializerCompiler,
  validatorCompiler
} from "fastify-type-provider-zod";
import { env } from "./config/env.js";
import { corsPluginOptions } from "./shared/cors.js";
import { projectAiMemoryRoutes } from "./modules/ai/ai-project-memory.routes.js";
import { aiRoutes } from "./modules/ai/ai.routes.js";
import { solutionRoutes } from "./modules/ai/solution.routes.js";
import { aiKnowledgeRoutes } from "./modules/ai/ai-knowledge.routes.js";
import { aiVoiceRoutes } from "./modules/ai/ai-voice.routes.js";
import { aiAdminRoutes } from "./modules/ai/ai-admin.routes.js";
import { aiUsageRoutes } from "./modules/ai/ai-usage.routes.js";
import { aiDebugRoutes } from "./modules/ai/ai-debug.routes.js";
import { aiBusinessPromptRoutes } from "./modules/ai-config/ai-business-prompt.routes.js";
import { aiConfigRoutes } from "./modules/ai-config/ai-config.routes.js";
import { aiFilterRoutes } from "./modules/ai-config/ai-filter.routes.js";
import { aiQuickPromptAdminRoutes } from "./modules/ai/ai-quick-prompt.routes.js";
import { platformAiFeedbackRoutes } from "./modules/ai-feedback/ai-feedback.routes.js";
import { auditLogRoutes } from "./modules/audit-logs/audit-log.routes.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { clientProfileRoutes } from "./modules/client-profile/client-profile.routes.js";
import { dictRoutes } from "./modules/dicts/dicts.routes.js";
import { permissionRoutes } from "./modules/permissions/permissions.routes.js";
import {
  platformProjectRoutes,
  projectRoutes,
  workspaceProjectRoutes
} from "./modules/projects/projects.routes.js";
import { reportRoutes } from "./modules/reports/reports.routes.js";
import { publicShareRoutes, shareRoutes } from "./modules/shares/shares.routes.js";
import { fileRoutes } from "./modules/files/files.routes.js";
import { collectionRoutes } from "./modules/collection/collection.routes.js";
import { collectionSiteRoutes } from "./modules/collection/site/collection-site.routes.js";
import { knowledgeRoutes } from "./modules/knowledge/knowledge.routes.js";
import { knowledgeClientRoutes } from "./modules/knowledge/knowledge-client.routes.js";
import { publicLibraryAdminRoutes, publicLibraryClientRoutes } from "./modules/public-library/public-library.routes.js";
import { internalKnowledgeRoutes } from "./modules/knowledge/knowledge-internal.routes.js";
import { productRoutes } from "./modules/products/product.routes.js";
import { masterdataRoutes } from "./modules/masterdata/masterdata.routes.js";
import { masterdataClientRoutes } from "./modules/masterdata/masterdata-client.routes.js";
import { companyRoutes } from "./modules/company/company.routes.js";
import { companyAboutRoutes } from "./modules/company/company-about.routes.js";
import { constructionRoutes } from "./modules/construction/construction.routes.js";
import { thicknessRuleRoutes } from "./modules/construction/thickness-rule.routes.js";
import { thermalRoutes } from "./modules/thermal/thermal.routes.js";
import { aiThermalRoutes } from "./modules/thermal/ai-thermal.routes.js";
import { clientThermalRoutes } from "./modules/thermal/client-thermal.routes.js";
import { standardRoutes } from "./modules/standard/standard.routes.js";
import { geoRoutes } from "./modules/geo/geo.routes.js";
import { selectionTaskRoutes } from "./modules/selection/selection-task.routes.js";
import { geoClientRoutes } from "./modules/geo/geo-client.routes.js";
import { comparisonRoutes } from "./modules/comparison/comparison.routes.js";
import { aiComparisonRoutes } from "./modules/comparison/ai-comparison.routes.js";
import { nodeRoutes } from "./modules/nodes/node.routes.js";
import { reportTemplateRoutes } from "./modules/reports/report-template.routes.js";
import { reportPlatformRoutes } from "./modules/reports/report-platform.routes.js";
import { reviewCenterRoutes } from "./modules/review-center/review-center.routes.js";
import { workbenchRoutes } from "./modules/workbench/workbench.routes.js";
import { notificationRoutes } from "./modules/notifications/notification.routes.js";
import { userRoutes } from "./modules/users/users.routes.js";
import { systemManagementRoutes } from "./modules/system-management/system-management.routes.js";
import { platformOpsRoutes } from "./modules/platform-ops/platform-ops.routes.js";
import { authPlugin } from "./plugins/auth.js";
import { errorHandlerPlugin } from "./plugins/error-handler.js";
import { databasePlugin } from "./plugins/database.js";
import { queuesPlugin } from "./plugins/queues.js";
import { redisPlugin } from "./plugins/redis.js";
import { requestContextPlugin } from "./plugins/request-context.js";
import { swaggerPlugin } from "./plugins/swagger.js";
import { storagePlugin } from "./plugins/storage.js";
import { ok } from "./shared/response.js";

export async function buildApp() {
  const app = fastify({
    logger: env.NODE_ENV === "test" ? false : {
      level: env.NODE_ENV === "development" ? "debug" : "info"
    },
    logController: new LogController({
      disableRequestLogging: true
    }),
    genReqId: () => randomUUID()
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(errorHandlerPlugin);
  await app.register(cors, corsPluginOptions);
  await app.register(helmet, {
    // 纯 HTTP 公网部署下，upgrade-insecure-requests 会把页面子资源强制升级为 https，
    // 而 8080 无 TLS，导致 swagger-ui 静态资源全部 ERR_SSL_PROTOCOL_ERROR
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        "upgrade-insecure-requests": null
      }
    },
    // API 供 B/C/AI 任意前端跨域调用，关闭 helmet 默认 CORP: same-origin
    crossOriginResourcePolicy: false,
    // COOP/HSTS 仅对可信来源（HTTPS/localhost）生效，公网 IP 明文 HTTP 下无意义且产生浏览器告警
    crossOriginOpenerPolicy: false,
    strictTransportSecurity: false
  });
  await app.register(requestContextPlugin);
  await app.register(databasePlugin);
  await app.register(redisPlugin);
  await app.register(queuesPlugin);
  await app.register(storagePlugin);
  await app.register(authPlugin);
  await app.register(swaggerPlugin);

  app.get("/favicon.ico", {
    schema: { hide: true }
  }, async (_request, reply) => reply.code(204).send());

  app.get("/health", async (request) =>
    ok(request, {
      status: "ok",
      service: "lg-vicp-backend",
      message: "服务运行正常"
    })
  );

  app.get("/health/live", {
    schema: { tags: ["公共 / 健康检查"], summary: "检查服务进程是否存活" }
  }, async (request) => ok(request, { status: "ok", message: "服务进程运行正常" }));

  app.get("/health/ready", {
    schema: { tags: ["公共 / 健康检查"], summary: "检查依赖服务是否就绪" }
  }, async (request, reply) => {
    const checks: Record<string, string> = {};
    await Promise.all([
      app.db.execute(sql`select 1`).then(() => { checks.database = "正常"; }).catch(() => { checks.database = "异常"; }),
      app.redis.ping().then(() => { checks.redis = "正常"; }).catch(() => { checks.redis = "异常"; }),
      app.storage.healthCheck().then(() => { checks.storage = "正常"; }).catch(() => { checks.storage = "异常"; })
    ]);
    const ready = Object.values(checks).every((value) => value === "正常");
    return reply.status(ready ? 200 : 503).send(ok(request, {
      status: ready ? "ready" : "not_ready",
      message: ready ? "所有依赖服务均已就绪" : "部分依赖服务尚未就绪",
      checks
    }));
  });

  await app.register(authRoutes, { prefix: "/api/v1/auth" });
  await app.register(clientProfileRoutes, { prefix: "/api/v1/client" });
  await app.register(dictRoutes, { prefix: "/api/v1" });
  await app.register(permissionRoutes, { prefix: "/api/v1" });
  await app.register(projectRoutes, { prefix: "/api/v1" });
  await app.register(workspaceProjectRoutes, { prefix: "/api/v1/workspace" });
  await app.register(platformProjectRoutes, { prefix: "/api/v1/platform" });
  await app.register(userRoutes, { prefix: "/api/v1/platform" });
  await app.register(auditLogRoutes, { prefix: "/api/v1/platform" });
  await app.register(systemManagementRoutes, { prefix: "/api/v1/platform" });
  await app.register(platformOpsRoutes, { prefix: "/api/v1/platform" });
  await app.register(knowledgeRoutes, { prefix: "/api/v1/platform/knowledge" });
  await app.register(publicLibraryAdminRoutes, { prefix: "/api/v1/platform/library" });
  await app.register(collectionRoutes, { prefix: "/api/v1/platform/collection" });
  await app.register(collectionSiteRoutes, { prefix: "/api/v1/platform/collection" });
  await app.register(internalKnowledgeRoutes, { prefix: "/api/v1/internal/knowledge" });
  await app.register(productRoutes, { prefix: "/api/v1/platform/products" });
  await app.register(masterdataRoutes, { prefix: "/api/v1/platform/masterdata" });
  await app.register(companyRoutes, { prefix: "/api/v1/platform/company" });
  await app.register(constructionRoutes, { prefix: "/api/v1/platform/construction" });
  await app.register(thicknessRuleRoutes, { prefix: "/api/v1/platform/construction/thickness-rules" });
  await app.register(thermalRoutes, { prefix: "/api/v1/platform/thermal" });
  await app.register(aiThermalRoutes, { prefix: "/api/v1/ai/thermal" });
  await app.register(clientThermalRoutes, { prefix: "/api/v1/client/thermal" });
  await app.register(standardRoutes, { prefix: "/api/v1/platform/standard" });
  await app.register(geoRoutes, { prefix: "/api/v1/platform/geo" });
  await app.register(comparisonRoutes, { prefix: "/api/v1/platform/comparison" });
  await app.register(aiComparisonRoutes, { prefix: "/api/v1/ai/comparison" });
  await app.register(nodeRoutes, { prefix: "/api/v1/platform/nodes" });
  await app.register(reportTemplateRoutes, { prefix: "/api/v1/platform/report-templates" });
  await app.register(reportPlatformRoutes, { prefix: "/api/v1/platform/reports" });
  await app.register(reviewCenterRoutes, { prefix: "/api/v1/platform/review-center" });
  await app.register(workbenchRoutes, { prefix: "/api/v1/platform/workbench" });
  await app.register(aiConfigRoutes, { prefix: "/api/v1/platform" });
  await app.register(aiBusinessPromptRoutes, { prefix: "/api/v1/platform" });
  await app.register(aiFilterRoutes, { prefix: "/api/v1/platform" });
  await app.register(aiQuickPromptAdminRoutes, { prefix: "/api/v1/platform" });
  await app.register(platformAiFeedbackRoutes, { prefix: "/api/v1/platform/ai" });
  await app.register(notificationRoutes, { prefix: "/api/v1/platform" });
  await app.register(aiAdminRoutes, { prefix: "/api/v1/platform/ai" });
  await app.register(aiUsageRoutes, { prefix: "/api/v1/platform/ai" });
  await app.register(aiDebugRoutes, { prefix: "/api/v1/platform/ai" });
  await app.register(aiRoutes, { prefix: "/api/v1/ai" });
  await app.register(solutionRoutes, { prefix: "/api/v1/ai" });
  await app.register(selectionTaskRoutes, { prefix: "/api/v1/ai" });
  await app.register(projectAiMemoryRoutes, { prefix: "/api/v1" });
  await app.register(aiKnowledgeRoutes, { prefix: "/api/v1/ai/knowledge" });
  await app.register(aiVoiceRoutes, { prefix: "/api/v1/ai" });
  await app.register(masterdataClientRoutes, { prefix: "/api/v1/client" });
  await app.register(geoClientRoutes, { prefix: "/api/v1/client/masterdata" });
  await app.register(companyAboutRoutes, { prefix: "/api/v1" });
  await app.register(knowledgeClientRoutes, { prefix: "/api/v1/client" });
  await app.register(publicLibraryClientRoutes, { prefix: "/api/v1/client" });
  await app.register(fileRoutes, { prefix: "/api/v1/files" });
  await app.register(reportRoutes, { prefix: "/api/v1" });
  await app.register(shareRoutes, { prefix: "/api/v1" });
  await app.register(publicShareRoutes, { prefix: "/api/v1/public" });

  return app;
}
