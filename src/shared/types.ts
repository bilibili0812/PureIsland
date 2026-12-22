import { z } from 'zod'

// ========================
// 靈動島狀態與分頁定義
// ========================

export const IslandModeSchema = z.enum(['collapsed', 'drag-target', 'expanded', 'command-bar'])
export type IslandMode = z.infer<typeof IslandModeSchema>

export const IslandTabSchema = z.enum(['media', 'shelf', 'notes', 'timer', 'settings'])
export type IslandTab = z.infer<typeof IslandTabSchema>

export const ExpandTriggerModeSchema = z.enum(['click', 'hover'])
export type ExpandTriggerMode = z.infer<typeof ExpandTriggerModeSchema>

export const ThemeModeSchema = z.enum(['auto', 'light', 'dark', 'system'])
export type ThemeMode = z.infer<typeof ThemeModeSchema>

export const ResolvedThemeSchema = z.enum(['light', 'dark'])
export type ResolvedTheme = z.infer<typeof ResolvedThemeSchema>

export const LuminanceStateSchema = z.object({
  luminance: z.number().min(0).max(255),
  avgR: z.number().min(0).max(255),
  avgG: z.number().min(0).max(255),
  avgB: z.number().min(0).max(255),
  sampleCount: z.number().int().min(0),
  suggestedTheme: ResolvedThemeSchema,
  active: z.boolean(),
  updatedAt: z.number()
})
export type LuminanceState = z.infer<typeof LuminanceStateSchema>

export const DEFAULT_LUMINANCE_STATE: LuminanceState = {
  luminance: 220,
  avgR: 220,
  avgG: 220,
  avgB: 220,
  sampleCount: 0,
  suggestedTheme: 'light',
  active: false,
  updatedAt: 0
}

export const ThemeRuntimeStateSchema = z.object({
  mode: ThemeModeSchema,
  resolvedTheme: ResolvedThemeSchema,
  systemTheme: ResolvedThemeSchema,
  sampledTheme: ResolvedThemeSchema,
  luminance: LuminanceStateSchema
})
export type ThemeRuntimeState = z.infer<typeof ThemeRuntimeStateSchema>

export const DEFAULT_THEME_RUNTIME_STATE: ThemeRuntimeState = {
  mode: 'auto',
  resolvedTheme: 'light',
  systemTheme: 'light',
  sampledTheme: 'light',
  luminance: { ...DEFAULT_LUMINANCE_STATE }
}

export const ThemeSimulateLuminanceInputSchema = z
  .object({
    luminance: z.number().finite().min(0).max(255).optional(),
    r: z.number().finite().min(0).max(255).optional(),
    g: z.number().finite().min(0).max(255).optional(),
    b: z.number().finite().min(0).max(255).optional()
  })
  .refine(
    (val) =>
      typeof val.luminance === 'number' ||
      (typeof val.r === 'number' && typeof val.g === 'number' && typeof val.b === 'number'),
    { message: '必須提供亮度值（0–255）或完整的 RGB 數值' }
  )
export type ThemeSimulateLuminanceInput = z.infer<typeof ThemeSimulateLuminanceInputSchema>

export const TAB_LABELS: Record<IslandTab, string> = {
  media: '媒體',
  shelf: '暫存架',
  notes: '便利貼',
  timer: '計時器',
  settings: '設定'
}

export const TAB_ORDER: readonly IslandTab[] = ['media', 'shelf', 'notes', 'timer', 'settings']

export const HitRectSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().min(0),
  height: z.number().finite().min(0)
})
export type HitRect = z.infer<typeof HitRectSchema>

export const SetIgnoreMouseEventsInputSchema = z.object({
  ignore: z.boolean()
})
export type SetIgnoreMouseEventsInput = z.infer<typeof SetIgnoreMouseEventsInputSchema>

export const CustomWindowPositionSchema = z.object({
  displayId: z.number().int(),
  relativeX: z.number().int(),
  relativeY: z.number().int()
})
export type CustomWindowPosition = z.infer<typeof CustomWindowPositionSchema>

export const WindowDragStartInputSchema = z.object({}).optional()
export type WindowDragStartInput = z.infer<typeof WindowDragStartInputSchema>

export const WindowDragMoveInputSchema = z.object({}).optional()
export type WindowDragMoveInput = z.infer<typeof WindowDragMoveInputSchema>

export const WindowDragEndInputSchema = z.object({}).optional()
export type WindowDragEndInput = z.infer<typeof WindowDragEndInputSchema>

export const WindowPositionStateSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  displayId: z.number().int(),
  relativeX: z.number().int(),
  relativeY: z.number().int(),
  snappedToTopCenter: z.boolean(),
  isCustom: z.boolean()
})
export type WindowPositionState = z.infer<typeof WindowPositionStateSchema>

// ========================
// 全域／內部快捷鍵與滑鼠手勢自訂
// ========================

export const GlobalHotkeyActionSchema = z.enum([
  'toggleIsland',
  'openCommandBar',
  'openShelf',
  'openNotes',
  'toggleTimer',
  'toggleMicMute',
  'togglePin'
])
export type GlobalHotkeyAction = z.infer<typeof GlobalHotkeyActionSchema>

export const GLOBAL_HOTKEY_ORDER: readonly GlobalHotkeyAction[] = [
  'toggleIsland',
  'openCommandBar',
  'openShelf',
  'openNotes',
  'toggleTimer',
  'toggleMicMute',
  'togglePin'
]

export const GLOBAL_HOTKEY_LABELS: Record<GlobalHotkeyAction, string> = {
  toggleIsland: '展開／收合靈動島',
  openCommandBar: '呼出神速指令列',
  openShelf: '展開並跳至暫存架',
  openNotes: '展開便利貼並自動聚焦',
  toggleTimer: '啟動／暫停倒數計時器',
  toggleMicMute: '全域麥克風一鍵靜音',
  togglePin: '釘選／取消釘選展開鎖定'
}

export const GlobalHotkeyBindingsSchema = z.object({
  toggleIsland: z.string().trim().max(64).default('Alt+Shift+Space'),
  openCommandBar: z.string().trim().max(64).default('Alt+Space'),
  openShelf: z.string().trim().max(64).default('Alt+Shift+S'),
  openNotes: z.string().trim().max(64).default('Alt+Shift+N'),
  toggleTimer: z.string().trim().max(64).default('Alt+Shift+T'),
  toggleMicMute: z.string().trim().max(64).default('Alt+Shift+M'),
  togglePin: z.string().trim().max(64).default('Alt+Shift+P')
})
export type GlobalHotkeyBindings = z.infer<typeof GlobalHotkeyBindingsSchema>

export const DEFAULT_GLOBAL_HOTKEYS: GlobalHotkeyBindings = {
  toggleIsland: 'Alt+Shift+Space',
  openCommandBar: 'Alt+Space',
  openShelf: 'Alt+Shift+S',
  openNotes: 'Alt+Shift+N',
  toggleTimer: 'Alt+Shift+T',
  toggleMicMute: 'Alt+Shift+M',
  togglePin: 'Alt+Shift+P'
}

