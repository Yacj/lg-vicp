/**
 * 选型任务五步进度与缺失字段计算。
 *
 * 由后端纯函数计算，不进入 LLM 上下文、不接受模型输出：
 * 进度和「下一步该问什么」必须是确定性的，否则同一句话在不同轮次会得到不同门禁。
 *
 * 五步对应甲方流程。移动端除「设计什么系统」和「选推荐型号」外都用对话问，
 * 这里只决定缺什么、缺了能不能往下走：
 *   1 城市 + 民用/公共建筑
 *   2 设计体系（可多选；没指定就用最接近的已发布体系，并再确认）
 *   3 墙体、屋面各自的目标 K（没有 K 不能继续；比较默认小于等于）
 *   4 推荐型号，或询问要不要和传统材料做优劣对比
 *   5 生成方案；做了对比就放进同一份报告
 */

import { buildingTypeQuestion } from "../../shared/building-type.js";

export type ApplicationPart = "EXTERNAL_WALL" | "ROOF";
export type BuildingType = "RESIDENTIAL" | "PUBLIC";
export type RegionResolution = "RESOLVED" | "AMBIGUOUS" | "UNVERIFIED";
export type CalculationMode = "EQUIVALENT" | "LAYERED";
export type TaskPartReadiness = "INCOMPLETE" | "READY" | "NO_MATCH" | "INVALIDATED";
export type TargetKSource = "USER_INPUT" | "STANDARD_DERIVED" | "UNVERIFIED_STANDARD";

export type SelectionPartProgressInput = {
  partId: string;
  applicationPart: ApplicationPart;
  systemScope: readonly string[];
  /** 系统名快照（systemScope 是虚拟 ID，名字单独存一份便于展示） */
  systemScopeNames?: readonly string[];
  targetK: number | null;
  targetKSource: TargetKSource | null;
  calculationMode: CalculationMode | null;
  readiness: TaskPartReadiness;
  /** 该部位可用的计算方法集合；长度 > 1 且未选择时必须让用户明确选（Q07） */
  modeCandidates?: readonly CalculationMode[];
};

export type SelectionTaskProgressInput = {
  regionResolution: RegionResolution | null;
  buildingType: BuildingType | null;
  parts: readonly SelectionPartProgressInput[];
  /** 是否已生成汇总确认快照 */
  confirmed: boolean;
  /**
   * 是否已经问过「要不要和传统材料对比」。
   * 未传时按已问过处理，避免旧调用方突然多出一轮追问。
   */
  comparisonDecided?: boolean;
};

export type SelectionDialogueKind =
  | "cityType"
  | "system"
  | "targetK"
  | "calculationMode"
  | "comparison"
  | "recommend"
  | "confirm";

/** 一轮只问这一件。choice 为真时才需要点选，其余都用对话回答。 */
export type SelectionDialogueAsk = {
  step: 1 | 2 | 3 | 4 | 5;
  kind: SelectionDialogueKind;
  choice: boolean;
  partId: string | null;
  text: string;
};

export type MissingFieldCode =
  | "region"
  | "buildingType"
  | "applicationPart"
  | "systemScope"
  | "targetK"
  | "calculationMode"
  | "candidateDecision"
  | "comparison"
  | "confirm";

export type NextMissingField = {
  step: 1 | 2 | 3 | 4 | 5;
  partId: string | null;
  field: MissingFieldCode;
  reason: string;
  /** 是否阻断进入下一步；非阻断项只用于提示 */
  blocking: boolean;
};

export type SelectionTaskProgress = {
  currentStep: 1 | 2 | 3 | 4 | 5;
  canEnterStep4: boolean;
  /** 全部部位都已明确目标 K 且各自得出确定结论（有推荐或确认无符合项） */
  canConfirm: boolean;
  nextMissingFields: NextMissingField[];
  blockedPartIds: string[];
  /** 本轮该对用户说的那一句。没有则说明五步已结束。 */
  nextAsk: SelectionDialogueAsk | null;
};

