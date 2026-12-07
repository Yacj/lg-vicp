import type { ApiEnvelope, DownloadUrlResult } from '@/api/types'
import { reportApi } from '@/api/modules/reports'
import { openOriginalFile } from '@/services/files/openOriginalFile'

/**
 * 直接打开报告 PDF，不经过「报告详情页」。
 *
 * 客户在对话里点「查看报告」，要的是看报告本身；详情页在小程序/App 上
 * 也只是一个「打开 PDF」的按钮，多跳一次没有信息增量。
 * 这里把签发地址与打开文件抽出来，详情页与对话卡片共用同一套口径。
 */
export async function openReportPdf(reportId: string, mode: 'preview' | 'download' = 'preview') {
  if (!reportId)
    throw new Error('报告还没有生成完成')
  return openOriginalFile({
    mimeType: 'application/pdf',
    mode,
    // 每次操作都重新签发短时地址，不复用旧 URL
    getUrl: async () => {
      const request = mode === 'preview'
        ? reportApi.getArtifactPreviewUrl(reportId, 'PDF')
        : reportApi.getArtifactDownloadUrl(reportId, 'PDF')
      return (await request.send(true) as ApiEnvelope<DownloadUrlResult>).data
    },
  })
}
