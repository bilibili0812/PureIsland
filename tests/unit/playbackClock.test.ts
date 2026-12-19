import { describe, expect, it } from 'vitest'
import { findActiveLyricIndex, parseLrc } from '@shared/lyricsParser'
import {
  PLAYBACK_CLOCK_TICK_MS,
  SEEK_RECALIBRATION_THRESHOLD_SEC,
  applyExplicitSeekToAnchor,
  computeAnchoredPositionSec,
  reconcilePlaybackAnchor,
  type PlaybackAnchor
} from '@shared/playbackClock'

function makeYoutubeTrack(overrides: Partial<{
  title: string
  artist: string
  album: string
  sourceApp: string
  status: 'playing' | 'paused' | 'stopped' | 'idle'
  positionSec: number
  durationSec: number
  updatedAt: number
}> = {}) {
  return {
    title: '周杰倫 Jay Chou X aMEI【不該】Official MV',
    artist: '周杰倫 Jay Chou',
    album: '',
    sourceApp: 'Google Chrome',
    status: 'playing' as const,
    positionSec: 96, // 01:36
    durationSec: 290,
    updatedAt: 1_000_000,
    ...overrides
  }
}

describe('連續播放時鐘與防 SMTC 舊時間戳回拉引擎（playbackClock）', () => {
  it('SMTC 播放中連續 10 秒都回傳同一個舊 position（01:36）時，進度仍應平滑遞增且高亮歌詞正確往下一句切換', () => {
    const lrcLines = parseLrc(`
[01:30.00]假裝我們還在原地等待
[01:36.00]你還是住在我的回憶裡不出來
[01:39.50]讓我們微笑離開讓故事留下來
[01:43.00]放手後愛依然在雪融了就應該花開
[01:45.50]緣若盡了就不該再重來
`)
    const baseMs = 1_000_000
    let anchor: PlaybackAnchor | null = reconcilePlaybackAnchor(
      null,
      makeYoutubeTrack({ positionSec: 96, updatedAt: baseMs }),
      baseMs
    )

    expect(computeAnchoredPositionSec(anchor, baseMs)).toBeCloseTo(96, 2)
    expect(findActiveLyricIndex(lrcLines, computeAnchoredPositionSec(anchor, baseMs))).toBe(1)

    let prevDisplay = 96
    const visitedIndices = new Set<number>([1])

    // 模擬 Chrome SMTC 與 30fps WASAPI 頻譜連續 10 秒（50 個 200ms 刻度）反覆送出停滯舊值 96.0s
    for (let step = 1; step <= 50; step++) {
      const nowMs = baseMs + step * PLAYBACK_CLOCK_TICK_MS
      // 模擬每 800ms SMTC 輪詢仍回報舊 position=96（甚至帶上新 updatedAt），以及 30fps 頻譜重送同封包
      const staleUpdatedAt = step % 4 === 0 ? nowMs : baseMs
      anchor = reconcilePlaybackAnchor(
        anchor,
        makeYoutubeTrack({ positionSec: 96, updatedAt: staleUpdatedAt }),
        nowMs
      )

      const displayPos = computeAnchoredPositionSec(anchor, nowMs)
      // 必須嚴格單調往前推進，絕不可定格或被舊值 96.0 拉回
      expect(displayPos).toBeGreaterThan(prevDisplay)
      expect(displayPos).toBeCloseTo(96 + step * 0.2, 2)
      prevDisplay = displayPos

      const activeIdx = findActiveLyricIndex(lrcLines, displayPos)
      visitedIndices.add(activeIdx)
    }

    // 10 秒後應精準推進至 106.0s（01:46），並依序高亮切過第 1 -> 2 -> 3 -> 4 句歌詞
    expect(prevDisplay).toBeCloseTo(106, 2)
    expect(Array.from(visitedIndices).sort((a, b) => a - b)).toEqual([1, 2, 3, 4])
    expect(findActiveLyricIndex(lrcLines, prevDisplay)).toBe(4)
  })

  it('30fps 頻譜更新重送相同曲目封包時應回傳同一個錨點參照，避免重啟前端計時器', () => {
    const t0 = 2_000_000
    const track = makeYoutubeTrack({ positionSec: 40, updatedAt: t0 })
    const initial = reconcilePlaybackAnchor(null, track, t0)
    const afterSpectrumFrame = reconcilePlaybackAnchor(initial, { ...track }, t0 + 33)
    expect(afterSpectrumFrame).toBe(initial)
  })

  it('播放中收到與推算值相差 <= 1.8s 的輕微落後舊值應忽略，大於 1.8s 的實質跳轉（Seek）則立即校準', () => {
    expect(SEEK_RECALIBRATION_THRESHOLD_SEC).toBe(1.8)
    const t0 = 3_000_000
    let anchor = reconcilePlaybackAnchor(
      null,
      makeYoutubeTrack({ positionSec: 50, updatedAt: t0 }),
      t0
    )

    // 播放 5 秒後推算值為 55.0s；SMTC 傳來微幅落後 53.6s（差 1.4s <= 1.8s）-> 不得倒退拉回
    const t1 = t0 + 5_000
    anchor = reconcilePlaybackAnchor(
      anchor,
      makeYoutubeTrack({ positionSec: 53.6, updatedAt: t1 }),
      t1
    )
    expect(computeAnchoredPositionSec(anchor, t1)).toBeCloseTo(55, 2)

    // 使用者在瀏覽器進度條手動跳轉至 150.0s（差 95s > 1.8s）-> 立即校準至 150.0s
    const t2 = t1 + 1_000
    anchor = reconcilePlaybackAnchor(
      anchor,
      makeYoutubeTrack({ positionSec: 150, updatedAt: t2 }),
      t2
    )
    expect(computeAnchoredPositionSec(anchor, t2)).toBeCloseTo(150, 2)

    // 使用者倒退跳轉至 20.0s（差 > 1.8s 且原始位置已變動）-> 立即校準至 20.0s
    const t3 = t2 + 1_000
    anchor = reconcilePlaybackAnchor(
      anchor,
      makeYoutubeTrack({ positionSec: 20, updatedAt: t3 }),
      t3
    )
    expect(computeAnchoredPositionSec(anchor, t3)).toBeCloseTo(20, 2)
  })

  it('暫停／續播、主動點擊歌詞 Seek 與切歌皆正確切換錨點而不倒退', () => {
    const t0 = 4_000_000
    let anchor = reconcilePlaybackAnchor(
      null,
      makeYoutubeTrack({ positionSec: 96, updatedAt: t0 }),
      t0
    )

    // 播放 8 秒至 104s 後按暫停，即使 SMTC 仍附帶停滯舊值 96s，也應凍結於 104s 而非跳回 96s
    const tPause = t0 + 8_000
    anchor = reconcilePlaybackAnchor(
      anchor,
      makeYoutubeTrack({ status: 'paused', positionSec: 96, updatedAt: tPause }),
      tPause
    )
    expect(computeAnchoredPositionSec(anchor, tPause + 5_000)).toBeCloseTo(104, 2)

    // 恢復播放 -> 從 104s 平滑續播
    const tResume = tPause + 5_000
    anchor = reconcilePlaybackAnchor(
      anchor,
      makeYoutubeTrack({ status: 'playing', positionSec: 96, updatedAt: tResume }),
      tResume
    )
    expect(computeAnchoredPositionSec(anchor, tResume + 2_000)).toBeCloseTo(106, 2)

    // 使用者在 PureIsland 點擊歌詞句主動 Seek 回 96s -> 立即套用
    anchor = applyExplicitSeekToAnchor(anchor, 96, tResume + 2_000)
    expect(computeAnchoredPositionSec(anchor, tResume + 2_000)).toBeCloseTo(96, 2)
    expect(computeAnchoredPositionSec(anchor, tResume + 4_000)).toBeCloseTo(98, 2)

    // 切換到新曲目 -> 立即重置為新曲目進度
    anchor = reconcilePlaybackAnchor(
      anchor,
      makeYoutubeTrack({ title: '告白氣球', positionSec: 5, durationSec: 215, updatedAt: tResume + 5_000 }),
      tResume + 5_000
    )
    expect(computeAnchoredPositionSec(anchor, tResume + 5_000)).toBeCloseTo(5, 2)
  })
})
