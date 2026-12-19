import { join } from 'path'
import { z } from 'zod'
import {
  MOCK_MORNING_MIST_LRC,
  buildLyricsTrackKey,
  parseLrc,
  splitPlainLyrics
} from '@shared/lyricsParser'
import {
  DEFAULT_LYRICS_STATE,
  LyricLineSchema,
  LyricsSourceSchema,
  type LyricsSource,
  type LyricsState,
  type MediaState,
  type MediaTrackInfo
} from '@shared/types'
import {
  extractYoutubeSearchCandidates,
  type LyricsQueryCandidate
} from '@shared/youtubeTitleCleaner'
import { atomicWriteJson, readValidatedJson } from './storage'
import { YoutubeSubtitleService } from './youtubeSubtitleService'

const MAX_CACHE_ENTRIES = 120
const POSITIVE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 天
const NEGATIVE_CACHE_TTL_MS = 20 * 60 * 1000 // 20 分鐘（查無歌詞短效負快取）
const REQUEST_TIMEOUT_MS = 4500
const USER_AGENT = 'PureIsland/1.0.0 (Windows Desktop Dynamic Island)'

const LyricsCacheEntrySchema = z.object({
  trackKey: z.string().min(1),
  found: z.boolean(),
  source: LyricsSourceSchema.default('lrclib'),
  lines: z.array(LyricLineSchema),
  plainLines: z.array(z.string()).default([]),
  cachedAt: z.number().int(),
  lastAccessedAt: z.number().int()
})
type LyricsCacheEntry = z.infer<typeof LyricsCacheEntrySchema>

const LyricsCacheFileSchema = z.object({
  version: z.literal(1),
  entries: z.array(LyricsCacheEntrySchema)
})

const LrcLibRecordSchema = z.object({
  id: z.number().optional(),
  trackName: z.string().optional(),
  artistName: z.string().optional(),
  albumName: z.string().nullable().optional(),
  duration: z.number().nullable().optional(),
  instrumental: z.boolean().optional(),
  syncedLyrics: z.string().nullable().optional(),
  plainLyrics: z.string().nullable().optional()
})
type LrcLibRecord = z.infer<typeof LrcLibRecordSchema>

const LrcLibSearchResponseSchema = z.array(LrcLibRecordSchema)

interface LrcLibQueryResult {
  syncedLyrics: string | null
  plainLyrics: string | null
  networkOk: boolean
}

export interface LyricsServiceOptions {
  userDataDir: string
  useMockMedia: boolean
  onStateChange: (state: LyricsState) => void
  youtubeSubtitleService?: YoutubeSubtitleService
}

/**
 * 主程序專屬動態歌詞與 YouTube 字幕備援服務：
 * - 所有外部網路請求（LRCLIB 與 YouTube 公開字幕）均於主程序進行，維持渲染層嚴格 CSP 不放寬。
 * - 自動清洗 YouTube 音樂雜訊標籤，必要時以雙向「歌手 - 曲名」與「曲名 - 歌手」組合查詢 LRCLIB。
 * - LRCLIB 查無時間軸歌詞時，支援背景安全備援查詢 YouTube 公開字幕（單次上限 5000ms），並保留純文字歌詞供展開態捲動閱讀。
 * - 切歌時立即以 AbortController 取消前一個進行中請求，並納入本機 LRU 快取（上限 120 首＋短效負快取）。
 * - 離線、逾時或查無歌詞時靜默降級回傳 `status: 'none'`，絕不跳出錯誤彈窗。
 */
export class LyricsService {
  private readonly cacheFilePath: string
  private readonly useMockMedia: boolean
  private readonly onStateChange: (state: LyricsState) => void
  private readonly youtubeSubtitleService: YoutubeSubtitleService

  private cacheMap = new Map<string, LyricsCacheEntry>()
  private state: LyricsState = { ...DEFAULT_LYRICS_STATE }
  private enabled = true
  private youtubeSubtitlesFallbackEnabled = true
  private activeTrackKey = ''
  private lastTrack: MediaTrackInfo | null = null
  private abortController: AbortController | null = null
  private persistTimer: NodeJS.Timeout | null = null
  private destroyed = false

