import "dotenv/config";
import { describe, expect, it } from "vitest";
import {
  assertAllowedUrl,
  effectivePort,
  isBlockedIp,
  isSameOrigin,
  CollectionNetError
} from "./collection-net-guard.js";
import { buildExcerpt, extractHintedRegion, extractPage, normalizePublishedDate } from "./collection-html.js";
import { isAllowedByRobots, parseRobotsTxt } from "./collection-robots.js";
import { clampSiteLimits, contentFingerprint, siteUrlFingerprint } from "./collection-site.crawler.js";
import { normalizeSourceUrl } from "./collection-site.service.js";
import { evaluateRelevance, matchKeywordHits, parseCollectionSkill } from "./collection-skill.js";

describe("SSRF 防护：IP 分类", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.10",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "fe80::1",
    "fc00::1",
    "::ffff:127.0.0.1",
    "::ffff:192.168.0.1"
  ])("拒绝 %s", (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it.each(["8.8.8.8", "1.1.1.1", "203.0.114.5", "2606:4700:4700::1111"])("放行公网地址 %s", (ip) => {
    expect(isBlockedIp(ip)).toBe(false);
  });
});

describe("SSRF 防护：URL 校验", () => {
  it("拒绝非 http(s) 与非法格式", () => {
    expect(() => assertAllowedUrl("ftp://example.com/a")).toThrow(CollectionNetError);
    expect(() => assertAllowedUrl("javascript:alert(1)")).toThrow(CollectionNetError);
    expect(() => assertAllowedUrl("not a url")).toThrow(CollectionNetError);
  });

  it("拒绝携带凭据与非常用端口", () => {
    expect(() => assertAllowedUrl("https://user:pass@example.com/a")).toThrow(/账号密码/);
    expect(() => assertAllowedUrl("http://example.com:8080/a")).toThrow(/端口/);
  });

  it("拒绝本机别名", () => {
    expect(() => assertAllowedUrl("http://localhost:80/a")).toThrow(/内网/);
    expect(() => assertAllowedUrl("http://foo.localhost/a")).toThrow(/内网/);
  });

  it("允许正常站点并去除 hash", () => {
    const url = assertAllowedUrl("https://example.com/news/1#section");
    expect(url.hash).toBe("");
    expect(effectivePort(url)).toBe(443);
  });

  it("同源判断包含协议与端口", () => {
    expect(isSameOrigin("https://example.com/a", "https://example.com/b")).toBe(true);
    expect(isSameOrigin("https://example.com/a", "http://example.com/b")).toBe(false);
    expect(isSameOrigin("https://example.com/a", "https://www.example.com/b")).toBe(false);
  });
});

describe("发布日期只认页面证据", () => {
  it("接受 ISO 与日期形式的明确值", () => {
    expect(normalizePublishedDate("2026-03-05")?.toISOString()).toBe("2026-03-05T00:00:00.000Z");
    expect(normalizePublishedDate("2026-03-05T10:00:00+08:00")).toBeInstanceOf(Date);
  });

  it("拒绝模糊格式与未来时间", () => {
    expect(normalizePublishedDate("03/05/2026")).toBeNull();
    expect(normalizePublishedDate("昨天")).toBeNull();
    expect(normalizePublishedDate("2099-01-01")).toBeNull();
  });
});

