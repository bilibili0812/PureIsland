import type { DownloadCompletedEvent, DownloadProgressItem } from './types'

export const TEMP_DOWNLOAD_EXTENSIONS = ['.crdownload', '.part', '.opdownload', '.download'] as const

export interface DownloadDirEntry {
  fileName: string
  filePath: string
  sizeBytes: number
  mtimeMs: number
}

interface ActiveTempRecord {
  id: string
  tempName: string
  tempPath: string
  displayName: string
  sizeBytes: number
  speedBytesPerSec: number
  startedAt: number
  lastSampleAt: number
}

export interface DownloadTrackerUpdate {
  active: DownloadProgressItem[]
  completed: DownloadCompletedEvent[]
  hasActiveTempFiles: boolean
}

/**
 * 判斷檔名是否為常見瀏覽器（Chrome / Edge / Firefox / Brave / Opera）下載中暫存檔。
 */
export function isTempDownloadFileName(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase()
  if (!lower) return false
  return TEMP_DOWNLOAD_EXTENSIONS.some((ext) => lower.endsWith(ext) && lower.length > ext.length)
}

/**
 * 由暫存檔名推斷正式檔名（例如 `report.pdf.crdownload` → `report.pdf`）。
 */
export function inferFinalFileName(tempFileName: string): string {
  const trimmed = tempFileName.trim()
  const lower = trimmed.toLowerCase()
  for (const ext of TEMP_DOWNLOAD_EXTENSIONS) {
    if (lower.endsWith(ext)) {
      return trimmed.slice(0, trimmed.length - ext.length)
    }
  }
  return trimmed
}

/**
 * 檢查是否為瀏覽器未命名的暫存檔（如 Chrome 的 `Unconfirmed 48192.crdownload`）。
 */
export function isUnconfirmedBrowserTempName(tempFileName: string): boolean {
  return /^unconfirmed\s+\d+\./i.test(tempFileName.trim())
}

const MAX_COMPLETED_DEDUP_SIZE = 200
const UNCONFIRMED_RECENT_WINDOW_MS = 12_000

/**
 * 純函式風格之瀏覽器下載追蹤器：
 * - 追蹤 `.crdownload` / `.part` / `.opdownload` 暫存檔容量變化並計算平滑下載速率（bytes/sec）。
 * - 當暫存檔消失且目錄出現對應正式檔案時觸發完成事件，並內建去重機制避免重複通知。
 */
export class DownloadSpeedTracker {
  private readonly activeMap = new Map<string, ActiveTempRecord>()
  private readonly completedSignatures = new Set<string>()
  private readonly knownNonTempPaths = new Set<string>()
  private initializedBaseline = false
  private seq = 0

  public seedBaseline(entries: readonly DownloadDirEntry[]): void {
    this.knownNonTempPaths.clear()
    for (const entry of entries) {
      if (!isTempDownloadFileName(entry.fileName)) {
        this.knownNonTempPaths.add(entry.filePath.toLowerCase())
      }
    }
    this.initializedBaseline = true
  }