export const LocalHotkeyActionSchema = z.enum([
  'tabMedia',
  'tabShelf',
  'tabNotes',
  'tabTimer',
  'tabSettings',
  'collapseIsland',
  'mediaPrevious',
  'mediaToggle',
  'mediaNext'
])
export type LocalHotkeyAction = z.infer<typeof LocalHotkeyActionSchema>

export const LOCAL_HOTKEY_ORDER: readonly LocalHotkeyAction[] = [
  'tabMedia',
  'tabShelf',
  'tabNotes',
  'tabTimer',
  'tabSettings',
  'collapseIsland',
  'mediaPrevious',
  'mediaToggle',
  'mediaNext'
]

export const LOCAL_HOTKEY_LABELS: Record<LocalHotkeyAction, string> = {
  tabMedia: '切換至「媒體」分頁',
  tabShelf: '切換至「暫存架」分頁',
  tabNotes: '切換至「便利貼」分頁',
  tabTimer: '切換至「計時器」分頁',
  tabSettings: '切換至「設定」分頁',
  collapseIsland: '收合靈動島',
  mediaPrevious: '播放上一首曲目',
  mediaToggle: '切換播放／暫停',
  mediaNext: '播放下一首曲目'
}

export const LocalHotkeyBindingsSchema = z.object({
  tabMedia: z.string().trim().max(64).default('Ctrl+1'),
  tabShelf: z.string().trim().max(64).default('Ctrl+2'),
  tabNotes: z.string().trim().max(64).default('Ctrl+3'),
  tabTimer: z.string().trim().max(64).default('Ctrl+4'),
  tabSettings: z.string().trim().max(64).default('Ctrl+5'),
  collapseIsland: z.string().trim().max(64).default('Escape'),
  mediaPrevious: z.string().trim().max(64).default('Alt+Left'),
  mediaToggle: z.string().trim().max(64).default('Ctrl+Space'),
  mediaNext: z.string().trim().max(64).default('Alt+Right')
})
export type LocalHotkeyBindings = z.infer<typeof LocalHotkeyBindingsSchema>

export const DEFAULT_LOCAL_HOTKEYS: LocalHotkeyBindings = {
  tabMedia: 'Ctrl+1',
  tabShelf: 'Ctrl+2',
  tabNotes: 'Ctrl+3',
  tabTimer: 'Ctrl+4',
  tabSettings: 'Ctrl+5',
  collapseIsland: 'Escape',
  mediaPrevious: 'Alt+Left',
  mediaToggle: 'Ctrl+Space',
  mediaNext: 'Alt+Right'
}

export const HotkeyRegistrationStatusSchema = z.enum(['active', 'occupied', 'disabled'])
export type HotkeyRegistrationStatus = z.infer<typeof HotkeyRegistrationStatusSchema>

export const HotkeyStatusEntrySchema = z.object({
  action: GlobalHotkeyActionSchema,
  accelerator: z.string(),
  status: HotkeyRegistrationStatusSchema,
  message: z.string()
})
export type HotkeyStatusEntry = z.infer<typeof HotkeyStatusEntrySchema>

export const WheelGestureActionSchema = z.enum(['volume', 'track', 'disabled'])
export type WheelGestureAction = z.infer<typeof WheelGestureActionSchema>

export const MiddleClickGestureActionSchema = z.enum([
  'system-mute',
  'mic-mute',
  'pin-expand',
  'disabled'
])
export type MiddleClickGestureAction = z.infer<typeof MiddleClickGestureActionSchema>

export const DoubleClickGestureActionSchema = z.enum([
  'pin-expand',
  'command-bar',
  'media-toggle',
  'disabled'
])
export type DoubleClickGestureAction = z.infer<typeof DoubleClickGestureActionSchema>

export const MouseGestureSettingsSchema = z.object({
  wheelAction: WheelGestureActionSchema.default('volume'),
  middleClickAction: MiddleClickGestureActionSchema.default('system-mute'),
  doubleClickAction: DoubleClickGestureActionSchema.default('pin-expand')
})
export type MouseGestureSettings = z.infer<typeof MouseGestureSettingsSchema>

export const DEFAULT_MOUSE_GESTURES: MouseGestureSettings = {
  wheelAction: 'volume',
  middleClickAction: 'system-mute',
  doubleClickAction: 'pin-expand'
}

// ========================
// 媒體、頻譜、主音量、分程式混音、輸出裝置與麥克風
// ========================

export const MediaPlaybackStatusSchema = z.enum(['playing', 'paused', 'stopped', 'idle'])
export type MediaPlaybackStatus = z.infer<typeof MediaPlaybackStatusSchema>

export const MediaBridgeStatusSchema = z.enum(['connected', 'mock', 'reconnecting', 'disconnected'])
export type MediaBridgeStatus = z.infer<typeof MediaBridgeStatusSchema>

export const BridgeRuntimeModeSchema = z.enum(['standalone', 'python', 'mock', 'unavailable'])
export type BridgeRuntimeMode = z.infer<typeof BridgeRuntimeModeSchema>

export const MediaTrackInfoSchema = z.object({
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  sourceApp: z.string(),
  thumbnailDataUrl: z.string().nullable(),
  status: MediaPlaybackStatusSchema,
  positionSec: z.number().min(0),
  durationSec: z.number().min(0),
  canPlay: z.boolean(),
  canPause: z.boolean(),
  canNext: z.boolean(),
  canPrevious: z.boolean(),
  canSeek: z.boolean(),
  updatedAt: z.number()
})
export type MediaTrackInfo = z.infer<typeof MediaTrackInfoSchema>

export const MediaSessionSummarySchema = z.object({
  sessionKey: z.string().min(1),
  sourceApp: z.string().min(1),
  title: z.string(),
  artist: z.string(),
  status: MediaPlaybackStatusSchema,
  isActive: z.boolean()
})
export type MediaSessionSummary = z.infer<typeof MediaSessionSummarySchema>

export const MediaSelectSessionInputSchema = z.object({
  sessionKey: z.string().trim().min(1, '媒體來源識別碼不可為空白').nullable()
})
export type MediaSelectSessionInput = z.infer<typeof MediaSelectSessionInputSchema>

export const MediaStateSchema = z.object({
  bridgeStatus: MediaBridgeStatusSchema,
  bridgeMode: BridgeRuntimeModeSchema,
  hasMedia: z.boolean(),
  track: MediaTrackInfoSchema.nullable(),
  sessions: z.array(MediaSessionSummarySchema).default([]),
  activeSessionKey: z.string().nullable().default(null),
  selectedSessionKey: z.string().nullable().default(null),
  spectrum: z.array(z.number().min(0).max(1)).length(8),
  smtcConnected: z.boolean(),
  wasapiReady: z.boolean(),
  wasapiDevice: z.string(),
  lastHeartbeatAt: z.number().nullable(),
  bridgeScriptPath: z.string(),
  pythonExecutable: z.string(),
  lastExitCode: z.number().int().nullable(),
  lastStderr: z.string(),
  errorMessage: z.string().nullable()
})
export type MediaState = z.infer<typeof MediaStateSchema>

