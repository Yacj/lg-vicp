/**
 * 对话流程模拟器（离线，不连库、不调模型）。
 *
 * 目的：把「用户一句话 → 后端实际会怎么处理」跑成可读的对话记录，用来暴露规则漏洞。
 * 用的是**真实实现**：groundComparator / selectionDeltaIsGrounded / resolveRegion /
 * mergeSelectionPatch / computeTaskProgress，不是手写假输出。
 *
 * 用法：node --import tsx scripts/simulate-dialogues.ts
 */
import "dotenv/config";
import { resolveRegion } from "../src/modules/geo/region-resolver.js";
import {
  groundComparator,
  selectionDeltaIsGrounded,
  selectionDeltaSchema,
  type SelectionDelta
} from "../src/modules/selection/selection-delta.js";
import {
  emptySelectionTask,
  mergeSelectionPatch,
  type SelectionApplicationPart,
  type SelectionTaskPatch,
  type SelectionTaskSnapshot
} from "../src/modules/selection/selection-part-merge.js";
import { computeTaskProgress, type SelectionPartProgressInput } from "../src/modules/selection/selection-task-progress.js";

// ---------------------------------------------------------------- 假数据（只用于解析与进度，不代表真实库）

const REGIONS = [
  { code: "浙江-杭州市", name: "杭州市", shortName: "杭州", provinceName: "浙江", aliases: ["杭"], climateZoneCode: "3A", nationalCode: null, lifecycle: "ACTIVE" as const, supersededByCode: null },
  { code: "浙江-杭州市（旧）", name: "杭州市区", shortName: null, provinceName: "浙江", aliases: [], climateZoneCode: "3A", nationalCode: null, lifecycle: "ACTIVE" as const, supersededByCode: null },
  { code: "江苏-南京市", name: "南京市", shortName: "南京", provinceName: "江苏", aliases: [], climateZoneCode: "3A", nationalCode: null, lifecycle: "ACTIVE" as const, supersededByCode: null }
];

const SYSTEMS = { 外墙: "sys-wall-vicp", 屋面: "sys-roof-xps" } as const;

let partSeq = 0;
const line = (text = "") => console.log(text);
const say = (who: "用户" | "系统", text: string) => console.log(`${who === "用户" ? "👤" : "🤖"} ${text}`);
const note = (text: string) => console.log(`   ↳ ${text}`);

/** 从一句原话构造模型应提交的 delta（模拟语义层输出，故意按最宽的口径给） */
function buildDelta(message: string, overrides: Partial<SelectionDelta> = {}): SelectionDelta {
  return selectionDeltaSchema.parse({
    cityText: null,
    buildingTypeText: null,
    comparisonRequested: null,
    parts: [],
    evidence: message,
    ...overrides
  });
}

function partProgress(snapshot: SelectionTaskSnapshot): SelectionPartProgressInput[] {
  return snapshot.parts.map(part => ({
    partId: part.id,
    applicationPart: part.applicationPart,
    systemScope: part.systemScope,
    targetK: part.targetK,
    targetKSource: part.targetKSource,
    calculationMode: part.calculationMode,
    readiness: part.readiness,
    modeCandidates: []
  }));
}

function progressOf(snapshot: SelectionTaskSnapshot) {
  return computeTaskProgress({
    regionResolution: snapshot.regionResolution,
    buildingType: snapshot.buildingType,
    parts: partProgress(snapshot),
    confirmed: false
  });
}

/** 一轮：判定有没有被原话支撑 → 生成 patch → 合并 → 打印追问 */
function turn(opts: {
  state: SelectionTaskSnapshot;
  message: string;
  delta: SelectionDelta;
  patch?: SelectionTaskPatch;
  label?: string;
}) {
  const grounded = selectionDeltaIsGrounded(opts.message, opts.delta);
  line(`\n   [检查] 原话支撑=${grounded ? "通过" : "未通过"}　比较符=${
    opts.delta.parts[0] ? String(groundComparator(opts.delta.parts[0].evidence, opts.delta.parts[0].comparator)) : "—"}`);
  if (!grounded) {
    note("语义层提交的增量没通过原话核对 → 本轮不写任务，只回当前缺口");
    const progress = progressOf(opts.state);
    say("系统", progress.nextAsk?.text ?? "（无追问）");
    return opts.state;
  }
  const patch = opts.patch ?? {};
  const outcome = mergeSelectionPatch(opts.state, patch, part => `part-${++partSeq}-${part}`);
  const progress = progressOf(outcome.next);
  if (outcome.invalidated.length) {
    note(`失效 ${outcome.invalidated.length} 个部位：${outcome.invalidated.map(item => `${item.applicationPart}/${item.code}`).join("、")}`);
  }
  if (outcome.needsRecheck.length) note(`保留待复核 ${outcome.needsRecheck.length} 个部位`);
  if (outcome.warnings.length) outcome.warnings.forEach(warning => note(`警告：${warning}`));
  note(`步骤=${progress.currentStep} 可进第4步=${progress.canEnterStep4} 可确认=${progress.canConfirm}`);
  say("系统", progress.nextAsk?.text ?? "（无追问）");
  return outcome.next;
}

