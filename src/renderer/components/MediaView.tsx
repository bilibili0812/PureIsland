import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlignLeft,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Disc3,
  Headphones,
  Mic,
  MicOff,
  Music2,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
  Sliders,
  Volume2,
  VolumeX
} from 'lucide-react'
import { formatDurationSeconds } from '@shared/formatters'
import {
  findActiveLyricIndex,
  findActiveLyricLine,
  interpolateTrackPositionSec
} from '@shared/lyricsParser'
import type {
  AudioSystemState,
  LyricLine,
  LyricsState,
  MediaControlInput,
  MediaState
} from '@shared/types'
import { useSmoothSpectrum } from '@renderer/hooks/useSmoothSpectrum'

const MANUAL_SCROLL_RESUME_MS = 3000

function getLyricsSourceBadgeText(lyrics: LyricsState): string {
  if (lyrics.source === 'youtube-subtitles') {
    return '字幕來源：YouTube'
  }
  if (lyrics.source === 'lrclib') {
    return lyrics.status === 'plain' ? '歌詞來源：LRCLIB（純文字）' : '歌詞來源：LRCLIB'
  }
  if (lyrics.source === 'mock') {
    return '歌詞來源：LRCLIB（模擬）'
  }
  if (lyrics.source === 'cache') {
    return '歌詞來源：本機快取'
  }
  return '歌詞檢視'
}

const MinimalAlbumPlaceholder: React.FC<{ size?: 'sm' | 'lg' }> = ({ size = 'lg' }) => {
  if (size === 'sm') {
    return (
      <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] text-[var(--pi-text-secondary)]">
        <Music2 className="h-3 w-3" />
      </div>
    )
  }

  return (
    <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] shadow-sm">
      <svg
        viewBox="0 0 64 64"
        className="h-10 w-10 text-[var(--pi-text-secondary)]"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="32" cy="32" r="26" stroke="currentColor" strokeOpacity="0.2" strokeWidth="1.5" />
        <circle cx="32" cy="32" r="19" stroke="currentColor" strokeOpacity="0.14" strokeWidth="1.2" />
        <circle
          cx="32"
          cy="32"
          r="10"
          fill="var(--pi-card-bg-strong)"
          stroke="currentColor"
          strokeOpacity="0.24"
          strokeWidth="1.5"
        />
        <circle cx="32" cy="32" r="3" fill="currentColor" fillOpacity="0.75" />
      </svg>
    </div>
  )
}

export const MicroSpectrumFive: React.FC<{ spectrum: number[]; playing: boolean }> = ({
  spectrum,
  playing
}) => {
  const smooth = useSmoothSpectrum(spectrum, playing)
  const indices = [0, 2, 4, 5, 7]

  return (
    <div
      data-testid="collapsed-spectrum"
      className="flex h-3.5 shrink-0 items-end gap-[2px]"
      aria-hidden="true"
    >
      {indices.map((bandIdx, idx) => {
        const level = playing
          ? Math.max(0.18, smooth[bandIdx] ?? 0.18)
          : Math.max(0.16, smooth[bandIdx] ?? 0)
        return (
          <span
            key={idx}
            style={{
              transform: `scaleY(${Math.min(1, Math.max(0.16, level)).toFixed(3)})`,
              transformOrigin: 'bottom center',
              backgroundColor: playing ? 'var(--pi-accent-bar)' : 'var(--pi-accent-bar-muted)'
            }}
            className="h-3.5 w-[2.5px] rounded-full will-change-transform"
          />
        )
      })}
    </div>
  )
}

const SpectrumEight: React.FC<{ spectrum: number[]; playing: boolean }> = ({
  spectrum,
  playing
}) => {
  const smooth = useSmoothSpectrum(spectrum, playing)

  return (
    <div
      data-testid="expanded-spectrum"
      className="flex h-7 shrink-0 items-end gap-[3px] px-1"
      aria-label="即時音訊頻譜"
    >
      {smooth.slice(0, 8).map((raw, idx) => {
        const level = playing ? Math.max(0.14, raw) : Math.max(0.12, raw)
        return (
          <span
            key={idx}
            style={{
              transform: `scaleY(${Math.min(1, Math.max(0.12, level)).toFixed(3)})`,
              transformOrigin: 'bottom center',
              backgroundColor: playing ? 'var(--pi-accent-bar)' : 'var(--pi-accent-bar-muted)'
            }}
            className="h-7 w-[3px] rounded-full will-change-transform"
          />
        )
      })}
    </div>
  )
}

