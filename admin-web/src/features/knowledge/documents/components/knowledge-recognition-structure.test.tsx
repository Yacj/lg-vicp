import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import type { PageRecognitionSystem } from '@/types/knowledge'
import {
  RecognitionStructureEditor,
  RecognitionStructureTable,
} from './knowledge-recognition-structure'

/**
 * 这两个断言对应 2026-11-06 的页面走查：
 * 1. 「构造简图」列本来只有文字（"外内 654321"），没有图片，占一列反而让人以为图没加载出来；
 * 2. I型VICP复合保温板 是随档位变厚的层，原来只在「厚度档位」里出现，容易被当成孤立材料。
 */
const systems: PageRecognitionSystem[] = [
  {
    constructionCode: '外墙A1-1',
    systemName: 'I型VICP薄抹灰外保温系统',
    applicationPart: 'EXTERNAL_WALL',
    diagramNotes: ['外内', '6 5 4 3 2 1'],
    sourceTableHeaders: { identifier: '编号', diagram: '构造简图', layers: '构造层' },
    layers: [
      { order: 1, name: '混合砂浆', thicknessMm: 20, lambda: 0.87 },
      { order: 5, name: 'I型VICP复合保温板', lambda: 0.005, alpha: 1.25 },
    ],
    options: [
      { thicknessMm: 15, kValue: 0.291, layerValues: [{ layerIndex: 1, thicknessMm: 15 }] },
      { thicknessMm: 25, kValue: 0.232, layerValues: [{ layerIndex: 1, thicknessMm: 25 }] },
    ],
  },
]

describe('识别构造只读表', () => {
  it('不再渲染「构造简图」列，简图文字并入构造属性', async () => {
    const { container } = await render(
      <RecognitionStructureTable systems={systems} />
    )
    const text = container.textContent ?? ''
    expect(text).not.toContain('构造简图')
    expect(text).toContain('简图标注')
    expect(text).toContain('6 5 4 3 2 1')
  })

describe('未归属档位', () => {
  it('没有层归属的档位回到下面补录区，并保留原文核对字段', async () => {
    const unassigned: PageRecognitionSystem[] = [
      {
        constructionCode: '外墙A1-2',
        layers: [{ order: 1, name: '混合砂浆', thicknessMm: 20 }],
        options: [
          { thicknessMm: 20, kValue: 0.285, sourceRowLabel: '20' },
        ],
      },
    ]
    const { container } = await render(
      <RecognitionStructureEditor systems={unassigned} onChange={() => {}} />
    )
    const text = container.textContent ?? ''
    expect(text).toContain('这几个档位还没挂到材料层（1 档）')
    expect(text).toContain('原表行标签')
    expect(text).toContain('传热系数原文')
  })
})
})

describe('识别构造表单', () => {
  it('随档位变厚的材料层，把档位表单折叠在层下面', async () => {
    const { container } = await render(
      <RecognitionStructureEditor systems={systems} onChange={() => {}} />
    )
    const text = container.textContent ?? ''
    expect(text).toContain('15mm / 25mm')
    // 折叠区只有一个：普通材料层（混合砂浆）不该被挂上档位表单
    const blocks = [...container.querySelectorAll('details')].filter((node) =>
      node.textContent?.includes('这层的厚度档位')
    )
    expect(blocks).toHaveLength(1)
    // 折叠区里是真的表单（可编辑输入框），不是一句说明文字
    const inputs = blocks[0]?.querySelectorAll('input') ?? []
    expect(inputs.length).toBeGreaterThan(0)
    // 同一档位只渲染一处：层内有，底部不再重复
    expect(
      container.querySelectorAll('[aria-label="层内第 1 档厚度 mm"]')
    ).toHaveLength(1)
    expect(container.querySelectorAll('[aria-label="第 1 档厚度 mm"]')).toHaveLength(0)
    // 档位全部挂到材料层后，底部那块「待归属」不再出现
    expect(text).not.toContain('待归属')
    expect(text).not.toContain('还没挂到材料层')
    // 层下折叠区只留四个数值，不再出现原表行标签与「原文」这组核对字段
    expect(blocks[0]?.textContent ?? '').not.toContain('原表行标签')
    expect(blocks[0]?.textContent ?? '').not.toContain('原文')
  })
})

describe('档位归属推断', () => {
  it('没有 layerValues，但构造里只有一个层没填厚度时，档位挂到该层', async () => {
    // 线上 96% 的档位不带 layerValues；图集里保温板层不写死厚度，靠这一点无歧义推断
    const implicit: PageRecognitionSystem[] = [
      {
        constructionCode: '外墙A1-3',
        layers: [
          { order: 1, name: '混合砂浆', thicknessMm: 20 },
          { order: 5, name: 'I型VICP复合保温板' },
        ],
        options: [
          { thicknessMm: 15, kValue: 0.291 },
          { thicknessMm: 25, kValue: 0.232 },
        ],
      },
    ]
    const { container } = await render(
      <RecognitionStructureEditor systems={implicit} onChange={() => {}} />
    )
    const text = container.textContent ?? ''
    // 档位全部挂到材料层后，底部那块「待归属」不再出现
    expect(text).not.toContain('待归属')
    expect(text).not.toContain('还没挂到材料层')
    expect(
      [...container.querySelectorAll('details')].filter((node) =>
        node.textContent?.includes('这层的厚度档位')
      )
    ).toHaveLength(1)
  })

  it('有两个层都没填厚度时不猜，档位留在补录区', async () => {
    const ambiguous: PageRecognitionSystem[] = [
      {
        constructionCode: '外墙A1-4',
        layers: [
          { order: 1, name: '混合砂浆' },
          { order: 5, name: 'I型VICP复合保温板' },
        ],
        options: [{ thicknessMm: 15, kValue: 0.291 }],
      },
    ]
    const { container } = await render(
      <RecognitionStructureEditor systems={ambiguous} onChange={() => {}} />
    )
    const text = container.textContent ?? ''
    expect(text).toContain('这几个档位还没挂到材料层（1 档）')
    expect(
      [...container.querySelectorAll('details')].filter((node) =>
        node.textContent?.includes('这层的厚度档位')
      )
    ).toHaveLength(0)
  })
})

describe('用层热阻填产品热阻', () => {
  it('只补空缺，不覆盖已经填好的产品热阻', async () => {
    function Harness() {
      const [state, setState] = useState<PageRecognitionSystem[]>([
        {
          constructionCode: '外墙A1-1',
          layers: [
            { order: 1, name: '混合砂浆', thicknessMm: 20 },
            { order: 5, name: 'I型VICP复合保温板' },
          ],
          options: [
            {
              thicknessMm: 15,
              kValue: 0.369,
              layerValues: [{ layerIndex: 1, rValue: 2.4 }],
            },
            {
              thicknessMm: 25,
              kValue: 0.232,
              productThermalResistance: 9.9,
              layerValues: [{ layerIndex: 1, rValue: 4.0 }],
            },
          ],
        },
      ])
      return (
        <>
          <RecognitionStructureEditor systems={state} onChange={setState} />
          <pre data-testid='dump'>
            {JSON.stringify(
              state[0]?.options?.map((o) => o.productThermalResistance)
            )}
          </pre>
        </>
      )
    }
    const { getByText, getByTestId } = await render(<Harness />)
    await userEvent.click(getByText(/这层的厚度档位/))
    await userEvent.click(getByText('用该层热阻填产品热阻'))
    // 第一档用层热阻 2.4 补上；第二档原本有 9.9，保持不变
    expect(getByTestId('dump').element().textContent).toBe('[2.4,9.9]')
  })
})