  constructor(options: LyricsServiceOptions) {
    this.cacheFilePath = join(options.userDataDir, 'lyrics-cache.json')
    this.useMockMedia = options.useMockMedia
    this.onStateChange = options.onStateChange
    this.youtubeSubtitleService = options.youtubeSubtitleService ?? new YoutubeSubtitleService()
  }

  public async init(
    initialEnabled: boolean,
    initialYoutubeFallbackEnabled = true
  ): Promise<void> {
    this.enabled = initialEnabled
    this.youtubeSubtitlesFallbackEnabled = initialYoutubeFallbackEnabled
    const { data } = await readValidatedJson(this.cacheFilePath, LyricsCacheFileSchema, () => ({
      version: 1 as const,
      entries: []
    }))
    this.cacheMap.clear()
    const now = Date.now()
    for (const entry of data.entries) {
      if (!this.isEntryExpired(entry, now)) {
        this.cacheMap.set(entry.trackKey, entry)
      }
    }
    this.pruneLru()
  }

  public getState(): LyricsState {
    return {
      ...this.state,
      lines: this.state.lines,
      plainLines: this.state.plainLines
    }
  }

  public setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return
    this.enabled = enabled
    if (!enabled) {
      this.cancelInFlight()
      this.activeTrackKey = ''
      this.emitState({
        trackKey: '',
        status: 'idle',
        source: 'none',
        lines: [],
        plainLines: [],
        updatedAt: Date.now()
      })
      return
    }
    if (this.lastTrack) {
      this.syncForTrack(this.lastTrack, false)
    }
  }

  public setYoutubeSubtitlesFallbackEnabled(enabled: boolean): void {
    if (this.youtubeSubtitlesFallbackEnabled === enabled) return
    this.youtubeSubtitlesFallbackEnabled = enabled
    if (
      enabled &&
      this.enabled &&
      this.lastTrack &&
      (this.state.status === 'none' || this.state.status === 'plain')
    ) {
      const key = buildLyricsTrackKey(
        this.lastTrack.title,
        this.lastTrack.artist,
        this.lastTrack.durationSec
      )
      this.cacheMap.delete(key)
      this.activeTrackKey = ''
      this.syncForTrack(this.lastTrack, true)
    }
  }

  public handleMediaState(media: MediaState): void {
    const track = media.hasMedia ? media.track : null
    this.lastTrack = track

    if (!this.enabled || !track || !track.title.trim()) {
      this.cancelInFlight()
      if (this.activeTrackKey !== '' || this.state.status !== 'idle') {
        this.activeTrackKey = ''
        this.emitState({
          trackKey: '',
          status: 'idle',
          source: 'none',
          lines: [],
          plainLines: [],
          updatedAt: Date.now()
        })
      }
      return
    }

    this.syncForTrack(track, false)
  }

  public destroy(): void {
    this.destroyed = true
    this.cancelInFlight()
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
  }

  private syncForTrack(track: MediaTrackInfo, bypassNegativeCache: boolean): void {
    const trackKey = buildLyricsTrackKey(track.title, track.artist, track.durationSec)
    if (!bypassNegativeCache && trackKey === this.activeTrackKey && this.state.trackKey === trackKey) {
      return
    }

    this.cancelInFlight()
    this.activeTrackKey = trackKey

    // 決定性模擬模式：完全離線提供繁體中文模擬歌詞，確保 E2E 零外網依賴
    if (this.useMockMedia) {
      if (track.title.trim() === '清晨白霧') {
        const lines = parseLrc(MOCK_MORNING_MIST_LRC)
        this.emitState({
          trackKey,
          status: lines.length > 0 ? 'synced' : 'none',
          source: lines.length > 0 ? 'mock' : 'none',
          lines,
          plainLines: [],
          updatedAt: Date.now()
        })
      } else {
        this.emitState({
          trackKey,
          status: 'none',
          source: 'none',
          lines: [],
          plainLines: [],
          updatedAt: Date.now()
        })
      }
      return
    }

    // 1. 優先查詢本機 LRU 快取（含短效負快取）
    const now = Date.now()
    const cached = this.cacheMap.get(trackKey)
    if (cached && !this.isEntryExpired(cached, now) && (!bypassNegativeCache || cached.found)) {
      cached.lastAccessedAt = now
      // 維持 Map 插入順序作為 LRU 依據
      this.cacheMap.delete(trackKey)
      this.cacheMap.set(trackKey, cached)
      const hasSynced = cached.found && cached.lines.length > 0
      const hasPlain = cached.found && !hasSynced && cached.plainLines.length > 0
      const resolvedSource: LyricsSource = hasSynced || hasPlain ? cached.source : 'none'
      this.emitState({
        trackKey,
        status: hasSynced ? 'synced' : hasPlain ? 'plain' : 'none',
        source: resolvedSource,
        lines: cached.lines,
        plainLines: cached.plainLines,
        updatedAt: now
      })
      return
    }

    if (cached) {
      this.cacheMap.delete(trackKey)
    }

    // 2. 向公開服務 LRCLIB 查詢（含 YouTube 清洗與字幕備援）
    this.emitState({
      trackKey,
      status: 'loading',
      source: 'none',
      lines: [],
      plainLines: [],
      updatedAt: now
    })

    const controller = new AbortController()
    this.abortController = controller
    void this.fetchLyricsPipeline(track, trackKey, controller)
  }

  private async fetchLyricsPipeline(
    track: MediaTrackInfo,
    trackKey: string,
    controller: AbortController
  ): Promise<void> {
    let anyNetworkSucceeded = false
    let fallbackPlainText: string | null = null

    try {
      const plan = extractYoutubeSearchCandidates(track)

      // 步驟 A：向 LRCLIB 查詢（YouTube 來源自動採用清洗後多組候選與雙向歌手／曲名）
      for (let i = 0; i < plan.candidates.length; i++) {
        if (this.destroyed || controller.signal.aborted || this.activeTrackKey !== trackKey) {
          return
        }
        const candidate = plan.candidates[i]

        if (i === 0) {
          const exactRes = await this.queryExactEndpoint(
            candidate,
            track.album,
            track.durationSec,
            controller.signal
          )
          if (exactRes.networkOk) anyNetworkSucceeded = true
          if (exactRes.syncedLyrics) {
            const lines = parseLrc(exactRes.syncedLyrics)
            if (lines.length > 0) {
              this.commitSuccess(trackKey, 'lrclib', lines, [])
              return
            }
          }
          if (!fallbackPlainText && exactRes.plainLyrics) {
            fallbackPlainText = exactRes.plainLyrics
          }
        }

        if (this.destroyed || controller.signal.aborted || this.activeTrackKey !== trackKey) {
          return
        }

        const searchRes = await this.querySearchEndpoint(
          candidate,
          track.durationSec,
          controller.signal
        )
        if (searchRes.networkOk) anyNetworkSucceeded = true
        if (searchRes.syncedLyrics) {
          const lines = parseLrc(searchRes.syncedLyrics)
          if (lines.length > 0) {
            this.commitSuccess(trackKey, 'lrclib', lines, [])
            return
          }
        }
        if (!fallbackPlainText && searchRes.plainLyrics) {
          fallbackPlainText = searchRes.plainLyrics
        }
      }

      if (this.destroyed || controller.signal.aborted || this.activeTrackKey !== trackKey) {
        return
      }

      // 步驟 B：清洗查詢 LRCLIB 仍無時間軸歌詞且來源為瀏覽器／YouTube -> 嘗試抓取影片公開字幕
      if (plan.isYoutubeLike && this.youtubeSubtitlesFallbackEnabled) {
        const ytResult = await this.youtubeSubtitleService.fetchSubtitlesForTrack(
          track,
          plan.searchQuery,
          controller.signal
        )
        if (this.destroyed || controller.signal.aborted || this.activeTrackKey !== trackKey) {
          return
        }
        if (ytResult && ytResult.lines.length > 0) {
          this.commitSuccess(trackKey, 'youtube-subtitles', ytResult.lines, [])
          return
        }
      }

      if (this.destroyed || controller.signal.aborted || this.activeTrackKey !== trackKey) {
        return
      }

      // 步驟 C：若 LRCLIB 有純文字無時間軸歌詞，保留供展開態完整歌詞捲動閱讀
      if (fallbackPlainText) {
        const plainLines = splitPlainLyrics(fallbackPlainText)
        if (plainLines.length > 0) {
          this.commitSuccess(trackKey, 'lrclib', [], plainLines)
          return
        }
      }

      const now = Date.now()
      if (anyNetworkSucceeded) {
        this.putCacheEntry({
          trackKey,
          found: false,
          source: 'none',
          lines: [],
          plainLines: [],
          cachedAt: now,
          lastAccessedAt: now
        })
      }

      this.emitState({
        trackKey,
        status: 'none',
        source: 'none',
        lines: [],
        plainLines: [],
        updatedAt: now
      })
    } catch {
      if (this.destroyed || controller.signal.aborted || this.activeTrackKey !== trackKey) {
        return
      }
      // 網路離線或逾時：靜默優雅退回曲名，不寫入長期快取以免連線恢復後卡住
      this.emitState({
        trackKey,
        status: 'none',
        source: 'none',
        lines: [],
        plainLines: [],
        updatedAt: Date.now()
      })
    } finally {
      if (this.abortController === controller) {
        this.abortController = null
      }
    }
  }

  private commitSuccess(
    trackKey: string,
    source: LyricsSource,
    lines: LyricsState['lines'],
    plainLines: string[]
  ): void {
    const now = Date.now()
    const isSynced = lines.length > 0
    this.putCacheEntry({
      trackKey,
      found: true,
      source,
      lines,
      plainLines,
      cachedAt: now,
      lastAccessedAt: now
    })
    this.emitState({
      trackKey,
      status: isSynced ? 'synced' : 'plain',
      source,
      lines,
      plainLines,
      updatedAt: now
    })
  }

  private async queryExactEndpoint(
    candidate: LyricsQueryCandidate,
    album: string,
    durationSec: number,
    outerSignal: AbortSignal
  ): Promise<LrcLibQueryResult> {
    const params = new URLSearchParams()
    params.set('track_name', candidate.title.trim())
    if (candidate.artist.trim()) {
      params.set('artist_name', candidate.artist.trim())
    }
    if (album.trim()) {
      params.set('album_name', album.trim())
    }
    if (durationSec > 0) {
      params.set('duration', String(Math.round(durationSec)))
    }

    const fetched = await this.fetchJsonWithTimeout(
      `https://lrclib.net/api/get?${params.toString()}`,
      outerSignal
    )
    if (!fetched.ok) {
      return { syncedLyrics: null, plainLyrics: null, networkOk: false }
    }
    if (fetched.data === null) {
      return { syncedLyrics: null, plainLyrics: null, networkOk: true }
    }

    const parsed = LrcLibRecordSchema.safeParse(fetched.data)
    if (!parsed.success) {
      return { syncedLyrics: null, plainLyrics: null, networkOk: true }
    }
    const synced = parsed.data.syncedLyrics?.trim() || null
    const plain = parsed.data.plainLyrics?.trim() || null
    return { syncedLyrics: synced, plainLyrics: plain, networkOk: true }
  }

  private async querySearchEndpoint(
    candidate: LyricsQueryCandidate,
    durationSec: number,
    outerSignal: AbortSignal
  ): Promise<LrcLibQueryResult> {
    const params = new URLSearchParams()
    params.set('track_name', candidate.title.trim())
    if (candidate.artist.trim()) {
      params.set('artist_name', candidate.artist.trim())
    }

    const fetched = await this.fetchJsonWithTimeout(
      `https://lrclib.net/api/search?${params.toString()}`,
      outerSignal
    )
    if (!fetched.ok) {
      return { syncedLyrics: null, plainLyrics: null, networkOk: false }
    }
    if (fetched.data === null) {
      return { syncedLyrics: null, plainLyrics: null, networkOk: true }
    }

    const parsed = LrcLibSearchResponseSchema.safeParse(fetched.data)
    if (!parsed.success) {
      return { syncedLyrics: null, plainLyrics: null, networkOk: true }
    }

    const sortByDuration = <T extends LrcLibRecord>(items: T[]): T[] => {
      if (durationSec <= 0) return items
      return [...items].sort((a, b) => {
        const diffA = typeof a.duration === 'number' ? Math.abs(a.duration - durationSec) : 9999
        const diffB = typeof b.duration === 'number' ? Math.abs(b.duration - durationSec) : 9999
        return diffA - diffB
      })
    }

    const syncedCandidates = sortByDuration(
      parsed.data.filter(
        (item): item is LrcLibRecord & { syncedLyrics: string } =>
          typeof item.syncedLyrics === 'string' && item.syncedLyrics.trim().length > 0
      )
    )
    if (syncedCandidates.length > 0) {
      return {
        syncedLyrics: syncedCandidates[0].syncedLyrics.trim(),
        plainLyrics: syncedCandidates[0].plainLyrics?.trim() || null,
        networkOk: true
      }
    }

    const plainCandidates = sortByDuration(
      parsed.data.filter(
        (item): item is LrcLibRecord & { plainLyrics: string } =>
          typeof item.plainLyrics === 'string' && item.plainLyrics.trim().length > 0
      )
    )

    return {
      syncedLyrics: null,
      plainLyrics: plainCandidates.length > 0 ? plainCandidates[0].plainLyrics.trim() : null,
      networkOk: true
    }
  }

  private async fetchJsonWithTimeout(
    url: string,
    outerSignal: AbortSignal
  ): Promise<{ ok: boolean; data: unknown | null }> {
    const reqController = new AbortController()
    const onOuterAbort = (): void => reqController.abort()
    if (outerSignal.aborted) {
      return { ok: false, data: null }
    }
    outerSignal.addEventListener('abort', onOuterAbort, { once: true })

    const timeoutId = setTimeout(() => {
      reqController.abort()
    }, REQUEST_TIMEOUT_MS)

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT
        },
        signal: reqController.signal
      })
      if (response.status === 404) {
        return { ok: true, data: null }
      }
      if (!response.ok) {
        return { ok: false, data: null }
      }
      return { ok: true, data: (await response.json()) as unknown }
    } catch {
      return { ok: false, data: null }
    } finally {
      clearTimeout(timeoutId)
      outerSignal.removeEventListener('abort', onOuterAbort)
    }
  }

  private isEntryExpired(entry: LyricsCacheEntry, nowMs: number): boolean {
    const ttl = entry.found ? POSITIVE_CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS
    return nowMs - entry.cachedAt > ttl
  }

  private putCacheEntry(entry: LyricsCacheEntry): void {
    this.cacheMap.delete(entry.trackKey)
    this.cacheMap.set(entry.trackKey, entry)
    this.pruneLru()
    this.schedulePersist()
  }

  private pruneLru(): void {
    while (this.cacheMap.size > MAX_CACHE_ENTRIES) {
      const oldestKey = this.cacheMap.keys().next().value
      if (oldestKey === undefined) break
      this.cacheMap.delete(oldestKey)
    }
  }

  private schedulePersist(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      const entries = Array.from(this.cacheMap.values())
      void atomicWriteJson(this.cacheFilePath, { version: 1, entries }).catch(() => undefined)
    }, 600)
  }

  private cancelInFlight(): void {
    if (this.abortController) {
      this.abortController.abort()
      this.abortController = null
    }
  }

  private emitState(next: LyricsState): void {
    this.state = next
    this.onStateChange(this.getState())
  }
}
