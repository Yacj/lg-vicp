const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/**
 * 字节数转可读文本：1024 → 1 KB，1536 → 1.5 KB，1258291 → 1.2 MB。
 * 小于 1KB 时不带小数，避免出现 0.5 B 这种无意义精度。
 */
export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B'
  }

  let value = bytes
  let unitIndex = 0
  while (value >= 1024 && unitIndex < UNITS.length - 1) {
    value /= 1024
    unitIndex += 1
  }

  const rounded =
    unitIndex === 0 || Number.isInteger(value)
      ? String(Math.round(value))
      : value.toFixed(decimals).replace(/\.0+$/, '')

  return `${rounded} ${UNITS[unitIndex]}`
}