export const VolumeStateSchema = z.object({
  level: z.number().int().min(0).max(100),
  muted: z.boolean(),
  available: z.boolean(),
  updatedAt: z.number()
})
export type VolumeState = z.infer<typeof VolumeStateSchema>

export const DEFAULT_VOLUME_STATE: VolumeState = {
  level: 50,
  muted: false,
  available: false,
  updatedAt: 0
}

export const VolumeAdjustInputSchema = z.object({
  delta: z
    .number({ invalid_type_error: '音量變化量必須為數字' })
    .int('音量變化量必須為整數')
    .min(-20, '單次調整不可小於 -20%')
    .max(20, '單次調整不可大於 +20%')
})
export type VolumeAdjustInput = z.infer<typeof VolumeAdjustInputSchema>

export const AudioAppSessionSchema = z.object({
  pid: z.number().int().nonnegative(),
  sessionId: z.string().min(1),
  name: z.string().min(1),
  volume: z.number().int().min(0).max(100),
  muted: z.boolean()
})
export type AudioAppSession = z.infer<typeof AudioAppSessionSchema>

export const AudioOutputDeviceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  isDefault: z.boolean()
})
export type AudioOutputDevice = z.infer<typeof AudioOutputDeviceSchema>

export const MicStateSchema = z.object({
  muted: z.boolean(),
  available: z.boolean(),
  deviceName: z.string()
})
export type MicState = z.infer<typeof MicStateSchema>

export const AudioSystemStateSchema = z.object({
  sessions: z.array(AudioAppSessionSchema),
  outputDevices: z.array(AudioOutputDeviceSchema),
  canSwitchOutput: z.boolean(),
  outputSwitchMessage: z.string().nullable(),
  mic: MicStateSchema,
  updatedAt: z.number()
})
export type AudioSystemState = z.infer<typeof AudioSystemStateSchema>

export const DEFAULT_AUDIO_SYSTEM_STATE: AudioSystemState = {
  sessions: [],
  outputDevices: [],
  canSwitchOutput: true,
  outputSwitchMessage: null,
  mic: {
    muted: false,
    available: false,
    deviceName: ''
  },
  updatedAt: 0
}

export const AudioSessionVolumeInputSchema = z.object({
  pid: z.number().int().nonnegative(),
  sessionId: z.string().min(1).optional(),
  volume: z.number().int().min(0, '音量不可小於 0%').max(100, '音量不可大於 100%')
})
export type AudioSessionVolumeInput = z.infer<typeof AudioSessionVolumeInputSchema>

export const AudioSessionMuteInputSchema = z.object({
  pid: z.number().int().nonnegative(),
  sessionId: z.string().min(1).optional(),
  muted: z.boolean().optional()
})
export type AudioSessionMuteInput = z.infer<typeof AudioSessionMuteInputSchema>

export const AudioSetOutputDeviceInputSchema = z.object({
  deviceId: z.string().min(1, '輸出裝置識別碼不可為空')
})
export type AudioSetOutputDeviceInput = z.infer<typeof AudioSetOutputDeviceInputSchema>

export const MediaControlActionSchema = z.enum([
  'play',
  'pause',
  'toggle',
  'next',
  'previous',
  'seek'
])
export type MediaControlAction = z.infer<typeof MediaControlActionSchema>

export const MediaSetSpectrumActiveInputSchema = z.object({
  active: z.boolean()
})
export type MediaSetSpectrumActiveInput = z.infer<typeof MediaSetSpectrumActiveInputSchema>

export const MediaControlInputSchema = z
  .object({
    action: MediaControlActionSchema,
    positionSec: z.number().finite().min(0, '播放進度不可為負數').optional()
  })
  .refine((val) => val.action !== 'seek' || typeof val.positionSec === 'number', {
    message: '跳轉進度時必須提供有效的秒數'
  })
export type MediaControlInput = z.infer<typeof MediaControlInputSchema>

// ========================
// 硬體微遙測、全螢幕偵測與系統診斷
// ========================

export const TelemetryStateSchema = z.object({
  active: z.boolean(),
  cpuPercent: z.number().min(0).max(100),
  memoryPercent: z.number().min(0).max(100),
  memoryUsedGb: z.number().min(0),
  memoryTotalGb: z.number().min(0),
  netDownBytesPerSec: z.number().min(0),
  netUpBytesPerSec: z.number().min(0),
  gpuTempC: z.number().nullable(),
  gpuLoadPercent: z.number().nullable(),
  updatedAt: z.number()
})
export type TelemetryState = z.infer<typeof TelemetryStateSchema>

export const DEFAULT_TELEMETRY_STATE: TelemetryState = {
  active: false,
  cpuPercent: 0,
  memoryPercent: 0,
  memoryUsedGb: 0,
  memoryTotalGb: 0,
  netDownBytesPerSec: 0,
  netUpBytesPerSec: 0,
  gpuTempC: null,
  gpuLoadPercent: null,
  updatedAt: 0
}

export const TelemetryToggleInputSchema = z.object({
  active: z.boolean()
})
export type TelemetryToggleInput = z.infer<typeof TelemetryToggleInputSchema>

export const FullscreenStatusSchema = z.object({
  isFullscreen: z.boolean(),
  processName: z.string(),
  windowTitle: z.string(),
  suppressedByWhitelist: z.boolean(),
  hidden: z.boolean()
})
export type FullscreenStatus = z.infer<typeof FullscreenStatusSchema>

export const DEFAULT_FULLSCREEN_STATUS: FullscreenStatus = {
  isFullscreen: false,
  processName: '',
  windowTitle: '',
  suppressedByWhitelist: false,
  hidden: false
}

export const DiagnosticsSnapshotSchema = z.object({
  bridgeStatus: MediaBridgeStatusSchema,
  bridgeMode: BridgeRuntimeModeSchema,
  smtcConnected: z.boolean(),
  wasapiReady: z.boolean(),
  wasapiDevice: z.string(),
  volumeAvailable: z.boolean(),
  micAvailable: z.boolean(),
  micDeviceName: z.string(),
  lastHeartbeatAt: z.number().nullable(),
  bridgeScriptPath: z.string(),
  pythonExecutable: z.string(),
  lastExitCode: z.number().int().nullable(),
  lastStderr: z.string(),
  errorMessage: z.string().nullable(),
  fullscreen: FullscreenStatusSchema,
  hotkeyStatuses: z.array(HotkeyStatusEntrySchema),
  telemetry: TelemetryStateSchema
})
export type DiagnosticsSnapshot = z.infer<typeof DiagnosticsSnapshotSchema>

// ========================
// 原生橋接 NDJSON 訊息 Schema
// ========================

