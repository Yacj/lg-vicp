/** 只解释当前已授权状态；不选方案、不确认、不授予报告权限。 */
export function reportNextStep(state: { stage: string; confirmedSnapshotId?: string | null;
  payload: { selectedCandidateIds: string[]; finalCandidateIds: string[] } } | null | undefined,
  scope?: { formalCount: number; hasReadOnlyReferences: boolean }) {
  if (state?.stage === "CONFIRMED" && state.confirmedSnapshotId)
    return "方案已确认，可以点击“生成技术方案 PDF”。报告会使用你确认时保存的参数和来源。";
  if (state?.stage === "READY_TO_CONFIRM")
    return "方案已整理好，请核对卡片里的用料和参数。确认无误后点击“确认生成方案”，就可以生成PDF。";
  if (state?.payload.selectedCandidateIds.length)
    return "你选的做法已经保留。接下来确定最终采用哪套，核对并确认后就可以生成PDF。";
  if (!scope?.formalCount && scope?.hasReadOnlyReferences)
    return "可以查看原表，也可以先把已核验资料整理成参考方案PDF，保留原值、来源和具体疑点。当前资料不能直接确认为正式方案；正式报告需要先核实对应产品规格，补全构造和来源后确认。已有条件不用重复。";
  if (scope?.formalCount)
    return "已有可以继续选用的参考做法。你可以选一套，我会整理用料和参数供你核对；确认后再生成PDF。";
  return "这轮还没有可用于出报告的方案。先按你的使用位置和墙体或楼板条件查参考做法，选定并核对后，再生成PDF。";
}
