from pathlib import Path
import json,sys
from docx import Document
from docx.shared import Inches,Pt,RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT,WD_CELL_VERTICAL_ALIGNMENT
sys.stdout.reconfigure(encoding='utf-8')
OUT=Path(__file__).parent
EV=Path('D:/work/lg-vicp/backend/docs/ai/evidence')
def get(relative,case,n=None):
 data=json.loads((EV/relative/'dialogues.json').read_text(encoding='utf-8-sig'))
 c=next(x for x in data['cases'] if x['id']==case)
 return c['turns'][:n]
demo=json.loads((EV/'ai-release-2026-10-26/round-01/demo-dialogues.json').read_text(encoding='utf-8-sig'))
a=next(x for x in demo['cases'] if x['id']=='DEMO_B')['turns']
assert len(a)==4 and all(x['status']=='COMPLETED' for x in a)
scenarios=[
 {'title':'甲方演示一 从选型到生成PDF','purpose':'演示外墙参考方案查询、自然语言选择、人工确认和报告预览。','source':'2026年10月26日 H5补测 DEMO_B','turns':a,
 'notes':[
 '第一轮先了解需求。补充第二轮后，找到一套可以继续选用的25mm整体法参考方案。',
 '第三轮只选择这一套；第四轮设为最终方案，停在待确认，不自动生成快照或报告。'],
 'table':[['核对项','实测结果'],['基层','钢筋混凝土 200mm'],['保温板及方案','25mm  整体法 VICP-OVERALL'],['产品层热阻 R','4 (m²·K)/W'],['总热阻 R₀','4.3068 (m²·K)/W'],['传热系数 K','0.2322 W/(m²·K)'],['来源','VICP热工计算表格公式  Sheet1']],
 'actions':['核对最终方案卡片，点击“确认生成方案”。','点击“生成技术方案 PDF”，等待“报告已生成”。','点击“查看报告”→“预览 PDF”，翻到参数页核对25mm、K=0.2322及Sheet1来源。'],
 'limit':'页面可能同时提示35mm参考行与25mm规格绑定冲突。它只供对话核对，不选为正式备选，也不进入本次PDF。生成新报告进行演示，旧报告不会随模板更新而改变。'},
 {'title':'甲方演示二 多参数找产品并修改条件','purpose':'演示知识库与产品参数关联查询，以及追问时保留原有筛选条件。','source':'2026年10月25日 round-18 F 全部2轮','turns':get('everyday-h5-2026-10-25/round-18','F'),
 'notes':['第一轮同时应用导热系数与板厚条件，返回VICP复合保温板，λ=0.005 W/(m·K)，关联发布规格VICP-BOARD-25，板厚25mm。','第二轮保留λ＜0.006，只将板厚改为严格＜25mm。25mm应被排除，现有可核验产品规格无命中。'],
 'limit':'无命中只表示当前可核验资料中没有符合条件的记录，不能解释成市场上没有这种产品。这里查产品及其关联规格，不混入砂浆等材料层凑结果。'},
 {'title':'销售对话 产品介绍与型号比较','purpose':'模拟销售接到客户咨询，先看现有型号参数，再解释能否直接判断哪一种更好。','source':'2026年10月25日 round-15 H 全部3轮','turns':get('everyday-h5-2026-10-25/round-15','H'),
 'notes':['按一型、二型分别列原表参数和来源。实测示例中，一型材料层λ为0.005、二型为0.008 W/(m·K)；修正系数与厚度须按各自来源行阅读。','表中原构造厚度档位不等于已发布供货规格；双层记录不能与单层记录混为同一产品条件。','第三轮用普通话说明适用性取决于使用部位与要求，不直接断言“二型更好”。'],
 'limit':'A2-2的15mm基层和190mm保温档位有资料疑点，回答应保留原值并提醒核对。用途、优势、价格和供货能力没有正式依据时，不作承诺。'},
 {'title':'设计院对话 分层计算与芯材改厚','purpose':'演示按已发布模型计算，追问时只改芯材厚度，其他层与参数保持不变。','source':'2026年10月26日 固定35问 R3 全部3轮','turns':get('ai-release-2026-10-26/round-01','R3'),
 'notes':['第一轮返回分层材料、厚度、λ、α、各层热阻和来源。第二轮将芯材15mm改为20mm，不改变其余层。','第三轮能回读公式版本VICP-CALC-1、规则版本1、Sheet1参数来源和缺项说明，本轮读取不重复计算。'],
 'table':[['芯材厚度','芯材行热阻','总热阻','传热系数K'],['15mm','4.8','5.306822098','0.1884366918'],['20mm','6.4','6.906822098','0.1447843865']],
 'limit':'热阻单位为(m²·K)/W，K单位为W/(m²·K)。4.8和6.4仅为芯材行热阻，不能表述为整个复合保温板热阻。这是当前发布V1规则的计算演示，不代表已解决历史口径差异，也不作达标或节能率结论。'},
 {'title':'普通用户对话 条件不全也能继续沟通','purpose':'模拟用户不懂型号、尚未核实墙材时的日常咨询。此段只演示需求整理。','source':'2026年10月25日 round-08 B 已通过的前2轮','turns':get('everyday-h5-2026-10-25/round-08','B',2),
 'notes':['先解释选择方向，不要求用户先填写陌生型号。用户不知道墙材时，继续提供现场核实和沟通建议。','这两轮不应凭空给墙体参数、不做正式热工计算，也不直接替用户定产品。'],
 'limit':'这段演示到整理需求为止。没有足够资料时，说明当前能做什么、下一步需要核实什么，比强行给工程结论更合适。'}]