const hasSystem = (part: SelectionPartProgressInput) => part.systemScope.length > 0;

/**
 * 已发布系统名缓存。
 *
 * 类别清单以前是写死的字符串，先后漏过「预制混凝土保温外墙板」「金属面夹芯板」「屋面保温系统」。
 * 这里在系统列表加载时顺手记一份，出提示时按真实名称归并；没有缓存才退回静态清单。
 */
let knownSystemNames: string[] = [];

export function rememberSystemNames(names: readonly string[]) {
  if (names.length) knownSystemNames = [...new Set(names.filter(Boolean))];
}

/** 静态清单：库里实际存在的十类（外墙九类 + 屋面一类） */
const SYSTEM_FAMILIES: Record<ApplicationPart, string[]> = {
  EXTERNAL_WALL: [
    "薄抹灰", "超低能耗薄抹灰", "复合外模板", "复合保温装饰板",
    "复合加气混凝土板墙体", "预制混凝土夹心外墙板", "预制混凝土保温外墙板",
    "复合保温板外墙", "金属面夹芯板"
  ],
  ROOF: ["屋面保温系统"]
};

/**
 * 客户要做屋面时只列屋面类，做外墙时只列外墙类。
 * 以前不分部位，屋面客户看到九个外墙类别，选哪个都查不到档位。
 */
function systemCategoryMenu(part: ApplicationPart): string {
  const families = SYSTEM_FAMILIES[part];
  // 缓存里有系统名时顺手校验：出现清单没覆盖的类别就报出来，避免再靠人肉发现漏项
  if (knownSystemNames.length) {
    const uncovered = knownSystemNames.filter(name => {
      const isRoof = /屋面|屋顶/.test(name);
      if (part === "ROOF" ? !isRoof : isRoof) return false;
      return !families.some(family => name.includes(family.replace(/系统$/, "")));
    });
    if (uncovered.length && process.env.SEL_DEBUG) {
      console.warn("SYS_MENU_UNCOVERED", JSON.stringify(uncovered.slice(0, 5)));
    }
  }
  return `可选类别：${families.join("、")}`;
}

function partName(part: SelectionPartProgressInput) {
  return part.applicationPart === "ROOF" ? "屋面" : "墙体";
}

/** 部位级第 3 步是否完成：目标 K、来源、以及「计算方法不歧义」都要确定。 */
export function isPartRequirementsComplete(part: SelectionPartProgressInput): boolean {
  if (part.targetK == null) return false;
  // 目标 K 必须有来源，否则无法区分「用户设计目标」与「标准带出的限值」
  if (part.targetKSource == null) return false;
  if (part.calculationMode == null) return false;
  return true;
}

