import { describe, expect, it } from 'vitest'
import {
  DragApproachGuard,
  LowBatteryAlertTracker,
  resolveCollapsedHudPriority,
  type DragApproachZone
} from '@shared/hudPriority'

const SAMPLE_ZONE: DragApproachZone = {
  left: 770,
  top: 0,
  right: 1150,
  bottom: 26,
  monitorTop: 0,
  dpiScale: 1
}

describe('收合態統一 HUD 優先權排程器（resolveCollapsedHudPriority）', () => {
  it('依嚴格優先順序決定顯示：drag-target > 操控回饋 > 系統即時事件 > 檔案通知 > 常駐層', () => {
    // 1. drag-target 最高優先
    expect(
      resolveCollapsedHudPriority({
        mode: 'drag-target',
        volumeHudActive: true,
        micHudActive: true,
        bluetoothHudActive: true,
        powerHudActive: true,
        downloadCompleteActive: true,
        clipboardToastActive: true
      })
    ).toBe('drag-target')

    // 2. 音量與麥克風回饋高於藍牙與電源，同層取較新者
    expect(
      resolveCollapsedHudPriority({
        mode: 'collapsed',
        volumeHudActive: true,
        volumeHudAt: 200,
        micHudActive: true,
        micHudAt: 100,
        bluetoothHudActive: true,
        bluetoothHudAt: 500,
        powerHudActive: true,
        powerHudAt: 600,
        downloadCompleteActive: true,
        clipboardToastActive: true
      })
    ).toBe('volume-hud')

    expect(
      resolveCollapsedHudPriority({
        mode: 'collapsed',
        volumeHudActive: true,
        volumeHudAt: 200,
        micHudActive: true,
        micHudAt: 300,
        bluetoothHudActive: true,
        powerHudActive: true,
        downloadCompleteActive: true,
        clipboardToastActive: true
      })
    ).toBe('mic-hud')

    // 3. 系統事件（藍牙／電源）高於下載完成與剪貼簿，同層取較新者
    expect(
      resolveCollapsedHudPriority({
        mode: 'collapsed',
        volumeHudActive: false,
        micHudActive: false,
        bluetoothHudActive: true,
        bluetoothHudAt: 1000,
        powerHudActive: true,
        powerHudAt: 1200,
        downloadCompleteActive: true,
        downloadCompleteAt: 2000,
        clipboardToastActive: true,
        clipboardToastAt: 2500
      })
    ).toBe('power-hud')

    expect(
      resolveCollapsedHudPriority({
        mode: 'collapsed',
        volumeHudActive: false,
        micHudActive: false,
        bluetoothHudActive: true,
        bluetoothHudAt: 1500,
        powerHudActive: true,
        powerHudAt: 1200,
        downloadCompleteActive: true,
        clipboardToastActive: true
      })
    ).toBe('bluetooth-hud')

    // 4. 下載完成與剪貼簿高於常駐列，同層取較新者
    expect(
      resolveCollapsedHudPriority({
        mode: 'collapsed',
        volumeHudActive: false,
        micHudActive: false,
        bluetoothHudActive: false,
        powerHudActive: false,
        downloadCompleteActive: true,
        downloadCompleteAt: 500,
        clipboardToastActive: true,
        clipboardToastAt: 400
      })
    ).toBe('download-complete-hud')

    expect(
      resolveCollapsedHudPriority({
        mode: 'collapsed',
        volumeHudActive: false,
        micHudActive: false,
        bluetoothHudActive: false,
        powerHudActive: false,
        downloadCompleteActive: true,
        downloadCompleteAt: 400,
        clipboardToastActive: true,
        clipboardToastAt: 600
      })
    ).toBe('clipboard-toast')

    // 5. 無覆蓋事件時回傳常駐層 default
    expect(
      resolveCollapsedHudPriority({
        mode: 'collapsed',
        volumeHudActive: false,
        micHudActive: false,
        bluetoothHudActive: false,
        powerHudActive: false,
        downloadCompleteActive: false,
        clipboardToastActive: false
      })
    ).toBe('default')
  })
})

describe('筆電電源與低電量單次去重追蹤器（LowBatteryAlertTracker）', () => {
  it('桌機無電池時一律靜默略過', () => {
    const tracker = new LowBatteryAlertTracker()
    expect(tracker.evaluate({ hasBattery: false, onAc: true, batteryPercent: 100 })).toBeNull()
    expect(tracker.evaluate({ hasBattery: false, onAc: false, batteryPercent: 5 })).toBeNull()
  })

  it('插拔電源正確觸發對應事件，且低電量於每輪放電週期僅提醒一次', () => {
    const tracker = new LowBatteryAlertTracker()

    // 初始狀態（插電中 80%）不誤彈通知
    expect(tracker.evaluate({ hasBattery: true, onAc: true, batteryPercent: 80 })).toBeNull()

    // 拔除電源 -> 切換至電池供電
    expect(tracker.evaluate({ hasBattery: true, onAc: false, batteryPercent: 78 })).toBe('on-battery')

    // 正常耗電至 20% 不觸發低電量
    expect(tracker.evaluate({ hasBattery: true, onAc: false, batteryPercent: 20 })).toBeNull()

    // 首次跌破 15% -> 觸發低電量警告
    expect(tracker.evaluate({ hasBattery: true, onAc: false, batteryPercent: 14 })).toBe('low-battery')
    expect(tracker.isLowBatteryAlerted()).toBe(true)

    // 同一輪放電持續下降（12%、9%、5%）不可重複洗版
    expect(tracker.evaluate({ hasBattery: true, onAc: false, batteryPercent: 12 })).toBeNull()
    expect(tracker.evaluate({ hasBattery: true, onAc: false, batteryPercent: 9 })).toBeNull()
    expect(tracker.evaluate({ hasBattery: true, onAc: false, batteryPercent: 5 })).toBeNull()

    // 接上電源 -> 顯示充電 HUD 並重設低電量去重旗標
    expect(tracker.evaluate({ hasBattery: true, onAc: true, batteryPercent: 6 })).toBe('plugged-in')
    expect(tracker.isLowBatteryAlerted()).toBe(false)

    // 再次拔電且低於 15% -> 新一輪放電可重新提醒一次
    expect(tracker.evaluate({ hasBattery: true, onAc: false, batteryPercent: 12 })).toBe('low-battery')
    expect(tracker.evaluate({ hasBattery: true, onAc: false, batteryPercent: 11 })).toBeNull()
  })
})

