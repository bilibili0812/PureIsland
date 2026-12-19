/**
 * 滑鼠滾輪音量調整防抖／合併控制器（純邏輯，與瀏覽器解耦，可供單元測試驗證）：
 * - 每次向下捲動 -2%、向上捲動 +2%
 * - 支援一般段位滑鼠滾輪與高精度觸控板累積微動，於 debounceMs 內合併送出避免 IPC 洪峰
 * - 單次合併上限夾緊在 [-20, +20]，避免快速甩輪瞬間爆音
 */

export interface VolumeWheelOptions {
  stepPercent?: number
  flushIntervalMs?: number
  minDeltaThreshold?: number
  maxBatchDelta?: number
  onFlush: (deltaPercent: number) => void
  scheduleFn?: (cb: () => void, ms: number) => unknown
  cancelFn?: (handle: unknown) => void
}

export class VolumeWheelController {
  private readonly stepPercent: number
  private readonly flushIntervalMs: number
  private readonly minDeltaThreshold: number
  private readonly maxBatchDelta: number
  private readonly onFlush: (deltaPercent: number) => void
  private readonly scheduleFn: (cb: () => void, ms: number) => unknown
  private readonly cancelFn: (handle: unknown) => void

  private accumulatedWheelY = 0
  private pendingPercentDelta = 0
  private timerHandle: unknown = null

  constructor(options: VolumeWheelOptions) {
    this.stepPercent = options.stepPercent ?? 2
    this.flushIntervalMs = options.flushIntervalMs ?? 36
    this.minDeltaThreshold = options.minDeltaThreshold ?? 24
    this.maxBatchDelta = options.maxBatchDelta ?? 12
    this.onFlush = options.onFlush
    this.scheduleFn = options.scheduleFn ?? ((cb, ms) => setTimeout(cb, ms))
    this.cancelFn =
      options.cancelFn ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  }

  /**
   * 餵入原生 WheelEvent.deltaY（向上捲動為負值 -> 調高音量，向下捲動為正值 -> 調低音量）
   */
  public handleWheelDeltaY(deltaY: number): number {
    if (!Number.isFinite(deltaY) || deltaY === 0) {
      return 0
    }

    // 反向捲動時先清零殘留小數累積，讓方向切換反應乾脆
    if (
      (this.accumulatedWheelY > 0 && deltaY < 0) ||
      (this.accumulatedWheelY < 0 && deltaY > 0)
    ) {
      this.accumulatedWheelY = 0
    }

    this.accumulatedWheelY += deltaY
    const absAcc = Math.abs(this.accumulatedWheelY)
    if (absAcc < this.minDeltaThreshold) {
      return 0
    }

    // 標準滑鼠一格約 100~120px，單格對應 1 次 step（±2%）
    const notches = Math.max(1, Math.min(3, Math.round(absAcc / 100)))
    const direction = this.accumulatedWheelY < 0 ? 1 : -1
    const deltaPercent = direction * notches * this.stepPercent
    this.accumulatedWheelY = 0

    this.pendingPercentDelta = Math.max(
      -this.maxBatchDelta,
      Math.min(this.maxBatchDelta, this.pendingPercentDelta + deltaPercent)
    )

    if (this.timerHandle === null) {
      this.timerHandle = this.scheduleFn(() => {
        this.timerHandle = null
        this.flushNow()
      }, this.flushIntervalMs)
    }

    return deltaPercent
  }

  public flushNow(): void {
    if (this.timerHandle !== null) {
      this.cancelFn(this.timerHandle)
      this.timerHandle = null
    }
    const delta = this.pendingPercentDelta
    this.pendingPercentDelta = 0
    if (delta !== 0) {
      this.onFlush(delta)
    }
  }

  public dispose(): void {
    if (this.timerHandle !== null) {
      this.cancelFn(this.timerHandle)
      this.timerHandle = null
    }
    this.accumulatedWheelY = 0
    this.pendingPercentDelta = 0
  }
}