export const BridgeInboundMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('media'),
    hasMedia: z.boolean(),
    track: MediaTrackInfoSchema.nullable(),
    sessions: z.array(MediaSessionSummarySchema).optional(),
    activeSessionKey: z.string().nullable().optional(),
    selectedSessionKey: z.string().nullable().optional()
  }),
  z.object({
    type: z.literal('spectrum'),
    bands: z.array(z.number().finite()).min(1).max(32)
  }),
  z.object({
    type: z.literal('volume'),
    level: z.number().int().min(0).max(100),
    muted: z.boolean(),
    available: z.boolean()
  }),
  z.object({
    type: z.literal('audio-sessions'),
    sessions: z.array(AudioAppSessionSchema)
  }),
  z.object({
    type: z.literal('audio-devices'),
    devices: z.array(AudioOutputDeviceSchema),
    canSwitch: z.boolean().optional(),
    message: z.string().nullable().optional()
  }),
  z.object({
    type: z.literal('mic'),
    muted: z.boolean(),
    available: z.boolean(),
    deviceName: z.string().optional()
  }),
  z.object({
    type: z.literal('telemetry'),
    cpuPercent: z.number().finite(),
    memoryPercent: z.number().finite(),
    memoryUsedGb: z.number().finite(),
    memoryTotalGb: z.number().finite(),
    netDownBytesPerSec: z.number().finite(),
    netUpBytesPerSec: z.number().finite(),
    gpuTempC: z.number().finite().nullable().optional(),
    gpuLoadPercent: z.number().finite().nullable().optional(),
    timestamp: z.number().optional()
  }),
  z.object({
    type: z.literal('clipboard-seq'),
    seq: z.number().int().nonnegative()
  }),
  z.object({
    type: z.literal('heartbeat'),
    smtcConnected: z.boolean(),
    wasapiReady: z.boolean(),
    volumeReady: z.boolean().optional(),
    micAvailable: z.boolean().optional(),
    isPlaying: z.boolean(),
    timestamp: z.number()
  }),
  z.object({
    type: z.literal('fullscreen'),
    isFullscreen: z.boolean(),
    processName: z.string().optional(),
    windowTitle: z.string().optional()
  }),
  z.object({
    type: z.literal('luminance'),
    luminance: z.number().finite().min(0).max(255),
    avgR: z.number().finite().min(0).max(255),
    avgG: z.number().finite().min(0).max(255),
    avgB: z.number().finite().min(0).max(255),
    sampleCount: z.number().int().min(0),
    suggestedTheme: ResolvedThemeSchema,
    timestamp: z.number().optional()
  }),
  z.object({
    type: z.literal('window-frame-patched'),
    hwnd: z.number().int(),
    ok: z.boolean(),
    message: z.string().optional()
  }),
  z.object({
    type: z.literal('drag-approach'),
    phase: z.enum(['enter', 'leave']),
    cursorX: z.number().finite().optional(),
    cursorY: z.number().finite().optional()
  }),
  z.object({
    type: z.literal('power-status'),
    hasBattery: z.boolean(),
    onAc: z.boolean(),
    batteryPercent: z.number().int().min(0).max(100),
    isCharging: z.boolean(),
    timestamp: z.number().optional()
  }),
  z.object({
    type: z.literal('bluetooth-event'),
    event: z.enum(['connected', 'disconnected', 'snapshot']),
    deviceName: z.string().optional(),
    batteryPercent: z.number().int().min(0).max(100).nullable().optional(),
    devices: z
      .array(
        z.object({
          name: z.string(),
          connected: z.boolean(),
          batteryPercent: z.number().int().min(0).max(100).nullable()
        })
      )
      .optional(),
    timestamp: z.number().optional()
  }),
  z.object({
    type: z.literal('status'),
    ready: z.boolean(),
    smtcConnected: z.boolean().optional(),
    wasapiReady: z.boolean().optional(),
    wasapiDevice: z.string().optional(),
    volumeReady: z.boolean().optional(),
    micAvailable: z.boolean().optional(),
    message: z.string().optional()
  }),
  z.object({
    type: z.literal('error'),
    message: z.string()
  })
])
export type BridgeInboundMessage = z.infer<typeof BridgeInboundMessageSchema>

// ========================
// 同步動態歌詞（LRCLIB + 本地 LRU 快取）
// ========================

export const LyricLineSchema = z.object({
  timeSec: z.number().finite().min(0),
  text: z.string()
})
export type LyricLine = z.infer<typeof LyricLineSchema>

export const LyricsStatusSchema = z.enum(['idle', 'loading', 'synced', 'plain', 'none'])
export type LyricsStatus = z.infer<typeof LyricsStatusSchema>

export const LyricsSourceSchema = z.enum([
  'lrclib',
  'youtube-subtitles',
  'cache',
  'mock',
  'none'
])
export type LyricsSource = z.infer<typeof LyricsSourceSchema>

export const LyricsStateSchema = z.object({
  trackKey: z.string(),
  status: LyricsStatusSchema,
  source: LyricsSourceSchema,
  lines: z.array(LyricLineSchema),
  plainLines: z.array(z.string()).default([]),
  updatedAt: z.number()
})
export type LyricsState = z.infer<typeof LyricsStateSchema>

export const DEFAULT_LYRICS_STATE: LyricsState = {
  trackKey: '',
  status: 'idle',
  source: 'none',
  lines: [],
  plainLines: [],
  updatedAt: 0
}

// ========================
// 系統動態即時活動（下載進度附身、電源電量、藍牙裝置電量、頂端一甩拖放）
// ========================

export const DownloadProgressItemSchema = z.object({
  id: z.string().min(1),
  fileName: z.string().min(1),
  tempPath: z.string().min(1),
  downloadedBytes: z.number().nonnegative(),
  speedBytesPerSec: z.number().nonnegative(),
  startedAt: z.number().int(),
  updatedAt: z.number().int()
})
export type DownloadProgressItem = z.infer<typeof DownloadProgressItemSchema>

export const DownloadCompletedEventSchema = z.object({
  id: z.string().min(1),
  fileName: z.string().min(1),
  filePath: z.string().min(1),
  sizeBytes: z.number().nonnegative(),
  completedAt: z.number().int()
})
export type DownloadCompletedEvent = z.infer<typeof DownloadCompletedEventSchema>

export const DownloadStateSchema = z.object({
  watching: z.boolean(),
  activeDownloads: z.array(DownloadProgressItemSchema),
  updatedAt: z.number()
})
export type DownloadState = z.infer<typeof DownloadStateSchema>

export const DEFAULT_DOWNLOAD_STATE: DownloadState = {
  watching: false,
  activeDownloads: [],
  updatedAt: 0
}

export const DownloadFilePathInputSchema = z.object({
  filePath: z.string().trim().min(1, '檔案路徑不可為空')
})
export type DownloadFilePathInput = z.infer<typeof DownloadFilePathInputSchema>

export const DownloadSimulateInputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('progress'),
    fileName: z.string().trim().min(1).max(160).default('PureIsland-更新封包.zip'),
    downloadedBytes: z.number().nonnegative().default(44_564_480),
    speedBytesPerSec: z.number().nonnegative().default(8_598_323)
  }),
  z.object({
    kind: z.literal('completed'),
    fileName: z.string().trim().min(1).max(160).default('設計稿-純白靈動島.png'),
    filePath: z.string().trim().min(1).optional(),
    sizeBytes: z.number().nonnegative().default(3_245_000)
  }),
  z.object({
    kind: z.literal('clear')
  })
])
export type DownloadSimulateInput = z.infer<typeof DownloadSimulateInputSchema>