  public updateSnapshot(entries: readonly DownloadDirEntry[], nowMs: number = Date.now()): DownloadTrackerUpdate {
    if (!this.initializedBaseline) {
      this.seedBaseline(entries)
    }

    const tempEntries: DownloadDirEntry[] = []
    const regularEntries: DownloadDirEntry[] = []
    const regularByName = new Map<string, DownloadDirEntry>()

    for (const entry of entries) {
      if (isTempDownloadFileName(entry.fileName)) {
        tempEntries.push(entry)
      } else {
        regularEntries.push(entry)
        regularByName.set(entry.fileName.toLowerCase(), entry)
      }
    }

    const seenTempKeys = new Set<string>()

    // 1. 更新或新增正在下載中的暫存檔
    for (const entry of tempEntries) {
      const key = entry.filePath.toLowerCase()
      seenTempKeys.add(key)
      const existing = this.activeMap.get(key)
      const safeSize = Math.max(0, Math.round(entry.sizeBytes))

      if (!existing) {
        this.seq += 1
        const inferred = inferFinalFileName(entry.fileName)
        const displayName = isUnconfirmedBrowserTempName(entry.fileName) ? '下載中檔案' : inferred
        this.activeMap.set(key, {
          id: `dl-${nowMs}-${this.seq}`,
          tempName: entry.fileName,
          tempPath: entry.filePath,
          displayName,
          sizeBytes: safeSize,
          speedBytesPerSec: 0,
          startedAt: nowMs,
          lastSampleAt: nowMs
        })
      } else {
        const dtSec = Math.max(0.05, (nowMs - existing.lastSampleAt) / 1000)
        const deltaBytes = Math.max(0, safeSize - existing.sizeBytes)
        const instantSpeed = deltaBytes / dtSec
        const smoothedSpeed =
          existing.speedBytesPerSec > 0
            ? Math.round(instantSpeed * 0.65 + existing.speedBytesPerSec * 0.35)
            : Math.round(instantSpeed)

        existing.sizeBytes = safeSize
        existing.speedBytesPerSec = smoothedSpeed
        existing.lastSampleAt = nowMs
      }
    }

    // 2. 偵測已消失的暫存檔，配對完成後的正式檔案並去重
    const completed: DownloadCompletedEvent[] = []
    const claimedRegularKeys = new Set<string>()

    for (const [key, rec] of Array.from(this.activeMap.entries())) {
      if (seenTempKeys.has(key)) continue
      this.activeMap.delete(key)

      let matched: DownloadDirEntry | undefined
      if (!isUnconfirmedBrowserTempName(rec.tempName)) {
        const expectedLower = inferFinalFileName(rec.tempName).toLowerCase()
        const candidate = regularByName.get(expectedLower)
        if (candidate && !claimedRegularKeys.has(candidate.filePath.toLowerCase())) {
          matched = candidate
        }
      }

      // 若是 `Unconfirmed *.crdownload`，比對剛新出現於下載資料夾的正式檔案
      if (!matched) {
        const newlyCreated = regularEntries
          .filter((entry) => {
            const lowerPath = entry.filePath.toLowerCase()
            if (claimedRegularKeys.has(lowerPath)) return false
            if (this.knownNonTempPaths.has(lowerPath)) return false
            return nowMs - entry.mtimeMs <= UNCONFIRMED_RECENT_WINDOW_MS || entry.mtimeMs >= rec.startedAt - 2000
          })
          .sort((a, b) => b.mtimeMs - a.mtimeMs)
        matched = newlyCreated[0]
      }

      if (matched) {
        const matchedKey = matched.filePath.toLowerCase()
        claimedRegularKeys.add(matchedKey)
        const sig = `${matchedKey}|${Math.round(matched.sizeBytes)}|${Math.round(matched.mtimeMs)}`
        if (!this.completedSignatures.has(sig)) {
          this.rememberCompletedSignature(sig)
          this.seq += 1
          completed.push({
            id: `dl-done-${nowMs}-${this.seq}`,
            fileName: matched.fileName,
            filePath: matched.filePath,
            sizeBytes: Math.max(0, Math.round(matched.sizeBytes)),
            completedAt: nowMs
          })
        }
      }
    }

    // 同步目前已知的正式檔案清單
    this.knownNonTempPaths.clear()
    for (const entry of regularEntries) {
      this.knownNonTempPaths.add(entry.filePath.toLowerCase())
    }

    const active: DownloadProgressItem[] = Array.from(this.activeMap.values())
      .sort((a, b) => b.startedAt - a.startedAt)
      .map((rec) => ({
        id: rec.id,
        fileName: rec.displayName,
        tempPath: rec.tempPath,
        downloadedBytes: rec.sizeBytes,
        speedBytesPerSec: rec.speedBytesPerSec,
        startedAt: rec.startedAt,
        updatedAt: rec.lastSampleAt
      }))

    return {
      active,
      completed,
      hasActiveTempFiles: active.length > 0
    }
  }

  public clear(): void {
    this.activeMap.clear()
    this.completedSignatures.clear()
    this.knownNonTempPaths.clear()
    this.initializedBaseline = false
  }

  private rememberCompletedSignature(sig: string): void {
    this.completedSignatures.add(sig)
    if (this.completedSignatures.size > MAX_COMPLETED_DEDUP_SIZE) {
      const oldest = this.completedSignatures.values().next().value
      if (oldest !== undefined) {
        this.completedSignatures.delete(oldest)
      }
    }
  }
}
