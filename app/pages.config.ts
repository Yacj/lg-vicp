import { defineUniPages } from '@uni-helper/vite-plugin-uni-pages'
import { TABBAR_ITEMS } from './src/constants/navigation'

export default defineUniPages({
  pages: [],
  globalStyle: {
    // 导航栏配置
    navigationBarBackgroundColor: '@navBgColor',
    navigationBarTextStyle: '@navTxtStyle',
    navigationBarTitleText: '筑小格 AI 助手',

    // 页面背景配置
    backgroundColor: '@bgColor',
    backgroundTextStyle: '@bgTxtStyle',
    backgroundColorTop: '@bgColorTop',
    backgroundColorBottom: '@bgColorBottom',

    // 下拉刷新配置
    enablePullDownRefresh: false,
    onReachBottomDistance: 50,

    // 动画配置
    animationType: 'pop-in',
    animationDuration: 300,
  },
  tabBar: {
    custom: true,
    // #ifdef MP-ALIPAY
    customize: true,
    // 暂时不生效。4.71.2025061206-alpha已修复：https://uniapp.dcloud.net.cn/release-note-alpha.html#_4-71-2025061206-alpha，我们等正式版发布后更新。
    overlay: true,
    // #endif
    height: '0',
    color: '@tabColor',
    selectedColor: '@tabSelectedColor',
    backgroundColor: '@tabBgColor',
    borderStyle: '@tabBorderStyle',
    list: TABBAR_ITEMS.map(({ pagePath }) => ({ pagePath })),
  },
  // z-paging 曾通过 easycom.custom 注册，但本项目使用 @uni-helper/plugin-uni +
  // vite-plugin-uni-components，两者都不读取 pages.json 的 easycom，
  // 该规则从未生效（<z-paging> 退化为未知元素，@query 不触发）。
  // 现改由 src/resolver/index.ts 的 ZPagingResolver 注册，这里不再保留无效配置。
})
