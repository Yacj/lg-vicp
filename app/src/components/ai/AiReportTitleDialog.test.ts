import type { App, Component } from 'vue'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import AiReportTitleDialog from './AiReportTitleDialog.vue'

const popup = { props: { modelValue: Boolean }, setup(props: { modelValue: boolean }, context: { slots: { default?: () => unknown } }) {
  return () => props.modelValue ? h('div', { class: 'popup' }, context.slots.default?.() as never) : null
} }
const icon = { render: () => h('i') }
const popupComponent = popup as unknown as Component
const iconComponent = icon as unknown as Component

function register(app: Pick<App, 'component'>) {
  app.component('wd-popup', popupComponent)
  app.component('wd-icon', iconComponent)
}

async function render(props: Record<string, unknown>) {
  const app = createSSRApp({ render: () => h(AiReportTitleDialog as Component, props as never) })
  register(app)
  return renderToString(app)
}

/** 报告名称弹窗：默认值来自后端规则，客户可直接改 */
test('弹窗展示按规则给出的默认名称与规则说明', async () => {
  const html = await render({ modelValue: true, suggestion: '滨江花园项目外墙保温系统方案报告（2套体系）' })
  assert.match(html, /报告名称/)
  assert.match(html, /滨江花园项目外墙保温系统方案报告（2套体系）/)
  assert.match(html, /默认按「项目\/城市 \+ 部位 \+ 体系」生成，可自行修改/)
  assert.match(html, /生成报告/)
})

test('未打开时不渲染内容，取不到建议值时留空让客户自己填', async () => {
  assert.doesNotMatch(await render({ modelValue: false, suggestion: '' }), /ai-report-title__body/)
  const html = await render({ modelValue: true, suggestion: '' })
  assert.match(html, /给这份报告起个名字/)
  assert.match(html, /0\/60/)
})