describe("HTML 抽取", () => {
  const html = `<!doctype html><html><head>
    <title>旧标题</title>
    <meta property="og:title" content="外墙保温新规解读" />
    <meta property="article:published_time" content="2026-02-01T08:00:00+08:00" />
  </head><body>
    <nav><a href="/nav">导航</a></nav>
    <article><h1>外墙保温新规解读</h1><p>燃烧性能等级应符合要求。</p>
      <a href="/detail/2">下一篇</a>
      <a href="javascript:void(0)">脚本</a>
      <a href="https://other.example.com/x">站外</a>
    </article>
    <script>console.log("不应进入正文")</script>
  </body></html>`;

  it("优先 og:title，正文去除脚本与导航", () => {
    const page = extractPage(html, "https://example.com/news/1");
    expect(page.title).toBe("外墙保温新规解读");
    expect(page.text).not.toContain("不应进入正文");
    expect(page.text).toContain("燃烧性能等级");
    expect(page.links).toContain("https://example.com/detail/2");
    expect(page.links).toContain("https://other.example.com/x");
    expect(page.links.some((item) => item.startsWith("javascript:"))).toBe(false);
  });

  it("发布日期带证据来源", () => {
    const page = extractPage(html, "https://example.com/news/1");
    expect(page.publishedAt).not.toBeNull();
    expect(page.publishedEvidence).toBe("meta:article:published_time");
  });

  it("没有日期证据时返回 null", () => {
    const page = extractPage("<html><body><p>无日期</p></body></html>", "https://example.com/a");
    expect(page.publishedAt).toBeNull();
    expect(page.publishedEvidence).toBeNull();
  });

  it("摘要按长度截断", () => {
    expect(buildExcerpt("字".repeat(400), 100)).toHaveLength(101);
  });
});

describe("Skill 受控文本解析", () => {
  const markdown = `# 采集说明
## 抓取页面
- /news/*
- https://example.com/notice/

## 关键词
外墙保温、燃烧性能、A级

## 忽略内容
/news/old
登录页

## 提取字段
标题、发布日期、正文
`;

  it("解析关键词/页面/忽略/字段", () => {
    const skill = parseCollectionSkill(markdown);
    expect(skill.keywords).toEqual(expect.arrayContaining(["外墙保温", "燃烧性能", "A级"]));
    expect(skill.includePatterns).toEqual(expect.arrayContaining(["/news/*"]));
    expect(skill.ignorePatterns).toEqual(expect.arrayContaining(["/news/old", "登录页"]));
    expect(skill.fields.length).toBeGreaterThanOrEqual(2);
  });

  it("代码块只提示不执行", () => {
    const skill = parseCollectionSkill("## 关键词\n保温\n```bash\nrm -rf /\n```");
    expect(skill.codeFenceLanguages).toContain("bash");
    expect(skill.warnings.join("\n")).toContain("不会执行");
  });

  it("未声明抓取页面时按关键词判断", () => {
    const skill = parseCollectionSkill("## 关键词\n外墙保温、燃烧性能");
    const hit = evaluateRelevance({
      url: "https://example.com/article/1",
      title: "外墙保温燃烧性能新要求",
      text: "A级材料要求",
      skill
    });
    expect(hit.relevant).toBe(true);
    expect(hit.reason).toBe("KEYWORD_HIT");
  });

  it("声明抓取页面后，范围外的导航页即使命中关键词也不入库", () => {
    const skill = parseCollectionSkill(markdown);
    const nav = evaluateRelevance({
      url: "https://example.com/zx/index.html",
      title: "新闻资讯",
      text: "外墙保温 燃烧性能 建筑节能 标准规范",
      skill,
      anchorRatio: 0.2
    });
    expect(nav.relevant).toBe(false);
    expect(nav.reason).toBe("OUT_OF_SCOPE");
  });

  it("链接列表页只发现链接、不作为记录入库", () => {
    const skill = parseCollectionSkill("## 关键词\n外墙保温");
    const listing = evaluateRelevance({
      url: "https://example.com/",
      title: "公告列表",
      text: "外墙保温新规 外墙保温施工要点 外墙保温验收",
      skill,
      anchorRatio: 0.98
    });
    expect(listing.relevant).toBe(false);
    expect(listing.reason).toBe("LINK_LIST_PAGE");
  });

  it("栏目索引页即使命中路径规则也不入库", () => {
    const skill = parseCollectionSkill("## 抓取页面\n/wjgk/tzgg/");
    const listing = evaluateRelevance({
      url: "https://dohurd.ah.gov.cn/wjgk/tzgg/index.html",
      title: "通知公告",
      text: "关于公布全省物业管理服务问题反映渠道的公告 2023-10-27 来源：省住房城乡建设厅",
      skill,
      anchorRatio: 0.62
    });
    expect(listing.relevant).toBe(false);
    expect(listing.reason).toBe("LINK_LIST_PAGE");
  });

  it("正文较长的路径命中页仍可入库", () => {
    const skill = parseCollectionSkill("## 抓取页面\n/wjgk/tzgg/");
    const article = evaluateRelevance({
      url: "https://dohurd.ah.gov.cn/wjgk/tzgg/56960871.html",
      title: "关于公布反映渠道的公告",
      text: "正文".repeat(700),
      skill,
      anchorRatio: 0.03
    });
    expect(article.relevant).toBe(true);
    expect(article.reason).toBe("PATH_HIT");
  });

  it("无规则时同源页面默认采集", () => {
    const skill = parseCollectionSkill("");
    const result = evaluateRelevance({ url: "https://example.com/a", title: "任意", text: "任意", skill });
    expect(result.relevant).toBe(true);
    expect(result.reason).toBe("SKILL_NO_RULE");
  });
});

