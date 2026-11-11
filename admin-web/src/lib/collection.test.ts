import { describe, expect, it } from 'vitest'
import {
  buildSkillMarkdown,
  countKeywordHits,
  describeNextRun,
  isSiteTaskInflight,
  latestRunMoment,
  readHostname,
  readSkillDraft,
  readSkillKeywords,
  readableUrl,
  splitByKeywords,
  toArticleBlocks,
  toCollectedRangeParams,
} from './collection'

describe('buildSkillMarkdown', () => {
  it('按后端可解析的行内格式输出关键词', () => {
    expect(
      buildSkillMarkdown({
        keywords: ['土地', '出让', '土地位置', '土地用途'],
        includePatterns: [],
        ignorePatterns: [],
      })
    ).toBe('关键词：土地、出让、土地位置、土地用途')
  })

  it('为空的分组不产生空行，并去掉空白项', () => {
    expect(
      buildSkillMarkdown({
        keywords: [' 土地 ', ''],
        includePatterns: ['/kyqcr/'],
        ignorePatterns: ['  '],
      })
    ).toBe('关键词：土地\n抓取：/kyqcr/')
  })

  it('全部为空时返回空字符串', () => {
    expect(
      buildSkillMarkdown({
        keywords: [],
        includePatterns: [],
        ignorePatterns: [],
      })
    ).toBe('')
  })
})

describe('readSkillKeywords', () => {
  it('读回行内关键词声明', () => {
    expect(readSkillKeywords('关键词：土地、出让、土地位置')).toEqual([
      '土地',
      '出让',
      '土地位置',
    ])
  })

  it('支持用标题分组的写法', () => {
    expect(
      readSkillKeywords('## 关键词\n- 土地\n- 出让\n\n## 抓取\n- /kyqcr/')
    ).toEqual(['土地', '出让'])
  })

  it('忽略抓取与忽略规则里的词', () => {
    expect(
      readSkillKeywords('关键词：土地\n抓取：/kyqcr/\n忽略：/login')
    ).toEqual(['土地'])
  })

  it('没有关键词时返回空数组，不猜测', () => {
    expect(readSkillKeywords('采集土地出让公告')).toEqual([])
    expect(readSkillKeywords('')).toEqual([])
  })

  it('与 buildSkillMarkdown 互为逆操作', () => {
    const markdown = buildSkillMarkdown({
      keywords: ['土地', '出让'],
      includePatterns: ['/kyqcr/'],
      ignorePatterns: ['/login'],
    })
    expect(readSkillKeywords(markdown)).toEqual(['土地', '出让'])
  })
})

describe('toCollectedRangeParams', () => {
  it('区间为空时不带参数', () => {
    expect(toCollectedRangeParams(null)).toEqual({})
  })

  it('起止取当天 00:00 与 23:59 的 ISO 值', () => {
    const result = toCollectedRangeParams({
      from: new Date(2026, 10, 1),
      to: new Date(2026, 10, 2),
    })
    expect(result.from).toBe(new Date(2026, 10, 1, 0, 0, 0, 0).toISOString())
    expect(result.to).toBe(new Date(2026, 10, 2, 23, 59, 59, 999).toISOString())
  })
})

describe('isSiteTaskInflight', () => {
  it('只有排队中与采集中算进行中', () => {
    expect(isSiteTaskInflight('PENDING')).toBe(true)
    expect(isSiteTaskInflight('RUNNING')).toBe(true)
    expect(isSiteTaskInflight('COMPLETED')).toBe(false)
    expect(isSiteTaskInflight('FAILED')).toBe(false)
    expect(isSiteTaskInflight(null)).toBe(false)
  })
})

