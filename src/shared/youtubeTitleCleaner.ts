import type { MediaTrackInfo } from './types'

export interface LyricsQueryCandidate {
  title: string
  artist: string
}

export interface YoutubeLyricsPlan {
  isYoutubeLike: boolean
  cleanedTitle: string
  cleanedArtist: string
  candidates: LyricsQueryCandidate[]
  searchQuery: string
}

const BROWSER_SOURCE_KEYWORDS = [
  'chrome',
  'edge',
  'msedge',
  'firefox',
  'brave',
  'arc',
  'opera',
  'vivaldi',
  'youtube'
]

const GENERIC_CHANNEL_PATTERNS = [
  /^(google\s*chrome|microsoft\s*edge|firefox|brave|arc|opera|vivaldi|youtube|youtube\s*music|系統音訊)$/i,
  /(records?|music\s*official|official\s*channel|官方頻道|唱片|音樂官方|華納音樂|滾石唱片|相信音樂|杰威爾音樂|索尼音樂|環球音樂|福茂唱片|avex|warner|sony\s*music|universal\s*music)$/i
]

const NOISE_CONTENT_REGEX =
  /(?:\b(?:official|music\s*video|lyric(?:s)?|m\/?v|video|audio|visualizer|live|ver\.?|version|4k|8k|hd|fhd|uhd|1080p|2160p|60fps|hq|remaster(?:ed)?|full|short|teaser|pv|ost|op|ed|cover|karaoke|instrumental|audio\s*only|music\s*clip)\b|動態歌詞|歌詞|純享|完整版|高畫質|高音質|官方|中字|中文字幕|中日字幕|中英字幕|繁中|雙語字幕|字幕|cc字幕|主題曲|片頭曲|片尾曲|插曲|電影|電視劇|動畫|テレビアニメ|オープニング|エンディング|翻唱|無損|伴奏|純音樂|劇場版)/i

const YOUTUBE_TRAIT_REGEX =
  /(?:[-–—|｜]\s*youtube\s*$|【[^】]*(?:\b(?:mv|official|4k|hd)\b|動態歌詞|歌詞|中字|官方|完整版)[^】]*】|\[[^\]]*\b(?:official|mv|music\s*video|lyrics?|4k|hd|1080p|60fps|remaster)\b[^\]]*\]|\([^)]*(?:\b(?:official|mv|music\s*video|lyrics?|4k|hd)\b|官方|完整版|高畫質|中字)[^)]*\)|-\s*topic\s*$)/i

const TRAILING_NOISE_TOKENS_REGEX =
  /(?:\s*[-–—|｜/·]?\s*(?:\b(?:official\s+music\s+video|official\s+lyric\s+video|official\s+audio|official\s+video|official\s+m\/?v|music\s+video|lyric(?:s)?\s+video|official\s+visualizer|4k\s+remaster(?:ed)?|4k\s*uhd|4k|8k|hd|fhd|1080p|2160p|60fps|m\/?v)\b|動態歌詞|高畫質|官方完整版|官方mv|官方版|完整版|純享版|中文字幕|中日字幕|中字|繁中字幕))+\s*$/gi

const LEADING_TRACK_NUMBER_REGEX = /^\s*\d{1,2}[.)、]\s+/

const CJK_CHAR_REGEX = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/

