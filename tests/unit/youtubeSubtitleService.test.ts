import { describe, expect, it, vi } from 'vitest'
import {
  YoutubeSubtitleService,
  extractCaptionTracksFromWatchHtml,
  extractDurationSecondsFromText,
  extractYoutubeVideoCandidatesFromHtml,
  parseJson3Subtitles,
  parseVttSubtitles,
  parseXmlSubtitles,
  selectPreferredCaptionTrack
} from '../../src/main/youtubeSubtitleService'

describe('YouTube 原生字幕解析與備援服務（youtubeSubtitleService）', () => {
  it('可解析 WebVTT 字幕、去除行內時間標籤與 HTML 實體並去重排序', () => {
    const vtt = `WEBVTT
Kind: captions
Language: zh-TW

00:00:02.500 --> 00:00:05.000
<c>清晨的白霧</c><00:00:03.200><c>輕輕覆蓋窗台</c>

00:00:05.200 --> 00:00:08.000
Tom &amp; Jerry&#39;s song

00:00:05.800 --> 00:00:08.500
Tom &amp; Jerry&#39;s song

00:12.300 --> 00:15.000
最後一句測試
`
    const lines = parseVttSubtitles(vtt)
    expect(lines).toEqual([
      { timeSec: 2.5, text: '清晨的白霧輕輕覆蓋窗台' },
      { timeSec: 5.2, text: "Tom & Jerry's song" },
      { timeSec: 12.3, text: '最後一句測試' }
    ])
  })

  it('可解析 YouTube JSON3（fmt=json3）字幕結構為標準 LyricLine[]', () => {
    const json3 = JSON.stringify({
      events: [
        { tStartMs: 1200, dDurationMs: 2500, segs: [{ utf8: '第一句' }, { utf8: '歌詞' }] },
        { tStartMs: 4500, dDurationMs: 2000, segs: [{ utf8: '   \n  ' }] },
        { tStartMs: 8500, dDurationMs: 3000, segs: [{ utf8: '第二句歌詞\n延續' }] }
      ]
    })

    expect(parseJson3Subtitles(json3)).toEqual([
      { timeSec: 1.2, text: '第一句歌詞' },
      { timeSec: 8.5, text: '第二句歌詞 延續' }
    ])
  })

  it('可解析 YouTube XML（<text> 與 srv3 <p>）字幕並解碼實體字元', () => {
    const xml1 = `<transcript>
      <text start="3.25" dur="2.1">Hello &quot;World&quot;</text>
      <text start="9.5" dur="3.0">繁體中文&#39;測試&#x21;</text>
    </transcript>`
    expect(parseXmlSubtitles(xml1)).toEqual([
      { timeSec: 3.25, text: 'Hello "World"' },
      { timeSec: 9.5, text: "繁體中文'測試!" }
    ])

    const xml2 = `<timedtext><body>
      <p t="12500" d="2400"><s>夜空閃耀</s><s>著星光</s></p>
      <p t="18000" d="3000">微風吹過</p>
    </body></timedtext>`
    expect(parseXmlSubtitles(xml2)).toEqual([
      { timeSec: 12.5, text: '夜空閃耀著星光' },
      { timeSec: 18, text: '微風吹過' }
    ])
  })

  it('字幕語言挑選嚴格遵守：繁體中文 zh-Hant/zh-TW -> 日文／英文人工字幕 -> 自動產生字幕', () => {
    const withAll = [
      { baseUrl: 'https://yt.example/asr-zh', languageCode: 'zh-TW', kind: 'asr' },
      { baseUrl: 'https://yt.example/en', languageCode: 'en' },
      { baseUrl: 'https://yt.example/ja', languageCode: 'ja' },
      { baseUrl: 'https://yt.example/zh-tw', languageCode: 'zh-TW' }
    ]
    expect(selectPreferredCaptionTrack(withAll)?.languageCode).toBe('zh-TW')
    expect(selectPreferredCaptionTrack(withAll)?.kind).toBeUndefined()

    const noZh = [
      { baseUrl: 'https://yt.example/asr-zh', languageCode: 'zh-Hant', kind: 'asr' },
      { baseUrl: 'https://yt.example/en', languageCode: 'en' },
      { baseUrl: 'https://yt.example/ja', languageCode: 'ja' }
    ]
    expect(selectPreferredCaptionTrack(noZh)?.languageCode).toBe('ja')

    const onlyAsr = [
      { baseUrl: 'https://yt.example/asr-en', languageCode: 'en', kind: 'asr' },
      { baseUrl: 'https://yt.example/asr-zh', languageCode: 'zh-Hant', kind: 'asr' }
    ]
    expect(selectPreferredCaptionTrack(onlyAsr)?.languageCode).toBe('zh-Hant')
    expect(selectPreferredCaptionTrack([])).toBeNull()
  })

  it('可自 YouTube 搜尋與影片頁 HTML 擷取影片候選與公開字幕軌，並透過 mock fetch 完成端對端轉換', async () => {
    expect(extractDurationSecondsFromText('3:34')).toBe(214)
    expect(extractDurationSecondsFromText('1:02:05')).toBe(3725)

    const searchHtml = `<script>var ytInitialData = ${JSON.stringify({
      contents: {
        items: [
          {
            videoRenderer: {
              videoId: 'aaaaaaaaaaa',
              title: { runs: [{ text: 'Live 1hr' }] },
              lengthText: { simpleText: '58:00' }
            }
          },
          {
            videoRenderer: {
              videoId: 'dQw4w9WgXcQ',
              title: { runs: [{ text: 'Target Song MV' }] },
              lengthText: { simpleText: '3:33' }
            }
          }
        ]
      }
    })};</script>`

    const watchHtml = `<script>var ytInitialPlayerResponse = ${JSON.stringify({
      captions: {
        playerCaptionsTracklistRenderer: {
          captionTracks: [
            {
              baseUrl: 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en',
              languageCode: 'en'
            },
            {
              baseUrl: 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=zh-TW',
              languageCode: 'zh-TW',
              name: { simpleText: '中文（台灣）' }
            }
          ]
        }
      }
    })};</script>`

    const json3Resp = JSON.stringify({
      events: [
        { tStartMs: 2000, segs: [{ utf8: '第一句測試字幕' }] },
        { tStartMs: 6500, segs: [{ utf8: '第二句測試字幕' }] }
      ]
    })

    expect(extractYoutubeVideoCandidatesFromHtml(searchHtml)).toHaveLength(2)
    expect(extractCaptionTracksFromWatchHtml(watchHtml)).toHaveLength(2)

    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = String(url)
      if (urlStr.includes('/results?')) {
        return new Response(searchHtml, { status: 200 })
      }
      if (urlStr.includes('/watch?v=dQw4w9WgXcQ')) {
        return new Response(watchHtml, { status: 200 })
      }
      if (urlStr.includes('timedtext') && urlStr.includes('lang=zh-TW')) {
        return new Response(json3Resp, { status: 200 })
      }
      return new Response('', { status: 404 })
    })

    const service = new YoutubeSubtitleService({
      fetchFn: mockFetch as unknown as typeof fetch,
      timeoutMs: 3000
    })

    const controller = new AbortController()
    const result = await service.fetchSubtitlesForTrack(
      { title: 'Target Song', artist: 'Artist', durationSec: 214 },
      'Artist Target Song',
      controller.signal
    )

    expect(result).toEqual({
      videoId: 'dQw4w9WgXcQ',
      languageCode: 'zh-TW',
      isAutoGenerated: false,
      lines: [
        { timeSec: 2, text: '第一句測試字幕' },
        { timeSec: 6.5, text: '第二句測試字幕' }
      ]
    })

    // 離線或錯誤時必須靜默回傳 null，絕不拋出例外
    const failingService = new YoutubeSubtitleService({
      fetchFn: (async () => {
        throw new Error('Network unreachable')
      }) as unknown as typeof fetch
    })
    await expect(
      failingService.fetchSubtitlesForTrack(
        { title: 'Offline Song', artist: 'Artist', durationSec: 180 },
        'Offline Song',
        controller.signal
      )
    ).resolves.toBeNull()
  })
})
