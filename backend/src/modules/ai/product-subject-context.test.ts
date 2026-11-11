import "dotenv/config";
import { expect, it } from "vitest";
import { bindRecentProductSubject, bindProductSubjectReference } from "./product-subject-context.js";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
import { applyDomainPolicy } from "./ai-domain-policy.js";
import { normalizeProductThickness, filterKnowledgeThickness } from "./product-thickness-filter.js";
const scope = { id:"c", userId:"u", clientApp:"c_app", projectId:null };
const now = Date.now();
const msg = (id:string, content:string, ago=0) => ({...scope,id,conversationId:"c",content,createdAt:new Date(now-ago)});
const rows = [msg("current","看看这块25毫米板材参数"),msg("previous","就咱们的VICP复合保温板，能算这个楼板吗？",1000)];
const vocabulary = [{key:"p",names:["VICP复合保温板","VICP"]}];
const subject = bindRecentProductSubject(rows,"current",scope,vocabulary,now)!;
it("紧邻用户提过的唯一名称可以绑定，名称不携带工程事实",()=>{
 expect(subject).toMatchObject({text:"VICP复合保温板",sourceMessageId:"previous"});
 expect(subject).not.toHaveProperty("parameters");
});
it("来源必须同人同端同项目、24小时内且本轮仍是最新用户消息",()=>{
 for(const change of [{userId:"other"},{clientApp:"b_admin"},{projectId:"other"},{createdAt:new Date(now-86400001)},{createdAt:new Date(now+1)}])
  expect(bindRecentProductSubject([rows[0]!,{...rows[1]!,...change}],"current",scope,vocabulary,now)).toBeUndefined();
 expect(bindRecentProductSubject(rows,"old",scope,vocabulary,now)).toBeUndefined();
});
it("多产品或带数值/型号的旧需求不能被缩成一个无条件名称",()=>{
 for(const content of ["VICP复合保温板和岩棉板", "25毫米VICP复合保温板", "II型VICP复合保温板"])
  expect(bindRecentProductSubject([rows[0]!,msg("previous",content,1000)],"current",scope,[...vocabulary,{key:"other",names:["岩棉板"]}],now)).toBeUndefined();
});
const message="那先不选方案，给我看看咱们25毫米板材本身的参数。";
const semantic=domainSemanticFixture(message,"PRODUCT_DETAIL",{confidence:.86,relation:"CONTINUE",reference:{scope:"NONE",revision:null,items:[]},productQuery:{scope:"IDENTITY",entityText:"咱们25毫米板材",granularity:"PRODUCT",readStyle:"PARAMETERS",evidence:message}});
it("只读指代复核不提高置信度，不签发方案/计算/报告权限",()=>{
 const bound=bindProductSubjectReference(message,semantic,subject,{reference:"PREVIOUS_SUBJECT",confidence:.95,evidence:message});
 expect(bound.confidence).toBe(.86);expect(bound.productQuery?.entityText).toBe(subject.text);
 for(const requestedEffect of ["CALCULATE","STATE_MUTATION","REPORT_GENERATION"] as const){
  const proposal={...semantic,requestedEffect};expect(bindProductSubjectReference(message,proposal,subject,{reference:"PREVIOUS_SUBJECT",confidence:1,evidence:message})).toBe(proposal);
 }
 expect(bindProductSubjectReference(message,semantic,subject,{reference:"KEEP",confidence:1,evidence:message})).toBe(semantic);
});
it("当前25毫米成为独立筛选；不得从旧名字或参数数字猜板厚",()=>{
 const bound=bindProductSubjectReference(message,semantic,subject,{reference:"PREVIOUS_SUBJECT",confidence:.95,evidence:message});
 const normalized=normalizeProductThickness(message,bound);
 expect(normalized.productQuery?.specThickness).toMatchObject({operator:"EXACT",valueMm:25});
 expect(applyDomainPolicy(message,normalized,null,{productQuery:{scope:"IDENTITY",entityText:subject.text,granularity:"PRODUCT",evidence:subject.text}}).intent).toBe("PRODUCT_DETAIL");
 expect(normalizeProductThickness("导热系数0.025",{...semantic,productQuery:{...semantic.productQuery!,evidence:"导热系数0.025"}}).productQuery?.specThickness).toBeUndefined();
});
it("当前缺失或伪造厚度筛选拒绝；同产品续问保留已验证的厚度",()=>{
 const base={...semantic,productQuery:{...semantic.productQuery!,entityText:subject.text}};
 const context={productQuery:{...base.productQuery,specThickness:{operator:"EXACT" as const,valueMm:25,evidence:message}}};
 expect(applyDomainPolicy(message,base,null,context).policyReason).toBe("PRODUCT_THICKNESS_INVALID");
 expect(applyDomainPolicy(message,{...base,productQuery:{...base.productQuery,specThickness:{operator:"EXACT",valueMm:35,evidence:message}}},null,context).intent).toBe("CLARIFY");
 const follow={...base,evidence:"还有哪些参数",productQuery:{...base.productQuery,evidence:"还有哪些参数"}};
 expect(normalizeProductThickness("还有哪些参数",follow,context.productQuery).productQuery?.specThickness?.valueMm).toBe(25);
});
it("同名不同厚度资料先按来源筛选，不把另一行的λ带进来",()=>{
 const source=(constructionId:string)=>({documentId:"d",versionId:"v",pageId:"pg",pageLabel:"1",title:"原表",revision:"r",constructionId,layerId:"l",constructionName:constructionId});
 const a=source("a"),b=source("b");
 const item={id:"x",name:"板",kind:"KNOWLEDGE_LAYER" as const,sources:[a,b],warnings:[],attributes:[
  {key:"THICKNESS" as const,value:25,unit:"mm",scope:"CONSTRUCTION_OPTION" as const,source:a},
  {key:"LAMBDA" as const,value:.005,unit:"W/(m·K)",scope:"MATERIAL_LAYER" as const,source:a},
  {key:"THICKNESS" as const,value:35,unit:"mm",scope:"CONSTRUCTION_OPTION" as const,source:b},
  {key:"LAMBDA" as const,value:.012,unit:"W/(m·K)",scope:"MATERIAL_LAYER" as const,source:b}]};
 expect(filterKnowledgeThickness([item],{operator:"EXACT",valueMm:25,evidence:"25mm"})[0]?.attributes.map(a=>a.value)).toEqual([25,.005]);
 expect(filterKnowledgeThickness([item],{operator:"LT",valueMm:25,evidence:"小于25mm"})).toEqual([]);
 expect(item.attributes).toHaveLength(4);
});

