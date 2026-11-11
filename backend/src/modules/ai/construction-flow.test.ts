import "dotenv/config";
import { expect, it } from "vitest";
import { applySemanticQuery, describeNumberRoles, type SemanticQuery } from "../thermal/semantic-query.js";
import { validateCandidateAgainstQueryState } from "../thermal/thermal-query-state.js";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
import { checkPendingQueryContinuity, pendingNeedForAnswer } from "./query-need.js";
import { bindCalculationRequirements } from "./calculation-read-goal.js";
import { applyDomainPolicy } from "./ai-domain-policy.js";
import { bindConstructionUse, previousConstructionUse, unverifiedConstructionUse } from "./construction-use.js";
import { reportNextStep } from "./report-next-step.js";
import { readableReferenceAnnotations } from "../../shared/reference-annotations.js";

it.each(["42毫米PIR板", "三点五厘米ABC板", "18毫米G型板"])("明确长度%s与英文名连写不成为性能目标", message => {
  const roles=describeNumberRoles(message);
  expect(roles[0]?.role).toBe("THICKNESS");
  expect(roles.some(item=>item.role==="UNKNOWN")).toBe(false);
});
it.each([["平屋面","FLAT","SLOPED"],["坡屋面","SLOPED","FLAT"]] as const)("%s复合部位限制排除另一类屋面", (text,expected,other) => {
  const semantic: SemanticQuery={intent:"REFERENCE_LOOKUP",queryMode:"NEW_QUERY",confidence:.95,preferences:[],unresolved:[],constraints:[{
    type:"ENTITY",field:"applicationPart",operation:"SET",entityText:text,evidence:text,resolvedText:null,value:null,metric:null,operator:null,hard:true,confidence:.95}]};
  const query=applySemanticQuery(text,semantic,{entities:[],aliases:[]});
  expect(query).toMatchObject({applicationPart:"ROOF",roofForm:expected,unresolved:[]});
  expect(validateCandidateAgainstQueryState({applicationPart:"ROOF",roofForm:other},query).passed).toBe(false);
});
it("不同来源的坡平提案冲突不能被复合部位默默覆盖",()=>{
  const query=applySemanticQuery("平屋面，坡屋面",{intent:"REFERENCE_LOOKUP",queryMode:"NEW_QUERY",confidence:.95,preferences:[],unresolved:[],constraints:[
    {type:"ENTITY",field:"applicationPart",operation:"SET",entityText:"平屋面",evidence:"平屋面",resolvedText:null,value:null,metric:null,operator:null,hard:true,confidence:.95},
    {type:"ENTITY",field:"roofForm",operation:"SET",entityText:"坡屋面",evidence:"坡屋面",resolvedText:null,value:null,metric:null,operator:null,hard:true,confidence:.95}
  ]},{entities:[],aliases:[]});
  expect(query.unresolved?.some(item=>item.field==="roofForm")).toBe(true);
});
it("操作澄清含有页码或厚度也不能成为工程数值pending",()=>{
  const message="第48页那套30毫米的能出报告吗？";
  const semantic=domainSemanticFixture(message,"CLARIFY",{readGoal:"SCHEMES",reportType:"technical_scheme",relation:"CONTINUE"});
  expect(pendingNeedForAnswer("message",message,semantic)).toBeUndefined();
});
it("长度续问不被要求补充性能指标；真正遗漏性能目标仍拒绝",()=>{
  const message="保温用42毫米PIR板";
  const pending={messageId:"root",message,question:"要核对来源",inheritPrevious:false};
  const semantic=domainSemanticFixture("厚度不变","REFERENCE_QUERY",{queryContext:"CLARIFICATION_REPLY",pageQuery:{
    intent:"REFERENCE_LOOKUP",queryMode:"NEW_QUERY",confidence:.95,preferences:[],unresolved:[],constraints:[{
      type:"THICKNESS",field:null,operation:"SET",entityText:null,resolvedText:null,metric:null,operator:"EXACT",value:42,
      evidence:message,hard:true,confidence:.95}]}});
  expect(checkPendingQueryContinuity("厚度不变",semantic,pending)).toBeUndefined();
  expect(checkPendingQueryContinuity("厚度不变",{...semantic,pageQuery:{...semantic.pageQuery!,constraints:[]}},pending)).toBeTruthy();
  expect(checkPendingQueryContinuity("厚度不变",semantic,{...pending,message:"热阻小于0.42"})).toBeTruthy();
});
it("只读计算缺参复核可处理尚无计算记录的问题，不授权新计算或提升置信度",()=>{
  const message="这个楼板能算K吗？我需要补什么？";
  const semantic=domainSemanticFixture(message,"THERMAL_CALCULATE",{confidence:.82,relation:"CONTINUE",calculationRequest:{schemeId:null,productSpecId:null,targetLayerId:null,mode:null,thicknessMm:42,evidence:message,thicknessEvidence:"42mm"}});
  const raw={purpose:"INPUT_REQUIREMENTS",confidence:.95,evidence:message};
  const bound=bindCalculationRequirements(message,semantic,raw);
  expect(bound.confidence).toBe(.82);expect(bound.calculationRequest).toBeNull();
  expect(applyDomainPolicy(message,bound)).toMatchObject({intent:"REFERENCE_DETAIL",mutation:"NONE"});
  expect(bindCalculationRequirements(message,semantic,{...raw,purpose:"OTHER"})).toBe(semantic);
  expect(bindCalculationRequirements(message,semantic,{...raw,evidence:"另一句"})).toBe(semantic);
});
it("用户使用位置跨澄清保留；陌生构造不产生正式适用身份，换题/过期清除",()=>{
  const message="阳台顶板想保温";
  const use=bindConstructionUse(message,{confidence:.95,relation:"NEW",constructionUse:{text:"阳台顶板",evidence:message}})!;
  expect(unverifiedConstructionUse(use)).toBe(use);
  expect(bindConstructionUse("25mm",{confidence:.9,relation:"NEW"},use)).toBe(use);
  expect(bindConstructionUse("换个话题",{confidence:.9,relation:"SWITCH_TOPIC"},use)).toBeUndefined();
  const scope={id:"c",userId:"u",clientApp:"C_APP",projectId:null};
  const rows=[{createdAt:new Date(),metadata:{queryScope:scope,backendDecision:{constructionUse:use}}}];
  expect(previousConstructionUse(rows,scope)).toEqual(use);
  expect(previousConstructionUse(rows,{...scope,userId:"other"})).toBeUndefined();
  expect(previousConstructionUse(rows,scope,Date.now()+25*3600_000)).toBeUndefined();
});
it("报告下一步区别只读资料、待确认及已确认，不用导入发布代替核实",()=>{
  const text=reportNextStep(null,{formalCount:0,hasReadOnlyReferences:true});
  expect(text).toContain("核实对应产品规格");expect(text).not.toContain("导入");
  expect(reportNextStep({stage:"READY_TO_CONFIRM",payload:{selectedCandidateIds:["x"],finalCandidateIds:["x"]}})).toContain("核对卡片");
  expect(reportNextStep({stage:"CONFIRMED",confirmedSnapshotId:"frozen",payload:{selectedCandidateIds:["x"],finalCandidateIds:["x"]}})).toContain("生成技术方案 PDF");
});
it("客户备注不透出数据映射字段，工程备注和疑点保持",()=>{
  const engineering=["内表面换热阻0.11(m²·K)/W。","倒置式屋面不必设置隔汽层。","原表190mm厚度存在疑点，需核对。"];
  const original=[...engineering,"layers[]中该值为null，详见options。","productThermalResistance仅提取真空绝热板层。"];
  expect(readableReferenceAnnotations(original)).toEqual(engineering);
  expect(original).toHaveLength(5);
});