function normalizeSpaces(input: string): string {
  return input
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripOuterQuotesOrBrackets(input: string): string {
  let text = normalizeSpaces(input)
  const pairs: readonly [string, string][] = [
    ['【', '】'],
    ['「', '」'],
    ['『', '』'],
    ['《', '》'],
    ['[', ']'],
    ['"', '"'],
    ["'", "'"]
  ]
  let changed = true
  while (changed && text.length >= 2) {
    changed = false
    for (const [open, close] of pairs) {
      if (text.startsWith(open) && text.endsWith(close)) {
        const inner = text.slice(open.length, text.length - close.length).trim()
        if (inner.length > 0) {
          text = inner
          changed = true
        }
      }
    }
  }
  return text
}

/**
 * 判斷目前媒體來源是否為瀏覽器或標題具備 YouTube 音樂特徵
 */
export function isBrowserOrYoutubeTrack(
  track: Pick<MediaTrackInfo, 'title' | 'artist' | 'sourceApp'>
): boolean {
  const source = (track.sourceApp || '').trim().toLowerCase()
  if (BROWSER_SOURCE_KEYWORDS.some((kw) => source.includes(kw))) {
    return true
  }
  if (/-\s*topic\s*$/i.test(track.artist || '')) {
    return true
  }
  return YOUTUBE_TRAIT_REGEX.test(track.title || '')
}

/**
 * 清洗 YouTube 頻道／歌手欄位（移除 `- Topic`、`VEVO`、`Official`、瀏覽器預設名稱等雜訊）
 */
export function cleanYoutubeArtist(rawArtist: string, sourceApp = ''): string {
  let artist = normalizeSpaces(rawArtist || '')
  if (!artist) return ''

  const normalizedSource = normalizeSpaces(sourceApp).toLowerCase()
  if (normalizedSource && artist.toLowerCase() === normalizedSource) {
    return ''
  }

  artist = artist
    .replace(/\s*[-–—]\s*topic\s*$/i, '')
    .replace(/\s*[-–—|｜]\s*youtube\s*$/i, '')
    .replace(/\s+official\s*(?:channel|music|artist)?\s*$/i, '')
    .replace(/\s*官方(?:頻道|音樂頻道)?\s*$/i, '')
    .replace(/(?<=\S)VEVO$/i, '')
    .trim()

  if (!artist || /^(google\s*chrome|microsoft\s*edge|firefox|brave|arc|youtube|youtube\s*music|系統音訊)$/i.test(artist)) {
    return ''
  }

  return artist
}

function isLikelyPublisherOrChannel(artist: string): boolean {
  const trimmed = artist.trim()
  if (!trimmed) return true
  return GENERIC_CHANNEL_PATTERNS.some((re) => re.test(trimmed))
}

/**
 * 移除括號內的雜訊標籤（僅移除含雜訊關鍵字的括號，保留「曲名」或【曲名】本體）
 */
function stripNoiseBracketBlocks(input: string): string {
  const bracketRegex =
    /(\[[^\]]*\]|\([^)]*\)|【[^】]*】|（[^）]*）|《[^》]*》|「[^」]*」|『[^』]*』)/g
  return input.replace(bracketRegex, (fullMatch) => {
    const inner = fullMatch.slice(1, -1).trim()
    if (!inner) return ' '
    if (NOISE_CONTENT_REGEX.test(inner)) {
      return ' '
    }
    return fullMatch
  })
}

/**
 * 清洗 YouTube 音樂標題中的常見雜訊標籤（MV、Lyrics、4K、HD、動態歌詞、中字等）
 */
export function cleanYoutubeTitle(rawTitle: string): string {
  let text = normalizeSpaces(rawTitle || '')
  if (!text) return ''

  // 移除結尾 - YouTube / | YouTube
  text = text.replace(/\s*[-–—|｜]\s*youtube\s*$/i, '')

  // 移除曲序前綴
  text = text.replace(LEADING_TRACK_NUMBER_REGEX, '')

  // 迭代移除雜訊括號與尾端雜訊字詞（最多 3 輪避免巢狀殘留）
  for (let i = 0; i < 3; i++) {
    const prev = text
    text = stripNoiseBracketBlocks(text)
    text = text.replace(TRAILING_NOISE_TOKENS_REGEX, '')
    text = text.replace(/\b(?:ft\.?|feat\.?)\s+[^-–—|｜()[\]【】]+$/i, '')
    text = normalizeSpaces(text).replace(/^[-–—|｜/·\s]+|[-–—|｜/·\s]+$/g, '')
    if (text === prev) break
  }

  return normalizeSpaces(text)
}

/**
 * 若字串為「中文／日文＋空白＋英文副標題」（例如 `周杰倫 Jay Chou`、`告白氣球 Love Confession`），
 * 額外提取純 CJK 主名稱以提高 LRCLIB 精準命中率。
 */
