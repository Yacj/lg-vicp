/**
 * 列表页「会话内状态快照」。
 *
 * 目的：从列表进详情、再返回时，筛选条件 / 分页 / 表格滚动位置还原成离开前的样子，
 * 体验接近 Vue `keep-alive`，但不缓存组件实例和 DOM（原因见 `AGENTS.md` 第 4 节）。
 *
 * 存在模块级 Map 里，**只在当前 SPA 会话有效**：刷新即失效，与「页面标签栏为会话内
 * 内存态、刷新后重建」同一口径。刻意不写 localStorage——否则下一个登录的人会看到
 * 上一个用户筛出来的条件。
 */
const stateCache = new Map<string, unknown>()
const scrollCache = new Map<string, number>()

export function readPageState<T>(key: string): T | undefined {
  return stateCache.get(key) as T | undefined
}

export function writePageState<T>(key: string, value: T): void {
  stateCache.set(key, value)
}

export function readScrollPosition(key: string): number {
  return scrollCache.get(key) ?? 0
}

export function writeScrollPosition(key: string, top: number): void {
  scrollCache.set(key, top)
}

/** 退出登录时清空，避免串用户。 */
export function clearPageState(): void {
  stateCache.clear()
  scrollCache.clear()
}