describe('describeNextRun', () => {
  it('未返回频率时按仅手动处理，不编造时间', () => {
    expect(describeNextRun(undefined, undefined)).toBe('仅手动触发')
    expect(describeNextRun('MANUAL', '2026-11-03T00:00:00.000Z')).toBe(
      '仅手动触发'
    )
  })

  it('有下次时间时展示频率与时间', () => {
    expect(describeNextRun('DAILY', '2026-11-03T01:00:00.000Z')).toContain(
      '每天 · 下次'
    )
  })

  it('自动频率但还没跑过时说明等待首次执行', () => {
    expect(describeNextRun('WEEKLY', null)).toBe('每周（等待首次执行）')
  })
})

describe('readHostname', () => {
  it('取域名，非法地址原样返回', () => {
    expect(readHostname('https://ggzy.ah.gov.cn/kyqcr/list')).toBe(
      'ggzy.ah.gov.cn'
    )
    expect(readHostname('not-a-url')).toBe('not-a-url')
  })
})

describe('分页与正文声明', () => {
  it('按后端可解析的格式生成分页、页数与正文', () => {
    const markdown = buildSkillMarkdown({
      keywords: ['土地', '出让'],
      includePatterns: ['/tdsyq/newDetail'],
      ignorePatterns: [],
      paginationTemplate: '/kyqcr/list?currentPage={page}',
      maxListPages: 3,
      contentHint: '#crgg',
    })
    expect(markdown).toBe(
      [
        '关键词：土地、出让',
        '抓取：/tdsyq/newDetail',
        '分页：/kyqcr/list?currentPage={page}',
        '页数：3',
        '正文：#crgg',
      ].join('\n')
    )

    const draft = readSkillDraft(markdown)
    expect(draft.paginationTemplate).toBe('/kyqcr/list?currentPage={page}')
    expect(draft.maxListPages).toBe(3)
    expect(draft.contentHint).toBe('#crgg')
    expect(draft.includePatterns).toEqual(['/tdsyq/newDetail'])
  })

  it('没有分页时不写页数，页数为 1 也不写', () => {
    expect(
      buildSkillMarkdown({
        keywords: ['土地'],
        includePatterns: [],
        ignorePatterns: [],
        maxListPages: 3,
      })
    ).toBe('关键词：土地')
    expect(
      buildSkillMarkdown({
        keywords: ['土地'],
        includePatterns: [],
        ignorePatterns: [],
        paginationTemplate: '/list?p={page}',
        maxListPages: 1,
      })
    ).toBe('关键词：土地\n分页：/list?p={page}')
  })

  it('读回后端手写的 skill 时不把分页当成关键词', () => {
    const draft = readSkillDraft(
      '## 关键词\n- 土地\n\n## 分页\n/kyqcr/list?currentPage={page}\n\n## 正文\n#crgg'
    )
    expect(draft.keywords).toEqual(['土地'])
    expect(draft.paginationTemplate).toBe('/kyqcr/list?currentPage={page}')
    expect(draft.contentHint).toBe('#crgg')
  })
})

describe('标注词', () => {
  it('标注词单独成行，不混进过滤关键词', () => {
    const markdown = buildSkillMarkdown({
      keywords: ['土地', '出让'],
      labelKeywords: ['土地位置', '土地用途'],
      includePatterns: [],
      ignorePatterns: [],
    })
    expect(markdown).toBe('关键词：土地、出让\n标注：土地位置、土地用途')

    const draft = readSkillDraft(markdown)
    expect(draft.keywords).toEqual(['土地', '出让'])
    expect(draft.labelKeywords).toEqual(['土地位置', '土地用途'])
  })
})

describe('关键词高亮与计数', () => {
  it('按命中片段切分，保持原文顺序', () => {
    const segments = splitByKeywords('出让地块：土地用途为工业', [
      '土地',
      '出让',
    ])
    expect(segments.map((item) => item.text).join('')).toBe(
      '出让地块：土地用途为工业'
    )
    expect(
      segments.filter((item) => item.hit).map((item) => item.text)
    ).toEqual(['出让', '土地'])
  })

  it('没有关键词时整段返回，不做高亮', () => {
    expect(splitByKeywords('普通文本', [])).toEqual([
      { text: '普通文本', hit: false },
    ])
  })

  it('统计每个词出现次数，缺的不返回', () => {
    expect(
      countKeywordHits('土地 土地 出让', ['土地', '出让', '土地用途'])
    ).toEqual([
      { keyword: '土地', count: 2 },
      { keyword: '出让', count: 1 },
    ])
  })
})