it("同产品明确改厚度替换旧字段，取消厚度限制清空；模型新错值不被改成正确值",()=>{
 const previous={scope:"IDENTITY" as const,entityText:"VICP复合保温板",granularity:"PRODUCT" as const,
  specThickness:{operator:"EXACT" as const,valueMm:25,evidence:"25毫米"},evidence:"25毫米板材"};
 const proposal={...semantic,productQuery:previous,evidence:"换成35毫米"};
 const result=normalizeProductThickness("换成35毫米",proposal,previous);
 expect(result.productQuery?.specThickness).toMatchObject({operator:"EXACT",valueMm:35});
 expect(result.productQuery?.entityText).toBe(previous.entityText);
 expect(normalizeProductThickness("取消厚度限制",proposal,previous).productQuery?.specThickness).toBeNull();
 const wrong={...proposal,productQuery:{...previous,specThickness:{operator:"EXACT" as const,valueMm:40,evidence:"35毫米"}}};
 expect(normalizeProductThickness("换成35毫米",wrong,previous).productQuery?.specThickness?.valueMm).toBe(40);
 expect(applyDomainPolicy("换成35毫米",wrong,null,{productQuery:previous}).intent).toBe("CLARIFY");
});

it("本轮重复同一厚度且读取λ时，已经有效的长度证据保持，不改写成含指标的整句",()=>{
 const message="只看35毫米的导热系数。";
 const query={scope:"IDENTITY" as const,entityText:"VICP复合保温板",granularity:"PRODUCT" as const,
  specThickness:{operator:"EXACT" as const,valueMm:35,evidence:"35毫米"},evidence:message};
 const sem={...semantic,evidence:message,productQuery:query};
 const normalized=normalizeProductThickness(message,sem,query);
 expect(normalized.productQuery?.specThickness).toEqual(query.specThickness);
 expect(applyDomainPolicy(message,normalized,null,{productQuery:query}).intent).toBe("PRODUCT_DETAIL");
});
