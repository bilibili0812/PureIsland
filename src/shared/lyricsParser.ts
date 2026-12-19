import type { LyricLine, MediaTrackInfo } from './types'

const TIME_TAG_REGEX = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g
const OFFSET_TAG_REGEX = /^\[offset:\s*([+-]?\d+)\s*\]$/i

/**
 * 將標準 LRC 時間軸文字解析為依時間遞增排序的歌詞陣列。
 * - 支援 `[mm:ss.xx]`、`[mm:ss.xxx]`、`[mm:ss]` 與多時間標籤同行（如 `[00:12.30][01:05.20]歌詞`）。
 * - 支援 `[offset:+/-ms]` 偏移量標記。
 * - 自動過濾異常格式、不合理時間與空白行。
 */
export function parseLrc(rawLrc: string): LyricLine[] {
  if (!rawLrc || typeof rawLrc !== 'string') {
    return []
  }

  let offsetSec = 0
  const parsed: LyricLine[] = []
  const rawLines = rawLrc.split(/\r?\n/)

  for (const rawLine of rawLines) {
    const trimmedLine = rawLine.trim()
    if (!trimmedLine) continue

    const offsetMatch = OFFSET_TAG_REGEX.exec(trimmedLine)
    if (offsetMatch) {
      const parsedMs = Number.parseInt(offsetMatch[1], 10)
      if (Number.isFinite(parsedMs)) {
        // LRC 慣例：正 offset 代表歌詞整體提前（扣除秒數）
        offsetSec = parsedMs / 1000
      }
      continue
    }

    TIME_TAG_REGEX.lastIndex = 0
    const timestamps: number[] = []
    let match: RegExpExecArray | null
    while ((match = TIME_TAG_REGEX.exec(trimmedLine)) !== null) {
      const minutes = Number.parseInt(match[1], 10)
      const seconds = Number.parseInt(match[2], 10)
      const fracStr = match[3]
      if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || seconds >= 60) {
        continue
      }
      let fracSec = 0
      if (fracStr !== undefined) {
        if (fracStr.length === 1) {
          fracSec = Number.parseInt(fracStr, 10) / 10
        } else if (fracStr.length === 2) {
          fracSec = Number.parseInt(fracStr, 10) / 100
        } else {
          fracSec = Number.parseInt(fracStr.slice(0, 3), 10) / 1000
        }
      }
      const totalSec = Math.max(0, Math.round((minutes * 60 + seconds + fracSec - offsetSec) * 1000) / 1000)
      timestamps.push(totalSec)
    }

    if (timestamps.length === 0) continue

    const text = trimmedLine.replace(TIME_TAG_REGEX, '').trim()
    if (!text) continue

    for (const timeSec of timestamps) {
      parsed.push({ timeSec, text })
    }
  }

  parsed.sort((a, b) => a.timeSec - b.timeSec)
  return parsed
}

/**
 * 結合 `Date.now()` 內插推算目前播放秒數：
 * - 播放中時於 SMTC 輪詢間隔內平滑前進，不超過總長度。
 * - 暫停／停止／待機時凍結於目前回報秒數。
 */
export function interpolateTrackPositionSec(
  track: Pick<MediaTrackInfo, 'status' | 'positionSec' | 'durationSec' | 'updatedAt'>,
  nowMs: number = Date.now()
): number {
  const basePos = Math.max(0, Number.isFinite(track.positionSec) ? track.positionSec : 0)
  const duration = Math.max(0, Number.isFinite(track.durationSec) ? track.durationSec : 0)
  if (track.status !== 'playing') {
    return duration > 0 ? Math.min(duration, basePos) : basePos
  }
  const baseUpdated = Number.isFinite(track.updatedAt) && track.updatedAt > 0 ? track.updatedAt : nowMs
  const elapsedSec = Math.max(0, (nowMs - baseUpdated) / 1000)
  const interpolated = basePos + elapsedSec
  return duration > 0 ? Math.min(duration, interpolated) : interpolated
}

/**
 * 以二分搜尋定位目前時間點對應的歌詞索引（O(log n)）。
 * 若尚在第一句歌詞時間點之前，或歌詞為空陣列，回傳 `-1`。
 */
export function findActiveLyricIndex(lines: readonly LyricLine[], positionSec: number): number {
  if (lines.length === 0 || !Number.isFinite(positionSec)) {
    return -1
  }
  if (positionSec < lines[0].timeSec) {
    return -1
  }

  let low = 0
  let high = lines.length - 1
  let best = 0

  while (low <= high) {
    const mid = (low + high) >>> 1
    if (lines[mid].timeSec <= positionSec) {
      best = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return best
}

/**
 * 取得目前時間點應顯示的同步歌詞行。
 */
export function findActiveLyricLine(
  lines: readonly LyricLine[],
  positionSec: number
): LyricLine | null {
  const idx = findActiveLyricIndex(lines, positionSec)
  return idx >= 0 ? lines[idx] : null
}

/**
 * 將純文字無時間軸歌詞切分為乾淨可閱讀的行陣列（移除多餘空白與標籤雜訊）。
 */
export function splitPlainLyrics(rawPlain: string): string[] {
  if (!rawPlain || typeof rawPlain !== 'string') {
    return []
  }
  const lines: string[] = []
  for (const rawLine of rawPlain.split(/\r?\n/)) {
    const cleaned = rawLine.trim()
    if (!cleaned) continue
    lines.push(cleaned)
  }
  return lines
}

/**
 * 產生標準化的曲目快取鍵（用於主程序 LRU 快取與去重查詢）。
 */
export function buildLyricsTrackKey(title: string, artist: string, durationSec: number): string {
  const normTitle = title.trim().toLowerCase()
  const normArtist = artist.trim().toLowerCase()
  const roundedDur = Math.max(0, Math.round(durationSec))
  return `${normTitle}|${normArtist}|${roundedDur}`
}

/**
 * `--mock-media` 模擬曲目「清晨白霧」內建決定性台灣繁體中文時間軸歌詞
 * （初始進度為 64 秒，於 63s–90s 區間密集安排歌詞句以便自動化 E2E 即時驗證切換）
 */
export const MOCK_MORNING_MIST_LRC = `[ti:清晨白霧]
[ar:林深]
[al:靜謐日光]
[00:00.00]清晨的白霧輕輕覆蓋靜謐窗台
[00:08.00]微風吹過遠方尚未甦醒的林海
[00:18.50]露水在葉尖閃耀著透明光彩
[00:32.00]把昨夜的喧囂收進溫柔留白
[00:48.00]一杯手沖熱茶暖了雙手與等待
[01:02.00]清晨的白霧輕輕拂過安靜窗台
[01:05.50]微光正沿著屋簷慢慢灑落下來
[01:09.00]所有思緒在純白時光裡悄悄展開
[01:13.00]聽見遠方微風輕聲唱著慢板節拍
[01:18.00]不需要匆忙奔向人海的舞台
[01:24.00]此刻的寧靜就是最好的安排
[01:36.00]陽光穿透薄霧照亮桌角與書頁
[01:52.00]把今天寫成一首清澈的詩篇
[02:15.00]微風輕輕吹過純白極簡的季節
[02:45.00]在安靜的節奏裡遇見更好的明天
`
