import type { ComponentResolver } from '@uni-helper/vite-plugin-uni-components'

import { WotResolver, ZPagingResolver } from './index'

let failed = 0
let passed = 0

function assert(condition: unknown, name: string) {
  if (condition) {
    passed += 1
    console.log(`ok  ${name}`)
    return
  }
  failed += 1
  console.error(`FAIL  ${name}`)
}

type ResolveResult = { name: string, from: string } | undefined
type ObjectResolver = Extract<ComponentResolver, { resolve: unknown }>

function resolveWith(resolver: ComponentResolver, name: string): ResolveResult {
  // 插件声明的返回联合里还包含 string 别名等形态，这里只关心对象形态。
  return (resolver as ObjectResolver).resolve(name) as ResolveResult
}

const zPaging = ZPagingResolver()
const wot = WotResolver()

// 插件会把模板标签转成 PascalCase 再交给 resolver：z-paging → ZPaging。
assert(resolveWith(zPaging, 'ZPaging')?.from === 'z-paging/components/z-paging/z-paging.vue', 'ZPaging 注册 z-paging 主组件')
assert(resolveWith(zPaging, 'z-paging')?.from === 'z-paging/components/z-paging/z-paging.vue', 'kebab 写法同样命中')
assert(resolveWith(zPaging, 'ZPagingCell')?.from === 'z-paging/components/z-paging-cell/z-paging-cell.vue', 'ZPagingCell 注册子组件')
assert(resolveWith(zPaging, 'ZPagingEmptyView')?.from === 'z-paging/components/z-paging-empty-view/z-paging-empty-view.vue', '空数据图子组件可注册')

// 这两个没有独立 .vue，由 z-paging 内部以 slot 使用，注册会指向不存在的文件。
assert(resolveWith(zPaging, 'ZPagingRefresh') === undefined, 'ZPagingRefresh 不注册')
assert(resolveWith(zPaging, 'ZPagingLoadMore') === undefined, 'ZPagingLoadMore 不注册')

// 不能影响 wot 组件解析。
assert(resolveWith(zPaging, 'WdSearch') === undefined, 'z-paging 解析器不抢 wot 组件')
assert(resolveWith(wot, 'WdSearch')?.from === '@wot-ui/ui/components/wd-search/wd-search.vue', 'wot 解析器仍然工作')

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) {
  throw new Error(`resolver tests failed: ${failed}`)
}
