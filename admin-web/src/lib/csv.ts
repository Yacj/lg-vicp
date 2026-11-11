/** CSV 下载：统一加 UTF-8 BOM，避免 Excel 打开中文乱码 */

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

export function downloadCsv(content: string, filename: string): void {
  const withBom = content.startsWith('\uFEFF') ? content : `\uFEFF${content}`
  downloadBlob(
    new Blob([withBom], { type: 'text/csv;charset=utf-8' }),
    filename
  )
}
