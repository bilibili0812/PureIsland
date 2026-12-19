import type { IslandMode, PowerHudKind } from './types'

// ========================
// 收合態 HUD 統一優先權排程器
// ========================

/**
 * 收合態 HUD 顯示優先順序（由高至低）：
 * 1. `drag-target`（拖放接住中）
 * 2. 即時操控回饋：`volume-hud` / `mic-hud`（1.2 秒）
 * 3. 系統即時事件彈出：`bluetooth-hud` / `power-hud`（3–4 秒）
 * 4. 檔案操作通知：`download-complete-hud` / `clipboard-toast`（3–4 秒）
 * 5. `default`（常駐收合資訊層：動態歌詞／媒體、下載中進度、倒數計時、麥克風靜音紅點）
 */
export type CollapsedHudKind =
  | 'drag-target'
  | 'volume-hud'
  | 'mic-hud'
  | 'bluetooth-hud'
  | 'power-hud'
  | 'download-complete-hud'
  | 'clipboard-toast'
  | 'default'

export type CollapsedOverlayVariant = Exclude<CollapsedHudKind, 'drag-target'>

export interface CollapsedHudPriorityInput {
  mode: IslandMode
  volumeHudActive: boolean
  volumeHudAt?: number
  micHudActive: boolean
  micHudAt?: number
  bluetoothHudActive: boolean
  bluetoothHudAt?: number
  powerHudActive: boolean
  powerHudAt?: number
  downloadCompleteActive: boolean
  downloadCompleteAt?: number
  clipboardToastActive: boolean
  clipboardToastAt?: number
}

export function resolveCollapsedHudPriority(input: CollapsedHudPriorityInput): CollapsedHudKind {
  // 1. 最高優先：拖放接住中
  if (input.mode === 'drag-target') {
    return 'drag-target'
  }

  // 非收合態不顯示收合層 HUD
  if (input.mode !== 'collapsed') {
    return 'default'
  }

  // 2. 即時操控回饋：音量調整 HUD / 麥克風靜音切換 HUD（同時存在時取較新者）
  if (input.micHudActive && input.volumeHudActive) {
    return (input.micHudAt ?? 0) >= (input.volumeHudAt ?? 0) ? 'mic-hud' : 'volume-hud'
  }
  if (input.micHudActive) return 'mic-hud'
  if (input.volumeHudActive) return 'volume-hud'

  // 3. 系統即時事件彈出：藍牙連線電量 HUD / 電源與低電量 HUD（同時存在時取較新者）
  if (input.bluetoothHudActive && input.powerHudActive) {
    return (input.bluetoothHudAt ?? 0) >= (input.powerHudAt ?? 0) ? 'bluetooth-hud' : 'power-hud'
  }
  if (input.bluetoothHudActive) return 'bluetooth-hud'
  if (input.powerHudActive) return 'power-hud'

  // 4. 檔案操作通知：下載完成 HUD / 剪貼簿偵測提醒（同時存在時取較新者）
  if (input.downloadCompleteActive && input.clipboardToastActive) {
    return (input.downloadCompleteAt ?? 0) >= (input.clipboardToastAt ?? 0)
      ? 'download-complete-hud'
      : 'clipboard-toast'
  }
  if (input.downloadCompleteActive) return 'download-complete-hud'
  if (input.clipboardToastActive) return 'clipboard-toast'

  // 5. 常駐收合資訊層
  return 'default'
}

// ========================
// 筆電電源與低電量單次去重追蹤器
// ========================

export const LOW_BATTERY_THRESHOLD_PERCENT = 15
export const LOW_BATTERY_RESET_PERCENT = 20

export interface PowerStatusSample {
  hasBattery: boolean
  onAc: boolean
  batteryPercent: number
}

/**
 * 筆電電源與低電量狀態評估器：
 * - 桌機無電池（`hasBattery === false`）時一律靜默略過。
 * - 插上電源回傳 `'plugged-in'`；拔除電源回傳 `'on-battery'`（若當下已低於 15% 則升級為 `'low-battery'`）。
 * - 電量首次跌破 15% 且未充電時回傳 `'low-battery'`，每次放電週期僅提醒一次，避免重複洗版；
 *   直到接上電源或電量回升至 >= 20% 才重設提醒狀態。
 */
export class LowBatteryAlertTracker {
  private lastOnAc: boolean | null = null
  private lowBatteryAlertedInCycle = false