describe("robots.txt", () => {
  const robots = parseRobotsTxt(`
User-agent: *
Disallow: /admin
Allow: /admin/public
Crawl-delay: 1
`, "lg-vicp-collector/1.0");

  it("最长匹配优先", () => {
    expect(isAllowedByRobots(robots, "/admin/secret")).toBe(false);
    expect(isAllowedByRobots(robots, "/admin/public/1")).toBe(true);
    expect(isAllowedByRobots(robots, "/news")).toBe(true);
  });

  it("解析 crawl-delay", () => {
    expect(robots.crawlDelayMs).toBe(1000);
  });

  it("未取得 robots 时全部放行但标注保守频率", () => {
    expect(isAllowedByRobots({ fetched: false, allow: [], disallow: [], crawlDelayMs: null, note: "" }, "/a")).toBe(true);
  });
});

describe("采集限额与指纹", () => {
  it("前端不能放大上限", () => {
    const limits = clampSiteLimits({ maxPages: 99_999, maxDepth: 99, minIntervalMs: 1 });
    expect(limits.maxPages).toBeLessThanOrEqual(200);
    expect(limits.maxDepth).toBeLessThanOrEqual(5);
    expect(limits.minIntervalMs).toBeGreaterThanOrEqual(200);
  });

  it("URL 指纹稳定、正文指纹忽略空白差异", () => {
    expect(siteUrlFingerprint("https://example.com/a")).toBe(siteUrlFingerprint("https://example.com/a"));
    expect(contentFingerprint("甲 乙")).toBe(contentFingerprint("甲   乙"));
    expect(contentFingerprint("甲")).not.toBe(contentFingerprint("乙"));
  });
});

