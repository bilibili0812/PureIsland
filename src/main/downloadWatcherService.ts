import { existsSync, promises as fs, watch, type FSWatcher } from 'fs'
import { basename, join } from 'path'
import { DownloadSpeedTracker, type DownloadDirEntry } from '@shared/downloadTracker'
import {
  DEFAULT_DOWNLOAD_STATE,
  type DownloadCompletedEvent,
  type DownloadSimulateInput,
  type DownloadState
} from '@shared/types'

const ACTIVE_POLL_INTERVAL_MS = 700
const WATCH_DEBOUNCE_MS = 220

export interface DownloadWatcherServiceOptions {
  downloadsDir: string
  userDataDir: string
  enabled: boolean
  onStateChange: (state: DownloadState) => void
  onCompleted: (event: DownloadCompletedEvent) => void
}

/**
 * Windows 下載資料夾輕量監看服務：
 * - 待機時僅透過 `fs.watch` 監聽目錄異動（零輪詢、0% CPU）。
 * - 一旦偵測到瀏覽器暫存檔（`.crdownload` / `.part` / `.opdownload`），才啟動 `700ms` 檔案容量採樣以計算即時速度與進度；
 *   下載完成或取消後立即停止輪詢。
 */
export class DownloadWatcherService {
  private readonly downloadsDir: string
  private readonly mockDownloadsDir: string
  private readonly onStateChange: (state: DownloadState) => void
  private readonly onCompleted: (event: DownloadCompletedEvent) => void

  private readonly tracker = new DownloadSpeedTracker()
  private state: DownloadState = { ...DEFAULT_DOWNLOAD_STATE }
  private enabled: boolean
  private watcher: FSWatcher | null = null
  private pollTimer: NodeJS.Timeout | null = null
  private debounceTimer: NodeJS.Timeout | null = null
  private scanning = false
  private destroyed = false
  private simSeq = 0

  constructor(options: DownloadWatcherServiceOptions) {
    this.downloadsDir = options.downloadsDir
    this.mockDownloadsDir = join(options.userDataDir, 'mock-downloads')
    this.enabled = options.enabled
    this.onStateChange = options.onStateChange
    this.onCompleted = options.onCompleted
  }

  public start(): void {
    this.destroyed = false
    if (!this.enabled) {
      this.emitState({
        watching: false,
        activeDownloads: [],
        updatedAt: Date.now()
      })
      return
    }
    this.attachWatcher()
  }

  public getState(): DownloadState {
    return {
      ...this.state,
      activeDownloads: this.state.activeDownloads.map((item) => ({ ...item }))
    }
  }