export const PowerHudKindSchema = z.enum(['plugged-in', 'on-battery', 'low-battery'])
export type PowerHudKind = z.infer<typeof PowerHudKindSchema>

export const PowerStatusSchema = z.object({
  hasBattery: z.boolean(),
  onAc: z.boolean(),
  batteryPercent: z.number().int().min(0).max(100),
  isCharging: z.boolean(),
  updatedAt: z.number()
})
export type PowerStatus = z.infer<typeof PowerStatusSchema>

export const PowerHudEventSchema = z.object({
  id: z.string().min(1),
  kind: PowerHudKindSchema,
  batteryPercent: z.number().int().min(0).max(100),
  onAc: z.boolean(),
  isCharging: z.boolean(),
  timestamp: z.number().int()
})
export type PowerHudEvent = z.infer<typeof PowerHudEventSchema>

export const PowerSimulateInputSchema = z.object({
  kind: PowerHudKindSchema,
  batteryPercent: z.number().int().min(0).max(100)
})
export type PowerSimulateInput = z.infer<typeof PowerSimulateInputSchema>

export const BluetoothHudEventSchema = z.object({
  id: z.string().min(1),
  deviceName: z.string().min(1),
  batteryPercent: z.number().int().min(0).max(100).nullable(),
  connected: z.boolean(),
  timestamp: z.number().int()
})
export type BluetoothHudEvent = z.infer<typeof BluetoothHudEventSchema>

export const BluetoothSimulateInputSchema = z.object({
  deviceName: z.string().trim().min(1, '裝置名稱不可為空').max(120),
  batteryPercent: z.number().int().min(0).max(100).nullable().default(86)
})
export type BluetoothSimulateInput = z.infer<typeof BluetoothSimulateInputSchema>

export const DragApproachSimulateInputSchema = z.object({
  phase: z.enum(['enter', 'leave'])
})
export type DragApproachSimulateInput = z.infer<typeof DragApproachSimulateInputSchema>

export const IslandModeNotifyInputSchema = z.object({
  mode: IslandModeSchema
})
export type IslandModeNotifyInput = z.infer<typeof IslandModeNotifyInputSchema>

export const EMPTY_SPECTRUM: number[] = [0, 0, 0, 0, 0, 0, 0, 0]

export const DEFAULT_MEDIA_STATE: MediaState = {
  bridgeStatus: 'disconnected',
  bridgeMode: 'unavailable',
  hasMedia: false,
  track: null,
  sessions: [],
  activeSessionKey: null,
  selectedSessionKey: null,
  spectrum: [...EMPTY_SPECTRUM],
  smtcConnected: false,
  wasapiReady: false,
  wasapiDevice: '',
  lastHeartbeatAt: null,
  bridgeScriptPath: '',
  pythonExecutable: '',
  lastExitCode: null,
  lastStderr: '',
  errorMessage: null
}

// ========================
// 跨視窗檔案與文字暫存架（含 WebP 壓縮與過期清理）
// ========================

export const ShelfItemKindSchema = z.enum(['image', 'file', 'folder', 'text', 'url'])
export type ShelfItemKind = z.infer<typeof ShelfItemKindSchema>

export const ShelfItemSchema = z.object({
  id: z.string().min(1),
  kind: ShelfItemKindSchema,
  name: z.string().min(1),
  createdAt: z.number().int(),
  filePath: z.string().optional(),
  sizeBytes: z.number().nonnegative().optional(),
  originalSizeBytes: z.number().nonnegative().optional(),
  processedLabel: z.string().optional(),
  extension: z.string().optional(),
  thumbnailDataUrl: z.string().nullable().optional(),
  textContent: z.string().optional(),
  charCount: z.number().int().nonnegative().optional(),
  missing: z.boolean().optional()
})
export type ShelfItem = z.infer<typeof ShelfItemSchema>

export const ShelfPersistedDataSchema = z.object({
  version: z.literal(1),
  items: z.array(ShelfItemSchema)
})
export type ShelfPersistedData = z.infer<typeof ShelfPersistedDataSchema>

export const ShelfAddFilesInputSchema = z.object({
  filePaths: z
    .array(z.string().trim().min(1, '檔案路徑不可為空'))
    .min(1, '至少需提供一個檔案路徑')
    .max(100, '單次最多可加入 100 個項目')
})
export type ShelfAddFilesInput = z.infer<typeof ShelfAddFilesInputSchema>

export const ShelfAddTextInputSchema = z.object({
  text: z.string().trim().min(1, '文字內容不可為空白').max(200_000, '文字內容超過上限')
})
export type ShelfAddTextInput = z.infer<typeof ShelfAddTextInputSchema>

export const ShelfItemIdInputSchema = z.object({
  id: z.string().min(1, '項目識別碼不可為空')
})
export type ShelfItemIdInput = z.infer<typeof ShelfItemIdInputSchema>

export const ShelfConvertWebpInputSchema = z.object({
  id: z.string().min(1, '項目識別碼不可為空'),
  replaceOriginalCard: z.boolean().default(false)
})
export type ShelfConvertWebpInput = z.infer<typeof ShelfConvertWebpInputSchema>

export const ShelfExpireDaysSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(3),
  z.literal(7)
])
export type ShelfExpireDays = z.infer<typeof ShelfExpireDaysSchema>

// ========================
// 剪貼簿智慧收納提醒
// ========================

export const ClipboardSuggestionSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['image', 'text', 'url']),
  title: z.string().min(1),
  previewText: z.string(),
  charCount: z.number().int().nonnegative().optional(),
  thumbnailDataUrl: z.string().nullable().optional(),
  createdAt: z.number().int()
})
export type ClipboardSuggestion = z.infer<typeof ClipboardSuggestionSchema>

export const ClipboardSuggestionIdInputSchema = z.object({
  id: z.string().min(1, '提醒識別碼不可為空')
})
export type ClipboardSuggestionIdInput = z.infer<typeof ClipboardSuggestionIdInputSchema>

// ========================
// 便利貼
// ========================

export const NoteItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(80),
  content: z.string().max(100_000),
  createdAt: z.number().int(),
  updatedAt: z.number().int()
})
export type NoteItem = z.infer<typeof NoteItemSchema>

export const NotesStateSchema = z.object({
  version: z.literal(1),
  activeNoteId: z.string().min(1),
  notes: z.array(NoteItemSchema).min(1)
})
export type NotesState = z.infer<typeof NotesStateSchema>

export const NoteCreateInputSchema = z.object({
  title: z.string().trim().min(1, '標題不可為空白').max(80, '標題長度不可超過 80 字').optional()
})
export type NoteCreateInput = z.infer<typeof NoteCreateInputSchema>

export const NoteUpdateInputSchema = z.object({
  id: z.string().min(1, '便利貼識別碼不可為空'),
  title: z.string().trim().min(1, '標題不可為空白').max(80, '標題長度不可超過 80 字').optional(),
  content: z.string().max(100_000, '便利貼內容超過字數上限').optional()
})
export type NoteUpdateInput = z.infer<typeof NoteUpdateInputSchema>

