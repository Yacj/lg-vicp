import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import type { CatalogProduct } from '@/types/catalog-product'
import { ProductFormDialog } from './product-form-dialog'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})

function Harness({ product = null }: { product?: CatalogProduct | null }) {
  const [open, setOpen] = useState(false)
  return (
    <QueryClientProvider client={queryClient}>
      <button type='button' onClick={() => setOpen(true)}>
        新增产品
      </button>
      <ProductFormDialog product={product} open={open} onOpenChange={setOpen} />
    </QueryClientProvider>
  )
}

function namedInput() {
  return document.querySelector<HTMLInputElement>('input[name="name"]')
}

describe('ProductFormDialog 关闭表现', () => {
  it('关闭过程中表单主体保持挂载，退出动画结束后才卸载', async () => {
    const screen = await render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: '新增产品' }))

    const nameInput = screen.getByRole('textbox', { name: '产品名称' })
    await expect.element(nameInput).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '取消' }))

    // 关键：点击取消的下一帧，内容不能已经消失（否则容器会塌成空壳再淡出）
    expect(namedInput()).not.toBeNull()

    await expect
      .poll(() => document.querySelector('[data-slot="dialog-content"]'), {
        timeout: 2000,
      })
      .toBeNull()
  })

  it('取消后重新打开，表单恢复为空', async () => {
    const screen = await render(<Harness />)

    await userEvent.click(screen.getByRole('button', { name: '新增产品' }))
    await userEvent.fill(
      screen.getByRole('textbox', { name: '产品名称' }),
      '临时草稿'
    )

    await userEvent.click(screen.getByRole('button', { name: '取消' }))
    await expect
      .poll(() => document.querySelector('[data-slot="dialog-content"]'), {
        timeout: 2000,
      })
      .toBeNull()

    await userEvent.click(screen.getByRole('button', { name: '新增产品' }))
    await expect
      .element(screen.getByRole('textbox', { name: '产品名称' }))
      .toHaveValue('')
  })
})
