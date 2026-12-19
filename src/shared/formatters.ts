/**
 * 共用格式化工具（純函式，可在主程序與渲染層共用）
 */

export function formatDurationSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function formatCountdownMs(remainingMs: number): string {
  const safeMs = Math.max(0, Number.isFinite(remainingMs) ? remainingMs : 0)
  const totalSeconds = Math.ceil(safeMs / 1000)
  return formatDurationSeconds(totalSeconds)
}

export function formatFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return ''
  }
  if (bytes < 1024) {
    return `${bytes} B`
  }
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unitIndex]}`
}

export function isValidHttpUrl(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed || /\s/.test(trimmed)) {
    return false
  }
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export interface ParsedChecklistLine {
  lineIndex: number
  isChecklist: boolean
  checked: boolean
  indent: string
  text: string
  raw: string
}

const CHECKLIST_REGEX = /^(\s*-\s+\[)( |x|X)(\]\s*)(.*)$/

export function parseChecklistLines(content: string): ParsedChecklistLine[] {
  return content.split('\n').map((raw, lineIndex) => {
    const match = CHECKLIST_REGEX.exec(raw)
    if (!match) {
      return {
        lineIndex,
        isChecklist: false,
        checked: false,
        indent: '',
        text: raw,
        raw
      }
    }
    return {
      lineIndex,
      isChecklist: true,
      checked: match[2].toLowerCase() === 'x',
      indent: match[1],
      text: match[4],
      raw
    }
  })
}

export function toggleChecklistLine(content: string, lineIndex: number): string {
  const lines = content.split('\n')
  if (lineIndex < 0 || lineIndex >= lines.length) {
    return content
  }
  const match = CHECKLIST_REGEX.exec(lines[lineIndex])
  if (!match) {
    return content
  }
  const nextState = match[2].toLowerCase() === 'x' ? ' ' : 'x'
  lines[lineIndex] = `${match[1]}${nextState}${match[3]}${match[4]}`
  return lines.join('\n')
}