export const CollapsedMediaStrip: React.FC<{
  media: MediaState
  lyrics?: LyricsState
  syncedLyricsEnabled?: boolean
  activeLyricOverride?: LyricLine | null
}> = ({ media, lyrics, syncedLyricsEnabled = true, activeLyricOverride }) => {
  const track = media.track
  const isPlaying = track?.status === 'playing'
  const hasSyncedLines = Boolean(
    syncedLyricsEnabled && lyrics && lyrics.status === 'synced' && lyrics.lines.length > 0
  )

  const [nowMs, setNowMs] = useState<number>(() => Date.now())

  useEffect(() => {
    if (activeLyricOverride !== undefined) return
    if (!track || !hasSyncedLines) return
    setNowMs(Date.now())
    if (!isPlaying) return
    const timerId = window.setInterval(() => {
      setNowMs(Date.now())
    }, 200)
    return () => {
      window.clearInterval(timerId)
    }
  }, [activeLyricOverride, track, hasSyncedLines, isPlaying])

  if (!media.hasMedia || !track) return null

  const activeLyric =
    activeLyricOverride !== undefined
      ? activeLyricOverride
      : hasSyncedLines && lyrics
        ? findActiveLyricLine(lyrics.lines, interpolateTrackPositionSec(track, nowMs))
        : null

  const displayText = activeLyric ? activeLyric.text : track.title
  const isShowingLyric = Boolean(activeLyric)
  const shouldMarquee = isPlaying && displayText.length > (isShowingLyric ? 15 : 9)

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {track.thumbnailDataUrl ? (
        <img
          src={track.thumbnailDataUrl}
          alt={track.title}
          className="h-5 w-5 shrink-0 rounded-full border border-[var(--pi-border)] object-cover"
        />
      ) : (
        <MinimalAlbumPlaceholder size="sm" />
      )}
      <div
        className={`relative min-w-0 flex-1 overflow-hidden ${shouldMarquee ? 'pure-marquee-mask' : ''}`}
      >
        {isShowingLyric && activeLyric ? (
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={`${activeLyric.timeSec}-${activeLyric.text}`}
              data-testid="collapsed-lyric-line"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className={`block text-[11.5px] font-medium leading-tight tracking-tight text-[var(--pi-text-primary)] ${
                shouldMarquee ? 'animate-pure-marquee' : 'truncate'
              }`}
            >
              {activeLyric.text}
            </motion.span>
          </AnimatePresence>
        ) : (
          <span
            data-testid="collapsed-media-title"
            className={`block text-[12px] font-medium leading-none tracking-tight text-[var(--pi-text-primary)] ${
              shouldMarquee ? 'animate-pure-marquee' : 'truncate'
            }`}
          >
            {track.title}
          </span>
        )}
      </div>
      <MicroSpectrumFive spectrum={media.spectrum} playing={isPlaying} />
    </div>
  )
}

interface MediaViewProps {
  media: MediaState
  displayPositionSec: number
  lyrics: LyricsState
  syncedLyricsEnabled: boolean
  onToggleSyncedLyrics: () => void
  fullLyricsOpen: boolean
  onToggleFullLyrics: () => void
  onCloseFullLyrics: () => void
  audioSystem: AudioSystemState
  mixerOpen: boolean
  onToggleMixer: () => void
  onRefreshAudio: () => void
  onSetSessionVolume: (pid: number, volume: number) => void
  onToggleSessionMute: (pid: number) => void
  onSelectOutputDevice: (deviceId: string) => void
  onToggleMicMute: () => void
  onSelectSession: (sessionKey: string | null) => void
  onControl: (input: MediaControlInput) => void
  onReconnect: () => void
  onOpenDiagnostics?: () => void
  onFocusLockChange: (locked: boolean) => void
}

