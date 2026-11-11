import type { ComponentResolver } from '@uni-helper/vite-plugin-uni-components'

import { kebabCase } from '@uni-helper/vite-plugin-uni-components'

export function WotResolver(): ComponentResolver {
  return {
    type: 'component',
    resolve: (name: string) => {
      if (name.match(/^Wd[A-Z]/)) {
        const compName = kebabCase(name)
        return {
          name,
          from: `@wot-ui/ui/components/${compName}/${compName}.vue`,
        }
      }
    },
  }
}

/**
 * z-paging 解析器。
 *
 * pages.config.ts 里的 easycom.custom 规则在本项目不生效：H5/小程序构建走的是
 * `@uni-helper/plugin-uni` + `@uni-helper/vite-plugin-uni-components`，两者都不读取
 * pages.json 的 easycom，`<z-paging>` 会退化成未知元素，`@query` 永不触发，
 * 表现为「项目列表页不请求接口」。因此在这里显式注册。
 *
 * 插件会把模板标签转成 PascalCase 再交给 resolver（`z-paging` → `ZPaging`），
 * 所以先 kebabCase 归一化，两种写法都能命中。
 *
 * 目录说明：z-paging-refresh / z-paging-load-more 没有独立 .vue（由 z-paging 内部以
 * slot 形式使用），不注册，避免解析到不存在的文件。
 */
const Z_PAGING_EXCLUDED = new Set(['z-paging-refresh', 'z-paging-load-more'])

export function ZPagingResolver(): ComponentResolver {
  return {
    type: 'component',
    resolve: (name: string) => {
      const compName = kebabCase(name)
      if (compName !== 'z-paging' && !compName.startsWith('z-paging-')) {
        return
      }
      if (Z_PAGING_EXCLUDED.has(compName)) {
        return
      }
      return {
        name: compName,
        from: `z-paging/components/${compName}/${compName}.vue`,
      }
    },
  }
}
