import { describe, expect, it, vi } from 'vitest'
import { VolumeWheelController } from '@shared/volumeWheel'

describe('滾輪音量防抖與合併控制器（VolumeWheelController）', () => {
  it('單格向上捲動應調整 +2%、向下捲動應調整 -2%', () => {
    vi.useFakeTimers()
    const flushed: number[] = []
    const controller = new VolumeWheelController({
      stepPercent: 2,
      flushIntervalMs: 36,
      onFlush: (d) => flushed.push(d)
    })

    controller.handleWheelDeltaY(-100)
    vi.advanceTimersByTime(40)
    expect(flushed).toEqual([2])

    controller.handleWheelDeltaY(100)
    vi.advanceTimersByTime(40)
    expect(flushed).toEqual([2, -2])

    controller.dispose()
    vi.useRealTimers()
  })

  it('短時間連續多格滾輪應於防抖窗口內合併送出並遵守單次上限', () => {
    vi.useFakeTimers()
    const flushed: number[] = []
    const controller = new VolumeWheelController({
      stepPercent: 2,
      flushIntervalMs: 40,
      maxBatchDelta: 10,
      onFlush: (d) => flushed.push(d)
    })

    // 連續快速向上滾動 8 格，預期合併且夾緊上限為 +10%
    for (let i = 0; i < 8; i++) {
      controller.handleWheelDeltaY(-100)
    }
    expect(flushed).toEqual([])

    vi.advanceTimersByTime(45)
    expect(flushed).toEqual([10])

    controller.dispose()
    vi.useRealTimers()
  })

  it('微幅觸控板累積達門檻才會觸發，且反轉方向立即清零殘留值', () => {
    vi.useFakeTimers()
    const flushed: number[] = []
    const controller = new VolumeWheelController({
      stepPercent: 2,
      flushIntervalMs: 30,
      minDeltaThreshold: 24,
      onFlush: (d) => flushed.push(d)
    })

    expect(controller.handleWheelDeltaY(-10)).toBe(0)
    expect(controller.handleWheelDeltaY(-10)).toBe(0)
    // 反向捲動應清零先前 -20，不誤判
    expect(controller.handleWheelDeltaY(15)).toBe(0)
    expect(controller.handleWheelDeltaY(15)).toBe(-2)

    vi.advanceTimersByTime(35)
    expect(flushed).toEqual([-2])

    controller.dispose()
    vi.useRealTimers()
  })

  it('dispose 後應取消尚未執行的排程計時器，不得再觸發回呼', () => {
    vi.useFakeTimers()
    const flushed: number[] = []
    const controller = new VolumeWheelController({
      flushIntervalMs: 50,
      onFlush: (d) => flushed.push(d)
    })

    controller.handleWheelDeltaY(-100)
    controller.dispose()
    vi.advanceTimersByTime(100)
    expect(flushed).toEqual([])
    vi.useRealTimers()
  })
})
