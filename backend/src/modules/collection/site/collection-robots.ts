/**
 * robots.txt 最小实现：仅用于站点采集的抓取许可判断。
 * 规则：最具体匹配优先；同长度 Allow 优先；User-agent 组按产品名匹配，缺省用 *。
 */
export type RobotsRules = {
  fetched: boolean;
  allow: string[];
  disallow: string[];
  crawlDelayMs: number | null;
  note: string;
};

export const EMPTY_ROBOTS: RobotsRules = {
  fetched: false,
  allow: [],
  disallow: [],
  crawlDelayMs: null,
  note: "未取得 robots.txt，按保守频率访问"
};

function toRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}`, "i");
}

export function parseRobotsTxt(content: string, userAgent: string): RobotsRules {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const productToken = userAgent.trim().toLowerCase().split(/[\s/]/)[0] ?? "";
  const groups: Array<{ agents: string[]; allow: string[]; disallow: string[]; crawlDelayMs: number | null }> = [];
  let current: { agents: string[]; allow: string[]; disallow: string[]; crawlDelayMs: number | null } | null = null;
  let lastWasAgent = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], allow: [], disallow: [], crawlDelayMs: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "allow" && value) current.allow.push(value);
    else if (key === "disallow" && value) current.disallow.push(value);
    else if (key === "crawl-delay") {
      const delay = Number.parseFloat(value);
      if (Number.isFinite(delay) && delay >= 0) current.crawlDelayMs = Math.min(delay * 1000, 30_000);
    }
  }

  const specific = groups.filter((group) => group.agents.some((agent) => agent !== "*" && productToken.includes(agent)));
  const selected = specific.length > 0
    ? specific
    : groups.filter((group) => group.agents.includes("*"));

  const allow: string[] = [];
  const disallow: string[] = [];
  let crawlDelayMs: number | null = null;
  for (const group of selected) {
    allow.push(...group.allow);
    disallow.push(...group.disallow);
    if (group.crawlDelayMs !== null) {
      crawlDelayMs = Math.max(crawlDelayMs ?? 0, group.crawlDelayMs);
    }
  }
  return {
    fetched: true,
    allow,
    disallow,
    crawlDelayMs,
    note: selected.length === 0 ? "robots.txt 未声明本采集器规则" : "已按 robots.txt 规则判断"
  };
}

export function isAllowedByRobots(rules: RobotsRules, pathWithQuery: string): boolean {
  if (!rules.fetched) return true;
  const path = pathWithQuery || "/";
  let bestAllow = -1;
  let bestDisallow = -1;
  for (const pattern of rules.allow) {
    if (toRegExp(pattern).test(path)) bestAllow = Math.max(bestAllow, pattern.length);
  }
  for (const pattern of rules.disallow) {
    if (toRegExp(pattern).test(path)) bestDisallow = Math.max(bestDisallow, pattern.length);
  }
  if (bestDisallow < 0) return true;
  if (bestAllow < 0) return false;
  return bestAllow >= bestDisallow;
}