export function computeTaskProgress(input: SelectionTaskProgressInput): SelectionTaskProgress {
  const missing: NextMissingField[] = [];
  const blockedPartIds: string[] = [];

  const step1Done = input.regionResolution === "RESOLVED" && input.buildingType != null;
  if (input.regionResolution == null) {
    missing.push({ step: 1, partId: null, field: "region", reason: "你的项目在哪个城市？", blocking: true });
  } else if (input.regionResolution === "AMBIGUOUS") {
    missing.push({ step: 1, partId: null, field: "region", reason: "这个地名有多个城市，请说具体是哪一个", blocking: true });
  } else if (input.regionResolution === "UNVERIFIED") {
    // 超出已核验的 337 条城市映射：允许继续，但不得据此推断气候区或标准限值
    missing.push({ step: 1, partId: null, field: "region", reason: "该地区尚未建立气候区与标准映射，气候区与限值需人工确认", blocking: false });
  }
  if (input.buildingType == null) {
    /**
     * 客户常常先报系统、再答建筑类型。只说「民建还是公建」会让人觉得前面白说了，
     * 于是同一句被反复追问。这里把已收下的部位与体系一并回述。
     */
    const captured = input.parts
      .filter(part => part.systemScope.length > 0)
      .map(part => `${part.applicationPart === "ROOF" ? "屋面" : "外墙"}${(part.systemScopeNames ?? []).length ? ` ${part.systemScopeNames!.join("、")}` : ""}`);
    const kText = input.parts.map(part => part.targetK).filter((value): value is number => value != null);
    missing.push({
      step: 1, partId: null, field: "buildingType", blocking: true,
      /**
       * 「问什么」和「已记下什么」必须分两段。
       * 以前拼成一句「这个项目是居住，还是公共建筑？条件已记下K≤0.3。」，
       * 客户会以为要连着一起答，也看不清系统到底记没记住。
       */
      reason: buildingTypeQuestion({ city: false, buildingType: true })
        + (() => {
          const recorded = [captured.join("；"), kText.length ? `K≤${kText[0]}` : ""].filter(Boolean).join("，");
          return recorded ? `\n\n已经记下的：${recorded}。` : "";
        })()
    });
  }

  if (input.parts.length === 0) {
    missing.push({ step: 2, partId: null, field: "applicationPart", reason: "好的，条件和城市都记下了。这个项目要做外墙还是屋面保温？", blocking: true });
  }
  for (const part of input.parts) {
    if (!hasSystem(part)) {
      // 客户可能先报了 K（乱序），这时要让他看见「这条已经收下」，别显得白说
      /**
       * 只说「你要做什么系统」太笼统，客户不知道系统指什么、有哪些可选。
       * 类别按部位给（屋面列屋面类，外墙列外墙类），客户照着说就能对上。
       */
      /**
       * 系统这步改由 App 弹选项卡（单选），文字只做兜底说明。
       * 以前把 9 个类别全列在正文里，客户要把一句菜单读完才知道该回什么。
       */
      missing.push({
        step: 2, partId: part.partId, field: "systemScope", blocking: true,
        /**
         * 缺系统时把「为什么需要」讲出来，并给一个可用的默认，
         * 不然客户只说「按当量算」「出个报告」就会被同一句追问压住，感觉系统在打转。
         */
        reason: part.targetK != null
          ? `${partName(part)} K=${part.targetK} 我记下了。${part.applicationPart === "ROOF" ? "屋面" : "外墙"}这边想用哪种系统？不同系统的厚度差很多，先定系统才算得准；不确定的话说「你推荐」，我按默认薄抹灰 I 型先算一版。`
          : `${part.applicationPart === "ROOF" ? "屋面" : "外墙"}这边想用哪种系统？请选择一种就行。`
      });
    }
  }

  const partsInAskOrder = [...input.parts].sort((left, right) => partAskOrder(left) - partAskOrder(right));
  for (const part of partsInAskOrder) {
    const name = partName(part);
    if (part.targetK == null) {
      missing.push({ step: 3, partId: part.partId, field: "targetK", reason: `${name}的传热系数要求是多少？直接说数值就行。`, blocking: true });
      continue;
    }
    if (part.targetKSource == null) {
      missing.push({ step: 3, partId: part.partId, field: "targetK", reason: `${name}的传热系数还缺来源，不能继续`, blocking: true });
      continue;
    }
    if (part.calculationMode == null) {
      missing.push({ step: 3, partId: part.partId, field: "calculationMode", reason: "K 值记下了。按当量计算，还是分层计算？", blocking: true });
    }
  }

  const step1DoneNow = step1Done && input.regionResolution !== "AMBIGUOUS";
  const step2Done = input.parts.length > 0 && input.parts.every(hasSystem);
  const step3Done = input.parts.length > 0 && input.parts.every(isPartRequirementsComplete);
  const canEnterStep4 = step1DoneNow && step2Done && step3Done;

  if (canEnterStep4) {
    for (const part of input.parts) {
      if (part.readiness === "INVALIDATED") {
        blockedPartIds.push(part.partId);
        missing.push({ step: 4, partId: part.partId, field: "candidateDecision", reason: `${partName(part)}的推荐已失效，需要重新查询后再选型号`, blocking: true });
      } else if (part.readiness === "INCOMPLETE") {
        blockedPartIds.push(part.partId);
        missing.push({ step: 4, partId: part.partId, field: "candidateDecision", reason: `${partName(part)}还没有可选用的型号`, blocking: true });
      }
    }
  }

  const comparisonDecided = input.comparisonDecided ?? true;
  const canConfirm = canEnterStep4 && blockedPartIds.length === 0;
  if (canEnterStep4 && !comparisonDecided && !input.confirmed) {
    missing.push({
      step: 4,
      partId: null,
      field: "comparison",
      reason: "要不要出一份和传统保温材料的对比，看优劣？要的话会放进方案报告里",
      blocking: false
    });
  }
  if (canConfirm && !input.confirmed && comparisonDecided) {
    missing.push({ step: 5, partId: null, field: "confirm", reason: "可以生成方案了。做了对比的话，对比会放进报告里", blocking: false });
  }

  const waitingComparison = canEnterStep4 && !comparisonDecided && !input.confirmed;
  const currentStep: 1 | 2 | 3 | 4 | 5 =
    !step1DoneNow ? 1
      : !step2Done ? 2
        : !step3Done ? 3
          : !canConfirm || waitingComparison ? 4
            : 5;

  return {
    currentStep,
    canEnterStep4,
    canConfirm,
    nextMissingFields: missing,
    blockedPartIds,
    nextAsk: selectionNextAsk(missing, { cityMissing: !step1DoneNow && (input.regionResolution == null || input.regionResolution === "AMBIGUOUS"), typeMissing: input.buildingType == null })
  };
}