  public evaluate(sample: PowerStatusSample): PowerHudKind | null {
    if (!sample.hasBattery) {
      return null
    }

    const percent = Math.max(0, Math.min(100, Math.round(sample.batteryPercent)))
    const prevOnAc = this.lastOnAc
    this.lastOnAc = sample.onAc

    if (sample.onAc) {
      this.lowBatteryAlertedInCycle = false
      if (prevOnAc === false) {
        return 'plugged-in'
      }
      return null
    }

    // 電池供電狀態
    if (percent >= LOW_BATTERY_RESET_PERCENT) {
      this.lowBatteryAlertedInCycle = false
    }

    // 首次跌破低電量門檻（每輪放電僅提醒一次）
    if (percent < LOW_BATTERY_THRESHOLD_PERCENT && !this.lowBatteryAlertedInCycle) {
      this.lowBatteryAlertedInCycle = true
      return 'low-battery'
    }

    // 由插電切換至電池供電
    if (prevOnAc === true) {
      return 'on-battery'
    }

    return null
  }

  public isLowBatteryAlerted(): boolean {
    return this.lowBatteryAlertedInCycle
  }

  public reset(): void {
    this.lastOnAc = null
    this.lowBatteryAlertedInCycle = false
  }
}

// ========================
// 頂端一甩拖放感應防誤觸護欄狀態機
// ========================

export const DRAG_APPROACH_MIN_START_OFFSET_PX = 48
export const DRAG_APPROACH_LEAVE_BUFFER_X_PX = 40
export const DRAG_APPROACH_LEAVE_BUFFER_Y_PX = 36
export const DRAG_APPROACH_CANCEL_RECOVERY_MS = 300

export interface DragApproachZone {
  left: number
  top: number
  right: number
  bottom: number
  monitorTop: number
  dpiScale: number
}

export interface DragApproachSample {
  leftButtonDown: boolean
  cursorX: number
  cursorY: number
  enabled: boolean
  isCollapsed: boolean
  isHidden: boolean
  zone: DragApproachZone
}

/**
 * 頂端一甩拖放防誤觸護欄（與 `native-bridge/bridge.py` 完全一致的規則）：
 * - 記錄左鍵最初按下位置：僅在起始點位於螢幕頂部下方 `> 48 * dpiScale` 處，且持續按住左鍵移入熱區時才觸發 `'enter'`。
 * - 直接點擊瀏覽器標籤列或拖曳最大化視窗標題列（起始點位於頂端 48px 內）時一律忽略。
 * - 離開附帶緩衝區的範圍或放開滑鼠左鍵時立即發送 `'leave'`，確保絕不卡死或阻擋點擊穿透。
 */
export class DragApproachGuard {
  private wasButtonDown = false
  private armed = false
  private active = false

  public isActive(): boolean {
    return this.active
  }

  public isArmed(): boolean {
    return this.armed
  }

  public reset(): 'leave' | null {
    const wasActive = this.active
    this.wasButtonDown = false
    this.armed = false
    this.active = false
    return wasActive ? 'leave' : null
  }

  public evaluate(sample: DragApproachSample): 'enter' | 'leave' | null {
    const { leftButtonDown, cursorX, cursorY, enabled, isCollapsed, isHidden, zone } = sample
    const scale = Math.max(1, Number.isFinite(zone.dpiScale) ? zone.dpiScale : 1)

    if (!enabled || isHidden || (!isCollapsed && !this.active)) {
      this.wasButtonDown = leftButtonDown
      this.armed = false
      if (this.active) {
        this.active = false
        return 'leave'
      }
      return null
    }

    // 偵測滑鼠左鍵邊緣狀態變化
    if (leftButtonDown && !this.wasButtonDown) {
      const startOffsetFromMonitorTop = cursorY - zone.monitorTop
      this.armed = startOffsetFromMonitorTop > Math.round(DRAG_APPROACH_MIN_START_OFFSET_PX * scale)
    } else if (!leftButtonDown && this.wasButtonDown) {
      this.armed = false
      this.wasButtonDown = false
      if (this.active) {
        this.active = false
        return 'leave'
      }
      return null
    }

    this.wasButtonDown = leftButtonDown

    if (!leftButtonDown) {
      return null
    }

    const insideEnterZone =
      cursorX >= zone.left &&
      cursorX <= zone.right &&
      cursorY >= zone.top &&
      cursorY <= zone.bottom

    if (!this.active) {
      if (this.armed && insideEnterZone) {
        this.active = true
        return 'enter'
      }
      return null
    }

    // 已進入 drag-target 狀態：採用較大緩衝區避免邊緣抖動
    const bufX = Math.round(DRAG_APPROACH_LEAVE_BUFFER_X_PX * scale)
    const bufY = Math.round(DRAG_APPROACH_LEAVE_BUFFER_Y_PX * scale)
    const insideBufferedZone =
      cursorX >= zone.left - bufX &&
      cursorX <= zone.right + bufX &&
      cursorY >= zone.monitorTop - 4 &&
      cursorY <= zone.bottom + bufY

    if (!insideBufferedZone) {
      this.active = false
      return 'leave'
    }

    return null
  }
}
