import { describe, expect, it } from 'vitest'
import type { UploadedFile } from '../types'
import { validateFiles } from './validate'

const MB = 1024 * 1024
const PDF = 'application/pdf'
const FREE_ACCEPT = [
  '.pdf',
  '.docx',
  '.png',
  '.jpg',
  '.jpeg',
  '.svg',
  '.dwg',
  '.dxf',
]

function fileOf(name: string, size = 1024, type = PDF): File {
  return new File([new Uint8Array(size)], name, { type })
}

function existingOf(name: string, size: number): UploadedFile {
  return {
    file: null,
    id: `${name}:${size}`,
    mime: PDF,
    name,
    phase: 'success',
    progress: 100,
    size,
  }
}

const baseOptions = {
  accept: FREE_ACCEPT,
  maxFiles: 5,
  maxSize: 10 * MB,
}

describe('validateFiles', () => {
  it('接受白名单内的 pdf / docx / 图片', () => {
    const result = validateFiles(
      [
        fileOf('a.pdf'),
        fileOf(
          'b.docx',
          1024,
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        ),
        fileOf('c.png', 1024, 'image/png'),
      ],
      [],
      baseOptions
    )
    expect(result.rejections).toHaveLength(0)
    expect(result.accepted).toHaveLength(3)
  })

  it('拒绝 xlsx / zip / csv', () => {
    const result = validateFiles(
      [
        fileOf(
          'sheet.xlsx',
          1024,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        ),
        fileOf('pack.zip', 1024, 'application/zip'),
        fileOf('rows.csv', 1024, 'text/csv'),
      ],
      [],
      baseOptions
    )
    expect(result.accepted).toHaveLength(0)
    expect(result.rejections.map((item) => item.code)).toEqual([
      'type',
      'type',
      'type',
    ])
    expect(result.rejections[0].reason).toBe('暂不支持该文件类型')
  })

  it('浏览器不给 MIME 时按扩展名兜底（dwg / dxf）', () => {
    const result = validateFiles(
      [fileOf('plan.dwg', 1024, ''), fileOf('plan.dxf', 1024, '')],
      [],
      baseOptions
    )
    expect(result.rejections).toHaveLength(0)
    expect(result.accepted).toHaveLength(2)
  })

  it('大小边界：等于上限通过，多 1 字节拒绝', () => {
    const exact = validateFiles(
      [fileOf('a.pdf', 10 * MB)],
      [],
      baseOptions
    )
    expect(exact.accepted).toHaveLength(1)

    const over = validateFiles(
      [fileOf('b.pdf', 10 * MB + 1)],
      [],
      baseOptions
    )
    expect(over.accepted).toHaveLength(0)
    expect(over.rejections[0].reason).toBe('文件不能超过 10 MB')
  })

  it('数量上限包含已有项', () => {
    const result = validateFiles(
      [fileOf('new.pdf')],
      [existingOf('x1.pdf', 10), existingOf('x2.pdf', 10)],
      { ...baseOptions, maxFiles: 2 }
    )
    expect(result.accepted).toHaveLength(0)
    expect(result.rejections[0].reason).toBe('最多只能上传 2 个文件')
  })

  it('总量上限', () => {
    const result = validateFiles([fileOf('big.pdf', 3 * MB)], [], {
      ...baseOptions,
      maxTotalSize: 4 * MB,
    })
    expect(result.accepted).toHaveLength(1)

    const over = validateFiles(
      [fileOf('big2.pdf', 3 * MB)],
      [existingOf('has.pdf', 2 * MB)],
      { ...baseOptions, maxTotalSize: 4 * MB }
    )
    expect(over.accepted).toHaveLength(0)
    expect(over.rejections[0].reason).toBe('文件总大小不能超过 4 MB')
  })

  it('队列内按名称+大小去重', () => {
    const result = validateFiles(
      [fileOf('same.pdf', 2048)],
      [existingOf('same.pdf', 2048)],
      baseOptions
    )
    expect(result.accepted).toHaveLength(0)
    expect(result.rejections[0].code).toBe('duplicate')

    const sameNameDifferentSize = validateFiles(
      [fileOf('same.pdf', 4096)],
      [existingOf('same.pdf', 2048)],
      baseOptions
    )
    expect(sameNameDifferentSize.accepted).toHaveLength(1)
  })

  it('批次内部也会去重', () => {
    const result = validateFiles(
      [fileOf('dup.pdf', 1024), fileOf('dup.pdf', 1024)],
      [],
      baseOptions
    )
    expect(result.accepted).toHaveLength(1)
    expect(result.rejections[0].code).toBe('duplicate')
  })
})