identity=get('everyday-h5-2026-10-25/round-18','J')[0]
manifest={'date':'2026-10-26','backendDeployed':True,'deploymentEvidence':'../../../deploy/evidence/2026-10-26-backend-release/release-summary.json','verificationScope':'真实H5、真实DeepSeek HTTP/SSE、正式资料只读副本；发布后仅健康检查，未冒充线上五套会话复测。','scenarios':[{k:v for k,v in s.items() if k in ['title','source','turns']} for s in scenarios], 'excluded':'补测DEMO_A首轮仍泛化澄清，保留失败记录，不列推荐演示。'}
(OUT/'演示脚本来源.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
intro=[
 '本手册包含两套甲方演示和销售、设计院、普通用户三段角色对话。逐轮复制用户问句，等待回答完成后再继续。回答部分是实测要点，现场措辞可以不同，条件、数值、来源和操作状态应保持一致。',
 '每组从“新建对话”开始。同一组内不切换会话或项目。第1组可以走到PDF预览；其余各组展示咨询、筛选或计算，不必强行生成报告。',
 '演示使用已连接线上接口的C端或H5，并确认前端包含当前方案卡片和PDF预览功能。本次只发布后端，未发布App或管理后台。']
md=['# 筑小格对话演示手册','', '2026年10月26日  演示操作稿','']
md += [x+'\n' for x in intro]
md += ['## 开场介绍','', '可单独新建一轮，发送：','', '> '+identity['question'],'', '实测回答包含：“我是安徽蓝格利通公司的 AI 助手筑小格。”随后介绍查资料、核参数、比较、热工计算和报告能力。','']
for s in scenarios:
 md+=['## '+s['title'],'',s['purpose'],'','### 逐轮发送','']
 for i,t in enumerate(s['turns'],1):md += [f'{i}. {t["question"]}','']
 md+=['### 实测要点','']+[f'- {x}' for x in s['notes']]+['']
 if 'table' in s:
  rows=s['table'];md+=['| '+' | '.join(rows[0])+' |','| '+' | '.join(['---']*len(rows[0]))+' |']+['| '+' | '.join(r)+' |' for r in rows[1:]]+['']
 if 'actions' in s:md+=['### 页面操作','']+[f'{i}. {x}' for i,x in enumerate(s['actions'],1)]+['']
 md += [s['limit'],'', '实测记录：'+s['source']+'。','']
md+=['## 演示前确认','', '这些脚本来自真实H5与DeepSeek复测，采用正式资料的只读副本；并非本次在生产账号下重新执行全部脚本。后端已完成部署与健康检查，仍需按当前账号权限及资料版本检查现场表现。','', '当前35mm绑定冲突和V1热阻口径问题仍保留；原页精准定位、文件下载不作为这份演示稿的通过项目。若出现资料缺失、疑点或新的澄清，应按实际回复处理，不把本稿中的结果当成可以补写的数据。','']
(OUT/'筑小格对话演示手册.md').write_text('\n'.join(md),encoding='utf-8')
doc=Document();sec=doc.sections[0];sec.page_width=Inches(8.5);sec.page_height=Inches(11)
sec.top_margin=Inches(.65);sec.bottom_margin=Inches(.65);sec.left_margin=Inches(.75);sec.right_margin=Inches(.75)
sec.header_distance=Inches(.25);sec.footer_distance=Inches(.25)
for name in ['Normal','Title','Subtitle','Heading 1','Heading 2','Caption']:
 st=doc.styles[name];st.font.name='Calibri';st.element.get_or_add_rPr().rFonts.set(qn('w:eastAsia'),'Microsoft YaHei');st.font.color.rgb=RGBColor.from_string('111111')
 st.paragraph_format.line_spacing=1.18
normal=doc.styles['Normal'];normal.font.size=Pt(11);normal.paragraph_format.space_after=Pt(7)
for name,size,before,after in [('Title',23,0,10),('Heading 1',17,12,9),('Heading 2',12,10,6)]:
 st=doc.styles[name];st.font.size=Pt(size);st.font.bold=True;st.paragraph_format.space_before=Pt(before);st.paragraph_format.space_after=Pt(after)
 st.paragraph_format.keep_with_next=True
sub=doc.styles['Subtitle'];sub.font.size=Pt(10);sub.font.color.rgb=RGBColor.from_string('555555')
header=sec.header.paragraphs[0];header.text='筑小格  对话演示操作稿';header.style='Caption';header.paragraph_format.space_after=Pt(0)
footer=sec.footer.paragraphs[0];footer.alignment=WD_ALIGN_PARAGRAPH.RIGHT
footer.add_run('2026年10月26日  |  ')
fld=OxmlElement('w:fldSimple');fld.set(qn('w:instr'),'PAGE');footer._p.append(fld)
for r in footer.runs:r.font.size=Pt(9)
def para(text,boldlead=None):
 p=doc.add_paragraph()
 if boldlead and text.startswith(boldlead):p.add_run(boldlead).bold=True;p.add_run(text[len(boldlead):])
 else:p.add_run(text)
 return p
def table(rows):
 t=doc.add_table(rows=1,cols=len(rows[0]));t.alignment=WD_TABLE_ALIGNMENT.CENTER;t.autofit=True
 for i,x in enumerate(rows[0]):t.rows[0].cells[i].text=x
 trpr=t.rows[0]._tr.get_or_add_trPr();repeat=OxmlElement('w:tblHeader');trpr.append(repeat)
 for row in rows[1:]:
  cells=t.add_row().cells
  for i,x in enumerate(row):cells[i].text=x
 for ri,row in enumerate(t.rows):
  pr=row._tr.get_or_add_trPr();cant=OxmlElement('w:cantSplit');pr.append(cant)
  for cell in row.cells:
   cell.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.CENTER
   tcpr=cell._tc.get_or_add_tcPr();borders=OxmlElement('w:tcBorders');bottom=OxmlElement('w:bottom');bottom.set(qn('w:val'),'single');bottom.set(qn('w:sz'),'4');bottom.set(qn('w:color'),'D6DCE2');borders.append(bottom);tcpr.append(borders)
   for p in cell.paragraphs:
    p.paragraph_format.space_before=Pt(5);p.paragraph_format.space_after=Pt(5)
    for r in p.runs:r.font.size=Pt(10.5);r.bold=ri==0
 return t
doc.add_paragraph('筑小格对话演示手册',style='Title');doc.add_paragraph('2026年10月26日  甲方演示与角色对话',style='Subtitle')
for x in intro:para(x)
table([['演示','主要内容'],['甲方一','查询 → 选择 → 确认 → PDF预览'],['甲方二','导热系数和板厚联合筛选'],['销售','一型二型参数与选用解释'],['设计院','芯材15mm改20mm的分层计算'],['普通用户','不懂型号和墙材时如何继续沟通']])
doc.add_heading('开场介绍',level=2);para('可以单独新建一轮，发送：'+identity['question']);para('实测回答包含：“我是安徽蓝格利通公司的 AI 助手筑小格。”再介绍查资料、核参数、比较、热工计算和报告能力。')
para('实测范围：真实H5与DeepSeek，使用正式资料的只读副本。本次线上已做部署与健康检查，未在生产账号下重跑这五套脚本。')
for s in scenarios:
 doc.add_page_break();doc.add_heading(s['title'],level=1);para(s['purpose'])
 doc.add_heading('逐轮发送',level=2)
 for i,t in enumerate(s['turns'],1):
  p=para(f'{i}  '+t['question']);p.paragraph_format.space_after=Pt(10);p.paragraph_format.keep_together=True
 doc.add_heading('实测要点',level=2)
 for x in s['notes']:para(x)
 if 'table' in s:table(s['table'])
 if 'actions' in s:
  doc.add_heading('页面操作',level=2)
  for i,x in enumerate(s['actions'],1):para(f'{i}  {x}')
 doc.add_heading('演示时说明',level=2);para(s['limit'])
 p=para('实测记录：'+s['source']+'。')
 for r in p.runs:r.font.size=Pt(9);r.font.color.rgb=RGBColor.from_string('666666')
 if s==scenarios[-1]:
  doc.add_heading('共同边界',level=2);para('原页精准定位和文件下载不作为本稿通过项目。出现资料缺失、疑点或新的澄清时，按实际回复处理；不得把演示要点当成可补写的数据。资料或权限发生变化后，应重新核验。')
doc.core_properties.title='筑小格对话演示手册';doc.core_properties.subject='甲方演示与销售 设计院 普通用户对话';doc.core_properties.author='蓝格智配项目组'
doc.save(OUT/'筑小格对话演示手册.docx')
print(json.dumps({'scenarios':len(scenarios),'questions':sum(len(x['turns']) for x in scenarios),'docx':str(OUT/'筑小格对话演示手册.docx'),'markdown':str(OUT/'筑小格对话演示手册.md')},ensure_ascii=False))
