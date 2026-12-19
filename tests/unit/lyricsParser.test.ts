import { describe, expect, it } from 'vitest'
import {
  MOCK_MORNING_MIST_LRC,
  buildLyricsTrackKey,
  findActiveLyricIndex,
  findActiveLyricLine,
  interpolateTrackPositionSec,
  parseLrc,
  splitPlainLyrics
} from '@shared/lyricsParser'

describe('LRC 時間軸歌詞解析與二分搜尋同步引擎（lyricsParser）', () => {
  it('可正確解析多時間標籤同行與亂序時間戳並依時間遞增排序', () => {
    const raw = `
[ti:測試曲目]
[ar:測試歌手]
[01:05.20][00:12.30]副歌重複出現的句子
[00:05.500]第一句歌詞
[00:30.00]中段歌詞
`
    const lines = parseLrc(raw)
    expect(lines).toEqual([
      { timeSec: 5.5, text: '第一句歌詞' },
      { timeSec: 12.3, text: '副歌重複出現的句子' },
      { timeSec: 30, text: '中段歌詞' },
      { timeSec: 65.2, text: '副歌重複出現的句子' }
    ])
  })

  it('支援 [offset:+/-ms] 整體偏移並防止時間為負值', () => {
    const raw = `
[offset:1000]
[00:00.50]開頭句
[00:10.00]第十秒句
`
    const lines = parseLrc(raw)
    expect(lines).toEqual([
      { timeSec: 0, text: '開頭句' },
      { timeSec: 9, text: '第十秒句' }
    ])
  })

  it('對空白、異常格式與超出秒數（>=60 秒）的時間標籤具備完整容錯', () => {
    const raw = `
[invalid]應該被略過
[00:75.00]秒數不合法
[00:08.00]   
純文字沒有時間標籤
[00:15.25]  有效歌詞內容  
`
    const lines = parseLrc(raw)
    expect(lines).toEqual([{ timeSec: 15.25, text: '有效歌詞內容' }])
    expect(parseLrc('')).toEqual([])
  })

  it('二分搜尋能精準定位目前歌詞行並處理邊界時間', () => {
    const lines = parseLrc(`
[00:10.00]第一句
[00:20.00]第二句
[00:35.50]第三句
`)
    expect(findActiveLyricIndex(lines, 5)).toBe(-1)
    expect(findActiveLyricLine(lines, 5)).toBeNull()

    expect(findActiveLyricLine(lines, 10)?.text).toBe('第一句')
    expect(findActiveLyricLine(lines, 19.99)?.text).toBe('第一句')
    expect(findActiveLyricLine(lines, 20)?.text).toBe('第二句')
    expect(findActiveLyricLine(lines, 35.5)?.text).toBe('第三句')
    expect(findActiveLyricLine(lines, 120)?.text).toBe('第三句')
    expect(findActiveLyricLine([], 15)).toBeNull()
  })

  it('播放中內插推算進度並受限於總長度；暫停時凍結進度', () => {
    const playing = interpolateTrackPositionSec(
      {
        status: 'playing',
        positionSec: 64,
        durationSec: 100,
        updatedAt: 10_000
      },
      12_500
    )
    expect(playing).toBeCloseTo(66.5, 3)

    const clamped = interpolateTrackPositionSec(
      {
        status: 'playing',
        positionSec: 98,
        durationSec: 100,
        updatedAt: 10_000
      },
      20_000
    )
    expect(clamped).toBe(100)

    const paused = interpolateTrackPositionSec(
      {
        status: 'paused',
        positionSec: 64,
        durationSec: 100,
        updatedAt: 10_000
      },
      50_000
    )
    expect(paused).toBe(64)
  })

  it('內建模擬曲目「清晨白霧」歌詞包含台灣繁體中文時間軸且可平滑切換', () => {
    const lines = parseLrc(MOCK_MORNING_MIST_LRC)
    expect(lines.length).toBeGreaterThanOrEqual(10)

    const at64 = findActiveLyricLine(lines, 64)
    const at67 = findActiveLyricLine(lines, 67)
    expect(at64?.text).toContain('清晨的白霧')
    expect(at67?.text).toBeTruthy()
    expect(at67?.text).not.toBe(at64?.text)

    expect(buildLyricsTrackKey(' 清晨白霧 ', ' 林深 ', 214.4)).toBe('清晨白霧|林深|214')
  })

  it('可將純文字無時間軸歌詞切分為乾淨可捲動閱讀的行陣列', () => {
    expect(splitPlainLyrics('\n  第一段歌詞 \r\n\n  第二段歌詞  \n')).toEqual([
      '第一段歌詞',
      '第二段歌詞'
    ])
    expect(splitPlainLyrics('')).toEqual([])
  })
})
