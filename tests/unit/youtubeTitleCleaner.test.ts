import { describe, expect, it } from 'vitest'
import {
  cleanYoutubeArtist,
  cleanYoutubeTitle,
  extractYoutubeSearchCandidates,
  isBrowserOrYoutubeTrack
} from '@shared/youtubeTitleCleaner'

describe('YouTube 標題智慧清洗器（youtubeTitleCleaner）', () => {
  it('能準確辨識瀏覽器來源與具備 YouTube 音樂特徵的曲目', () => {
    expect(
      isBrowserOrYoutubeTrack({
        title: '周杰倫 - 告白氣球',
        artist: 'Google Chrome',
        sourceApp: 'Google Chrome'
      })
    ).toBe(true)

    expect(
      isBrowserOrYoutubeTrack({
        title: 'Never Gonna Give You Up',
        artist: 'Rick Astley',
        sourceApp: 'Brave'
      })
    ).toBe(true)

    expect(
      isBrowserOrYoutubeTrack({
        title: 'Viva La Vida',
        artist: 'Coldplay - Topic',
        sourceApp: '系統音訊'
      })
    ).toBe(true)

    expect(
      isBrowserOrYoutubeTrack({
        title: '告白氣球 【Official MV】',
        artist: '周杰倫',
        sourceApp: '系統音訊'
      })
    ).toBe(true)

    expect(
      isBrowserOrYoutubeTrack({
        title: '清晨白霧',
        artist: '林深',
        sourceApp: 'Spotify'
      })
    ).toBe(false)
  })

  it('可清洗中文／雙語 MV 標題並保留【曲名】與雙語精簡候選', () => {
    const plan = extractYoutubeSearchCandidates({
      title: '周杰倫 Jay Chou【告白氣球 Love Confession】Official MV',
      artist: '周杰倫 Jay Chou',
      sourceApp: 'Google Chrome'
    })

    expect(plan.isYoutubeLike).toBe(true)
    expect(plan.candidates.some((c) => c.title === '告白氣球' && c.artist === '周杰倫')).toBe(true)
    expect(
      plan.candidates.some(
        (c) => c.title === '告白氣球 Love Confession' && c.artist === '周杰倫 Jay Chou'
      )
    ).toBe(true)
  })

  it('可清洗方括號台灣樂團 MV 與日文「曲名」MV 標題', () => {
    const twBand = extractYoutubeSearchCandidates({
      title: '告五人 Accusefive [ 在這座城市遺失了你 Where I Lost Us ] Official Music Video',
      artist: '相信音樂BinMusic',
      sourceApp: 'Microsoft Edge'
    })
    expect(twBand.candidates.some((c) => c.title === '在這座城市遺失了你' && c.artist === '告五人')).toBe(
      true
    )

    const jpTrack = extractYoutubeSearchCandidates({
      title: 'Aimer「残響散歌」MUSIC VIDEO（テレビアニメ「鬼滅の刃」遊郭編オープニングテーマ）',
      artist: 'Aimer Official YouTube Channel',
      sourceApp: 'Google Chrome'
    })
    expect(jpTrack.candidates[0]).toEqual({
      title: '残響散歌',
      artist: 'Aimer'
    })

    const yoasobi = extractYoutubeSearchCandidates({
      title: 'YOASOBI「アイドル」 Official Music Video',
      artist: 'Ayase / YOASOBI',
      sourceApp: 'Firefox'
    })
    expect(yoasobi.candidates[0]).toEqual({
      title: 'アイドル',
      artist: 'YOASOBI'
    })
  })

  it('可清除英文 MV 雜訊標籤（4K / HD / Official Music Video / Remaster）與 - Topic 歌手後綴', () => {
    const rick = extractYoutubeSearchCandidates({
      title: 'Rick Astley - Never Gonna Give You Up (Official Music Video) [4K Remaster]',
      artist: 'Rick Astley',
      sourceApp: 'Google Chrome'
    })
    expect(rick.candidates[0]).toEqual({
      title: 'Never Gonna Give You Up',
      artist: 'Rick Astley'
    })

    const topic = extractYoutubeSearchCandidates({
      title: 'Viva La Vida',
      artist: 'Coldplay - Topic',
      sourceApp: 'Microsoft Edge'
    })
    expect(topic.cleanedArtist).toBe('Coldplay')
    expect(topic.candidates[0]).toEqual({
      title: 'Viva La Vida',
      artist: 'Coldplay'
    })
  })

  it('面對「動態歌詞／中字／反序曲名 - 歌手」標題時，應產生雙向候選以提升 LRCLIB 命中率', () => {
    const lyricsChannel = extractYoutubeSearchCandidates({
      title: '【動態歌詞】理想混蛋 Bestards - 不是因為天氣晴朗才愛你 (Lyrics / 完整版 / HD)',
      artist: 'Google Chrome',
      sourceApp: 'Google Chrome'
    })
    expect(
      lyricsChannel.candidates.some(
        (c) => c.title === '不是因為天氣晴朗才愛你' && c.artist === '理想混蛋'
      )
    ).toBe(true)

    const reversed = extractYoutubeSearchCandidates({
      title: '告白氣球 - 周杰倫 (官方MV / 4K / 中文字幕)',
      artist: 'YouTube',
      sourceApp: 'Google Chrome'
    })
    // 同時包含正向「曲名=周杰倫, 歌手=告白氣球」與反轉「曲名=告白氣球, 歌手=周杰倫」
    expect(reversed.candidates.some((c) => c.title === '告白氣球' && c.artist === '周杰倫')).toBe(
      true
    )
    expect(reversed.candidates.some((c) => c.title === '周杰倫' && c.artist === '告白氣球')).toBe(
      true
    )
  })

  it('不可誤切含連字號的歌手名稱（如 A-Lin、G-Dragon），並正確清理瀏覽器預設歌手欄', () => {
    expect(cleanYoutubeArtist('Google Chrome', 'Google Chrome')).toBe('')
    expect(cleanYoutubeArtist('AdeleVEVO')).toBe('Adele')
    expect(cleanYoutubeTitle('A-Lin - 有一種悲傷 (Official MV) - YouTube')).toBe('A-Lin - 有一種悲傷')

    const alin = extractYoutubeSearchCandidates({
      title: 'A-Lin - 有一種悲傷 (比悲傷更悲傷的故事 電影主題曲) [HD]',
      artist: 'A-Lin官方專屬頻道',
      sourceApp: 'Google Chrome'
    })
    expect(alin.candidates[0]).toEqual({
      title: '有一種悲傷',
      artist: 'A-Lin'
    })
  })
})