// ---------------------------------------------------------------- 场景

function scenarioNormal() {
  line("\n===== 场景 1｜正常五步（一句话尽量一次给全）=====");
  let state = emptySelectionTask();

  say("用户", "浙江杭州的项目，公共建筑，帮我做保温选型");
  state = turn({
    state,
    message: "浙江杭州的项目，公共建筑，帮我做保温选型",
    delta: buildDelta("浙江杭州的项目，公共建筑，帮我做保温选型", {
      cityText: "杭州",
      buildingTypeText: "公共建筑"
    }),
    patch: { regionCode: "浙江-杭州市", regionResolution: "RESOLVED", buildingType: "PUBLIC" }
  });

  say("用户", "外墙用 VICP 复合保温板，屋面用 XPS 板");
  state = turn({
    state,
    message: "外墙用 VICP 复合保温板，屋面用 XPS 板",
    delta: buildDelta("外墙用 VICP 复合保温板，屋面用 XPS 板", {
      parts: [
        { applicationPart: "EXTERNAL_WALL", systemText: "VICP 复合保温板", targetK: null, comparator: null, calculationMode: null, evidence: "外墙用 VICP 复合保温板" },
        { applicationPart: "ROOF", systemText: "XPS 板", targetK: null, comparator: null, calculationMode: null, evidence: "屋面用 XPS 板" }
      ]
    }),
    patch: {
      parts: [
        { applicationPart: "EXTERNAL_WALL", systemScope: [SYSTEMS.外墙] },
        { applicationPart: "ROOF", systemScope: [SYSTEMS.屋面] }
      ]
    }
  });

  say("用户", "外墙 K 不超过 0.30，屋面 K 不超过 0.25");
  state = turn({
    state,
    message: "外墙 K 不超过 0.30，屋面 K 不超过 0.25",
    delta: buildDelta("外墙 K 不超过 0.30，屋面 K 不超过 0.25", {
      parts: [
        { applicationPart: "EXTERNAL_WALL", systemText: null, targetK: 0.3, comparator: "LTE", calculationMode: null, evidence: "外墙 K 不超过 0.30" },
        { applicationPart: "ROOF", systemText: null, targetK: 0.25, comparator: "LTE", calculationMode: null, evidence: "屋面 K 不超过 0.25" }
      ]
    }),
    patch: {
      parts: [
        { applicationPart: "EXTERNAL_WALL", targetK: 0.3, targetKComparator: "LTE", targetKSource: "USER_INPUT" },
        { applicationPart: "ROOF", targetK: 0.25, targetKComparator: "LTE", targetKSource: "USER_INPUT" }
      ]
    }
  });

  say("用户", "不用对比传统材料");
  state = turn({
    state,
    message: "不用对比传统材料",
    delta: buildDelta("不用对比传统材料", { comparisonRequested: false }),
    patch: { comparisonRequested: false }
  });

  say("用户", "生成方案");
  const progress = progressOf(state);
  note(`生成前置：可确认=${progress.canConfirm} 阻塞部位=${progress.blockedPartIds.length}`);
  say("系统", progress.canConfirm ? "（进入第 5 步生成）" : `还不能生成，缺：${progress.nextMissingFields.filter(item => item.blocking).map(item => item.field).join("、")}`);
}

function scenarioNoK() {
  line("\n===== 场景 2｜用户不给 K，硬门槛能否拦住 =====");
  let state = emptySelectionTask();
  say("用户", "杭州公共建筑，外墙 VICP 板，直接帮我推荐型号");
  state = turn({
    state,
    message: "杭州公共建筑，外墙 VICP 板，直接帮我推荐型号",
    delta: buildDelta("杭州公共建筑，外墙 VICP 板，直接帮我推荐型号", {
      cityText: "杭州",
      buildingTypeText: "公共建筑",
      parts: [{ applicationPart: "EXTERNAL_WALL", systemText: "VICP 板", targetK: null, comparator: null, calculationMode: null, evidence: "外墙 VICP 板" }]
    }),
    patch: {
      regionCode: "浙江-杭州市", regionResolution: "RESOLVED", buildingType: "PUBLIC",
      parts: [{ applicationPart: "EXTERNAL_WALL", systemScope: [SYSTEMS.外墙] }]
    }
  });
  note("结论：停在第 3 步，不给型号 —— 符合规范，但用户会觉得\"我明明说了体系\"");
}