describe("分页与政务站点解析（安徽公共资源交易网实测结构）", () => {
  const ahDetailHtml = `<!DOCTYPE html><html><head><title>安徽省公共资源交易监管网</title></head>
<body>
<div class="header-menu">首页 交易信息 信用信息</div>
<div id="crgg" class="contentDiv tran-info-detail-content-article">
  <p class="article-title clamp-1 m-b-15" id="title">霍邱县国有建设用地使用权公开出让公告（霍自然资源出让[2026]第16号）</p>
  <div class="article-mid-title m-b-40">
    <div class="m-l-5 m-r-5"><label>公告时间：</label><span id="tsSpan">2026-10-30 16:08:37</span></div>
    <a href="https://ggzy.luan.gov.cn/jump.html?infoid=1">原文链接</a>
  </div>
  <div><p>土地用途：工业用地，出让年限 50 年。</p></div>
</div>
<div class="footer-copyright">版权所有 安徽省公共资源交易监管网</div>
</body></html>`;

  it("分页与页数从 skill 里确定性解析，并夹在上限内", () => {
    const skill = parseCollectionSkill(`关键词：土地、出让
抓取：/tdsyq/newDetail
分页：/kyqcr/list?currentPage={page}
页数：3
正文：#crgg`);
    expect(skill.paginationTemplate).toBe("/kyqcr/list?currentPage={page}");
    expect(skill.maxListPages).toBe(3);
    expect(skill.contentHint).toBe("#crgg");
    expect(skill.warnings.join("\n")).not.toContain("分页地址缺少");
  });

  it("分页地址缺 {page} 时忽略分页并告警", () => {
    const skill = parseCollectionSkill("分页：/list\n页数：5");
    expect(skill.paginationTemplate).toBeNull();
    expect(skill.maxListPages).toBe(0);
    expect(skill.warnings.join("\n")).toContain("{page}");
  });

  it("页数缺省为 3 页，且不超过 50", () => {
    expect(parseCollectionSkill("分页：/list?p={page}").maxListPages).toBe(3);
    expect(parseCollectionSkill("分页：/list?p={page}\n页数：999").maxListPages).toBe(50);
  });

  it("标题优先取页面内 #title，而不是站点名 <title>", () => {
    const page = extractPage(ahDetailHtml, "https://ggzy.ah.gov.cn/tdsyq/newDetail?guid=1&bulletinNature=1");
    expect(page.title).toBe("霍邱县国有建设用地使用权公开出让公告（霍自然资源出让[2026]第16号）");
  });

  it("发布时间从「公告时间：」文本解析", () => {
    const page = extractPage(ahDetailHtml, "https://ggzy.ah.gov.cn/tdsyq/newDetail?guid=1");
    expect(page.publishedAt).not.toBeNull();
    expect(page.publishedEvidence).toBe("label:公告时间");
  });

  it("正文容器只取公告块，不含导航与页脚", () => {
    const page = extractPage(ahDetailHtml, "https://ggzy.ah.gov.cn/tdsyq/newDetail?guid=1", { contentHint: "#crgg" });
    expect(page.text).toContain("土地用途");
    expect(page.text).not.toContain("信用信息");
    expect(page.text).not.toContain("版权所有");
  });

  it("正文容器支持嵌套同名标签配对", () => {
    const html = `<div id="a"><div id="b">inner</div>tail</div><div id="c">next</div>`;
    const region = extractHintedRegion(html, "#a");
    expect(region).toContain("inner");
    expect(region).toContain("tail");
    expect(region).not.toContain("next");
  });
});

describe("标注词：不参与过滤，只打标签", () => {
  const markdown = `关键词：土地、出让
标注：土地位置、土地用途`;

  it("解析出标注词，且不影响过滤词", () => {
    const skill = parseCollectionSkill(markdown);
    expect(skill.keywords).toEqual(expect.arrayContaining(["土地", "出让"]));
    expect(skill.labelKeywords).toEqual(expect.arrayContaining(["土地位置", "土地用途"]));
  });

  it("只命中标注词、没有过滤词的页面不入库", () => {
    const skill = parseCollectionSkill(markdown);
    const page = evaluateRelevance({
      url: "https://example.com/news/1",
      title: "其他公告",
      text: "位置：某路东侧；用途：工业",
      skill,
      anchorRatio: 0.1
    });
    expect(page.relevant).toBe(false);
    expect(page.reason).toBe("NO_MATCH");
  });

  it("命中的标注词按页面实际内容返回，缺哪个就不出现", () => {
    const skill = parseCollectionSkill(markdown);
    const hits = matchKeywordHits("土地位置：某路东侧", skill.labelKeywords);
    expect(hits).toEqual(["土地位置"]);
  });
});

describe("数据源 URL 判重口径", () => {
  it("忽略尾斜杠、hash 与查询参数顺序", () => {
    const base = "https://ggzy.ah.gov.cn/kyqcr/list";
    expect(normalizeSourceUrl("https://ggzy.ah.gov.cn/kyqcr/list/")).toBe(base);
    expect(normalizeSourceUrl("https://GGZY.ah.gov.cn/kyqcr/list#top")).toBe(base);
    expect(normalizeSourceUrl("https://ggzy.ah.gov.cn/kyqcr/list?b=2&a=1")).toBe(
      "https://ggzy.ah.gov.cn/kyqcr/list?a=1&b=2"
    );
  });

  it("不同路径 / 协议视为不同数据源", () => {
    expect(normalizeSourceUrl("https://a.com/x")).not.toBe(normalizeSourceUrl("https://a.com/y"));
    expect(normalizeSourceUrl("http://a.com/x")).not.toBe(normalizeSourceUrl("https://a.com/x"));
  });
});