function extractCjkPrimaryPart(value: string): string | null {
  const trimmed = normalizeSpaces(value)
  if (!trimmed || !CJK_CHAR_REGEX.test(trimmed)) return null

  const match = /^([\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af0-9·・'’!?！？]+(?:\s+[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af0-9·・'’!?！？]+)*)\s+[A-Za-z][A-Za-z0-9\s'’.,&!?-]{1,}$/.exec(
    trimmed
  )
  if (!match) return null
  const cjkPart = match[1].trim()
  return cjkPart.length >= 2 && cjkPart !== trimmed ? cjkPart : null
}

/**
 * 嘗試從清洗後標題切分「A - B」或「歌手【曲名】／歌手「曲名」」結構
 */
function splitArtistAndTitle(
  cleanedTitle: string
): { left: string; right: string; isExplicitBracketTitle: boolean } | null {
  // 1. 優先檢查帶空白的連字號／破折號／豎線（避免誤切 G-Dragon、A-Lin）
  const spacedSepMatch = /^(.+?)\s+[-–—|｜]\s+(.+)$/.exec(cleanedTitle)
  if (spacedSepMatch) {
    const left = stripOuterQuotesOrBrackets(spacedSepMatch[1])
    const right = stripOuterQuotesOrBrackets(spacedSepMatch[2])
    if (left.length > 0 && right.length > 0) {
      return { left, right, isExplicitBracketTitle: false }
    }
  }

  // 2. 檢查長破折號（無須強制空白）
  const wideDashMatch = /^(.+?)[–—｜](.+)$/.exec(cleanedTitle)
  if (wideDashMatch) {
    const left = stripOuterQuotesOrBrackets(wideDashMatch[1])
    const right = stripOuterQuotesOrBrackets(wideDashMatch[2])
    if (left.length > 0 && right.length > 0) {
      return { left, right, isExplicitBracketTitle: false }
    }
  }

  // 3. 檢查台日 MV 常見格式：歌手【曲名】、歌手「曲名」、歌手『曲名』、歌手 [ 曲名 ]、歌手《曲名》
  const bracketTitleMatch =
    /^(.+?)\s*(?:【([^】]+)】|「([^」]+)」|『([^』]+)』|《([^》]+)》|\[\s*([^\]]+?)\s*\])\s*$/.exec(
      cleanedTitle
    )
  if (bracketTitleMatch) {
    const artistPart = stripOuterQuotesOrBrackets(bracketTitleMatch[1])
    const titlePart = stripOuterQuotesOrBrackets(
      bracketTitleMatch[2] ||
        bracketTitleMatch[3] ||
        bracketTitleMatch[4] ||
        bracketTitleMatch[5] ||
        bracketTitleMatch[6] ||
        ''
    )
    if (artistPart.length > 0 && titlePart.length > 0) {
      return { left: artistPart, right: titlePart, isExplicitBracketTitle: true }
    }
  }

  return null
}

function addCandidate(
  list: LyricsQueryCandidate[],
  seen: Set<string>,
  title: string,
  artist: string
): void {
  const cleanT = stripOuterQuotesOrBrackets(title)
  const cleanA = stripOuterQuotesOrBrackets(artist)
  if (!cleanT) return
  const key = `${cleanT.toLowerCase()}|${cleanA.toLowerCase()}`
  if (seen.has(key)) return
  seen.add(key)
  list.push({ title: cleanT, artist: cleanA })
}

/**
 * 智慧解析 YouTube／瀏覽器媒體標題，產出排序後的 LRCLIB 查詢候選組合（支援雙向歌手／曲名）與 YouTube 字幕搜尋詞
 */