function scenarioAmbiguousCity() {
  line("\n===== 场景 3｜城市多命中 / 对不上 =====");
  for (const input of ["杭州", "杭州市区", "杭", "临安", "浙江杭州拱墅区"]) {
    const result = resolveRegion(input, REGIONS as never);
    note(`「${input}」→ ${result.status}${"region" in result && result.region ? ` → ${result.region.name}` : ""}${"candidates" in result && result.candidates ? ` 候选 ${result.candidates.length} 个` : ""}`);
  }
  note("观察：短名/别名命中是否唯一，直接决定第 1 步是过关还是要用户再选");
}

function scenarioBuildingType() {
  line("\n===== 场景 4｜只说\"民用建筑\" =====");
  say("用户", "民用建筑，杭州");
  const delta = buildDelta("民用建筑，杭州", { cityText: "杭州", buildingTypeText: "民用建筑" });
  note(`语义层给的类型文本=${delta.buildingTypeText}（后端应判为不明确，不能落成 RESIDENTIAL）`);
  const state = mergeSelectionPatch(emptySelectionTask(), { regionCode: "浙江-杭州市", regionResolution: "RESOLVED" }).next;
  const progress = progressOf(state);
  note(`步骤=${progress.currentStep}，追问=${progress.nextAsk?.text ?? "无"}`);
}

function scenarioComparatorConflict() {
  line("\n===== 场景 5｜K 口径冲突 =====");
  for (const evidence of ["外墙 K 低于 0.30", "外墙 K 不超过 0.30", "外墙 K 低于0.30，不超过0.30", "外墙 K < 0.30", "外墙 K 小于等于 0.30"]) {
    const result = groundComparator(evidence, "LTE");
    note(`「${evidence}」→ ${result === null ? "不收（要求重说）" : `按 ${result}`}`);
  }
}

function scenarioChangeCity() {
  line("\n===== 场景 6｜已经有推荐后改城市 =====");
  let state = mergeSelectionPatch(emptySelectionTask(), {
    regionCode: "浙江-杭州市", regionResolution: "RESOLVED", buildingType: "PUBLIC",
    parts: [
      { applicationPart: "EXTERNAL_WALL", systemScope: [SYSTEMS.外墙], targetK: 0.3, targetKSource: "USER_INPUT", calculationMode: "EQUIVALENT" },
      { applicationPart: "ROOF", systemScope: [SYSTEMS.屋面], targetK: 0.25, targetKSource: "STANDARD_DERIVED", calculationMode: "LAYERED" }
    ]
  }, part => `part-${part}`).next;

  say("用户", "改成南京");
  state = turn({
    state,
    message: "改成南京",
    delta: buildDelta("改成南京", { cityText: "南京" }),
    patch: { regionCode: "江苏-南京市", regionResolution: "RESOLVED" }
  });
  const wall = state.parts.find(part => part.applicationPart === "EXTERNAL_WALL")!;
  const roof = state.parts.find(part => part.applicationPart === "ROOF")!;
  note(`外墙（用户输入）K=${wall.targetK} 待复核=${wall.targetKNeedsRecheck}｜屋面（标准带出）K=${roof.targetK}`);
}

function scenarioModeSwitch() {
  line("\n===== 场景 7｜当量改分层 =====");
  let state = mergeSelectionPatch(emptySelectionTask(), {
    regionCode: "浙江-杭州市", regionResolution: "RESOLVED", buildingType: "PUBLIC",
    parts: [{ applicationPart: "EXTERNAL_WALL", systemScope: [SYSTEMS.外墙], targetK: 0.3, targetKSource: "USER_INPUT", calculationMode: "EQUIVALENT" }]
  }, part => `part-${part}`).next;
  say("用户", "外墙改用分层算法算");
  state = turn({
    state,
    message: "外墙改用分层算法算",
    delta: buildDelta("外墙改用分层算法算", {
      parts: [{ applicationPart: "EXTERNAL_WALL", systemText: null, targetK: null, comparator: null, calculationMode: "LAYERED", evidence: "外墙改用分层算法算" }]
    }),
    patch: { parts: [{ applicationPart: "EXTERNAL_WALL", calculationMode: "LAYERED" }] }
  });
  note("观察：这里只知道\"换成分层\"，是否知道该体系有没有分层页？没有就应改当量页并说明——这段逻辑在知识库侧，模拟里看不到");
}

function scenarioReportLocked() {
  line("\n===== 场景 8｜报告已生成后再改条件 =====");
  note("规则：已生成报告不改，要新结果须重新确认再出一版");
  note("代码现状：报告来自不可变快照；任务改条件不影响已出报告 —— 这一条需要连库验证（本模拟未覆盖）");
}

function main() {
  line("对话流程模拟（离线，纯函数 + 真实解析器）");
  line("说明：模型输出用 buildDelta 模拟，后端判定全部走真实实现");
  scenarioNormal();
  scenarioNoK();
  scenarioAmbiguousCity();
  scenarioBuildingType();
  scenarioComparatorConflict();
  scenarioChangeCity();
  scenarioModeSwitch();
  scenarioReportLocked();
  line("\n===== 模拟结束 =====");
}

main();