export const NoteQuickAppendInputSchema = z.object({
  text: z.string().trim().min(1, '便利貼內容不可為空白').max(10_000, '單次新增內容超過上限')
})
export type NoteQuickAppendInput = z.infer<typeof NoteQuickAppendInputSchema>

export const NoteIdInputSchema = z.object({
  id: z.string().min(1, '便利貼識別碼不可為空')
})
export type NoteIdInput = z.infer<typeof NoteIdInputSchema>

// ========================
// 無漂移倒數計時器與專注統計
// ========================

export const FocusStatsSchema = z.object({
  version: z.literal(1),
  todayDateKey: z.string(),
  todaySessions: z.number().int().min(0),
  todayFocusMinutes: z.number().int().min(0),
  totalSessions: z.number().int().min(0),
  totalFocusMinutes: z.number().int().min(0),
  streakDays: z.number().int().min(0),
  lastFocusDateKey: z.string().nullable()
})
export type FocusStats = z.infer<typeof FocusStatsSchema>

export function getLocalDateKey(nowMs: number = Date.now()): string {
  const d = new Date(nowMs)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export const DEFAULT_FOCUS_STATS: FocusStats = {
  version: 1,
  todayDateKey: getLocalDateKey(),
  todaySessions: 0,
  todayFocusMinutes: 0,
  totalSessions: 0,
  totalFocusMinutes: 0,
  streakDays: 0,
  lastFocusDateKey: null
}

export const TimerStatusSchema = z.enum(['idle', 'running', 'paused', 'completed'])
export type TimerStatus = z.infer<typeof TimerStatusSchema>

export const TimerStateSchema = z.object({
  status: TimerStatusSchema,
  label: z.string().max(60),
  totalDurationMs: z.number().int().min(0),
  remainingMs: z.number().int().min(0),
  targetEndMs: z.number().int().nullable(),
  completedCount: z.number().int().min(0),
  lastCompletedAt: z.number().int().nullable(),
  focusStats: FocusStatsSchema
})
export type TimerState = z.infer<typeof TimerStateSchema>

export const TimerStartInputSchema = z.object({
  durationMs: z
    .number({ invalid_type_error: '倒數時長必須為數字' })
    .int('倒數時長必須為整數毫秒')
    .min(1_000, '倒數時間至少為 1 秒')
    .max(24 * 60 * 60 * 1_000, '倒數時間不可超過 24 小時'),
  label: z.string().trim().max(60, '備註標籤長度不可超過 60 字').optional()
})
export type TimerStartInput = z.infer<typeof TimerStartInputSchema>

export const DEFAULT_TIMER_STATE: TimerState = {
  status: 'idle',
  label: '',
  totalDurationMs: 25 * 60 * 1_000,
  remainingMs: 25 * 60 * 1_000,
  targetEndMs: null,
  completedCount: 0,
  lastCompletedAt: null,
  focusStats: { ...DEFAULT_FOCUS_STATS }
}

// ========================
// 待機微時鐘與極簡天氣（IP 自動偵測 ＋ 自訂城市）
// ========================

export const IdleDisplayModeSchema = z.enum(['clock-weather', 'clock', 'minimal'])
export type IdleDisplayMode = z.infer<typeof IdleDisplayModeSchema>

export const WeatherLocationModeSchema = z.enum(['ip', 'custom'])
export type WeatherLocationMode = z.infer<typeof WeatherLocationModeSchema>

export const WeatherCitySchema = z.object({
  name: z.string().trim().min(1, '城市名稱不可為空').max(60),
  subtitle: z.string().trim().max(80).optional(),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180)
})
export type WeatherCity = z.infer<typeof WeatherCitySchema>

export const WeatherConditionSchema = z.enum([
  'clear',
  'partly-cloudy',
  'cloudy',
  'fog',
  'drizzle',
  'rain',
  'snow',
  'thunderstorm'
])
export type WeatherCondition = z.infer<typeof WeatherConditionSchema>

export const WeatherStateSchema = z.object({
  status: z.enum(['idle', 'loading', 'ready', 'unavailable']),
  cityName: z.string(),
  temperatureC: z.number().nullable(),
  condition: WeatherConditionSchema.nullable(),
  conditionLabel: z.string(),
  isDay: z.boolean(),
  locationSource: z.enum(['ip', 'custom', 'mock', 'none']),
  updatedAt: z.number()
})
export type WeatherState = z.infer<typeof WeatherStateSchema>

export const DEFAULT_WEATHER_STATE: WeatherState = {
  status: 'idle',
  cityName: '',
  temperatureC: null,
  condition: null,
  conditionLabel: '',
  isDay: true,
  locationSource: 'none',
  updatedAt: 0
}

export const WeatherCitySearchInputSchema = z.object({
  query: z.string().trim().min(1, '請輸入城市名稱').max(60, '搜尋字詞長度不可超過 60 字')
})
export type WeatherCitySearchInput = z.infer<typeof WeatherCitySearchInputSchema>

// ========================
// 螢幕與個人化設定（完全向後相容舊設定檔）
// ========================

export const DisplayInfoSchema = z.object({
  id: z.number().int(),
  label: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  scaleFactor: z.number().positive(),
  isPrimary: z.boolean(),
  bounds: z.object({
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number()
  })
})
export type DisplayInfo = z.infer<typeof DisplayInfoSchema>

export const AppSettingsSchema = z.object({
  displayId: z.number().int().nullable().default(null),
  topOffsetPx: z.number().int().min(0, '頂部間距不可小於 0').max(64, '頂部間距不可超過 64').default(10),
  horizontalOffsetPx: z
    .number()
    .int()
    .min(-400, '水平偏移不可小於 -400')
    .max(400, '水平偏移不可大於 400')
    .default(0),
  glassOpacity: z
    .number()
    .min(0.55, '毛玻璃不透明度不可低於 55%')
    .max(0.98, '毛玻璃不透明度不可超過 98%')
    .default(0.88),
  glassBlurPx: z.number().int().min(8, '模糊強度不可低於 8').max(40, '模糊強度不可超過 40').default(24),
  idleTranslucentEnabled: z.boolean().default(true),
  idleOpacity: z
    .number()
    .min(0.25, '待機透明度不可低於 25%')
    .max(0.95, '待機透明度不可超過 95%')
    .default(0.48),
  idleDisplayMode: IdleDisplayModeSchema.default('clock-weather'),
  idleClock24Hour: z.boolean().default(true),
  idleClockShowDate: z.boolean().default(false),
  weatherLocationMode: WeatherLocationModeSchema.default('ip'),
  weatherCustomCity: WeatherCitySchema.nullable().default(null),
  customPosition: CustomWindowPositionSchema.nullable().default(null),
  themeMode: ThemeModeSchema.default('auto'),
  expandTriggerMode: ExpandTriggerModeSchema.default('click'),
  hoverExpandDelayMs: z
    .number()
    .int()
    .min(200, '懸停展開延遲不可低於 200 毫秒')
    .max(1000, '懸停展開延遲不可超過 1000 毫秒')
    .default(450),
  autoCollapseDelayMs: z
    .number()
    .int()
    .min(150, '自動收合延遲不可低於 150 毫秒')
    .max(3000, '自動收合延遲不可超過 3000 毫秒')
    .default(260),
  globalShortcut: z.string().trim().max(64).default('Alt+Shift+Space'),
  hotkeys: GlobalHotkeyBindingsSchema.default(DEFAULT_GLOBAL_HOTKEYS),
  localHotkeys: LocalHotkeyBindingsSchema.default(DEFAULT_LOCAL_HOTKEYS),
  gestures: MouseGestureSettingsSchema.default(DEFAULT_MOUSE_GESTURES),
  launchAtStartup: z.boolean().default(false),
  hideInFullscreen: z.boolean().default(true),
  fullscreenWhitelist: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  clipboardWatcherEnabled: z.boolean().default(true),
  showMicMutedIndicator: z.boolean().default(true),
  shelfAutoExpireDays: ShelfExpireDaysSchema.default(0),
  telemetryEnabled: z.boolean().default(true),
  showTelemetryBar: z.boolean().default(true),
  topEdgeDragDropEnabled: z.boolean().default(true),
  syncedLyricsEnabled: z.boolean().default(true),
  youtubeSubtitlesFallbackEnabled: z.boolean().default(true),
  downloadWatcherEnabled: z.boolean().default(true),
  powerHudEnabled: z.boolean().default(true),
  bluetoothHudEnabled: z.boolean().default(true)
})
export type AppSettings = z.infer<typeof AppSettingsSchema>

