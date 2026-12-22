import React, { useCallback, useEffect, useRef, useState } from 'react'
import { MotionConfig } from 'framer-motion'
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  BatteryCharging,
  BatteryMedium,
  BatteryWarning,
  CheckCircle2,
  ClipboardCheck,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Cpu,
  FolderOpen,
  Headphones,
  Image as ImageIcon,
  Inbox,
  Link2,
  Mic,
  MicOff,
  Moon,
  Sun,
  Thermometer,
  Volume1,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import type { CommandResultItem } from '@shared/commandEngine'
import { formatFileSize } from '@shared/formatters'
import { matchesLocalHotkey } from '@shared/hotkeys'
import {
  DRAG_APPROACH_CANCEL_RECOVERY_MS,
  resolveCollapsedHudPriority
} from '@shared/hudPriority'
import { resolveCollapsedVisualStage } from '@shared/islandStateMachine'
import { findActiveLyricLine } from '@shared/lyricsParser'
import {
  PLAYBACK_CLOCK_TICK_MS,
  applyExplicitSeekToAnchor,
  computeAnchoredPositionSec,
  reconcilePlaybackAnchor,
  type PlaybackAnchor
} from '@shared/playbackClock'
import { getNextThemeMode } from '@shared/themeEngine'
import {
  DEFAULT_AUDIO_SYSTEM_STATE,
  DEFAULT_DOWNLOAD_STATE,
  DEFAULT_LYRICS_STATE,
  DEFAULT_MEDIA_STATE,
  DEFAULT_SETTINGS,
  DEFAULT_TELEMETRY_STATE,
  DEFAULT_THEME_RUNTIME_STATE,
  DEFAULT_TIMER_STATE,
  DEFAULT_VOLUME_STATE,
  DEFAULT_WEATHER_STATE,
  type AppSettings,
  type AppSettingsPatch,
  type AudioSystemState,
  type BluetoothHudEvent,
  type ClipboardSuggestion,
  type DisplayInfo,
  type DownloadCompletedEvent,
  type DownloadState,
  type HotkeyStatusEntry,
  type LyricsState,
  type MediaControlInput,
  type MediaState,
  type NotesState,
  type PowerHudEvent,
  type ShelfItem,
  type TelemetryState,
  type ThemeRuntimeState,
  type TimerState,
  type VolumeState,
  type WeatherCity,
  type WeatherCondition,
  type WeatherState
} from '@shared/types'
import { formatIdleClock } from '@shared/weatherClock'
import { VolumeWheelController } from '@shared/volumeWheel'
import { CommandBar } from './components/CommandBar'
import { IslandShell, type CollapsedVariant } from './components/IslandShell'
import { CollapsedMediaStrip, MediaView } from './components/MediaView'
import { NotesView } from './components/NotesView'
import { SettingsView } from './components/SettingsView'
import { ShelfView } from './components/ShelfView'
import { CollapsedTimerChip, TimerView } from './components/TimerView'
import { UserGuideView } from './components/UserGuideView'
import { useAmbientMixer } from './hooks/useAmbientMixer'
import { useAudioChime } from './hooks/useAudioChime'
import { useHitRegion } from './hooks/useHitRegion'
import { useIslandStateMachine } from './hooks/useIslandStateMachine'
import { useWindowDrag } from './hooks/useWindowDrag'

const VOLUME_HUD_DURATION_MS = 1200
const MIC_HUD_DURATION_MS = 1200
const CLIPBOARD_TOAST_DURATION_MS = 3000
const DOWNLOAD_COMPLETE_HUD_DURATION_MS = 4000
const POWER_HUD_DURATION_MS = 3000
const LOW_BATTERY_HUD_DURATION_MS = 4000
const BLUETOOTH_HUD_DURATION_MS = 3000
const DROP_FEEDBACK_DURATION_MS = 1200

function extractFilePathsFromUriList(uriList: string): string[] {
  const paths: string[] = []
  for (const rawLine of uriList.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || !line.toLowerCase().startsWith('file://')) {
      continue
    }
    try {
      const parsed = new URL(line)
      let decoded = decodeURIComponent(parsed.pathname)
      if (/^\/[A-Za-z]:\//.test(decoded)) {
        decoded = decoded.slice(1).replace(/\//g, '\\')
      }
      if (decoded) {
        paths.push(decoded)
      }
    } catch {
      // 忽略無效 URI
    }
  }
  return paths
}