describe('正文段落化', () => {
  const raw = [
    '安徽省发展改革委',
    '全国公共资源交易服务平台',
    '结果公示',
    '芜湖市自然资源和规划局繁昌分局国有建设用地使用权挂牌出让公告（繁自然资规告字〔2026〕26号）',
    '公告时间： 2026-10-30 10:56:09',
    '根据国家有关法律、法规规定，经芜湖市繁昌区人民政府批准。',
    '一、此次挂牌出让地块的基本情况和规划指标要求',
    '原文链接',
  ].join('\n')

  it('丢掉标题之前的面包屑与重复标题行', () => {
    const blocks = toArticleBlocks(
      raw,
      '芜湖市自然资源和规划局繁昌分局国有建设用地使用权挂牌出让公告（繁自然资规告字（2026）26号）'
    )
    // 「公告时间」在正文里重复了顶部字段，也一并丢掉
    expect(blocks[0]).toBe(
      '根据国家有关法律、法规规定，经芜湖市繁昌区人民政府批准。'
    )
    expect(
      blocks.some((item) => item.includes('全国公共资源交易服务平台'))
    ).toBe(false)
    expect(blocks.filter((item) => item.includes('挂牌出让公告'))).toHaveLength(
      0
    )
  })

  it('全角半角括号不同也算同一标题', () => {
    const blocks = toArticleBlocks(
      '标题（2026）26号\n正文第一段',
      '标题(2026)26号'
    )
    expect(blocks).toEqual(['正文第一段'])
  })

  it('正文标题多一段文号时仍认得出来', () => {
    const blocks = toArticleBlocks(
      '鸠江区某地块出让公告（鸠自然资规告字〔2026〕26号）\n正文第一段',
      '鸠江区某地块出让公告'
    )
    expect(blocks).toEqual(['正文第一段'])
  })

  it('标题不在正文里时一条不删（不误伤）', () => {
    const blocks = toArticleBlocks('第一段\n第二段', '完全无关的标题')
    expect(blocks).toEqual(['第一段', '第二段'])
  })

  it('丢掉页脚控件文本，空行不产生空段落', () => {
    expect(toArticleBlocks('正文\n\n打印本页\n关闭窗口\n', '')).toEqual([
      '正文',
    ])
  })

  it('丢掉与顶部字段重复的公告时间行，但不误删正文里提到时间的句子', () => {
    expect(
      toArticleBlocks(
        '公告时间：2026-10-30 10:56:09\n报名时间：2026-11-01 起',
        ''
      )
    ).toEqual(['报名时间：2026-11-01 起'])
  })
})

describe('地址可读化', () => {
  it('解码百分比编码，非法编码原样返回', () => {
    expect(readableUrl('https://a.gov.cn/d?guid=%E6%BB%81%E5%9C%9F')).toBe(
      'https://a.gov.cn/d?guid=滁土'
    )
    expect(readableUrl('https://a.gov.cn/%E4%ZZ')).toBe(
      'https://a.gov.cn/%E4%ZZ'
    )
  })
})

describe('最近采集时间', () => {
  it('运行中取当次开始时间，结束后取结束时间', () => {
    expect(
      latestRunMoment({
        lastRunAt: '2026-11-04T02:05:22.000Z',
        latestRun: { startedAt: '2026-11-04T07:26:34.000Z' }
      })
    ).toBe('2026-11-04T07:26:34.000Z')

    expect(
      latestRunMoment({
        lastRunAt: '2026-11-04T07:30:00.000Z',
        latestRun: { startedAt: '2026-11-04T07:26:34.000Z' }
      })
    ).toBe('2026-11-04T07:30:00.000Z')

    expect(latestRunMoment({ lastRunAt: null, latestRun: null })).toBeNull()
  })
})