export const AppSettingsPatchSchema = z.object({
  displayId: z.number().int().nullable().optional(),
  topOffsetPx: z.number().int().min(0, '頂部間距不可小於 0').max(64, '頂部間距不可超過 64').optional(),
  horizontalOffsetPx: z
    .number()
    .int()
    .min(-400, '水平偏移不可小於 -400')
    .max(400, '水平偏移不可大於 400')
    .optional(),
  glassOpacity: z
    .number()
    .min(0.55, '毛玻璃不透明度不可低於 55%')
    .max(0.98, '毛玻璃不透明度不可超過 98%')
    .optional(),
  glassBlurPx: z.number().int().min(8, '模糊強度不可低於 8').max(40, '模糊強度不可超過 40').optional(),
  idleTranslucentEnabled: z.boolean().optional(),
  idleOpacity: z
    .number()
    .min(0.25, '待機透明度不可低於 25%')
    .max(0.95, '待機透明度不可超過 95%')
    .optional(),
  idleDisplayMode: IdleDisplayModeSchema.optional(),
  idleClock24Hour: z.boolean().optional(),
  idleClockShowDate: z.boolean().optional(),
  weatherLocationMode: WeatherLocationModeSchema.optional(),
  weatherCustomCity: WeatherCitySchema.nullable().optional(),
  customPosition: CustomWindowPositionSchema.nullable().optional(),
  themeMode: ThemeModeSchema.optional(),
  expandTriggerMode: ExpandTriggerModeSchema.optional(),
  hoverExpandDelayMs: z
    .number()
    .int()
    .min(200, '懸停展開延遲不可低於 200 毫秒')
    .max(1000, '懸停展開延遲不可超過 1000 毫秒')
    .optional(),
  autoCollapseDelayMs: z
    .number()
    .int()
    .min(150, '自動收合延遲不可低於 150 毫秒')
    .max(3000, '自動收合延遲不可超過 3000 毫秒')
    .optional(),
  globalShortcut: z.string().trim().max(64).optional(),
  hotkeys: GlobalHotkeyBindingsSchema.partial().optional(),
  localHotkeys: LocalHotkeyBindingsSchema.partial().optional(),
  gestures: MouseGestureSettingsSchema.partial().optional(),
  launchAtStartup: z.boolean().optional(),
  hideInFullscreen: z.boolean().optional(),
  fullscreenWhitelist: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  clipboardWatcherEnabled: z.boolean().optional(),
  showMicMutedIndicator: z.boolean().optional(),
  shelfAutoExpireDays: ShelfExpireDaysSchema.optional(),
  telemetryEnabled: z.boolean().optional(),
  showTelemetryBar: z.boolean().optional(),
  topEdgeDragDropEnabled: z.boolean().optional(),
  syncedLyricsEnabled: z.boolean().optional(),
  youtubeSubtitlesFallbackEnabled: z.boolean().optional(),
  downloadWatcherEnabled: z.boolean().optional(),
  powerHudEnabled: z.boolean().optional(),
  bluetoothHudEnabled: z.boolean().optional()
})
export type AppSettingsPatch = z.infer<typeof AppSettingsPatchSchema>

export const DEFAULT_SETTINGS: AppSettings = {
  displayId: null,
  topOffsetPx: 10,
  horizontalOffsetPx: 0,
  glassOpacity: 0.88,
  glassBlurPx: 24,
  idleTranslucentEnabled: true,
  idleOpacity: 0.48,
  idleDisplayMode: 'clock-weather',
  idleClock24Hour: true,
  idleClockShowDate: false,
  weatherLocationMode: 'ip',
  weatherCustomCity: null,
  customPosition: null,
  themeMode: 'auto',
  expandTriggerMode: 'click',
  hoverExpandDelayMs: 450,
  autoCollapseDelayMs: 260,
  globalShortcut: DEFAULT_GLOBAL_HOTKEYS.toggleIsland,
  hotkeys: { ...DEFAULT_GLOBAL_HOTKEYS },
  localHotkeys: { ...DEFAULT_LOCAL_HOTKEYS },
  gestures: { ...DEFAULT_MOUSE_GESTURES },
  launchAtStartup: false,
  hideInFullscreen: true,
  fullscreenWhitelist: [],
  clipboardWatcherEnabled: true,
  showMicMutedIndicator: true,
  shelfAutoExpireDays: 0,
  telemetryEnabled: true,
  showTelemetryBar: true,
  topEdgeDragDropEnabled: true,
  syncedLyricsEnabled: true,
  youtubeSubtitlesFallbackEnabled: true,
  downloadWatcherEnabled: true,
  powerHudEnabled: true,
  bluetoothHudEnabled: true
}

export const OpenExternalUrlInputSchema = z.object({
  url: z.string().url('請提供有效的網址格式')
})
export type OpenExternalUrlInput = z.infer<typeof OpenExternalUrlInputSchema>

export const CopyTextInputSchema = z.object({
  text: z.string().max(200_000, '複製文字超過長度上限')
})
export type CopyTextInput = z.infer<typeof CopyTextInputSchema>

// ========================
// 主程序推播事件型別
// ========================

export interface IslandCommandEvent {
  type:
    | 'toggle'
    | 'expand'
    | 'collapse'
    | 'open-tab'
    | 'open-guide'
    | 'open-command-bar'
    | 'open-notes-focus'
    | 'toggle-timer'
    | 'toggle-pin'
    | 'mic-hud'
    | 'drag-approach-enter'
    | 'drag-approach-leave'
    | 'drag-snap-preview'
    | 'cursor-hover'
  tab?: IslandTab
  micMuted?: boolean
  hovered?: boolean
  snapActive?: boolean
}