describe('頂端一甩拖放防誤觸護欄狀態機（DragApproachGuard）', () => {
  it('從下方外部（>48px）按住左鍵移入頂端熱區會觸發 enter，放開或移出緩衝區立即觸發 leave', () => {
    const guard = new DragApproachGuard()

    // 在螢幕下方（y = 320）按下左鍵拖曳檔案
    expect(
      guard.evaluate({
        leftButtonDown: true,
        cursorX: 960,
        cursorY: 320,
        enabled: true,
        isCollapsed: true,
        isHidden: false,
        zone: SAMPLE_ZONE
      })
    ).toBeNull()
    expect(guard.isArmed()).toBe(true)

    // 持續按住滑入頂端中央熱區 -> 觸發 enter
    expect(
      guard.evaluate({
        leftButtonDown: true,
        cursorX: 960,
        cursorY: 12,
        enabled: true,
        isCollapsed: true,
        isHidden: false,
        zone: SAMPLE_ZONE
      })
    ).toBe('enter')
    expect(guard.isActive()).toBe(true)

    // 留在緩衝高度（bottom=26 + 36 = 62 內）不抖動離開
    expect(
      guard.evaluate({
        leftButtonDown: true,
        cursorX: 960,
        cursorY: 54,
        enabled: true,
        isCollapsed: false,
        isHidden: false,
        zone: SAMPLE_ZONE
      })
    ).toBeNull()
    expect(guard.isActive()).toBe(true)

    // 拖離緩衝高度 -> 觸發 leave
    expect(
      guard.evaluate({
        leftButtonDown: true,
        cursorX: 960,
        cursorY: 120,
        enabled: true,
        isCollapsed: false,
        isHidden: false,
        zone: SAMPLE_ZONE
      })
    ).toBe('leave')
    expect(guard.isActive()).toBe(false)
  })

  it('在螢幕頂部 48px 內直接點擊或拖曳（如瀏覽器標籤列／標題列）一律忽略，絕不誤觸', () => {
    const guard = new DragApproachGuard()

    // 在瀏覽器分頁列（y = 18）按下左鍵
    expect(
      guard.evaluate({
        leftButtonDown: true,
        cursorX: 600,
        cursorY: 18,
        enabled: true,
        isCollapsed: true,
        isHidden: false,
        zone: SAMPLE_ZONE
      })
    ).toBeNull()
    expect(guard.isArmed()).toBe(false)

    // 橫向拖曳分頁經過頂端熱區（x = 950, y = 14）-> 必須維持忽略
    expect(
      guard.evaluate({
        leftButtonDown: true,
        cursorX: 950,
        cursorY: 14,
        enabled: true,
        isCollapsed: true,
        isHidden: false,
        zone: SAMPLE_ZONE
      })
    ).toBeNull()
    expect(guard.isActive()).toBe(false)
  })

  it('高 DPI 縮放（150%）按比例套用 48px 門檻，且放開左鍵立即發送 leave', () => {
    const guard = new DragApproachGuard()
    const hiDpiZone: DragApproachZone = {
      left: 1100,
      top: 0,
      right: 1670,
      bottom: 42,
      monitorTop: 0,
      dpiScale: 1.5
    }

    // 48 * 1.5 = 72px，於 y = 60 按下屬頂部防誤觸範圍 -> 不啟動
    guard.evaluate({
      leftButtonDown: true,
      cursorX: 1350,
      cursorY: 60,
      enabled: true,
      isCollapsed: true,
      isHidden: false,
      zone: hiDpiZone
    })
    expect(guard.isArmed()).toBe(false)

    // 放開再於 y = 120 按下 -> 啟動並移入熱區
    guard.evaluate({
      leftButtonDown: false,
      cursorX: 1350,
      cursorY: 120,
      enabled: true,
      isCollapsed: true,
      isHidden: false,
      zone: hiDpiZone
    })
    guard.evaluate({
      leftButtonDown: true,
      cursorX: 1350,
      cursorY: 120,
      enabled: true,
      isCollapsed: true,
      isHidden: false,
      zone: hiDpiZone
    })
    expect(
      guard.evaluate({
        leftButtonDown: true,
        cursorX: 1350,
        cursorY: 20,
        enabled: true,
        isCollapsed: true,
        isHidden: false,
        zone: hiDpiZone
      })
    ).toBe('enter')

    // 放開滑鼠左鍵 -> 立即發出 leave 恢復穿透
    expect(
      guard.evaluate({
        leftButtonDown: false,
        cursorX: 1350,
        cursorY: 20,
        enabled: true,
        isCollapsed: false,
        isHidden: false,
        zone: hiDpiZone
      })
    ).toBe('leave')
  })
})
