import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readKeyboardHeight } from './useKeyboardVisibility.ts'

test('wd-textarea 抛出的 detail 能读到键盘高度', () => {
  assert.equal(readKeyboardHeight({ height: 336, duration: 0.25 }), 336)
})

test('小程序原生事件从 detail.height 读取', () => {
  assert.equal(readKeyboardHeight({ detail: { height: 291, duration: 0.25 } }), 291)
})

test('键盘收起时高度为 0', () => {
  assert.equal(readKeyboardHeight({ height: 0, duration: 0 }), 0)
  assert.equal(readKeyboardHeight({ detail: { height: 0 } }), 0)
})

test('读不到高度时不返回 0，避免覆盖已有键盘高度', () => {
  assert.equal(readKeyboardHeight(undefined), null)
  assert.equal(readKeyboardHeight({}), null)
  assert.equal(readKeyboardHeight({ detail: {} }), null)
})
