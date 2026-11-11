import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import { FileUpload } from './file-upload'
import type { CustomUploader } from './types'

vi.mock('@/api/modules/files', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/modules/files')>()
  return {
    ...actual,
    completeFileUpload: vi.fn(),
    createUploadIntent: vi.fn(),
    deleteFile: vi.fn(),
    fetchFileDownloadUrl: vi.fn(),
    fetchFilePreview: vi.fn(),
    fetchFileStatus: vi.fn(),
    putObjectWithProgress: vi.fn(),
  }
})

function pdf(name = '报告.pdf'): File {
  return new File([new Uint8Array(2048)], name, { type: 'application/pdf' })
}

describe('FileUpload', () => {
  it('选择文件后走自定义上传器并展示已完成', async () => {
    const customUploader: CustomUploader = vi.fn(async ({ onProgress }) => {
      onProgress(40)
      onProgress(100)
      return { fileId: 'f-1' }
    })

    const { getByLabelText, getByText } = await render(
      <FileUpload accept={['.pdf']} customUploader={customUploader} />
    )

    await userEvent.upload(getByLabelText('选择文件'), pdf())
    await expect.element(getByText('已完成')).toBeInTheDocument()
    await expect.element(getByText('报告.pdf')).toBeInTheDocument()
    expect(customUploader).toHaveBeenCalledTimes(1)
  })

  it('上传中展示可访问的进度条', async () => {
    let finish: (() => void) | undefined
    const customUploader: CustomUploader = ({ onProgress }) =>
      new Promise((resolve) => {
        onProgress(50)
        finish = () => resolve({ fileId: 'f-2' })
      })

    const { getByLabelText, getByRole } = await render(
      <FileUpload accept={['.pdf']} customUploader={customUploader} />
    )

    await userEvent.upload(getByLabelText('选择文件'), pdf('进度.pdf'))
    const bar = getByRole('progressbar')
    await expect.element(bar).toHaveAttribute('aria-valuenow', '50')

    finish?.()
    await expect.element(getByRole('progressbar')).not.toBeInTheDocument()
  })

  it('拒绝不在白名单内的类型，并在错误区提示', async () => {
    const { getByLabelText, getByRole } = await render(<FileUpload />)

    await userEvent.upload(
      getByLabelText('选择文件'),
      new File(['x'], '表格.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    )

    await expect.element(getByRole('alert')).toBeInTheDocument()
    expect(getByRole('alert').element().textContent).toContain(
      '暂不支持该文件类型'
    )
  })

  it('超过大小上限时提示具体限制', async () => {
    const { getByLabelText, getByRole } = await render(
      <FileUpload accept={['.pdf']} maxSize={1024} />
    )

    await userEvent.upload(getByLabelText('选择文件'), pdf('大文件.pdf'))

    await expect.element(getByRole('alert')).toBeInTheDocument()
    expect(getByRole('alert').element().textContent).toContain(
      '文件不能超过 1 KB'
    )
  })

  it('拖拽文件到区域会入队并触发 onChange', async () => {
    const onChange = vi.fn()
    const customUploader: CustomUploader = async ({ onProgress }) => {
      onProgress(100)
      return { fileId: 'f-3' }
    }

    const { getByRole, getByText } = await render(
      <FileUpload
        accept={['.pdf']}
        customUploader={customUploader}
        onChange={onChange}
      />
    )

    const zone = getByRole('button', { name: /点击或拖拽文件/ }).element()
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(pdf('拖拽.pdf'))

    for (const type of ['dragenter', 'dragover', 'drop']) {
      zone.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer })
      )
    }

    await expect.element(getByText('拖拽.pdf')).toBeInTheDocument()
    expect(onChange).toHaveBeenCalled()
  })

  it('button 形态只渲染按钮，不渲染拖拽区', async () => {
    const { container } = await render(<FileUpload variant='button' />)

    expect(
      container.querySelector('[data-slot="file-upload-trigger"]')
    ).not.toBeNull()
    expect(
      container.querySelector('[data-slot="upload-dropzone"]')
    ).toBeNull()
  })
})
