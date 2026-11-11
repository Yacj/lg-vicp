import type { Job } from "bullmq";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import type { ObjectStorage } from "../storage/index.js";
import type { AppQueues } from "../queues/queues.js";
import { collectionRuns, collectionSources, collectionTasks } from "../db/schema.js";
import { runCollectionAgent } from "../modules/collection/collection-agent.service.js";
import { runCollectionTask } from "../modules/collection/collection-fetch.service.js";
import { scanEnabledCollectionSources } from "../modules/collection/collection.service.js";
import { runSiteCollection } from "../modules/collection/site/collection-site.crawler.js";
import { scanDueSiteTasks } from "../modules/collection/site/collection-site.service.js";

interface CollectionFetchJobData {
  taskId?: string;
  runId?: string;
  sourceId?: string;
}

export function createCollectionFetchProcessor(
  db: Database,
  storage: ObjectStorage,
  queues: Pick<AppQueues, "collectionFetch" | "documentProcessing">
) {
  return async (job: Job<CollectionFetchJobData>): Promise<Record<string, unknown>> => {
    if (job.name === "scan_site_tasks") {
      const result = await scanDueSiteTasks({ db, queues });
      return { message: `站点采集扫描完成：检查 ${result.scanned} 个数据源，入队 ${result.enqueued} 个`, ...result };
    }
    if (job.name === "scan_sources") {
      const result = await scanEnabledCollectionSources({ db, storage, queues });
      return { message: `自动采集扫描完成：扫描 ${result.scanned} 个来源，入队 ${result.enqueued} 个任务`, ...result };
    }
    const taskId = job.data?.taskId;
    if (!taskId) throw new Error("采集任务缺少 taskId");
    if (job.name === "site_run") {
      const runId = job.data?.runId;
      const sourceId = job.data?.sourceId;
      if (!runId || !sourceId) throw new Error("网站采集任务缺少 runId/sourceId");
      try {
        const result = await runSiteCollection({ db }, { runId, taskId, sourceId });
        return { taskId, runId, ...result };
      } catch (error) {
        const finishedAt = new Date();
        // 只留人看的部分：drizzle 的报错会带整条 SQL 和参数，没必要展示给用户
        const raw = error instanceof Error ? error.message : "网站采集执行失败";
        const message = raw.split("\nparams:")[0]!.slice(0, 300);
        await db.update(collectionTasks).set({
          status: "FAILED",
          errorMessage: message,
          finishedAt,
          updatedAt: finishedAt
        }).where(eq(collectionTasks.id, taskId));
        // 运行记录与数据源也要收尾，否则界面会一直显示「采集中」，
        // 而弹窗里还停在上一次成功的时间点，两边对不上。
        await db.update(collectionRuns).set({
          status: "FAILED",
          currentUrl: null,
          errorMessage: message,
          finishedAt,
          updatedAt: finishedAt
        }).where(eq(collectionRuns.id, runId));
        await db.update(collectionSources).set({
          lastRunAt: finishedAt,
          updatedAt: finishedAt
        }).where(eq(collectionSources.id, sourceId));
        throw error;
      }
    }
    const [task] = await db.select({ mode: collectionTasks.mode }).from(collectionTasks).where(eq(collectionTasks.id, taskId)).limit(1);
    if (task?.mode === "AUTO") {
      const startedAt = new Date();
      await db.update(collectionTasks).set({ status: "RUNNING", startedAt, updatedAt: startedAt }).where(eq(collectionTasks.id, taskId));
      const result = await runCollectionAgent({ db, taskId });
      const finishedAt = new Date();
      await db.update(collectionTasks).set({
        status: result.status === "FAILED" ? "FAILED" : "WAITING_CONFIRM",
        resultMeta: { runId: result.runId, storedCount: result.storedCount, duplicateCount: result.duplicateCount, visitedCount: result.visitedCount },
        errorMessage: result.status === "FAILED" ? result.message : null,
        finishedAt,
        updatedAt: finishedAt
      }).where(eq(collectionTasks.id, taskId));
      return { taskId, ...result };
    }
    const result = await runCollectionTask({ db, storage }, taskId);
    return { taskId, ...result };
  };
}