export const MediaView: React.FC<MediaViewProps> = ({
  media,
  displayPositionSec,
  lyrics,
  syncedLyricsEnabled,
  onToggleSyncedLyrics,
  fullLyricsOpen,
  onToggleFullLyrics,
  onCloseFullLyrics,
  audioSystem,
  mixerOpen,
  onToggleMixer,
  onRefreshAudio,
  onSetSessionVolume,
  onToggleSessionMute,
  onSelectOutputDevice,
  onToggleMicMute,
  onSelectSession,
  onControl,
  onReconnect,
  onOpenDiagnostics,
  onFocusLockChange
}) => {
  const track = media.track
  const isPlaying = track?.status === 'playing'

  const [draggingPosSec, setDraggingPosSec] = useState<number | null>(null)
  const [autoFollowPaused, setAutoFollowPaused] = useState(false)

  const progressBarRef = useRef<HTMLDivElement | null>(null)
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null)
  const lyricItemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const manualScrollTimerRef = useRef<number | null>(null)

  const hasSyncedLyrics = lyrics.status === 'synced' && lyrics.lines.length > 0
  const hasPlainLyrics = lyrics.status === 'plain' && lyrics.plainLines.length > 0
  const hasAnyLyrics = hasSyncedLyrics || hasPlainLyrics

  // 清除手動捲動暫停計時器
  useEffect(() => {
    return () => {
      if (manualScrollTimerRef.current !== null) {
        window.clearTimeout(manualScrollTimerRef.current)
      }
    }
  }, [])

  // 關閉完整歌詞或無歌詞時重置自動跟隨狀態
  useEffect(() => {
    if (!fullLyricsOpen || !hasAnyLyrics) {
      setAutoFollowPaused(false)
      if (manualScrollTimerRef.current !== null) {
        window.clearTimeout(manualScrollTimerRef.current)
        manualScrollTimerRef.current = null
      }
    }
  }, [fullLyricsOpen, hasAnyLyrics])

  const defaultOutputDevice = audioSystem.outputDevices.find((d) => d.isDefault)
  const effectivePosSec = draggingPosSec !== null ? draggingPosSec : displayPositionSec
  const durationSec = Math.max(0, track?.durationSec ?? 0)
  const progressRatio = durationSec > 0 ? Math.max(0, Math.min(1, effectivePosSec / durationSec)) : 0
  const activeLyricIndex = hasSyncedLyrics ? findActiveLyricIndex(lyrics.lines, effectivePosSec) : -1

  const scrollActiveLineToCenter = useCallback((index: number, behavior: ScrollBehavior = 'smooth') => {
    const container = lyricsScrollRef.current
    const targetEl = index >= 0 ? lyricItemRefs.current[index] : null
    if (!container || !targetEl) return
    const targetTop = targetEl.offsetTop - container.clientHeight / 2 + targetEl.clientHeight / 2
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior
    })
  }, [])

  // 開啟完整歌詞或當前歌詞句變更時自動捲動至視窗中央
  useEffect(() => {
    if (!fullLyricsOpen || !hasSyncedLyrics || autoFollowPaused || activeLyricIndex < 0) return
    scrollActiveLineToCenter(activeLyricIndex, 'smooth')
  }, [fullLyricsOpen, hasSyncedLyrics, autoFollowPaused, activeLyricIndex, scrollActiveLineToCenter])

  // 初次開啟完整歌詞面板時立即對齊目前播放句
  useEffect(() => {
    if (!fullLyricsOpen || !hasSyncedLyrics || activeLyricIndex < 0) return
    const rafId = window.requestAnimationFrame(() => {
      scrollActiveLineToCenter(activeLyricIndex, 'auto')
    })
    return () => window.cancelAnimationFrame(rafId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullLyricsOpen])

  const pauseAutoFollowTemporarily = useCallback(() => {
    if (!hasSyncedLyrics) return
    setAutoFollowPaused(true)
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current)
    }
    manualScrollTimerRef.current = window.setTimeout(() => {
      manualScrollTimerRef.current = null
      setAutoFollowPaused(false)
    }, MANUAL_SCROLL_RESUME_MS)
  }, [hasSyncedLyrics])

  const handleResumeAutoFollow = useCallback(() => {
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current)
      manualScrollTimerRef.current = null
    }
    setAutoFollowPaused(false)
    if (activeLyricIndex >= 0) {
      scrollActiveLineToCenter(activeLyricIndex, 'smooth')
    }
  }, [activeLyricIndex, scrollActiveLineToCenter])

  const handleLyricLineSeek = useCallback(
    (line: LyricLine, idx: number) => {
      if (!track?.canSeek) return
      if (manualScrollTimerRef.current !== null) {
        window.clearTimeout(manualScrollTimerRef.current)
        manualScrollTimerRef.current = null
      }
      setAutoFollowPaused(false)
      onControl({ action: 'seek', positionSec: line.timeSec })
      scrollActiveLineToCenter(idx, 'smooth')
    },
    [track?.canSeek, onControl, scrollActiveLineToCenter]
  )

  const computeSeekSeconds = (clientX: number): number => {
    const bar = progressBarRef.current
    if (!bar || durationSec <= 0) return 0
    const rect = bar.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
    return Math.round(ratio * durationSec * 10) / 10
  }

  const handleProgressPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!track?.canSeek || durationSec <= 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    setDraggingPosSec(computeSeekSeconds(event.clientX))
  }

  const handleProgressPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (draggingPosSec === null) return
    setDraggingPosSec(computeSeekSeconds(event.clientX))
  }

  const handleProgressPointerUp = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (draggingPosSec === null) return
    const targetSec = computeSeekSeconds(event.clientX)
    setDraggingPosSec(null)
    onControl({ action: 'seek', positionSec: targetSec })
  }

  // 展開態「完整歌詞」專屬檢視區
  if (fullLyricsOpen && media.hasMedia && track && hasAnyLyrics) {
    return (
      <div
        data-testid="full-lyrics-panel"
        className="flex h-full flex-col gap-2 px-0.5"
      >
        {/* 頂部返回主控、曲名與極細微來源標籤 */}
        <div className="flex shrink-0 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              data-testid="full-lyrics-back-btn"
              onClick={onCloseFullLyrics}
              title="返回媒體主控區"
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
            >
              <ArrowLeft className="h-3 w-3" />
              返回主控
            </button>
            <div className="min-w-0 flex-1">
              <p
                className="truncate text-[12px] font-semibold leading-tight text-[var(--pi-text-strong)]"
                title={track.title}
              >
                {track.title}
              </p>
              <p className="truncate text-[10px] leading-tight text-[var(--pi-text-muted)]">
                {track.artist}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span
              data-testid="full-lyrics-source-badge"
              className="rounded-full border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] px-2 py-0.5 text-[9.5px] font-medium text-[var(--pi-text-muted)]"
            >
              {getLyricsSourceBadgeText(lyrics)}
            </span>
            <button
              type="button"
              data-testid="full-lyrics-play-toggle"
              onClick={() => onControl({ action: 'toggle' })}
              title={isPlaying ? '暫停' : '播放'}
              aria-label={isPlaying ? '暫停' : '播放'}
              style={{
                backgroundColor: 'var(--pi-btn-primary-bg)',
                color: 'var(--pi-btn-primary-text)'
              }}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full shadow-sm transition hover:opacity-90"
            >
              {isPlaying ? (
                <Pause className="h-3 w-3 fill-current" />
              ) : (
                <Play className="ml-0.5 h-3 w-3 fill-current" />
              )}
            </button>
          </div>
        </div>

        {/* 可捲動完整歌詞清單（支援自動置中跟隨、手動捲動暫停 3 秒、點擊任一句直接跳轉） */}
        <div className="relative min-h-0 flex-1">
          <div
            ref={lyricsScrollRef}
            data-testid="full-lyrics-scroll-container"
            onWheel={pauseAutoFollowTemporarily}
            onTouchMove={pauseAutoFollowTemporarily}
            onPointerDown={(e) => {
              // 僅在使用者實際按住容器捲軸拖曳時暫停自動跟隨，單純滑鼠 hover 或點擊歌詞句不誤鎖
              if (e.target === e.currentTarget) {
                pauseAutoFollowTemporarily()
              }
            }}
            className="pure-scroll h-full overflow-y-auto rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] px-2 py-2.5"
          >
            {hasSyncedLyrics ? (
              <div className="space-y-1 pb-6 pt-2">
                {lyrics.lines.map((line, idx) => {
                  const isActive = idx === activeLyricIndex
                  const isPast = activeLyricIndex >= 0 && idx < activeLyricIndex
                  return (
                    <button
                      key={`${idx}-${line.timeSec}`}
                      ref={(el) => {
                        lyricItemRefs.current[idx] = el
                      }}
                      type="button"
                      data-testid={`lyric-line-${idx}`}
                      data-time-sec={line.timeSec}
                      data-active={String(isActive)}
                      disabled={!track.canSeek}
                      onClick={() => handleLyricLineSeek(line, idx)}
                      title={
                        track.canSeek
                          ? `點擊跳轉至 ${formatDurationSeconds(line.timeSec)}`
                          : '目前播放程式不支援進度跳轉'
                      }
                      className={`group flex w-full items-start gap-2 rounded-[10px] px-2.5 py-1.5 text-left transition-all duration-150 ${
                        isActive
                          ? 'border border-[var(--pi-border-strong)] bg-[var(--pi-pill-active-bg)] text-[var(--pi-text-strong)] shadow-sm'
                          : isPast
                            ? 'border border-transparent text-[var(--pi-text-muted)] hover:bg-[var(--pi-subtle-bg)] hover:text-[var(--pi-text-primary)]'
                            : 'border border-transparent text-[var(--pi-text-secondary)] hover:bg-[var(--pi-subtle-bg)] hover:text-[var(--pi-text-strong)]'
                      } ${track.canSeek ? 'cursor-pointer' : 'cursor-default'}`}
                    >
                      <span
                        className={`mt-0.5 w-9 shrink-0 font-mono text-[10px] tabular-nums ${
                          isActive
                            ? 'font-semibold text-[var(--pi-text-primary)]'
                            : 'text-[var(--pi-text-faint)]'
                        }`}
                      >
                        {formatDurationSeconds(line.timeSec)}
                      </span>
                      <span
                        className={`min-w-0 flex-1 leading-snug ${
                          isActive ? 'text-[12.5px] font-semibold' : 'text-[11.5px] font-normal'
                        }`}
                      >
                        {line.text}
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div data-testid="full-lyrics-plain-content" className="space-y-1.5 px-2 py-1">
                <p className="mb-2 text-[10px] text-[var(--pi-text-muted)]">
                  此曲目目前僅提供純文字歌詞，可自由上下捲動閱讀
                </p>
                {lyrics.plainLines.map((lineText, idx) => (
                  <p
                    key={idx}
                    className="text-[12px] leading-relaxed text-[var(--pi-text-primary)]"
                  >
                    {lineText}
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* 手動瀏覽其他段落時顯示「回到目前進度」微按鈕 */}
          <AnimatePresence>
            {autoFollowPaused && hasSyncedLyrics && activeLyricIndex >= 0 && (
              <motion.button
                key="resume-follow-btn"
                type="button"
                data-testid="full-lyrics-resume-follow-btn"
                initial={{ opacity: 0, y: 6, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.94 }}
                transition={{ duration: 0.16 }}
                onClick={handleResumeAutoFollow}
                style={{
                  backgroundColor: 'var(--pi-btn-primary-bg)',
                  color: 'var(--pi-btn-primary-text)'
                }}
                className="absolute bottom-2.5 right-3 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-semibold shadow-md transition hover:opacity-90"
              >
                <Crosshair className="h-3 w-3" />
                回到目前進度
              </motion.button>
            )}
          </AnimatePresence>
        </div>

        {/* 底部精簡播放進度列 */}
        <div className="shrink-0 px-0.5">
          <div
            ref={progressBarRef}
            data-testid="full-lyrics-progress-bar"
            role="slider"
            aria-label="播放進度"
            aria-valuemin={0}
            aria-valuemax={Math.round(durationSec)}
            aria-valuenow={Math.round(effectivePosSec)}
            onPointerDown={handleProgressPointerDown}
            onPointerMove={handleProgressPointerMove}
            onPointerUp={handleProgressPointerUp}
            onPointerCancel={() => setDraggingPosSec(null)}
            className={`group relative flex h-3.5 items-center ${
              track.canSeek && durationSec > 0 ? 'cursor-pointer' : 'cursor-default'
            }`}
          >
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--pi-track-bg)]">
              <div
                style={{
                  width: `${(progressRatio * 100).toFixed(2)}%`,
                  backgroundColor: 'var(--pi-accent-bar)'
                }}
                className="h-full rounded-full transition-[width] duration-100 ease-out"
              />
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] font-medium tabular-nums text-[var(--pi-text-muted)]">
            <span data-testid="full-lyrics-current-time">{formatDurationSeconds(effectivePosSec)}</span>
            <span>{formatDurationSeconds(durationSec)}</span>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div data-testid="media-view" className="flex h-full flex-col justify-between gap-2 px-0.5">
      {/* 主媒體控制卡片 */}
      {!media.hasMedia || !track ? (
        <div
          data-testid="media-empty-state"
          className="flex flex-1 flex-col items-center justify-center rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] px-4 py-3 text-center"
        >
          <div
            style={
              media.bridgeStatus === 'disconnected'
                ? {
                    backgroundColor: 'var(--pi-badge-err-bg)',
                    color: 'var(--pi-badge-err-text)',
                    borderColor: 'var(--pi-badge-err-border)'
                  }
                : undefined
            }
            className={`mb-2 flex h-10 w-10 items-center justify-center rounded-[12px] border shadow-sm ${
              media.bridgeStatus === 'disconnected'
                ? ''
                : 'border-[var(--pi-border)] bg-[var(--pi-card-bg-strong)] text-[var(--pi-text-muted)]'
            }`}
          >
            <Disc3 className="h-5 w-5" />
          </div>
          <p className="text-[13px] font-semibold text-[var(--pi-text-strong)]">
            {media.bridgeStatus === 'disconnected'
              ? '媒體橋接未連線'
              : media.bridgeStatus === 'reconnecting'
                ? '正在連線媒體橋接…'
                : '目前沒有播放中的媒體'}
          </p>
          <p className="mt-0.5 line-clamp-2 max-w-[360px] text-[11px] text-[var(--pi-text-muted)]">
            {media.bridgeStatus === 'disconnected'
              ? media.errorMessage || '無法啟動 Windows 原生媒體橋接，請前往系統診斷檢視詳細錯誤'
              : media.bridgeStatus === 'reconnecting'
                ? '正在初始化 Windows SMTC 與 WASAPI 音訊服務'
                : '播放 Spotify、YouTube 或其他媒體時將自動同步'}
          </p>
          <div className="mt-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={onReconnect}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--pi-border)] bg-[var(--pi-card-bg-strong)] px-3 py-1 text-[11px] font-medium text-[var(--pi-text-primary)] shadow-sm transition hover:bg-[var(--pi-subtle-bg-hover)]"
            >
              <RefreshCw className="h-3 w-3" />
              重新連線媒體橋接
            </button>
            {media.bridgeStatus === 'disconnected' && onOpenDiagnostics && (
              <button
                type="button"
                data-testid="media-open-diagnostics-btn"
                onClick={onOpenDiagnostics}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--pi-btn-primary-bg)] px-3 py-1 text-[11px] font-medium text-[var(--pi-btn-primary-text)] shadow-sm transition hover:opacity-90"
              >
                檢視系統診斷
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 flex-col justify-between">
          <div className="flex items-center gap-3">
            {track.thumbnailDataUrl ? (
              <img
                src={track.thumbnailDataUrl}
                alt={track.title}
                className="h-14 w-14 shrink-0 rounded-[14px] border border-[var(--pi-border)] object-cover shadow-sm"
              />
            ) : (
              <MinimalAlbumPlaceholder size="lg" />
            )}

            <div className="min-w-0 flex-1">
              {media.sessions.length >= 2 ? (
                <div
                  data-testid="media-source-switcher"
                  className="flex flex-wrap items-center gap-1"
                >
                  {media.sessions.map((session) => {
                    const isSessionPlaying = session.status === 'playing'
                    return (
                      <button
                        key={session.sessionKey}
                        type="button"
                        data-testid={`media-source-pill-${session.sessionKey}`}
                        data-active={String(session.isActive)}
                        onClick={() => onSelectSession(session.sessionKey)}
                        title={`${session.sourceApp} · ${session.title}（${isSessionPlaying ? '播放中' : '已暫停'}）`}
                        className={`inline-flex max-w-[116px] items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                          session.isActive
                            ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)] shadow-sm'
                            : 'bg-[var(--pi-subtle-bg)] text-[var(--pi-text-secondary)] hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            isSessionPlaying
                              ? 'bg-emerald-400'
                              : session.isActive
                                ? 'bg-current opacity-55'
                                : 'bg-[var(--pi-text-faint)]'
                          }`}
                        />
                        <span className="truncate">{session.sourceApp}</span>
                      </button>
                    )
                  })}
                  {media.selectedSessionKey !== null && (
                    <button
                      type="button"
                      data-testid="media-source-auto-btn"
                      onClick={() => onSelectSession(null)}
                      title="恢復自動跟隨正在播放的來源"
                      className="inline-flex items-center rounded-full border border-[var(--pi-border)] bg-[var(--pi-card-bg)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--pi-text-muted)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
                    >
                      自動
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--pi-text-secondary)]">
                    {track.sourceApp}
                  </span>
                  {media.bridgeStatus === 'mock' && track.sourceApp !== '模擬媒體' && (
                    <span
                      style={{
                        backgroundColor: 'var(--pi-badge-info-bg)',
                        color: 'var(--pi-badge-info-text)'
                      }}
                      className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium"
                    >
                      模擬模式
                    </span>
                  )}
                </div>
              )}
              <h2
                data-testid="media-track-title"
                className="mt-0.5 truncate text-[14.5px] font-semibold leading-snug tracking-tight text-[var(--pi-text-strong)]"
                title={track.title}
              >
                {track.title}
              </h2>
              <p
                data-testid="media-track-artist"
                className="truncate text-[11.5px] text-[var(--pi-text-muted)]"
                title={track.album ? `${track.artist} — ${track.album}` : track.artist}
              >
                {track.album ? `${track.artist} · ${track.album}` : track.artist}
              </p>
            </div>

            <SpectrumEight spectrum={media.spectrum} playing={isPlaying} />
          </div>

          {/* 可拖曳進度條 */}
          <div className="mt-2">
            <div
              ref={progressBarRef}
              data-testid="media-progress-bar"
              role="slider"
              aria-label="播放進度"
              aria-valuemin={0}
              aria-valuemax={Math.round(durationSec)}
              aria-valuenow={Math.round(effectivePosSec)}
              onPointerDown={handleProgressPointerDown}
              onPointerMove={handleProgressPointerMove}
              onPointerUp={handleProgressPointerUp}
              onPointerCancel={() => setDraggingPosSec(null)}
              className={`group relative flex h-4 items-center ${
                track.canSeek && durationSec > 0 ? 'cursor-pointer' : 'cursor-default'
              }`}
            >
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--pi-track-bg)]">
                <div
                  style={{
                    width: `${(progressRatio * 100).toFixed(2)}%`,
                    backgroundColor: 'var(--pi-accent-bar)'
                  }}
                  className="h-full rounded-full transition-[width] duration-100 ease-out"
                />
              </div>
              {track.canSeek && durationSec > 0 && (
                <span
                  style={{
                    left: `${(progressRatio * 100).toFixed(2)}%`,
                    backgroundColor: 'var(--pi-slider-thumb-bg)',
                    borderColor: 'var(--pi-slider-thumb-border)'
                  }}
                  className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 opacity-0 shadow-sm transition-opacity group-hover:opacity-100"
                />
              )}
            </div>
            <div className="flex items-center justify-between text-[10.5px] font-medium tabular-nums text-[var(--pi-text-muted)]">
              <span data-testid="media-current-time">{formatDurationSeconds(effectivePosSec)}</span>
              <span>{formatDurationSeconds(durationSec)}</span>
            </div>
          </div>

          {/* 播放控制、展開完整歌詞與收合態動態歌詞快速切換 */}
          <div className="relative mt-0.5 flex items-center justify-center gap-4">
            {hasAnyLyrics && (
              <button
                type="button"
                data-testid="media-full-lyrics-btn"
                onClick={onToggleFullLyrics}
                title="開啟完整同步歌詞檢視與點擊跳轉"
                aria-label="檢視完整歌詞"
                className="absolute left-1 inline-flex h-7 items-center gap-1 rounded-full border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] px-2.5 text-[11px] font-semibold text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
              >
                <AlignLeft className="h-3 w-3 text-[var(--pi-text-muted)]" />
                <span>完整歌詞</span>
              </button>
            )}

            <button
              type="button"
              data-testid="media-prev-btn"
              disabled={!track.canPrevious}
              onClick={() => onControl({ action: 'previous' })}
              title="上一首"
              aria-label="上一首"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--pi-text-secondary)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)] disabled:opacity-35"
            >
              <SkipBack className="h-[17px] w-[17px]" />
            </button>

            <button
              type="button"
              data-testid="media-toggle-btn"
              onClick={() => onControl({ action: 'toggle' })}
              title={isPlaying ? '暫停' : '播放'}
              aria-label={isPlaying ? '暫停' : '播放'}
              style={{
                backgroundColor: 'var(--pi-btn-primary-bg)',
                color: 'var(--pi-btn-primary-text)'
              }}
              className="flex h-10 w-10 items-center justify-center rounded-full shadow-md transition hover:scale-[1.04] active:scale-[0.97]"
            >
              {isPlaying ? (
                <Pause className="h-[17px] w-[17px] fill-current" />
              ) : (
                <Play className="ml-0.5 h-[17px] w-[17px] fill-current" />
              )}
            </button>

            <button
              type="button"
              data-testid="media-next-btn"
              disabled={!track.canNext}
              onClick={() => onControl({ action: 'next' })}
              title="下一首"
              aria-label="下一首"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--pi-text-secondary)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)] disabled:opacity-35"
            >
              <SkipForward className="h-[17px] w-[17px]" />
            </button>

            <button
              type="button"
              data-testid="media-lyrics-toggle-btn"
              aria-pressed={syncedLyricsEnabled}
              onClick={onToggleSyncedLyrics}
              title={
                syncedLyricsEnabled
                  ? lyrics.status === 'synced'
                    ? '顯示／隱藏收合態動態歌詞（目前已有同步歌詞）'
                    : '顯示／隱藏收合態動態歌詞（已開啟）'
                  : '顯示／隱藏收合態動態歌詞（目前停用）'
              }
              aria-label="顯示／隱藏收合態動態歌詞"
              style={
                syncedLyricsEnabled
                  ? {
                      backgroundColor: 'var(--pi-btn-primary-bg)',
                      color: 'var(--pi-btn-primary-text)'
                    }
                  : undefined
              }
              className={`absolute right-1 inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition ${
                syncedLyricsEnabled
                  ? 'shadow-sm hover:opacity-90'
                  : 'border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] text-[var(--pi-text-muted)] hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]'
              }`}
            >
              <span>詞</span>
              {syncedLyricsEnabled && lyrics.status === 'synced' && (
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              )}
            </button>
          </div>
        </div>
      )}

      {/* 底部：應用程式混音入口與麥克風一鍵靜音 */}
      <div className="flex min-h-0 flex-col gap-1.5">
        <div className="flex shrink-0 items-center justify-between gap-2 rounded-[12px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] px-2.5 py-1.5">
          <button
            type="button"
            data-testid="audio-mixer-toggle-btn"
            onClick={() => {
              if (!mixerOpen) onRefreshAudio()
              onToggleMixer()
            }}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] font-semibold text-[var(--pi-text-primary)] transition hover:text-[var(--pi-text-strong)]"
          >
            <Sliders className="h-3.5 w-3.5 shrink-0 text-[var(--pi-text-muted)]" />
            <span className="shrink-0">應用程式混音</span>
            <span className="rounded-full bg-[var(--pi-subtle-bg)] px-1.5 py-0.5 text-[10px] tabular-nums text-[var(--pi-text-secondary)]">
              {audioSystem.sessions.length}
            </span>
            {defaultOutputDevice && (
              <span className="truncate text-[10.5px] font-normal text-[var(--pi-text-muted)]">
                · {defaultOutputDevice.name}
              </span>
            )}
            {mixerOpen ? (
              <ChevronUp className="ml-auto h-3.5 w-3.5 shrink-0 text-[var(--pi-text-muted)]" />
            ) : (
              <ChevronDown className="ml-auto h-3.5 w-3.5 shrink-0 text-[var(--pi-text-muted)]" />
            )}
          </button>

          <span className="h-3.5 w-[1px] shrink-0 bg-[var(--pi-divider)]" />

          <button
            type="button"
            data-testid="media-mic-btn"
            disabled={!audioSystem.mic.available}
            onClick={onToggleMicMute}
            title={
              !audioSystem.mic.available
                ? '未偵測到麥克風裝置'
                : audioSystem.mic.muted
                  ? `點擊開啟麥克風（${audioSystem.mic.deviceName || '預設麥克風'}）`
                  : `點擊靜音麥克風（${audioSystem.mic.deviceName || '預設麥克風'}）`
            }
            style={
              audioSystem.mic.muted
                ? {
                    backgroundColor: 'var(--pi-badge-err-bg)',
                    color: 'var(--pi-badge-err-text)',
                    borderColor: 'var(--pi-badge-err-border)'
                  }
                : undefined
            }
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition disabled:opacity-40 ${
              audioSystem.mic.muted
                ? 'border'
                : 'bg-[var(--pi-subtle-bg)] text-[var(--pi-text-primary)] hover:bg-[var(--pi-subtle-bg-hover)]'
            }`}
          >
            {audioSystem.mic.muted ? (
              <>
                <MicOff className="h-3 w-3" />
                麥克風靜音
              </>
            ) : (
              <>
                <Mic className="h-3 w-3" />
                麥克風開啟
              </>
            )}
          </button>
        </div>

        {/* 可摺疊：輸出裝置切換 + 分程式音量混音抽屜 */}
        <AnimatePresence initial={false}>
          {mixerOpen && (
            <motion.div
              key="audio-mixer-drawer"
              data-testid="audio-mixer-panel"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="flex max-h-[144px] flex-col gap-1.5 rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg-strong)] p-2.5"
            >
              {/* 頂部輸出裝置下拉切換 */}
              <div className="flex shrink-0 items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <Headphones className="h-3.5 w-3.5 shrink-0 text-[var(--pi-text-muted)]" />
                  {audioSystem.canSwitchOutput && audioSystem.outputDevices.length > 0 ? (
                    <select
                      data-testid="audio-output-select"
                      aria-label="音訊輸出裝置"
                      value={defaultOutputDevice?.id ?? audioSystem.outputDevices[0]?.id ?? ''}
                      onChange={(e) => onSelectOutputDevice(e.target.value)}
                      onFocus={() => onFocusLockChange(true)}
                      onBlur={() => onFocusLockChange(false)}
                      className="min-w-0 flex-1 truncate rounded-lg border border-[var(--pi-border-strong)] bg-[var(--pi-input-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--pi-text-primary)] outline-none"
                    >
                      {audioSystem.outputDevices.map((dev) => (
                        <option key={dev.id} value={dev.id}>
                          {dev.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="truncate text-[11px] font-medium text-[var(--pi-text-secondary)]">
                      {defaultOutputDevice?.name ?? '系統預設音訊輸出'}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onRefreshAudio}
                  title="重新整理音訊工作階段"
                  aria-label="重新整理音訊工作階段"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[var(--pi-text-muted)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
              </div>

              {audioSystem.outputSwitchMessage && (
                <p
                  style={{ color: 'var(--pi-badge-warn-text)' }}
                  className="text-[10px] font-medium"
                >
                  {audioSystem.outputSwitchMessage}
                </p>
              )}

              {/* 分程式獨立音量滑桿列表 */}
              {audioSystem.sessions.length === 0 ? (
                <p className="py-2 text-center text-[11px] text-[var(--pi-text-muted)]">
                  目前沒有活躍的應用程式音訊工作階段
                </p>
              ) : (
                <div className="pure-scroll min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
                  {audioSystem.sessions.map((session) => (
                    <div
                      key={session.sessionId}
                      data-testid="audio-session-row"
                      className="flex items-center gap-2 text-[11px]"
                    >
                      <button
                        type="button"
                        data-testid={`audio-session-mute-${session.pid}`}
                        onClick={() => onToggleSessionMute(session.pid)}
                        title={session.muted ? `解除 ${session.name} 靜音` : `靜音 ${session.name}`}
                        aria-label={`切換 ${session.name} 靜音`}
                        style={
                          session.muted
                            ? {
                                backgroundColor: 'var(--pi-badge-err-bg)',
                                color: 'var(--pi-badge-err-text)'
                              }
                            : undefined
                        }
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md transition ${
                          session.muted
                            ? ''
                            : 'text-[var(--pi-text-muted)] hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]'
                        }`}
                      >
                        {session.muted ? (
                          <VolumeX className="h-3 w-3" />
                        ) : (
                          <Volume2 className="h-3 w-3" />
                        )}
                      </button>

                      <span
                        className="w-[88px] shrink-0 truncate font-medium text-[var(--pi-text-primary)]"
                        title={session.name}
                      >
                        {session.name}
                      </span>

                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={2}
                        data-testid={`audio-session-slider-${session.pid}`}
                        aria-label={`${session.name} 音量`}
                        value={session.muted ? 0 : session.volume}
                        onChange={(e) => onSetSessionVolume(session.pid, Number(e.target.value))}
                        className="pure-slider flex-1"
                      />

                      <span className="w-8 shrink-0 text-right font-semibold tabular-nums text-[var(--pi-text-muted)]">
                        {session.muted ? '靜音' : `${session.volume}%`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