export function extractYoutubeSearchCandidates(
  track: Pick<MediaTrackInfo, 'title' | 'artist' | 'sourceApp'>
): YoutubeLyricsPlan {
  const isYoutubeLike = isBrowserOrYoutubeTrack(track)
  const rawTitle = normalizeSpaces(track.title || '')
  const cleanedArtistFromField = cleanYoutubeArtist(track.artist || '', track.sourceApp || '')

  if (!isYoutubeLike) {
    const candidates: LyricsQueryCandidate[] = []
    const seen = new Set<string>()
    addCandidate(candidates, seen, rawTitle, cleanedArtistFromField)
    return {
      isYoutubeLike: false,
      cleanedTitle: rawTitle,
      cleanedArtist: cleanedArtistFromField,
      candidates,
      searchQuery: [cleanedArtistFromField, rawTitle].filter(Boolean).join(' ')
    }
  }

  const cleanedRawTitle = cleanYoutubeTitle(rawTitle)
  const effectiveTitleBase = cleanedRawTitle || rawTitle
  const split = splitArtistAndTitle(effectiveTitleBase)

  const candidates: LyricsQueryCandidate[] = []
  const seen = new Set<string>()

  let primaryTitle = stripOuterQuotesOrBrackets(effectiveTitleBase)
  let primaryArtist = cleanedArtistFromField

  if (split) {
    const leftCjk = extractCjkPrimaryPart(split.left)
    const rightCjk = extractCjkPrimaryPart(split.right)

    primaryArtist = split.left
    primaryTitle = split.right

    // 1. 優先組合：歌手 - 曲名（含雙語精簡版，例如「周杰倫 - 告白氣球」）
    addCandidate(candidates, seen, split.right, split.left)
    if (rightCjk || leftCjk) {
      addCandidate(candidates, seen, rightCjk ?? split.right, leftCjk ?? split.left)
    }

    // 2. 若為連字號分隔（非明確「歌手【曲名】」結構），額外產生雙向反轉「曲名 - 歌手」
    if (!split.isExplicitBracketTitle) {
      addCandidate(candidates, seen, split.left, split.right)
      if (leftCjk || rightCjk) {
        addCandidate(candidates, seen, leftCjk ?? split.left, rightCjk ?? split.right)
      }
    }

    // 3. 若 SMTC 歌手欄位為有效歌手（非唱片公司／瀏覽器名稱），亦補一組候選
    if (cleanedArtistFromField && !isLikelyPublisherOrChannel(cleanedArtistFromField)) {
      addCandidate(candidates, seen, rightCjk ?? split.right, cleanedArtistFromField)
    }

    // 4. 純曲名保底搜尋
    addCandidate(candidates, seen, rightCjk ?? split.right, '')
  } else {
    const titleCjk = extractCjkPrimaryPart(primaryTitle)
    const artistCjk = extractCjkPrimaryPart(primaryArtist)
    const usableArtist = isLikelyPublisherOrChannel(primaryArtist) ? '' : primaryArtist

    addCandidate(candidates, seen, primaryTitle, usableArtist)
    if (titleCjk || (usableArtist && artistCjk)) {
      addCandidate(candidates, seen, titleCjk ?? primaryTitle, artistCjk ?? usableArtist)
    }
    if (usableArtist && primaryArtist !== usableArtist) {
      addCandidate(candidates, seen, primaryTitle, primaryArtist)
    }
    // 若欄位是唱片頻道名，退回純曲名查 LRCLIB
    if (!usableArtist && primaryArtist) {
      addCandidate(candidates, seen, primaryTitle, primaryArtist)
    }
    addCandidate(candidates, seen, titleCjk ?? primaryTitle, '')
  }

  const primaryCjkTitle = extractCjkPrimaryPart(primaryTitle) ?? primaryTitle
  const primaryCjkArtist = extractCjkPrimaryPart(primaryArtist) ?? primaryArtist
  const searchQuery = normalizeSpaces(
    primaryCjkArtist && !primaryCjkTitle.toLowerCase().includes(primaryCjkArtist.toLowerCase())
      ? `${primaryCjkArtist} ${primaryCjkTitle}`
      : primaryCjkTitle || rawTitle
  )

  return {
    isYoutubeLike: true,
    cleanedTitle: primaryTitle,
    cleanedArtist: primaryArtist,
    candidates: candidates.slice(0, 6),
    searchQuery
  }
}