  public setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return
    this.enabled = enabled
    if (enabled) {
      this.attachWatcher()
    } else {
      this.detachWatcher()
      this.tracker.clear()
      this.emitState({
        watching: false,
        activeDownloads: [],
        updatedAt: Date.now()
      })
    }
  }

  /**
   * 模擬下載進行中／下載完成事件（供 `--mock-media` 與自動化 E2E 驗證使用）
   */
  public async simulate(input: DownloadSimulateInput): Promise<DownloadState> {
    const now = Date.now()
    this.simSeq += 1

    if (input.kind === 'clear') {
      this.emitState({
        watching: this.enabled,
        activeDownloads: [],
        updatedAt: now
      })
      return this.getState()
    }

    if (input.kind === 'progress') {
      this.emitState({
        watching: this.enabled,
        activeDownloads: [
          {
            id: `mock-dl-${now}-${this.simSeq}`,
            fileName: input.fileName,
            tempPath: join(this.mockDownloadsDir, `${input.fileName}.crdownload`),
            downloadedBytes: input.downloadedBytes,
            speedBytesPerSec: input.speedBytesPerSec,
            startedAt: now - 4000,
            updatedAt: now
          }
        ],
        updatedAt: now
      })
      return this.getState()
    }

    // kind === 'completed'：若未提供實體路徑則建立一筆真實暫存測試檔，確保「收進暫存架」可走真實路徑
    let resolvedPath = input.filePath?.trim() || ''
    if (!resolvedPath || !existsSync(resolvedPath)) {
      await fs.mkdir(this.mockDownloadsDir, { recursive: true })
      const safeName = basename(input.fileName).replace(/[<>:"/\\|?*]/g, '_') || '模擬下載檔案.txt'
      resolvedPath = join(this.mockDownloadsDir, safeName)
      await fs.writeFile(resolvedPath, `PureIsland 模擬下載完成檔案：${safeName}\n`, 'utf-8')
    }

    this.emitState({
      watching: this.enabled,
      activeDownloads: [],
      updatedAt: now
    })

    this.onCompleted({
      id: `mock-dl-done-${now}-${this.simSeq}`,
      fileName: input.fileName,
      filePath: resolvedPath,
      sizeBytes: input.sizeBytes,
      completedAt: now
    })

    return this.getState()
  }

  public destroy(): void {
    this.destroyed = true
    this.detachWatcher()
    this.tracker.clear()
  }

  private attachWatcher(): void {
    this.detachWatcher()
    if (!this.downloadsDir || !existsSync(this.downloadsDir)) {
      this.emitState({
        watching: false,
        activeDownloads: [],
        updatedAt: Date.now()
      })
      return
    }

    void this.seedAndInitialScan()

    try {
      this.watcher = watch(this.downloadsDir, { persistent: false }, () => {
        if (this.destroyed || !this.enabled) return
        this.scheduleScan()
      })
      this.watcher.on('error', () => {
        this.detachWatcher()
      })
      this.emitState({
        ...this.state,
        watching: true,
        updatedAt: Date.now()
      })
    } catch {
      this.emitState({
        watching: false,
        activeDownloads: [],
        updatedAt: Date.now()
      })
    }
  }

  private detachWatcher(): void {
    if (this.watcher) {
      try {
        this.watcher.close()
      } catch {
        // 忽略關閉監視器錯誤
      }
      this.watcher = null
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.stopActivePolling()
  }

  private async seedAndInitialScan(): Promise<void> {
    const entries = await this.readDirectoryEntries()
    if (this.destroyed || !this.enabled) return
    this.tracker.seedBaseline(entries)
    await this.runScanWithEntries(entries)
  }

  private scheduleScan(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.scanOnce()
    }, WATCH_DEBOUNCE_MS)
  }

  private async scanOnce(): Promise<void> {
    if (this.destroyed || !this.enabled || this.scanning) return
    this.scanning = true
    try {
      const entries = await this.readDirectoryEntries()
      if (this.destroyed || !this.enabled) return
      await this.runScanWithEntries(entries)
    } finally {
      this.scanning = false
    }
  }

  private async runScanWithEntries(entries: DownloadDirEntry[]): Promise<void> {
    const now = Date.now()
    const update = this.tracker.updateSnapshot(entries, now)

    const prevSig = JSON.stringify(
      this.state.activeDownloads.map((d) => [d.fileName, d.downloadedBytes, d.speedBytesPerSec])
    )
    const nextSig = JSON.stringify(
      update.active.map((d) => [d.fileName, d.downloadedBytes, d.speedBytesPerSec])
    )

    if (prevSig !== nextSig || !this.state.watching) {
      this.emitState({
        watching: true,
        activeDownloads: update.active,
        updatedAt: now
      })
    }

    if (update.hasActiveTempFiles) {
      this.startActivePolling()
    } else {
      this.stopActivePolling()
    }

    for (const completed of update.completed) {
      this.onCompleted(completed)
    }
  }

  private startActivePolling(): void {
    if (this.pollTimer) return
    this.pollTimer = setInterval(() => {
      if (this.destroyed || !this.enabled) {
        this.stopActivePolling()
        return
      }
      void this.scanOnce()
    }, ACTIVE_POLL_INTERVAL_MS)
  }

  private stopActivePolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  }

  private async readDirectoryEntries(): Promise<DownloadDirEntry[]> {
    try {
      const names = await fs.readdir(this.downloadsDir)
      const results: DownloadDirEntry[] = []
      // 限制最大單次 stat 數量，避免超大下載資料夾拖慢效能
      const slice = names.length > 400 ? names.slice(names.length - 400) : names
      await Promise.all(
        slice.map(async (fileName) => {
          const filePath = join(this.downloadsDir, fileName)
          try {
            const stat = await fs.stat(filePath)
            if (!stat.isFile()) return
            results.push({
              fileName,
              filePath,
              sizeBytes: stat.size,
              mtimeMs: stat.mtimeMs
            })
          } catch {
            // 檔案可能在瀏覽器重命名瞬間不存在，安全略過
          }
        })
      )
      return results
    } catch {
      return []
    }
  }

  private emitState(next: DownloadState): void {
    this.state = next
    this.onStateChange(this.getState())
  }
}