function partAskOrder(part: SelectionPartProgressInput) {
  return part.applicationPart === "ROOF" ? 1 : 0;
}

/** 城市和建筑类型合成一句；系统和推荐型号才是点选。墙体的传热系数先于屋面。 */
export function selectionNextAsk(
  missing: readonly NextMissingField[],
  city: { cityMissing: boolean; typeMissing: boolean }
): SelectionDialogueAsk | null {
  const blocking = missing.find(item => item.blocking);
  if (blocking && (blocking.field === "region" || blocking.field === "buildingType")) {
    /**
     * 只缺建筑类型时用 missing 里的 reason —— 它带着「已记下哪些条件」，
     * 重新拼一遍就把这句回述丢了，客户会觉得前面答的都白说。
     */
    const text = blocking.field === "buildingType" && blocking.reason
      ? blocking.reason
      : city.cityMissing || city.typeMissing
        ? buildingTypeQuestion({ city: city.cityMissing, buildingType: city.typeMissing })
        : blocking.reason;
    /**
     * 第一次追问时给一句「一句话示例」。
     * 统计发现 2228 条客户消息里只有 1% 会一次说全条件，其余都要走 5~6 轮问答；
     * 而客户见到示例后往往一次说完，能省掉大半来回。
     */
    return {
      step: 1, kind: "cityType", choice: false, partId: null,
      text: `${text}\n\n（也可以一次说完，比如：南京住宅外墙用 VICP 薄抹灰，K 0.3，当量算）`
    };
  }
  if (blocking && (blocking.field === "applicationPart" || blocking.field === "systemScope")) {
    return { step: 2, kind: "system", choice: true, partId: blocking.partId, text: blocking.reason };
  }
  if (blocking && (blocking.field === "targetK" || blocking.field === "calculationMode")) {
    return {
      step: 3,
      kind: blocking.field === "targetK" ? "targetK" : "calculationMode",
      choice: false,
      partId: blocking.partId,
      text: blocking.reason
    };
  }
  const comparison = missing.find(item => item.field === "comparison");
  if (comparison) {
    return { step: 4, kind: "comparison", choice: false, partId: null, text: comparison.reason };
  }
  if (blocking?.field === "candidateDecision") {
    return { step: 4, kind: "recommend", choice: true, partId: blocking.partId, text: blocking.reason };
  }
  const confirm = missing.find(item => item.field === "confirm");
  if (confirm) {
    return { step: 5, kind: "confirm", choice: false, partId: null, text: confirm.reason };
  }
  return null;
}