export interface SettingsUpdateResult {
  settings: AppSettings
  shortcutError: string | null
  hotkeyStatuses: HotkeyStatusEntry[]
}

export interface ShelfWebpResult {
  items: ShelfItem[]
  convertedItem: ShelfItem | null
  error: string | null
}

// ========================
// IPC 通道名稱常數
// ========================

export const IPC_CHANNELS = {
  // 視窗與點擊穿透
  WINDOW_SET_IGNORE_MOUSE: 'window:set-ignore-mouse',
  WINDOW_GET_DISPLAYS: 'window:get-displays',
  WINDOW_GET_POSITION: 'window:get-position',
  WINDOW_DRAG_PREPARE: 'window:drag-prepare',
  WINDOW_DRAG_START: 'window:drag-start',
  WINDOW_DRAG_MOVE: 'window:drag-move',
  WINDOW_DRAG_END: 'window:drag-end',
  WINDOW_RESET_POSITION: 'window:reset-position',
  WINDOW_SHOW_CONTEXT_MENU: 'window:show-context-menu',
  WINDOW_HIDE_TEMPORARILY: 'window:hide-temporarily',
  WINDOW_NOTIFY_ISLAND_MODE: 'window:notify-island-mode',

  // 外觀主題與畫面亮度感應
  THEME_GET_STATE: 'theme:get-state',
  THEME_SIMULATE_LUMINANCE: 'theme:simulate-luminance',
  THEME_STATE_UPDATED: 'theme:state-updated',

  // 媒體、頻譜、動態歌詞、主音量、分程式混音、輸出裝置與麥克風
  MEDIA_GET_STATE: 'media:get-state',
  MEDIA_CONTROL: 'media:control',
  MEDIA_SELECT_SESSION: 'media:select-session',
  MEDIA_SET_SPECTRUM_ACTIVE: 'media:set-spectrum-active',
  MEDIA_RECONNECT: 'media:reconnect',
  MEDIA_STATE_UPDATED: 'media:state-updated',
  LYRICS_GET_STATE: 'lyrics:get-state',
  LYRICS_STATE_UPDATED: 'lyrics:state-updated',

  // 待機極簡天氣
  WEATHER_GET_STATE: 'weather:get-state',
  WEATHER_REFRESH: 'weather:refresh',
  WEATHER_SEARCH_CITY: 'weather:search-city',
  WEATHER_STATE_UPDATED: 'weather:state-updated',

  // 系統動態即時活動（下載附身、電源電量、藍牙電量、頂端拖放模擬）
  DOWNLOAD_GET_STATE: 'download:get-state',
  DOWNLOAD_STATE_UPDATED: 'download:state-updated',
  DOWNLOAD_COMPLETED: 'download:completed',
  DOWNLOAD_OPEN_FILE: 'download:open-file',
  DOWNLOAD_REVEAL_FILE: 'download:reveal-file',
  DOWNLOAD_ADD_TO_SHELF: 'download:add-to-shelf',
  DOWNLOAD_SIMULATE: 'download:simulate',
  LIVE_POWER_EVENT: 'live:power-event',
  LIVE_BLUETOOTH_EVENT: 'live:bluetooth-event',
  LIVE_SIMULATE_POWER: 'live:simulate-power',
  LIVE_SIMULATE_BLUETOOTH: 'live:simulate-bluetooth',
  LIVE_SIMULATE_DRAG_APPROACH: 'live:simulate-drag-approach',
  VOLUME_GET_STATE: 'volume:get-state',
  VOLUME_ADJUST: 'volume:adjust',
  VOLUME_TOGGLE_MUTE: 'volume:toggle-mute',
  VOLUME_STATE_UPDATED: 'volume:state-updated',
  AUDIO_GET_STATE: 'audio:get-state',
  AUDIO_REFRESH: 'audio:refresh',
  AUDIO_SET_SESSION_VOLUME: 'audio:set-session-volume',
  AUDIO_TOGGLE_SESSION_MUTE: 'audio:toggle-session-mute',
  AUDIO_SET_OUTPUT_DEVICE: 'audio:set-output-device',
  AUDIO_TOGGLE_MIC_MUTE: 'audio:toggle-mic-mute',
  AUDIO_STATE_UPDATED: 'audio:state-updated',

  // 暫存架與剪貼簿智慧提醒
  SHELF_LIST: 'shelf:list',
  SHELF_ADD_FILES: 'shelf:add-files',
  SHELF_ADD_TEXT: 'shelf:add-text',
  SHELF_REMOVE: 'shelf:remove',
  SHELF_CLEAR: 'shelf:clear',
  SHELF_CLEAN_MISSING: 'shelf:clean-missing',
  SHELF_COPY_ITEM: 'shelf:copy-item',
  SHELF_REVEAL_IN_EXPLORER: 'shelf:reveal-in-explorer',
  SHELF_OPEN_URL: 'shelf:open-url',
  SHELF_CONVERT_WEBP: 'shelf:convert-webp',
  SHELF_START_DRAG: 'shelf:start-drag',
  SHELF_UPDATED: 'shelf:updated',
  CLIPBOARD_ACCEPT_SUGGESTION: 'clipboard:accept-suggestion',
  CLIPBOARD_DISMISS_SUGGESTION: 'clipboard:dismiss-suggestion',
  CLIPBOARD_SUGGESTION: 'clipboard:suggestion',

  // 便利貼
  NOTES_GET_STATE: 'notes:get-state',
  NOTES_CREATE: 'notes:create',
  NOTES_UPDATE: 'notes:update',
  NOTES_QUICK_APPEND: 'notes:quick-append',
  NOTES_DELETE: 'notes:delete',
  NOTES_SET_ACTIVE: 'notes:set-active',
  NOTES_COPY_TEXT: 'notes:copy-text',

  // 倒數計時器與專注統計
  TIMER_GET_STATE: 'timer:get-state',
  TIMER_START: 'timer:start',
  TIMER_PAUSE: 'timer:pause',
  TIMER_RESUME: 'timer:resume',
  TIMER_RESET: 'timer:reset',
  TIMER_TOGGLE: 'timer:toggle',
  TIMER_STATE_UPDATED: 'timer:state-updated',
  TIMER_COMPLETED: 'timer:completed',

  // 硬體遙測與系統診斷
  TELEMETRY_SET_ACTIVE: 'telemetry:set-active',
  TELEMETRY_UPDATED: 'telemetry:updated',
  DIAGNOSTICS_GET: 'diagnostics:get',

  // 設定、快捷鍵狀態與系統命令
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_RESET: 'settings:reset',
  SETTINGS_GET_HOTKEY_STATUSES: 'settings:get-hotkey-statuses',
  SETTINGS_UPDATED: 'settings:updated',
  HOTKEY_STATUSES_UPDATED: 'settings:hotkey-statuses-updated',
  ISLAND_COMMAND: 'island:command',
  APP_GET_INFO: 'app:get-info',
  APP_QUIT: 'app:quit'
} as const