export const App: React.FC = () => {
  const shellRef = useRef<HTMLDivElement | null>(null)
  const dragDepthRef = useRef(0)
  const internalDragRef = useRef(false)
  const internalDragResetTimerRef = useRef<number | null>(null)
  const volumeHudTimerRef = useRef<number | null>(null)
  const expandedVolumeTimerRef = useRef<number | null>(null)
  const micHudTimerRef = useRef<number | null>(null)
  const clipboardToastTimerRef = useRef<number | null>(null)
  const powerHudTimerRef = useRef<number | null>(null)
  const bluetoothHudTimerRef = useRef<number | null>(null)
  const downloadHudTimerRef = useRef<number | null>(null)
  const downloadHudRemainingRef = useRef<number>(DOWNLOAD_COMPLETE_HUD_DURATION_MS)
  const downloadHudStartedAtRef = useRef<number>(0)
  const dragApproachCancelTimerRef = useRef<number | null>(null)
  const dropFeedbackTimerRef = useRef<number | null>(null)
  const islandModeRef = useRef<string>('collapsed')
  const collapsedVariantRef = useRef<CollapsedVariant>('default')
  const isDraggingWindowRef = useRef(false)
  const volumeWheelRef = useRef<VolumeWheelController | null>(null)
  const wheelTrackCooldownRef = useRef<number>(0)
  const isRecordingHotkeyRef = useRef(false)

  const [media, setMedia] = useState<MediaState>(DEFAULT_MEDIA_STATE)
  const [lyrics, setLyrics] = useState<LyricsState>(DEFAULT_LYRICS_STATE)
  const [weather, setWeather] = useState<WeatherState>(DEFAULT_WEATHER_STATE)
  const [idleClockNowMs, setIdleClockNowMs] = useState<number>(() => Date.now())
  const [downloadState, setDownloadState] = useState<DownloadState>(DEFAULT_DOWNLOAD_STATE)
  const [downloadCompleted, setDownloadCompleted] = useState<DownloadCompletedEvent | null>(null)
  const [downloadCompletedAt, setDownloadCompletedAt] = useState(0)
  const [downloadHudHovered, setDownloadHudHovered] = useState(false)
  const [powerHud, setPowerHud] = useState<PowerHudEvent | null>(null)
  const [powerHudAt, setPowerHudAt] = useState(0)
  const [bluetoothHud, setBluetoothHud] = useState<BluetoothHudEvent | null>(null)
  const [bluetoothHudAt, setBluetoothHudAt] = useState(0)
  const [dropSuccessMessage, setDropSuccessMessage] = useState<string | null>(null)
  const [volume, setVolume] = useState<VolumeState>(DEFAULT_VOLUME_STATE)
  const [audioSystem, setAudioSystem] = useState<AudioSystemState>(DEFAULT_AUDIO_SYSTEM_STATE)
  const [telemetry, setTelemetry] = useState<TelemetryState>(DEFAULT_TELEMETRY_STATE)
  const [themeState, setThemeState] = useState<ThemeRuntimeState>(DEFAULT_THEME_RUNTIME_STATE)
  const [volumeHudVisible, setVolumeHudVisible] = useState(false)
  const [volumeHudAt, setVolumeHudAt] = useState(0)
  const [expandedVolumeVisible, setExpandedVolumeVisible] = useState(false)
  const [micHudMuted, setMicHudMuted] = useState<boolean | null>(null)
  const [micHudAt, setMicHudAt] = useState(0)
  const [clipboardSuggestion, setClipboardSuggestion] = useState<ClipboardSuggestion | null>(null)
  const [clipboardToastAt, setClipboardToastAt] = useState(0)
  const [shelfItems, setShelfItems] = useState<ShelfItem[]>([])
  const [notesState, setNotesState] = useState<NotesState | null>(null)
  const [notesAutoFocusToken, setNotesAutoFocusToken] = useState(0)
  const [timer, setTimer] = useState<TimerState>(DEFAULT_TIMER_STATE)
  const [mediaMixerOpen, setMediaMixerOpen] = useState(false)
  const [mediaFullLyricsOpen, setMediaFullLyricsOpen] = useState(false)
  const [timerAmbientOpen, setTimerAmbientOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [isShellHovered, setIsShellHovered] = useState(false)
  const [isDragSnapPreview, setIsDragSnapPreview] = useState(false)
  const playbackAnchorRef = useRef<PlaybackAnchor | null>(null)
  const [displayPositionSec, setDisplayPositionSec] = useState<number>(0)
  const lastMouseClientRef = useRef<{ x: number; y: number } | null>(null)
  const [commandResultCount, setCommandResultCount] = useState(5)
  const [settingsSection, setSettingsSection] = useState<
    'general' | 'hotkeys' | 'protection' | 'diagnostics'
  >('general')
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)
  const [hotkeyStatuses, setHotkeyStatuses] = useState<HotkeyStatusEntry[]>([])
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [appVersion, setAppVersion] = useState('1.0.1')

  const { playChime } = useAudioChime()
  const ambient = useAmbientMixer()
  const { triggerTimerCompleteFadeOut } = ambient
  const { isDraggingWindow, beginPotentialDrag, consumeSuppressedClick } = useWindowDrag()

  const {
    state: island,
    handlePointerEnter,
    handlePointerLeave,
    blockHoverExpandFor,
    notifyWheelActivity,
    selectTab,
    expandNow,
    collapseNow,
    toggleNow,
    openCommandBar,
    closeCommandBar,
    togglePin,
    setFocusLock,
    notifyDragEnter,
    notifyDragLeave,
    notifyDropCompleted,
    triggerPulse
  } = useIslandStateMachine({
    autoCollapseDelayMs: settings.autoCollapseDelayMs,
    expandTriggerMode: settings.expandTriggerMode,
    hoverExpandDelayMs: settings.hoverExpandDelayMs
  })

  // 同步全域 HTML 主題屬性（確保所有 CSS 變數與原生元件一致套用）
  useEffect(() => {
    document.documentElement.dataset.theme = themeState.resolvedTheme
  }, [themeState.resolvedTheme])

  islandModeRef.current = island.mode

  // 通知主程序目前靈動島型態（讓頂端一甩拖放感應僅於收合態運作，展開即停以維持零額外負載）
  useEffect(() => {
    window.pureIsland?.window.notifyIslandMode(island.mode)
  }, [island.mode])

  // 統一收合態 HUD 優先權排程（杜絕多事件搶位或閃爍）
  const resolvedHudKind = resolveCollapsedHudPriority({
    mode: island.mode,
    volumeHudActive: volumeHudVisible,
    volumeHudAt,
    micHudActive: micHudMuted !== null,
    micHudAt,
    bluetoothHudActive: bluetoothHud !== null,
    bluetoothHudAt,
    powerHudActive: powerHud !== null,
    powerHudAt,
    downloadCompleteActive: downloadCompleted !== null,
    downloadCompleteAt: downloadCompletedAt,
    clipboardToastActive: clipboardSuggestion !== null,
    clipboardToastAt
  })

  const collapsedVariant: CollapsedVariant =
    resolvedHudKind === 'drag-target' ? 'default' : resolvedHudKind
  collapsedVariantRef.current = collapsedVariant
  isDraggingWindowRef.current = isDraggingWindow

  const hasSyncedLyric = Boolean(
    settings.syncedLyricsEnabled &&
      media.hasMedia &&
      media.track &&
      lyrics.status === 'synced' &&
      lyrics.lines.length > 0
  )

  // 單一連續播放時鐘：將主程序推播對帳至本地錨點（免疫 30fps 頻譜封包與 SMTC 停滯舊值）
  useEffect(() => {
    const nowMs = Date.now()
    const incomingTrack = media.hasMedia ? media.track : null
    const prevAnchor = playbackAnchorRef.current
    const nextAnchor = reconcilePlaybackAnchor(prevAnchor, incomingTrack, nowMs)
    playbackAnchorRef.current = nextAnchor
    if (nextAnchor !== prevAnchor) {
      setDisplayPositionSec(computeAnchoredPositionSec(nextAnchor, nowMs))
    }
  }, [media.hasMedia, media.track])

  // 只要處於播放狀態（不論收合態、媒體主控或展開完整歌詞），皆維持單一不中斷的 200ms 內插時鐘
  const isTrackPlaying = Boolean(media.hasMedia && media.track?.status === 'playing')
  useEffect(() => {
    if (!isTrackPlaying) return
    setDisplayPositionSec(computeAnchoredPositionSec(playbackAnchorRef.current, Date.now()))
    const timerId = window.setInterval(() => {
      setDisplayPositionSec(computeAnchoredPositionSec(playbackAnchorRef.current, Date.now()))
    }, PLAYBACK_CLOCK_TICK_MS)
    return () => window.clearInterval(timerId)
  }, [isTrackPlaying])

  const activeCollapsedLyric =
    hasSyncedLyric && media.track ? findActiveLyricLine(lyrics.lines, displayPositionSec) : null

  // 待機微時鐘整分對齊更新（每 10 秒檢查是否跨分，跨分才觸發渲染，幾乎零額外負載）
  useEffect(() => {
    if (settings.idleDisplayMode === 'minimal') return
    setIdleClockNowMs(Date.now())
    let lastMinuteBucket = Math.floor(Date.now() / 60_000)
    const timerId = window.setInterval(() => {
      const now = Date.now()
      const bucket = Math.floor(now / 60_000)
      if (bucket !== lastMinuteBucket) {
        lastMinuteBucket = bucket
        setIdleClockNowMs(now)
      }
    }, 10_000)
    return () => window.clearInterval(timerId)
  }, [settings.idleDisplayMode])

  const primaryActiveDownload =
    settings.downloadWatcherEnabled && downloadState.activeDownloads.length > 0
      ? downloadState.activeDownloads[0]
      : null

  const hasActiveHud =
    collapsedVariant !== 'default' ||
    dropSuccessMessage !== null ||
    primaryActiveDownload !== null

  const visualStage = resolveCollapsedVisualStage({
    mode: island.mode,
    isHovered: isShellHovered,
    isDraggingWindow,
    idleTranslucentEnabled: settings.idleTranslucentEnabled,
    idleOpacity: settings.idleOpacity,
    hasActiveLyricDisplay: Boolean(activeCollapsedLyric),
    hasActiveHud,
    pulsing: island.pulsing
  })

  const showMicMutedDot =
    settings.showMicMutedIndicator && audioSystem.mic.available && audioSystem.mic.muted

  // 像素級點擊穿透邊界同步（主程序單一 50ms 座標檢測器接管點擊穿透與懸停，無 { forward: true } 勾子）
  useHitRegion({
    targetRef: shellRef,
    mode: island.mode,
    activeTab: island.activeTab,
    layoutKey: `${collapsedVariant}-${hasSyncedLyric ? 'lyr' : 'nolyr'}-${primaryActiveDownload ? 'dl' : 'nodl'}-${dropSuccessMessage ? 'dropok' : 'nodrop'}-${guideOpen ? 'guide' : 'noguide'}-${mediaFullLyricsOpen ? 'fulllyr' : 'nofulllyr'}-${mediaMixerOpen ? 'mix' : 'nomix'}-${timerAmbientOpen ? 'amb' : 'noamb'}-${commandResultCount}`
  })

  // 僅於畫面實際顯示頻譜條且音樂播放中時啟用 30fps WASAPI 頻譜採樣
  const isSpectrumVisible =
    isTrackPlaying &&
    ((island.mode === 'collapsed' && collapsedVariant === 'default' && !dropSuccessMessage) ||
      (island.mode === 'expanded' &&
        !guideOpen &&
        island.activeTab === 'media' &&
        !mediaFullLyricsOpen &&
        !mediaMixerOpen))
  useEffect(() => {
    void window.pureIsland?.media.setSpectrumActive(isSpectrumVisible)
  }, [isSpectrumVisible])

  // 追蹤滑鼠座標與離開文件時同步清除懸停狀態，確保三段式待機半透明零卡死
  useEffect(() => {
    const trackMouse = (e: MouseEvent): void => {
      lastMouseClientRef.current = { x: e.clientX, y: e.clientY }
    }
    const clearHoverIfNotDragging = (): void => {
      if (!isDraggingWindow) {
        setIsShellHovered(false)
      }
    }
    window.addEventListener('mousemove', trackMouse, { passive: true })
    document.addEventListener('mouseleave', clearHoverIfNotDragging)
    return () => {
      window.removeEventListener('mousemove', trackMouse)
      document.removeEventListener('mouseleave', clearHoverIfNotDragging)
    }
  }, [isDraggingWindow])

  // 收合時清除全螢幕臨時覆寫，自動收起使用說明與完整歌詞面板，並校對游標是否仍在收合膠囊上
  useEffect(() => {
    if (island.mode === 'collapsed') {
      setGuideOpen(false)
      setMediaFullLyricsOpen(false)
      window.pureIsland?.window.clearFullscreenOverride()
      const el = shellRef.current
      const pt = lastMouseClientRef.current
      if (el && pt) {
        const rect = el.getBoundingClientRect()
        const inside =
          pt.x >= rect.left && pt.x <= rect.right && pt.y >= rect.top && pt.y <= rect.bottom
        if (!inside) {
          setIsShellHovered(false)
        }
      }
    }
  }, [island.mode])

  // 無歌詞或切離媒體分頁時自動收起完整歌詞視圖
  useEffect(() => {
    const hasLyricsData =
      (lyrics.status === 'synced' && lyrics.lines.length > 0) ||
      (lyrics.status === 'plain' && lyrics.plainLines.length > 0)
    if (!media.hasMedia || !media.track || !hasLyricsData || island.activeTab !== 'media') {
      setMediaFullLyricsOpen(false)
    }
  }, [media.hasMedia, media.track, lyrics.status, lyrics.lines.length, lyrics.plainLines.length, island.activeTab])

  // 硬體微遙測僅於展開且使用者啟用時採樣，收合待機立即停止（0% CPU）
  useEffect(() => {
    const shouldSample =
      settings.telemetryEnabled &&
      island.mode === 'expanded' &&
      (settings.showTelemetryBar || island.activeTab === 'settings')
    void window.pureIsland?.telemetry.setActive(shouldSample)
  }, [settings.telemetryEnabled, settings.showTelemetryBar, island.mode, island.activeTab])

  const showVolumeHud = useCallback(() => {
    setVolumeHudVisible(true)
    setVolumeHudAt(Date.now())
    notifyWheelActivity(VOLUME_HUD_DURATION_MS + 150)
    if (volumeHudTimerRef.current !== null) {
      window.clearTimeout(volumeHudTimerRef.current)
    }
    volumeHudTimerRef.current = window.setTimeout(() => {
      volumeHudTimerRef.current = null
      setVolumeHudVisible(false)
    }, VOLUME_HUD_DURATION_MS)
  }, [notifyWheelActivity])

  const showExpandedVolumeBadge = useCallback(() => {
    setExpandedVolumeVisible(true)
    if (expandedVolumeTimerRef.current !== null) {
      window.clearTimeout(expandedVolumeTimerRef.current)
    }
    expandedVolumeTimerRef.current = window.setTimeout(() => {
      expandedVolumeTimerRef.current = null
      setExpandedVolumeVisible(false)
    }, VOLUME_HUD_DURATION_MS)
  }, [])

  const showMicHud = useCallback(
    (muted: boolean) => {
      setMicHudMuted(muted)
      setMicHudAt(Date.now())
      blockHoverExpandFor(MIC_HUD_DURATION_MS + 150)
      if (micHudTimerRef.current !== null) {
        window.clearTimeout(micHudTimerRef.current)
      }
      micHudTimerRef.current = window.setTimeout(() => {
        micHudTimerRef.current = null
        setMicHudMuted(null)
      }, MIC_HUD_DURATION_MS)
    },
    [blockHoverExpandFor]
  )

  const showPowerHud = useCallback((event: PowerHudEvent) => {
    setPowerHud(event)
    setPowerHudAt(Date.now())
    if (powerHudTimerRef.current !== null) {
      window.clearTimeout(powerHudTimerRef.current)
    }
    const duration =
      event.kind === 'low-battery' ? LOW_BATTERY_HUD_DURATION_MS : POWER_HUD_DURATION_MS
    powerHudTimerRef.current = window.setTimeout(() => {
      powerHudTimerRef.current = null
      setPowerHud(null)
    }, duration)
  }, [])

  const showBluetoothHud = useCallback((event: BluetoothHudEvent) => {
    setBluetoothHud(event)
    setBluetoothHudAt(Date.now())
    if (bluetoothHudTimerRef.current !== null) {
      window.clearTimeout(bluetoothHudTimerRef.current)
    }
    bluetoothHudTimerRef.current = window.setTimeout(() => {
      bluetoothHudTimerRef.current = null
      setBluetoothHud(null)
    }, BLUETOOTH_HUD_DURATION_MS)
  }, [])

  const dismissDownloadCompleteHud = useCallback(() => {
    if (downloadHudTimerRef.current !== null) {
      window.clearTimeout(downloadHudTimerRef.current)
      downloadHudTimerRef.current = null
    }
    setDownloadHudHovered(false)
    setDownloadCompleted(null)
  }, [])

  const startDownloadHudCountdown = useCallback((durationMs: number) => {
    if (downloadHudTimerRef.current !== null) {
      window.clearTimeout(downloadHudTimerRef.current)
    }
    downloadHudRemainingRef.current = durationMs
    downloadHudStartedAtRef.current = performance.now()
    downloadHudTimerRef.current = window.setTimeout(() => {
      downloadHudTimerRef.current = null
      setDownloadHudHovered(false)
      setDownloadCompleted(null)
    }, durationMs)
  }, [])

  const showDownloadCompleteHud = useCallback(
    (event: DownloadCompletedEvent) => {
      setDownloadCompleted(event)
      setDownloadCompletedAt(Date.now())
      setDownloadHudHovered(false)
      startDownloadHudCountdown(DOWNLOAD_COMPLETE_HUD_DURATION_MS)
    },
    [startDownloadHudCountdown]
  )

  const handleDownloadHudHoverStart = useCallback(() => {
    if (!downloadCompleted) return
    setDownloadHudHovered(true)
    if (downloadHudTimerRef.current !== null) {
      window.clearTimeout(downloadHudTimerRef.current)
      downloadHudTimerRef.current = null
      const elapsed = Math.max(0, performance.now() - downloadHudStartedAtRef.current)
      downloadHudRemainingRef.current = Math.max(
        1000,
        downloadHudRemainingRef.current - elapsed
      )
    }
  }, [downloadCompleted])

  const handleDownloadHudHoverEnd = useCallback(() => {
    if (!downloadCompleted) return
    setDownloadHudHovered(false)
    startDownloadHudCountdown(Math.max(1000, downloadHudRemainingRef.current))
  }, [downloadCompleted, startDownloadHudCountdown])

  const showDropSuccessFeedback = useCallback((message: string) => {
    setDropSuccessMessage(message)
    if (dropFeedbackTimerRef.current !== null) {
      window.clearTimeout(dropFeedbackTimerRef.current)
    }
    dropFeedbackTimerRef.current = window.setTimeout(() => {
      dropFeedbackTimerRef.current = null
      setDropSuccessMessage(null)
    }, DROP_FEEDBACK_DURATION_MS)
  }, [])

  const dismissClipboardToast = useCallback((notifyBackend = true) => {
    if (clipboardToastTimerRef.current !== null) {
      window.clearTimeout(clipboardToastTimerRef.current)
      clipboardToastTimerRef.current = null
    }
    setClipboardSuggestion((prev) => {
      if (prev && notifyBackend) {
        void window.pureIsland?.clipboard.dismissSuggestion(prev.id)
      }
      return null
    })
  }, [])

  // 滾輪音量防抖控制器
  useEffect(() => {
    const controller = new VolumeWheelController({
      stepPercent: 2,
      flushIntervalMs: 36,
      onFlush: (delta) => {
        void window.pureIsland?.volume.adjust(delta).then((next) => {
          if (next) setVolume(next)
        })
      },
      scheduleFn: (cb, ms) => window.setTimeout(cb, ms),
      cancelFn: (h) => window.clearTimeout(h as number)
    })
    volumeWheelRef.current = controller
    return () => {
      controller.dispose()
      volumeWheelRef.current = null
    }
  }, [])

  // 清除所有暫態計時器
  useEffect(() => {
    return () => {
      if (internalDragResetTimerRef.current !== null) {
        window.clearTimeout(internalDragResetTimerRef.current)
      }
      if (volumeHudTimerRef.current !== null) {
        window.clearTimeout(volumeHudTimerRef.current)
      }
      if (expandedVolumeTimerRef.current !== null) {
        window.clearTimeout(expandedVolumeTimerRef.current)
      }
      if (micHudTimerRef.current !== null) {
        window.clearTimeout(micHudTimerRef.current)
      }
      if (clipboardToastTimerRef.current !== null) {
        window.clearTimeout(clipboardToastTimerRef.current)
      }
      if (powerHudTimerRef.current !== null) {
        window.clearTimeout(powerHudTimerRef.current)
      }
      if (bluetoothHudTimerRef.current !== null) {
        window.clearTimeout(bluetoothHudTimerRef.current)
      }
      if (downloadHudTimerRef.current !== null) {
        window.clearTimeout(downloadHudTimerRef.current)
      }
      if (dragApproachCancelTimerRef.current !== null) {
        window.clearTimeout(dragApproachCancelTimerRef.current)
      }
      if (dropFeedbackTimerRef.current !== null) {
        window.clearTimeout(dropFeedbackTimerRef.current)
      }
    }
  }, [])

  // 初始載入與訂閱主程序推播事件
  useEffect(() => {
    const bridge = window.pureIsland
    if (!bridge) return

    let disposed = false

    const loadAll = async (): Promise<void> => {
      try {
        const [
          initialMedia,
          initialLyrics,
          initialWeather,
          initialDownloads,
          initialVolume,
          initialAudio,
          initialShelf,
          initialNotes,
          initialTimer,
          initialSettings,
          initialHotkeyStatuses,
          initialDisplays,
          initialTheme,
          appInfo
        ] = await Promise.all([
          bridge.media.getState(),
          bridge.lyrics.getState(),
          bridge.weather.getState(),
          bridge.downloads.getState(),
          bridge.volume.getState(),
          bridge.audio.getState(),
          bridge.shelf.list(),
          bridge.notes.getState(),
          bridge.timer.getState(),
          bridge.settings.get(),
          bridge.settings.getHotkeyStatuses(),
          bridge.window.getDisplays(),
          bridge.theme.getState(),
          bridge.app.getInfo()
        ])
        if (disposed) return
        setMedia(initialMedia)
        setLyrics(initialLyrics)
        setWeather(initialWeather)
        setDownloadState(initialDownloads)
        setVolume(initialVolume)
        setAudioSystem(initialAudio)
        setShelfItems(initialShelf)
        setNotesState(initialNotes)
        setTimer(initialTimer)
        setSettings(initialSettings)
        setHotkeyStatuses(initialHotkeyStatuses)
        setDisplays(initialDisplays)
        setThemeState(initialTheme)
        setAppVersion(appInfo.version)
      } catch {
        // 避免初始化瞬斷影響介面呈現
      }
    }

    void loadAll()

    const unsubMedia = bridge.media.onStateUpdated((next) => setMedia(next))
    const unsubLyrics = bridge.lyrics.onStateUpdated((next) => setLyrics(next))
    const unsubWeather = bridge.weather.onStateUpdated((next) => setWeather(next))
    const unsubDownloads = bridge.downloads.onStateUpdated((next) => setDownloadState(next))
    const unsubDownloadDone = bridge.downloads.onCompleted((event) => {
      showDownloadCompleteHud(event)
    })
    const unsubPower = bridge.liveActivities.onPowerEvent((event) => {
      showPowerHud(event)
    })
    const unsubBluetooth = bridge.liveActivities.onBluetoothEvent((event) => {
      showBluetoothHud(event)
    })
    const unsubVolume = bridge.volume.onStateUpdated((next) => setVolume(next))
    const unsubAudio = bridge.audio.onStateUpdated((next) => setAudioSystem(next))
    const unsubTelemetry = bridge.telemetry.onUpdated((next) => setTelemetry(next))
    const unsubTheme = bridge.theme.onUpdated((next) => setThemeState(next))
    const unsubShelf = bridge.shelf.onUpdated((next) => setShelfItems(next))
    const unsubClipboard = bridge.clipboard.onSuggestion((suggestion) => {
      setClipboardSuggestion(suggestion)
      setClipboardToastAt(Date.now())
      if (clipboardToastTimerRef.current !== null) {
        window.clearTimeout(clipboardToastTimerRef.current)
      }
      clipboardToastTimerRef.current = window.setTimeout(() => {
        clipboardToastTimerRef.current = null
        setClipboardSuggestion(null)
        void bridge.clipboard.dismissSuggestion(suggestion.id)
      }, CLIPBOARD_TOAST_DURATION_MS)
    })
    const unsubTimer = bridge.timer.onStateUpdated((next) => setTimer(next))
    const unsubTimerDone = bridge.timer.onCompleted((next) => {
      setTimer(next)
      playChime()
      triggerTimerCompleteFadeOut()
      triggerPulse(4200)
    })
    const unsubSettings = bridge.settings.onUpdated((next) => {
      setSettings(next)
      void bridge.window.getDisplays().then(setDisplays).catch(() => undefined)
    })
    const unsubHotkeys = bridge.settings.onHotkeyStatusesUpdated((statuses) => {
      setHotkeyStatuses(statuses)
    })
    const unsubCommand = bridge.island.onCommand((cmd) => {
      if (cmd.type === 'toggle') {
        toggleNow()
      } else if (cmd.type === 'expand') {
        expandNow(cmd.tab)
      } else if (cmd.type === 'collapse') {
        collapseNow()
      } else if (cmd.type === 'open-tab') {
        setGuideOpen(false)
        expandNow(cmd.tab)
      } else if (cmd.type === 'open-guide') {
        expandNow('settings', true)
        setGuideOpen(true)
      } else if (cmd.type === 'open-command-bar') {
        openCommandBar()
      } else if (cmd.type === 'open-notes-focus') {
        expandNow('notes', true)
        setNotesAutoFocusToken((t) => t + 1)
      } else if (cmd.type === 'toggle-pin') {
        togglePin()
      } else if (cmd.type === 'mic-hud') {
        showMicHud(Boolean(cmd.micMuted))
      } else if (cmd.type === 'drag-snap-preview') {
        setIsDragSnapPreview(Boolean(cmd.snapActive))
      } else if (cmd.type === 'cursor-hover') {
        const hovered = Boolean(cmd.hovered)
        setIsShellHovered(hovered)
        if (hovered) {
          if (collapsedVariantRef.current === 'default') {
            handlePointerEnter()
          }
        } else if (!isDraggingWindowRef.current) {
          handlePointerLeave()
        }
      } else if (cmd.type === 'drag-approach-enter') {
        if (dragApproachCancelTimerRef.current !== null) {
          window.clearTimeout(dragApproachCancelTimerRef.current)
          dragApproachCancelTimerRef.current = null
        }
        notifyDragEnter()
      } else if (cmd.type === 'drag-approach-leave') {
        if (dragApproachCancelTimerRef.current !== null) {
          window.clearTimeout(dragApproachCancelTimerRef.current)
        }
        // 放開滑鼠或移開熱區後若 300ms 內未發生 drop，自動復原收合並恢復點擊穿透
        dragApproachCancelTimerRef.current = window.setTimeout(() => {
          dragApproachCancelTimerRef.current = null
          if (islandModeRef.current === 'drag-target') {
            notifyDragLeave()
            void window.pureIsland?.window.setIgnoreMouseEvents(true)
          }
        }, DRAG_APPROACH_CANCEL_RECOVERY_MS)
      }
    })

    return () => {
      disposed = true
      unsubMedia()
      unsubLyrics()
      unsubWeather()
      unsubDownloads()
      unsubDownloadDone()
      unsubPower()
      unsubBluetooth()
      unsubVolume()
      unsubAudio()
      unsubTelemetry()
      unsubTheme()
      unsubShelf()
      unsubClipboard()
      unsubTimer()
      unsubTimerDone()
      unsubSettings()
      unsubHotkeys()
      unsubCommand()
    }
  }, [
    playChime,
    triggerTimerCompleteFadeOut,
    triggerPulse,
    toggleNow,
    expandNow,
    collapseNow,
    openCommandBar,
    togglePin,
    showMicHud,
    showPowerHud,
    showBluetoothHud,
    showDownloadCompleteHud,
    notifyDragEnter,
    notifyDragLeave,
    handlePointerEnter,
    handlePointerLeave
  ])

  // 展開態自訂內部快捷鍵監聽（切換分頁、Esc 收合、媒體上一首／播放暫停／下一首）
  useEffect(() => {
    if (island.mode !== 'expanded') return

    const handleLocalKeyDown = (event: KeyboardEvent): void => {
      if (isRecordingHotkeyRef.current) return

      const target = event.target as HTMLElement | null
      const isTyping =
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)

      const lh = settings.localHotkeys

      if (matchesLocalHotkey(event, lh.collapseIsland)) {
        event.preventDefault()
        if (guideOpen) {
          setGuideOpen(false)
        } else {
          collapseNow()
        }
        return
      }

      // 正在輸入文字時不攔截一般按鍵（但允許 Ctrl+1..5 等明確修飾鍵分頁切換）
      const hasModifier = event.ctrlKey || event.altKey || event.metaKey
      if (isTyping && !hasModifier) return

      if (matchesLocalHotkey(event, lh.tabMedia)) {
        event.preventDefault()
        selectTab('media')
      } else if (matchesLocalHotkey(event, lh.tabShelf)) {
        event.preventDefault()
        selectTab('shelf')
      } else if (matchesLocalHotkey(event, lh.tabNotes)) {
        event.preventDefault()
        selectTab('notes')
      } else if (matchesLocalHotkey(event, lh.tabTimer)) {
        event.preventDefault()
        selectTab('timer')
      } else if (matchesLocalHotkey(event, lh.tabSettings)) {
        event.preventDefault()
        selectTab('settings')
      } else if (!isTyping && matchesLocalHotkey(event, lh.mediaPrevious)) {
        event.preventDefault()
        void window.pureIsland?.media.control({ action: 'previous' })
      } else if (!isTyping && matchesLocalHotkey(event, lh.mediaToggle)) {
        event.preventDefault()
        void window.pureIsland?.media.control({ action: 'toggle' })
      } else if (!isTyping && matchesLocalHotkey(event, lh.mediaNext)) {
        event.preventDefault()
        void window.pureIsland?.media.control({ action: 'next' })
      }
    }

    window.addEventListener('keydown', handleLocalKeyDown)
    return () => window.removeEventListener('keydown', handleLocalKeyDown)
  }, [island.mode, guideOpen, settings.localHotkeys, selectTab, collapseNow])

  // 展開至設定、暫存架或媒體時刷新最新狀態
  useEffect(() => {
    const bridge = window.pureIsland
    if (!bridge || island.mode !== 'expanded') return
    if (island.activeTab === 'shelf') {
      void bridge.shelf.list().then(setShelfItems).catch(() => undefined)
    } else if (island.activeTab === 'settings') {
      void bridge.window.getDisplays().then(setDisplays).catch(() => undefined)
      void bridge.settings.getHotkeyStatuses().then(setHotkeyStatuses).catch(() => undefined)
    } else if (island.activeTab === 'media' && mediaMixerOpen) {
      void bridge.audio.refresh().then(setAudioSystem).catch(() => undefined)
    }
  }, [island.mode, island.activeTab, mediaMixerOpen])

  // 全視窗跨應用拖放接管
  useEffect(() => {
    const handleDragEnter = (event: DragEvent): void => {
      if (internalDragRef.current) return
      event.preventDefault()
      dragDepthRef.current += 1
      notifyDragEnter()
    }

    const handleDragOver = (event: DragEvent): void => {
      if (internalDragRef.current) return
      event.preventDefault()
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy'
      }
    }

    const handleDragLeave = (event: DragEvent): void => {
      if (internalDragRef.current) return
      event.preventDefault()
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
      if (dragDepthRef.current === 0) {
        notifyDragLeave()
      }
    }

    const handleDrop = (event: DragEvent): void => {
      event.preventDefault()
      dragDepthRef.current = 0
      if (dragApproachCancelTimerRef.current !== null) {
        window.clearTimeout(dragApproachCancelTimerRef.current)
        dragApproachCancelTimerRef.current = null
      }
      if (internalDragRef.current) {
        internalDragRef.current = false
        notifyDragLeave()
        return
      }

      const dt = event.dataTransfer
      if (!dt || !window.pureIsland) {
        notifyDragLeave()
        return
      }

      const droppedOnDragTarget = islandModeRef.current === 'drag-target'

      const finishDrop = (items: ShelfItem[]): void => {
        setShelfItems(items)
        if (droppedOnDragTarget) {
          notifyDragLeave()
          showDropSuccessFeedback('已加入暫存架')
        } else {
          notifyDropCompleted()
        }
      }

      const filePaths: string[] = []
      if (dt.files && dt.files.length > 0) {
        for (const file of Array.from(dt.files)) {
          const resolved = window.pureIsland.shelf.getPathForFile(file)
          if (resolved) {
            filePaths.push(resolved)
          }
        }
      }

      if (filePaths.length === 0) {
        const uriList = dt.getData('text/uri-list')
        if (uriList) {
          filePaths.push(...extractFilePathsFromUriList(uriList))
        }
      }

      if (filePaths.length > 0) {
        void window.pureIsland.shelf.addFiles(filePaths).then(finishDrop)
        return
      }

      const plainText = dt.getData('text/plain')?.trim()
      if (plainText) {
        void window.pureIsland.shelf.addText(plainText).then(finishDrop)
        return
      }

      notifyDragLeave()
    }

    const resetDragState = (): void => {
      dragDepthRef.current = 0
      internalDragRef.current = false
      notifyDragLeave()
    }

    window.addEventListener('dragenter', handleDragEnter)
    window.addEventListener('dragover', handleDragOver)
    window.addEventListener('dragleave', handleDragLeave)
    window.addEventListener('drop', handleDrop)
    window.addEventListener('dragend', resetDragState)
    window.addEventListener('blur', resetDragState)

    return () => {
      window.removeEventListener('dragenter', handleDragEnter)
      window.removeEventListener('dragover', handleDragOver)
      window.removeEventListener('dragleave', handleDragLeave)
      window.removeEventListener('drop', handleDrop)
      window.removeEventListener('dragend', resetDragState)
      window.removeEventListener('blur', resetDragState)
    }
  }, [notifyDragEnter, notifyDragLeave, notifyDropCompleted, showDropSuccessFeedback])

  // 在暫存架分頁支援 Ctrl+V 直接貼上純文字或網址
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent): void => {
      if (island.mode !== 'expanded' || island.activeTab !== 'shelf') return
      const text = event.clipboardData?.getData('text/plain')?.trim()
      if (text && window.pureIsland) {
        event.preventDefault()
        void window.pureIsland.shelf.addText(text).then(setShelfItems)
      }
    }
    window.addEventListener('paste', handlePaste)
    return () => window.removeEventListener('paste', handlePaste)
  }, [island.mode, island.activeTab])

  // ========================
  // 收合態自訂滑鼠手勢（滾輪／中鍵／雙擊）
  // ========================

  useEffect(() => {
    const el = shellRef.current
    if (!el || island.mode !== 'collapsed') return

    const wheelAction = settings.gestures.wheelAction
    if (wheelAction === 'disabled') return

    const onNativeWheel = (event: WheelEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      // 滾輪優先鎖定保護：立即取消待執行的懸停展開，並在音量 HUD 期間鎖定不誤觸展開
      notifyWheelActivity(VOLUME_HUD_DURATION_MS + 150)

      if (wheelAction === 'volume') {
        const delta = volumeWheelRef.current?.handleWheelDeltaY(event.deltaY) ?? 0
        if (delta !== 0) {
          setVolume((prev) => {
            const nextLevel = Math.max(0, Math.min(100, prev.level + delta))
            return {
              ...prev,
              level: nextLevel,
              muted: delta > 0 && nextLevel > 0 ? false : prev.muted,
              available: true,
              updatedAt: Date.now()
            }
          })
          showVolumeHud()
        }
      } else if (wheelAction === 'track') {
        const now = performance.now()
        if (now - wheelTrackCooldownRef.current < 320) return
        wheelTrackCooldownRef.current = now
        notifyWheelActivity(650)
        void window.pureIsland?.media.control({
          action: event.deltaY < 0 ? 'previous' : 'next'
        })
      }
    }

    el.addEventListener('wheel', onNativeWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onNativeWheel)
    }
  }, [island.mode, settings.gestures.wheelAction, showVolumeHud, notifyWheelActivity])

  // 展開態頂部標籤列空白處亦支援滑鼠滾輪調整系統音量
  const handleExpandedHeaderWheel = useCallback(
    (event: WheelEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      const delta = volumeWheelRef.current?.handleWheelDeltaY(event.deltaY) ?? 0
      if (delta !== 0) {
        setVolume((prev) => {
          const nextLevel = Math.max(0, Math.min(100, prev.level + delta))
          return {
            ...prev,
            level: nextLevel,
            muted: delta > 0 && nextLevel > 0 ? false : prev.muted,
            available: true,
            updatedAt: Date.now()
          }
        })
        showExpandedVolumeBadge()
      }
    },
    [showExpandedVolumeBadge]
  )

  const handleCollapsedMouseDown = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.button !== 1) return
      const action = settings.gestures.middleClickAction
      if (action === 'disabled') return

      event.preventDefault()
      event.stopPropagation()

      if (action === 'system-mute') {
        showVolumeHud()
        void window.pureIsland?.volume.toggleMute().then((next) => {
          if (next) setVolume(next)
        })
      } else if (action === 'mic-mute') {
        void window.pureIsland?.audio.toggleMicMute().then((next) => {
          if (next) {
            setAudioSystem(next)
            showMicHud(next.mic.muted)
          }
        })
      } else if (action === 'pin-expand') {
        expandNow(undefined, true)
      }
    },
    [settings.gestures.middleClickAction, showVolumeHud, showMicHud, expandNow]
  )

  const handleCollapsedDoubleClick = useCallback(() => {
    if (consumeSuppressedClick()) return
    const action = settings.gestures.doubleClickAction
    if (action === 'disabled') return
    if (action === 'pin-expand') {
      expandNow(undefined, true)
    } else if (action === 'command-bar') {
      openCommandBar()
    } else if (action === 'media-toggle') {
      void window.pureIsland?.media.control({ action: 'toggle' })
    }
  }, [consumeSuppressedClick, settings.gestures.doubleClickAction, expandNow, openCommandBar])

  const handleCollapsedClick = useCallback(() => {
    if (consumeSuppressedClick()) return
    expandNow()
  }, [consumeSuppressedClick, expandNow])

  const handleShellPointerEnter = useCallback(() => {
    setIsShellHovered(true)
    if (collapsedVariant === 'default') {
      handlePointerEnter()
    }
  }, [collapsedVariant, handlePointerEnter])

  const handleShellPointerLeave = useCallback(() => {
    setIsShellHovered(false)
    if (!isDraggingWindow) {
      handlePointerLeave()
    }
  }, [isDraggingWindow, handlePointerLeave])

  const handleResetPosition = useCallback(async () => {
    await window.pureIsland?.window.resetPosition()
  }, [])

  const handleAcceptClipboardSuggestion = useCallback(() => {
    if (!clipboardSuggestion || !window.pureIsland) return
    const targetId = clipboardSuggestion.id
    dismissClipboardToast(false)
    void window.pureIsland.clipboard.acceptSuggestion(targetId).then((items) => {
      setShelfItems(items)
      expandNow('shelf')
    })
  }, [clipboardSuggestion, dismissClipboardToast, expandNow])

  // ========================
  // 神速指令列執行器
  // ========================

  const handleExecuteCommandItem = useCallback(
    async (item: CommandResultItem): Promise<{ copied?: boolean; feedback?: string }> => {
      const bridge = window.pureIsland
      if (!bridge) return {}

      if (item.kind === 'calc' || item.kind === 'unit' || item.kind === 'color') {
        if (!item.copyValue) return {}
        await bridge.notes.copyText(item.copyValue)
        return { copied: true, feedback: '已複製' }
      }

      if (item.kind === 'timer') {
        const next = await bridge.timer.start(item.durationMs, item.label)
        setTimer(next)
        return { feedback: '已啟動倒數' }
      }

      if (item.kind === 'note') {
        const next = await bridge.notes.quickAppend(item.content)
        setNotesState(next)
        return { feedback: '已寫入便利貼' }
      }

      if (item.kind === 'media') {
        await bridge.media.control({ action: item.mediaAction })
        return { feedback: '已執行媒體控制' }
      }

      if (item.kind === 'action') {
        if (item.actionId === 'open-tab' && item.tab) {
          expandNow(item.tab)
          return {}
        }
        if (item.actionId === 'open-diagnostics') {
          setSettingsSection('diagnostics')
          expandNow('settings', true)
          return {}
        }
        if (item.actionId === 'toggle-ambient-rain') {
          const nextVol = ambient.volumes.rain > 0 ? 0 : 40
          ambient.setChannelVolume('rain', nextVol)
          return { feedback: nextVol > 0 ? '已開啟細雨環境音' : '已關閉細雨環境音' }
        }
        if (item.actionId === 'mute-ambient') {
          ambient.toggleMute()
          return { feedback: '已切換環境音靜音' }
        }
        if (item.actionId === 'toggle-mic') {
          const next = await bridge.audio.toggleMicMute()
          setAudioSystem(next)
          return { feedback: next.mic.muted ? '麥克風已靜音' : '麥克風已開啟' }
        }
        if (item.actionId === 'reconnect-media') {
          await bridge.media.reconnect()
          return { feedback: '已重新連線橋接' }
        }
      }

      return {}
    },
    [expandNow, ambient]
  )

  // ========================
  // 各模組操作回呼
  // ========================

  const handleMediaControl = useCallback((input: MediaControlInput) => {
    if (input.action === 'seek' && typeof input.positionSec === 'number') {
      const nowMs = Date.now()
      const nextAnchor = applyExplicitSeekToAnchor(
        playbackAnchorRef.current,
        input.positionSec,
        nowMs
      )
      playbackAnchorRef.current = nextAnchor
      setDisplayPositionSec(computeAnchoredPositionSec(nextAnchor, nowMs))
    }
    void window.pureIsland?.media.control(input)
  }, [])

  const handleMediaReconnect = useCallback(() => {
    void window.pureIsland?.media.reconnect()
  }, [])

  const handleSelectMediaSession = useCallback((sessionKey: string | null) => {
    void window.pureIsland?.media.selectSession(sessionKey).then((next) => {
      if (next) setMedia(next)
    })
  }, [])

  const handleRefreshWeather = useCallback(async () => {
    const next = await window.pureIsland?.weather.refresh()
    if (next) setWeather(next)
  }, [])

  const handleSearchWeatherCity = useCallback(async (query: string): Promise<WeatherCity[]> => {
    return (await window.pureIsland?.weather.searchCity(query)) ?? []
  }, [])

  const handleToggleMicMute = useCallback(() => {
    void window.pureIsland?.audio.toggleMicMute().then((next) => {
      if (next) setAudioSystem(next)
    })
  }, [])

  const handleShelfStartDrag = useCallback((id: string) => {
    internalDragRef.current = true
    window.pureIsland?.shelf.startDrag(id)
    if (internalDragResetTimerRef.current !== null) {
      window.clearTimeout(internalDragResetTimerRef.current)
    }
    internalDragResetTimerRef.current = window.setTimeout(() => {
      internalDragResetTimerRef.current = null
      internalDragRef.current = false
    }, 600)
  }, [])

  const handleCreateNote = useCallback(async (title?: string) => {
    if (!window.pureIsland) return
    const next = await window.pureIsland.notes.create(title)
    setNotesState(next)
  }, [])

  const handleUpdateNote = useCallback(
    async (payload: { id: string; title?: string; content?: string }) => {
      if (!window.pureIsland) return
      const next = await window.pureIsland.notes.update(payload)
      setNotesState(next)
    },
    []
  )

  const handleDeleteNote = useCallback(async (id: string) => {
    if (!window.pureIsland) return
    const next = await window.pureIsland.notes.delete(id)
    setNotesState(next)
  }, [])

  const handleSelectNote = useCallback(async (id: string) => {
    if (!window.pureIsland) return
    const next = await window.pureIsland.notes.setActive(id)
    setNotesState(next)
  }, [])

  const handleCopyText = useCallback(async (text: string) => {
    if (!window.pureIsland) return false
    return window.pureIsland.notes.copyText(text)
  }, [])

  const handleTimerStart = useCallback(async (durationMs: number, label?: string) => {
    if (!window.pureIsland) return
    const next = await window.pureIsland.timer.start(durationMs, label)
    setTimer(next)
  }, [])

  const handleTimerPause = useCallback(async () => {
    if (!window.pureIsland) return
    const next = await window.pureIsland.timer.pause()
    setTimer(next)
  }, [])

  const handleTimerResume = useCallback(async () => {
    if (!window.pureIsland) return
    const next = await window.pureIsland.timer.resume()
    setTimer(next)
  }, [])

  const handleTimerReset = useCallback(async () => {
    if (!window.pureIsland) return
    const next = await window.pureIsland.timer.reset()
    setTimer(next)
  }, [])

  const handleSettingsUpdate = useCallback(async (patch: AppSettingsPatch) => {
    if (!window.pureIsland) return { shortcutError: null }
    const result = await window.pureIsland.settings.update(patch)
    setSettings(result.settings)
    setHotkeyStatuses(result.hotkeyStatuses)
    return { shortcutError: result.shortcutError }
  }, [])

  const handleSettingsReset = useCallback(async () => {
    if (!window.pureIsland) return
    const result = await window.pureIsland.settings.reset()
    setSettings(result.settings)
    setHotkeyStatuses(result.hotkeyStatuses)
  }, [])

  const handleCycleThemeMode = useCallback(() => {
    const nextMode = getNextThemeMode(settings.themeMode)
    void handleSettingsUpdate({ themeMode: nextMode })
  }, [settings.themeMode, handleSettingsUpdate])

  const handleCollapsedContextMenu = useCallback(() => {
    void window.pureIsland?.window.showContextMenu()
  }, [])

  const handleHideTemporarily = useCallback(() => {
    collapseNow()
    void window.pureIsland?.window.hideTemporarily()
  }, [collapseNow])

  const handleQuitApp = useCallback(() => {
    void window.pureIsland?.app.quit()
  }, [])

  // ========================
  // 收合態與展開態內容組合
  // ========================

  const isTimerActive = timer.status === 'running' || timer.status === 'paused'

  const renderMicIndicatorBadge = (): React.ReactNode => {
    if (!showMicMutedDot) return null
    return (
      <span
        data-testid="collapsed-mic-muted-dot"
        title="麥克風目前處於靜音狀態"
        style={{
          backgroundColor: 'var(--pi-badge-err-bg)',
          color: 'var(--pi-badge-err-text)',
          borderColor: 'var(--pi-badge-err-border)'
        }}
        className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border"
      >
        <MicOff className="h-2.5 w-2.5" />
      </span>
    )
  }

  const renderCollapsedContent = (): React.ReactNode => {
    // 1. 麥克風靜音切換 1.2 秒純淨 HUD
    if (collapsedVariant === 'mic-hud' && micHudMuted !== null) {
      return (
        <div
          data-testid="collapsed-mic-hud"
          className="flex w-full items-center justify-center gap-2"
        >
          {micHudMuted ? (
            <MicOff className="h-4 w-4 text-rose-500" />
          ) : (
            <Mic className="h-4 w-4 text-emerald-500" />
          )}
          <span
            style={{ color: micHudMuted ? 'var(--pi-badge-err-text)' : 'var(--pi-text-primary)' }}
            className="text-[12px] font-semibold"
          >
            {micHudMuted ? '麥克風已靜音' : '麥克風已開啟'}
          </span>
        </div>
      )
    }

    // 2. 滾輪音量 HUD（1.2 秒無操作退回）
    if (collapsedVariant === 'volume-hud') {
      const effectiveLevel = volume.muted ? 0 : volume.level
      const VolumeIcon =
        volume.muted || volume.level === 0 ? VolumeX : volume.level < 50 ? Volume1 : Volume2
      return (
        <div data-testid="collapsed-volume-hud" className="flex w-full items-center gap-2.5">
          <VolumeIcon
            className={`h-4 w-4 shrink-0 ${
              volume.muted ? 'text-rose-500' : 'text-[var(--pi-text-primary)]'
            }`}
          />
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--pi-track-bg)]">
            <div
              style={{
                width: `${effectiveLevel}%`,
                backgroundColor: volume.muted ? '#fb7185' : 'var(--pi-accent-bar)'
              }}
              className="h-full rounded-full transition-[width] duration-75 ease-out"
            />
          </div>
          <span
            data-testid="collapsed-volume-label"
            style={{ color: volume.muted ? 'var(--pi-badge-err-text)' : 'var(--pi-text-primary)' }}
            className="w-10 shrink-0 text-right text-[11.5px] font-semibold tabular-nums"
          >
            {volume.muted ? '已靜音' : `${volume.level}%`}
          </span>
        </div>
      )
    }

    // 3. 系統即時活動：藍牙耳機連線與電量 HUD（3 秒 AirPods 儀式感）
    if (collapsedVariant === 'bluetooth-hud' && bluetoothHud) {
      const pct = bluetoothHud.batteryPercent
      const ringRadius = 8
      const ringCircumference = 2 * Math.PI * ringRadius
      const ringOffset =
        pct !== null ? ringCircumference * (1 - Math.max(0, Math.min(100, pct)) / 100) : 0
      const ringColor =
        pct === null ? '#10b981' : pct <= 20 ? '#f43f5e' : pct <= 45 ? '#f59e0b' : '#10b981'

      return (
        <div
          data-testid="collapsed-bluetooth-hud"
          className="flex w-full items-center justify-between gap-2.5"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] text-[var(--pi-text-strong)]">
              <Headphones className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0 flex-1 text-left">
              <p className="truncate text-[11.5px] font-semibold leading-tight text-[var(--pi-text-strong)]">
                {bluetoothHud.deviceName}
              </p>
              <p className="text-[10px] leading-tight text-[var(--pi-text-muted)]">
                {pct !== null ? '藍牙音訊已連線' : '已連線'}
              </p>
            </div>
          </div>

          {pct !== null ? (
            <div className="flex shrink-0 items-center gap-1.5">
              <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
                <circle
                  cx="11"
                  cy="11"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--pi-ring-track)"
                  strokeWidth="2.4"
                />
                <circle
                  cx="11"
                  cy="11"
                  r={ringRadius}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  transform="rotate(-90 11 11)"
                />
              </svg>
              <span
                data-testid="collapsed-bluetooth-battery"
                className="text-[11.5px] font-semibold tabular-nums text-[var(--pi-text-strong)]"
              >
                {pct}%
              </span>
            </div>
          ) : (
            <span
              style={{
                backgroundColor: 'var(--pi-badge-ok-bg)',
                color: 'var(--pi-badge-ok-text)'
              }}
              className="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
            >
              已連線
            </span>
          )}
        </div>
      )
    }

    // 4. 系統即時活動：筆電電源／充電／低電量 HUD（3–4 秒）
    if (collapsedVariant === 'power-hud' && powerHud) {
      const isLow = powerHud.kind === 'low-battery'
      const isPlugged = powerHud.kind === 'plugged-in'
      const barColor = isLow ? '#f43f5e' : isPlugged ? '#10b981' : '#0ea5e9'
      const labelText = isPlugged
        ? powerHud.batteryPercent >= 100
          ? `已接上電源 · 已充滿 ${powerHud.batteryPercent}%`
          : `已接上電源 · 充電中 ${powerHud.batteryPercent}%`
        : isLow
          ? `電量偏低 · 剩餘 ${powerHud.batteryPercent}%`
          : `已切換至電池供電 · 剩餘 ${powerHud.batteryPercent}%`

      return (
        <div
          data-testid="collapsed-power-hud"
          data-power-kind={powerHud.kind}
          className="flex w-full items-center gap-2"
        >
          <div
            style={{
              backgroundColor: isLow
                ? 'var(--pi-badge-err-bg)'
                : isPlugged
                  ? 'var(--pi-badge-ok-bg)'
                  : 'var(--pi-badge-info-bg)',
              color: isLow
                ? 'var(--pi-badge-err-text)'
                : isPlugged
                  ? 'var(--pi-badge-ok-text)'
                  : 'var(--pi-badge-info-text)'
            }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
          >
            {isPlugged ? (
              <BatteryCharging className="h-3.5 w-3.5" />
            ) : isLow ? (
              <BatteryWarning className="h-3.5 w-3.5" />
            ) : (
              <BatteryMedium className="h-3.5 w-3.5" />
            )}
          </div>

          <span
            style={{
              color: isLow ? 'var(--pi-badge-err-text)' : 'var(--pi-text-strong)'
            }}
            className="min-w-0 flex-1 truncate text-[11.5px] font-semibold"
          >
            {labelText}
          </span>

          <div className="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-[var(--pi-track-bg)]">
            <div
              style={{
                width: `${Math.max(4, Math.min(100, powerHud.batteryPercent))}%`,
                backgroundColor: barColor
              }}
              className="h-full rounded-full transition-[width] duration-200"
            />
          </div>
        </div>
      )
    }

    // 5. 檔案操作通知：下載完成 4 秒 HUD（滑鼠停留暫停倒數，提供開啟／收進暫存架／顯示位置）
    if (collapsedVariant === 'download-complete-hud' && downloadCompleted) {
      return (
        <div
          data-testid="collapsed-download-complete-hud"
          onMouseEnter={handleDownloadHudHoverStart}
          onMouseLeave={handleDownloadHudHoverEnd}
          onClick={(e) => e.stopPropagation()}
          className={`relative flex h-full w-full items-center gap-2 ${
            downloadHudHovered ? 'hud-paused' : ''
          }`}
        >
          <div
            style={{
              backgroundColor: 'var(--pi-badge-ok-bg)',
              color: 'var(--pi-badge-ok-text)'
            }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
          </div>

          <div className="min-w-0 flex-1 text-left">
            <p className="truncate text-[11px] font-semibold leading-tight text-[var(--pi-text-strong)]">
              下載完成 · {downloadCompleted.fileName}
            </p>
            <p className="text-[9.5px] leading-tight tabular-nums text-[var(--pi-text-muted)]">
              {formatFileSize(downloadCompleted.sizeBytes)}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-testid="dl-hud-open-btn"
              onClick={(e) => {
                e.stopPropagation()
                const targetPath = downloadCompleted.filePath
                dismissDownloadCompleteHud()
                void window.pureIsland?.downloads.openFile(targetPath)
              }}
              title="開啟已下載的檔案"
              className="rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)]"
            >
              開啟
            </button>
            <button
              type="button"
              data-testid="dl-hud-shelf-btn"
              onClick={(e) => {
                e.stopPropagation()
                const targetPath = downloadCompleted.filePath
                dismissDownloadCompleteHud()
                void window.pureIsland?.downloads.addToShelf(targetPath).then((items) => {
                  if (items) setShelfItems(items)
                  expandNow('shelf')
                })
              }}
              title="直接將檔案收進 PureIsland 暫存架"
              style={{
                backgroundColor: 'var(--pi-btn-primary-bg)',
                color: 'var(--pi-btn-primary-text)'
              }}
              className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold transition hover:opacity-90"
            >
              <Inbox className="h-2.5 w-2.5" />
              收進暫存架
            </button>
            <button
              type="button"
              data-testid="dl-hud-reveal-btn"
              onClick={(e) => {
                e.stopPropagation()
                const targetPath = downloadCompleted.filePath
                dismissDownloadCompleteHud()
                void window.pureIsland?.downloads.revealFile(targetPath)
              }}
              title="在檔案總管中顯示位置"
              className="inline-flex items-center gap-0.5 rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--pi-text-secondary)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
            >
              <FolderOpen className="h-2.5 w-2.5" />
              顯示位置
            </button>
          </div>

          <span
            key={downloadCompleted.id}
            className="animate-download-bar pointer-events-none absolute -bottom-0.5 left-0 right-0 h-[2px] rounded-full bg-emerald-500/80"
          />
        </div>
      )
    }

    // 6. 剪貼簿 3 秒智慧收納提示膠囊
    if (collapsedVariant === 'clipboard-toast' && clipboardSuggestion) {
      return (
        <div
          data-testid="clipboard-toast"
          onClick={(e) => {
            e.stopPropagation()
            handleAcceptClipboardSuggestion()
          }}
          className="relative flex h-full w-full items-center gap-2.5"
        >
          {clipboardSuggestion.kind === 'image' && clipboardSuggestion.thumbnailDataUrl ? (
            <img
              src={clipboardSuggestion.thumbnailDataUrl}
              alt="新截圖預覽"
              className="h-6 w-6 shrink-0 rounded-[7px] border border-[var(--pi-border)] object-cover"
            />
          ) : (
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-[var(--pi-subtle-bg)] text-[var(--pi-text-primary)]">
              {clipboardSuggestion.kind === 'image' ? (
                <ImageIcon className="h-3.5 w-3.5" />
              ) : clipboardSuggestion.kind === 'url' ? (
                <Link2 className="h-3.5 w-3.5" />
              ) : (
                <ClipboardCheck className="h-3.5 w-3.5" />
              )}
            </div>
          )}

          <div className="min-w-0 flex-1 text-left">
            <p className="truncate text-[11.5px] font-semibold leading-tight text-[var(--pi-text-strong)]">
              {clipboardSuggestion.title}
            </p>
            <p className="truncate text-[10px] leading-tight text-[var(--pi-text-muted)]">
              {clipboardSuggestion.previewText}
            </p>
          </div>

          <button
            type="button"
            data-testid="clipboard-toast-dismiss"
            onClick={(e) => {
              e.stopPropagation()
              dismissClipboardToast(true)
            }}
            title="略過此提醒"
            aria-label="略過提醒"
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--pi-text-muted)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
          >
            <X className="h-3 w-3" />
          </button>

          <span
            key={clipboardSuggestion.id}
            className="animate-clipboard-bar pointer-events-none absolute -bottom-0.5 left-0 right-0 h-[2px] rounded-full bg-sky-500/75"
          />
        </div>
      )
    }

    // 7. 頂端一甩拖放落入後短暫微回饋
    if (dropSuccessMessage) {
      return (
        <div
          data-testid="collapsed-drop-feedback"
          className="flex w-full items-center justify-center gap-1.5"
        >
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          <span className="text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
            {dropSuccessMessage}
          </span>
        </div>
      )
    }

    // 8. 一般收合態動態膠囊（智慧共存：動態歌詞／媒體、下載進度附身、倒數計時與麥克風靜音紅點）
    const renderActiveDownloadChip = (): React.ReactNode => {
      if (!primaryActiveDownload) return null
      const sizeText = formatFileSize(primaryActiveDownload.downloadedBytes)
      const speedText =
        primaryActiveDownload.speedBytesPerSec > 0
          ? `${formatFileSize(primaryActiveDownload.speedBytesPerSec)}/秒`
          : primaryActiveDownload.fileName
      return (
        <div
          data-testid="collapsed-download-progress"
          title={`下載中：${primaryActiveDownload.fileName}（${sizeText}）`}
          className="flex max-w-[146px] shrink-0 items-center gap-1.5"
        >
          <span className="relative flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-sky-500">
            <ArrowDownToLine className="h-2.5 w-2.5 animate-bounce" />
          </span>
          <span className="truncate text-[10.5px] font-semibold tabular-nums text-[var(--pi-text-primary)]">
            {sizeText} · {speedText}
          </span>
        </div>
      )
    }

    if (primaryActiveDownload && media.hasMedia && media.track) {
      return (
        <div className="flex w-full items-center gap-2">
          {renderMicIndicatorBadge()}
          <CollapsedMediaStrip
            media={media}
            lyrics={lyrics}
            syncedLyricsEnabled={settings.syncedLyricsEnabled}
            activeLyricOverride={activeCollapsedLyric}
          />
          <span className="h-3.5 w-[1px] shrink-0 bg-[var(--pi-divider)]" />
          {renderActiveDownloadChip()}
        </div>
      )
    }

    if (primaryActiveDownload) {
      return (
        <div className="flex w-full items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {renderMicIndicatorBadge()}
            {renderActiveDownloadChip()}
          </div>
          {isTimerActive && <CollapsedTimerChip timer={timer} />}
        </div>
      )
    }

    if (media.hasMedia && media.track && isTimerActive) {
      return (
        <div className="flex w-full items-center gap-2">
          {renderMicIndicatorBadge()}
          <CollapsedMediaStrip
            media={media}
            lyrics={lyrics}
            syncedLyricsEnabled={settings.syncedLyricsEnabled}
            activeLyricOverride={activeCollapsedLyric}
          />
          <span className="h-3.5 w-[1px] shrink-0 bg-[var(--pi-divider)]" />
          <CollapsedTimerChip timer={timer} />
        </div>
      )
    }

    if (media.hasMedia && media.track) {
      return (
        <div className="flex w-full items-center gap-2">
          {renderMicIndicatorBadge()}
          <CollapsedMediaStrip
            media={media}
            lyrics={lyrics}
            syncedLyricsEnabled={settings.syncedLyricsEnabled}
            activeLyricOverride={activeCollapsedLyric}
          />
          {shelfItems.length > 0 && (
            <span
              data-testid="collapsed-shelf-dot"
              title={`暫存架內有 ${shelfItems.length} 個項目`}
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500"
            />
          )}
        </div>
      )
    }

    if (isTimerActive) {
      return (
        <div className="flex w-full items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--pi-text-secondary)]">
            {renderMicIndicatorBadge() ?? <span className="h-2 w-2 rounded-full bg-sky-500" />}
            {timer.label || '倒數中'}
          </span>
          <CollapsedTimerChip timer={timer} />
        </div>
      )
    }

    if (settings.idleDisplayMode !== 'minimal') {
      const clockText = formatIdleClock(idleClockNowMs, {
        use24Hour: settings.idleClock24Hour,
        showDate: settings.idleClockShowDate
      })
      const showWeather =
        settings.idleDisplayMode === 'clock-weather' &&
        weather.status === 'ready' &&
        weather.temperatureC !== null

      const renderWeatherGlyph = (condition: WeatherCondition, isDay: boolean): React.ReactNode => {
        switch (condition) {
          case 'clear':
            return isDay ? (
              <Sun className="h-3.5 w-3.5 text-amber-500" />
            ) : (
              <Moon className="h-3 w-3 text-sky-400" />
            )
          case 'partly-cloudy':
            return <CloudSun className="h-3.5 w-3.5 text-amber-500" />
          case 'cloudy':
            return <Cloud className="h-3.5 w-3.5 text-slate-400" />
          case 'fog':
            return <CloudFog className="h-3.5 w-3.5 text-slate-400" />
          case 'drizzle':
          case 'rain':
            return <CloudRain className="h-3.5 w-3.5 text-sky-500" />
          case 'snow':
            return <CloudSnow className="h-3.5 w-3.5 text-sky-400" />
          case 'thunderstorm':
            return <CloudLightning className="h-3.5 w-3.5 text-amber-500" />
        }
      }

      const idleTitle = showWeather
        ? `${weather.cityName} · ${weather.conditionLabel} ${weather.temperatureC}°C`
        : '待機微時鐘'

      return (
        <div
          data-testid="collapsed-idle-clock"
          title={idleTitle}
          className="flex w-full items-center justify-center gap-2"
        >
          {renderMicIndicatorBadge()}
          <div className="flex items-center gap-1.5">
            {clockText.dateText && (
              <span
                data-testid="collapsed-clock-date"
                className="shrink-0 text-[10.5px] font-medium text-[var(--pi-text-muted)]"
              >
                {clockText.dateText}
              </span>
            )}
            <span
              data-testid="collapsed-clock-time"
              className="shrink-0 text-[12px] font-semibold tabular-nums tracking-tight text-[var(--pi-text-strong)]"
            >
              {clockText.timeText}
            </span>
          </div>
          {showWeather && (
            <>
              <span className="h-3 w-[1px] shrink-0 bg-[var(--pi-divider)]" />
              <span
                data-testid="collapsed-weather-chip"
                className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-semibold tabular-nums text-[var(--pi-text-primary)]"
              >
                {renderWeatherGlyph(weather.condition ?? 'partly-cloudy', weather.isDay)}
                <span>{weather.temperatureC}°</span>
              </span>
            </>
          )}
          {shelfItems.length > 0 && (
            <span
              data-testid="collapsed-shelf-dot"
              title={`暫存架內有 ${shelfItems.length} 個項目`}
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500"
            />
          )}
        </div>
      )
    }

    if (shelfItems.length > 0) {
      return (
        <div className="flex w-full items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-[11.5px] font-medium text-[var(--pi-text-primary)]">
            {renderMicIndicatorBadge() ?? (
              <span
                data-testid="collapsed-shelf-dot"
                style={{ backgroundColor: 'var(--pi-accent-bar)' }}
                className="h-2 w-2 rounded-full"
              />
            )}
            暫存架
          </span>
          <span className="rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[var(--pi-text-primary)]">
            {shelfItems.length} 個項目
          </span>
        </div>
      )
    }

    return (
      <div
        data-testid="collapsed-idle-pill"
        className="flex w-full items-center justify-center gap-2.5"
      >
        {renderMicIndicatorBadge() ?? (
          <span
            style={{ backgroundColor: 'var(--pi-accent-bar-muted)' }}
            className="h-1.5 w-1.5 rounded-full"
          />
        )}
        <span
          style={{ backgroundColor: 'var(--pi-track-bg)' }}
          className="h-1 w-12 rounded-full"
        />
        <span
          style={{ backgroundColor: 'var(--pi-accent-bar-muted)' }}
          className="h-1.5 w-1.5 rounded-full opacity-70"
        />
      </div>
    )
  }

  const renderExpandedFooter = (): React.ReactNode => {
    if (!settings.telemetryEnabled || !settings.showTelemetryBar) return null
    return (
      <div
        data-testid="telemetry-bar"
        className="flex items-center justify-between rounded-full bg-[var(--pi-subtle-bg)] px-2.5 py-1 text-[10px] font-medium tabular-nums text-[var(--pi-text-muted)]"
      >
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1">
            <Cpu className="h-3 w-3 text-[var(--pi-text-faint)]" />
            處理器 {Math.round(telemetry.cpuPercent)}%
          </span>
          <span>記憶體 {Math.round(telemetry.memoryPercent)}%</span>
          {telemetry.gpuTempC !== null && (
            <span className="inline-flex items-center gap-0.5">
              <Thermometer className="h-3 w-3 text-[var(--pi-text-faint)]" />
              顯示卡 {Math.round(telemetry.gpuTempC)}°C
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-[var(--pi-text-muted)]">
          <span className="inline-flex items-center gap-0.5">
            <ArrowDown className="h-2.5 w-2.5 text-sky-500" />
            {formatFileSize(Math.round(telemetry.netDownBytesPerSec))}/秒
          </span>
          <span className="inline-flex items-center gap-0.5">
            <ArrowUp className="h-2.5 w-2.5 text-emerald-500" />
            {formatFileSize(Math.round(telemetry.netUpBytesPerSec))}/秒
          </span>
        </div>
      </div>
    )
  }

  const handleOpenGuide = useCallback(() => {
    expandNow(undefined, true)
    setGuideOpen(true)
  }, [expandNow])

  const renderExpandedContent = (): React.ReactNode => {
    if (guideOpen) {
      return (
        <UserGuideView
          settings={settings}
          hotkeyStatuses={hotkeyStatuses}
          appVersion={appVersion}
          onClose={() => setGuideOpen(false)}
          onOpenSettingsHotkeys={() => {
            setGuideOpen(false)
            setSettingsSection('hotkeys')
            selectTab('settings')
          }}
        />
      )
    }
    switch (island.activeTab) {
      case 'media':
        return (
          <MediaView
            media={media}
            displayPositionSec={displayPositionSec}
            lyrics={lyrics}
            syncedLyricsEnabled={settings.syncedLyricsEnabled}
            onToggleSyncedLyrics={() =>
              void handleSettingsUpdate({ syncedLyricsEnabled: !settings.syncedLyricsEnabled })
            }
            fullLyricsOpen={mediaFullLyricsOpen}
            onToggleFullLyrics={() => {
              setMediaFullLyricsOpen((prev) => {
                const next = !prev
                if (next) setMediaMixerOpen(false)
                return next
              })
            }}
            onCloseFullLyrics={() => setMediaFullLyricsOpen(false)}
            audioSystem={audioSystem}
            mixerOpen={mediaMixerOpen}
            onToggleMixer={() => {
              setMediaMixerOpen((prev) => {
                const next = !prev
                if (next) setMediaFullLyricsOpen(false)
                return next
              })
            }}
            onRefreshAudio={() =>
              void window.pureIsland?.audio.refresh().then(setAudioSystem).catch(() => undefined)
            }
            onSetSessionVolume={(pid, vol) =>
              void window.pureIsland?.audio.setSessionVolume(pid, vol).then(setAudioSystem)
            }
            onToggleSessionMute={(pid) =>
              void window.pureIsland?.audio.toggleSessionMute(pid).then(setAudioSystem)
            }
            onSelectOutputDevice={(deviceId) =>
              void window.pureIsland?.audio.setOutputDevice(deviceId).then(setAudioSystem)
            }
            onToggleMicMute={handleToggleMicMute}
            onSelectSession={handleSelectMediaSession}
            onControl={handleMediaControl}
            onReconnect={handleMediaReconnect}
            onOpenDiagnostics={() => {
              setSettingsSection('diagnostics')
              selectTab('settings')
            }}
            onFocusLockChange={setFocusLock}
          />
        )
      case 'shelf':
        return (
          <ShelfView
            items={shelfItems}
            isDragOver={island.isDragOver}
            onRemove={(id) => void window.pureIsland?.shelf.remove(id).then(setShelfItems)}
            onClear={() => void window.pureIsland?.shelf.clear().then(setShelfItems)}
            onCleanMissing={() => void window.pureIsland?.shelf.cleanMissing().then(setShelfItems)}
            onConvertWebp={async (id) => {
              if (!window.pureIsland) {
                return { items: shelfItems, convertedItem: null, error: '無法連線主程序' }
              }
              const res = await window.pureIsland.shelf.convertToWebp(id, false)
              setShelfItems(res.items)
              return res
            }}
            onCopy={async (id) => (await window.pureIsland?.shelf.copyItem(id)) ?? false}
            onReveal={(id) => void window.pureIsland?.shelf.revealInExplorer(id)}
            onOpenUrl={(url) => void window.pureIsland?.shelf.openUrl(url)}
            onStartDrag={handleShelfStartDrag}
          />
        )
      case 'notes':
        return (
          <NotesView
            notesState={notesState}
            autoFocusToken={notesAutoFocusToken}
            onCreateNote={handleCreateNote}
            onUpdateNote={handleUpdateNote}
            onDeleteNote={handleDeleteNote}
            onSelectNote={handleSelectNote}
            onCopyText={handleCopyText}
            onFocusLockChange={setFocusLock}
          />
        )
      case 'timer':
        return (
          <TimerView
            timer={timer}
            ambient={{
              volumes: ambient.volumes,
              muted: ambient.muted,
              activeCount: ambient.activeCount,
              fadeOutOnTimerComplete: ambient.fadeOutOnTimerComplete,
              panelOpen: timerAmbientOpen,
              onTogglePanel: () => setTimerAmbientOpen((prev) => !prev),
              onChangeVolume: ambient.setChannelVolume,
              onToggleMute: ambient.toggleMute,
              onChangeFadeOut: ambient.setFadeOutOnTimerComplete
            }}
            onStart={handleTimerStart}
            onPause={handleTimerPause}
            onResume={handleTimerResume}
            onReset={handleTimerReset}
            onFocusLockChange={setFocusLock}
          />
        )
      case 'settings':
        return (
          <SettingsView
            settings={settings}
            themeState={themeState}
            weather={weather}
            displays={displays}
            media={media}
            hotkeyStatuses={hotkeyStatuses}
            appVersion={appVersion}
            initialSection={settingsSection}
            onUpdate={handleSettingsUpdate}
            onReset={handleSettingsReset}
            onResetPosition={handleResetPosition}
            onRefreshWeather={handleRefreshWeather}
            onSearchWeatherCity={handleSearchWeatherCity}
            onReconnectMedia={handleMediaReconnect}
            onOpenGuide={handleOpenGuide}
            onHideTemporarily={handleHideTemporarily}
            onQuitApp={handleQuitApp}
            onFocusLockChange={setFocusLock}
            onHotkeyRecordingChange={(recording) => {
              isRecordingHotkeyRef.current = recording
            }}
          />
        )
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <main
        data-theme={themeState.resolvedTheme}
        className="flex h-screen w-screen flex-col items-center justify-start bg-transparent pt-2.5"
      >
        <IslandShell
          shellRef={shellRef}
          mode={island.mode}
          activeTab={island.activeTab}
          resolvedTheme={themeState.resolvedTheme}
          themeMode={settings.themeMode}
          collapsedVariant={collapsedVariant}
          visualStage={visualStage}
          isDraggingWindow={isDraggingWindow}
          isDragSnapPreview={isDragSnapPreview}
          guideOpen={guideOpen}
          mediaFullLyricsOpen={mediaFullLyricsOpen}
          mediaMixerOpen={mediaMixerOpen}
          timerAmbientOpen={timerAmbientOpen}
          commandResultCount={commandResultCount}
          pinned={island.pinned}
          pulsing={island.pulsing}
          hasMedia={media.hasMedia && media.track !== null}
          hasSyncedLyric={hasSyncedLyric}
          hasActiveDownload={primaryActiveDownload !== null}
          isTimerRunning={isTimerActive}
          showMicMutedDot={showMicMutedDot}
          hasIdleWeather={
            settings.idleDisplayMode === 'clock-weather' &&
            weather.status === 'ready' &&
            weather.temperatureC !== null
          }
          shelfCount={shelfItems.length}
          settings={settings}
          expandedVolumeBadge={
            expandedVolumeVisible ? { level: volume.level, muted: volume.muted } : null
          }
          onPointerEnter={handleShellPointerEnter}
          onPointerLeave={handleShellPointerLeave}
          onCollapsedClick={handleCollapsedClick}
          onCollapsedDoubleClick={handleCollapsedDoubleClick}
          onCollapsedMouseDown={handleCollapsedMouseDown}
          onCollapsedPointerDown={beginPotentialDrag}
          onExpandedHeaderPointerDown={beginPotentialDrag}
          onCollapsedContextMenu={handleCollapsedContextMenu}
          onHeaderWheel={handleExpandedHeaderWheel}
          onSelectTab={(tab) => {
            setGuideOpen(false)
            if (tab === 'settings') setSettingsSection('general')
            selectTab(tab)
          }}
          onOpenCommandBar={() => {
            setGuideOpen(false)
            openCommandBar()
          }}
          onOpenGuide={handleOpenGuide}
          onCycleThemeMode={handleCycleThemeMode}
          onTogglePin={togglePin}
          onCollapse={collapseNow}
          onHideTemporarily={handleHideTemporarily}
          onQuitApp={handleQuitApp}
          collapsedContent={renderCollapsedContent()}
          commandBarContent={
            <CommandBar
              onExecute={handleExecuteCommandItem}
              onClose={closeCommandBar}
              onResultCountChange={setCommandResultCount}
            />
          }
          expandedContent={renderExpandedContent()}
          expandedFooter={renderExpandedFooter()}
        />
        {isDraggingWindow && isDragSnapPreview && (
          <div
            data-testid="drag-snap-hint"
            className="pointer-events-none mt-1.5 rounded-full border border-sky-500/40 bg-[var(--pi-card-bg-strong)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--pi-text-primary)] shadow-sm backdrop-blur-md"
          >
            放開以置頂置中
          </div>
        )}
      </main>
    </MotionConfig>
  )
}

export default App
