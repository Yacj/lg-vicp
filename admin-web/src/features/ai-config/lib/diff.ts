export type LineDiffKind = 'equal' | 'added' | 'removed'

export interface LineDiff {
  kind: LineDiffKind
  /** 旧版本行号，1 起；added 行为 null。 */
  oldLine: number | null
  /** 新版本行号，1 起；removed 行为 null。 */
  newLine: number | null
  text: string
}

/**
 * 行级 diff（LCS），用于提示词版本正文对比。
 * 纯函数、无依赖；同 VICP 旧管理端的 diffPromptVersions 行为保持一致。
 */
export function diffPromptVersions(oldText: string, newText: string): LineDiff[] {
  const oldLines = oldText.split(/\r?\n/)
  const newLines = newText.split(/\r?\n/)

  const oldCount = oldLines.length
  const newCount = newLines.length
  const lcs: number[][] = Array.from({ length: oldCount + 1 }, () =>
    Array.from({ length: newCount + 1 }, () => 0)
  )

  for (let i = oldCount - 1; i >= 0; i--) {
    for (let j = newCount - 1; j >= 0; j--) {
      lcs[i][j] =
        oldLines[i] === newLines[j]
          ? lcs[i + 1][j + 1] + 1
          : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }

  const result: LineDiff[] = []
  let i = 0
  let j = 0
  while (i < oldCount && j < newCount) {
    if (oldLines[i] === newLines[j]) {
      result.push({ kind: 'equal', newLine: j + 1, oldLine: i + 1, text: oldLines[i] })
      i++
      j++
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      result.push({ kind: 'removed', newLine: null, oldLine: i + 1, text: oldLines[i] })
      i++
    } else {
      result.push({ kind: 'added', newLine: j + 1, oldLine: null, text: newLines[j] })
      j++
    }
  }
  while (i < oldCount) {
    result.push({ kind: 'removed', newLine: null, oldLine: i + 1, text: oldLines[i] })
    i++
  }
  while (j < newCount) {
    result.push({ kind: 'added', newLine: j + 1, oldLine: null, text: newLines[j] })
    j++
  }
  return result
}

/** 提取提示词中的 {{变量}} 占位符，按出现顺序去重。 */
export function extractPromptVariables(text: string): string[] {
  const matches = text.match(/\{\{[^{}]*\}\}/g) ?? []
  const variables = matches.map((item) => item.slice(2, -2).trim()).filter(Boolean)
  return [...new Set(variables)]
}
