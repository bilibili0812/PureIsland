import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { StringDecoder } from 'string_decoder'
import type { DragApproachZone } from '@shared/hudPriority'
import {
  applyExplicitSeekToAnchor,
  computeAnchoredPositionSec,
  reconcilePlaybackAnchor,
  type PlaybackAnchor
} from '@shared/playbackClock'
import {
  computePerceivedLuminance,
  evaluateLuminanceHysteresis
} from '@shared/themeEngine'
import {
  BridgeInboundMessageSchema,
  DEFAULT_AUDIO_SYSTEM_STATE,
  DEFAULT_LUMINANCE_STATE,
  DEFAULT_MEDIA_STATE,
  DEFAULT_TELEMETRY_STATE,
  DEFAULT_VOLUME_STATE,
  EMPTY_SPECTRUM,
  type AudioSystemState,
  type BridgeInboundMessage,
  type BridgeRuntimeMode,
  type LuminanceState,
  type MediaControlInput,
  type MediaSessionSummary,
  type MediaState,
  type MediaTrackInfo,
  type PowerStatus,
  type TelemetryState,
  type ThemeSimulateLuminanceInput,
  type VolumeState
} from '@shared/types'
import {
  resolveBridgeLaunchPlan,
  resolvePythonRuntime,
  type PythonProbeResult
} from './pythonResolver'
import type { ScreenSampleRect } from './windowManager'

const MAX_LINE_BYTES = 10 * 1024 * 1024
const MAX_STDERR_CHARS = 3000
const SPECTRUM_BAND_COUNT = 8
const SPECTRUM_FPS_MS = 33
const MAX_SIDECAR_FAILURES = 3

export interface NdjsonParseResult {
  messages: BridgeInboundMessage[]
  errors: string[]
}

/**
 * 強韌 NDJSON 串流解析器：
 * 處理任意管線斷包、UTF-8 多位元組切分、空行、錯誤 JSON 與不符 Schema 的訊息，
 * 確保單筆異常資料絕不影響後續串流解析。
 */
export class NdjsonLineParser {
  private readonly decoder = new StringDecoder('utf8')
  private remainder = ''

  public push(chunk: string | Buffer): NdjsonParseResult {
    const text = typeof chunk === 'string' ? chunk : this.decoder.write(chunk)
    return this.consumeText(text)
  }

  public flush(): NdjsonParseResult {
    const tail = this.decoder.end()
    const combined = this.remainder + tail
    this.remainder = ''
    if (!combined.trim()) {
      return { messages: [], errors: [] }
    }
    return this.parseSingleLine(combined)
  }

  public reset(): void {
    this.remainder = ''
    this.decoder.end()
  }

  private consumeText(text: string): NdjsonParseResult {
    const messages: BridgeInboundMessage[] = []
    const errors: string[] = []

    this.remainder += text
    if (this.remainder.length > MAX_LINE_BYTES) {
      errors.push('單行訊息超過上限，已重設緩衝區')
      this.remainder = ''
      return { messages, errors }
    }

    let newlineIdx = this.remainder.indexOf('\n')
    while (newlineIdx !== -1) {
      const rawLine = this.remainder.slice(0, newlineIdx).replace(/\r$/, '')
      this.remainder = this.remainder.slice(newlineIdx + 1)

      if (rawLine.trim().length > 0) {
        const res = this.parseSingleLine(rawLine)
        messages.push(...res.messages)
        errors.push(...res.errors)
      }
      newlineIdx = this.remainder.indexOf('\n')
    }

    return { messages, errors }
  }

  private parseSingleLine(line: string): NdjsonParseResult {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      return { messages: [], errors: ['無效的 JSON 格式'] }
    }

    const validated = BridgeInboundMessageSchema.safeParse(parsed)
    if (!validated.success) {
      return {
        messages: [],
        errors: [`訊息格式不符合規格：${validated.error.issues[0]?.message ?? '未知錯誤'}`]
      }
    }

    return { messages: [validated.data], errors: [] }
  }
}

function makeMockCoverSvg(primary: string, secondary: string, accent: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${primary}"/>
        <stop offset="100%" stop-color="${secondary}"/>
      </linearGradient>
    </defs>
    <rect width="160" height="160" rx="28" fill="url(#g)"/>
    <circle cx="80" cy="80" r="46" fill="rgba(255,255,255,0.55)"/>
    <circle cx="80" cy="80" r="16" fill="${accent}" opacity="0.85"/>
    <circle cx="80" cy="80" r="5" fill="#FFFFFF"/>
  </svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf-8').toString('base64')}`
}

interface MockTrackSeed {
  title: string
  artist: string
  album: string
  sourceApp: string
  durationSec: number
  initialPositionSec: number
  thumbnailDataUrl: string | null
}

const MOCK_TRACKS: readonly MockTrackSeed[] = [
  {
    title: '清晨白霧',
    artist: '林深',
    album: '靜謐日光',
    sourceApp: '模擬媒體',
    durationSec: 214,
    initialPositionSec: 64,
    thumbnailDataUrl: makeMockCoverSvg('#E2E8F0', '#F8FAFC', '#334155')
  },
  {
    title: '雨後微風與城市午後咖啡香（延伸純音樂版）',
    artist: '陳嶼',
    album: '午後慢步',
    sourceApp: '模擬媒體',
    durationSec: 192,
    initialPositionSec: 28,
    thumbnailDataUrl: makeMockCoverSvg('#E0F2FE', '#F8FAFC', '#0284C7')
  },
  {
    title: '夜色星塵（鋼琴獨奏）',
    artist: '蘇晴',
    album: '白夜絮語',
    sourceApp: '模擬媒體',
    durationSec: 248,
    initialPositionSec: 12,
    thumbnailDataUrl: null
  }
]

function normalizeSpectrum(bands: number[]): number[] {
  const result = new Array<number>(SPECTRUM_BAND_COUNT).fill(0)
  for (let i = 0; i < SPECTRUM_BAND_COUNT; i++) {
    const srcIdx = Math.min(bands.length - 1, Math.floor((i * bands.length) / SPECTRUM_BAND_COUNT))
    const raw = bands[srcIdx] ?? 0
    result[i] = Math.max(0, Math.min(1, Number.isFinite(raw) ? raw : 0))
  }
  return result
}

const MOCK_SPOTIFY_SEED: MockTrackSeed = {
  title: '夜色星塵（鋼琴獨奏）',
  artist: '蘇晴',
  album: '白夜絮語',
  sourceApp: 'Spotify',
  durationSec: 248,
  initialPositionSec: 38,
  thumbnailDataUrl: makeMockCoverSvg('#DCFCE7', '#F0FDF4', '#16A34A')
}

export interface MediaServiceOptions {
  useMockMedia: boolean
  mockStartIdle?: boolean
  bridgeDir: string
  preferStandaloneBridge?: boolean
  pythonResolver?: (bridgeDir: string) => PythonProbeResult
  onStateChange: (state: MediaState) => void
  onVolumeChange?: (volume: VolumeState) => void
  onAudioSystemChange?: (audio: AudioSystemState) => void
  onTelemetryChange?: (telemetry: TelemetryState) => void
  onLuminanceChange?: (luminance: LuminanceState) => void
  onFullscreenChange?: (info: {
    isFullscreen: boolean
    processName: string
    windowTitle: string
  }) => void
  onDragApproach?: (phase: 'enter' | 'leave') => void
  onPowerStatus?: (status: PowerStatus) => void
  onBluetoothConnected?: (event: {
    deviceName: string
    batteryPercent: number | null
    timestamp: number
  }) => void
  onClipboardSequence?: (seq: number) => void
}

export class MediaService {
  private readonly forceMock: boolean
  private readonly mockStartIdle: boolean
  private readonly bridgeDir: string
  private readonly preferStandaloneBridge: boolean
  private readonly pythonResolver: (bridgeDir: string) => PythonProbeResult
  private readonly onStateChange: (state: MediaState) => void
  private readonly onVolumeChange?: (volume: VolumeState) => void
  private readonly onAudioSystemChange?: (audio: AudioSystemState) => void
  private readonly onTelemetryChange?: (telemetry: TelemetryState) => void
  private readonly onLuminanceChange?: (luminance: LuminanceState) => void
  private readonly onFullscreenChange?: (info: {
    isFullscreen: boolean
    processName: string
    windowTitle: string
  }) => void
  private readonly onDragApproach?: (phase: 'enter' | 'leave') => void
  private readonly onPowerStatus?: (status: PowerStatus) => void
  private readonly onBluetoothConnected?: (event: {
    deviceName: string
    batteryPercent: number | null
    timestamp: number
  }) => void
  private readonly onClipboardSequence?: (seq: number) => void

  private state: MediaState = { ...DEFAULT_MEDIA_STATE, spectrum: [...EMPTY_SPECTRUM] }
  private volumeState: VolumeState = { ...DEFAULT_VOLUME_STATE }
  private audioSystemState: AudioSystemState = {
    ...DEFAULT_AUDIO_SYSTEM_STATE,
    sessions: [],
    outputDevices: [],
    mic: { ...DEFAULT_AUDIO_SYSTEM_STATE.mic }
  }
  private telemetryState: TelemetryState = { ...DEFAULT_TELEMETRY_STATE }
  private telemetryRequested = false
  private luminanceState: LuminanceState = { ...DEFAULT_LUMINANCE_STATE }
  private luminanceRequested = false
  private luminanceRect: ScreenSampleRect | null = null
  private lastLuminanceConfigSig = ''
  private dragApproachRequested = false
  private dragApproachZone: DragApproachZone | null = null
  private lastDragApproachConfigSig = ''
  private spectrumConsumerVisible = true
  private lastSpectrumEnabledSent: boolean | null = null
  private powerWatcherEnabled = true
  private bluetoothWatcherEnabled = true
  private lastPatchedHwnd: number | null = null

  private child: ChildProcessWithoutNullStreams | null = null
  private parser = new NdjsonLineParser()
  private stderrDecoder = new StringDecoder('utf8')
  private stderrBuffer = ''
  private restartTimer: NodeJS.Timeout | null = null
  private consecutiveFailures = 0
  private destroyed = false
  private activeMockMode = false
  private playbackAnchor: PlaybackAnchor | null = null
  private selectedSessionKey: string | null = null

  // 模擬模式狀態
  private mockActiveSession: 'mock-primary' | 'mock-spotify' = 'mock-primary'
  private mockTrackIndex = 0
  private mockStatus: 'playing' | 'paused' = 'playing'
  private mockPositionSec = MOCK_TRACKS[0].initialPositionSec
  private mockSpotifyStatus: 'playing' | 'paused' = 'paused'
  private mockSpotifyPositionSec = MOCK_SPOTIFY_SEED.initialPositionSec
  private mockLastTickMs = Date.now()
  private mockPhase = 0
  private mockSpectrumTimer: NodeJS.Timeout | null = null
  private mockProgressTimer: NodeJS.Timeout | null = null
  private mockTelemetryTimer: NodeJS.Timeout | null = null

  constructor(options: MediaServiceOptions) {
    this.forceMock = options.useMockMedia
    this.mockStartIdle = Boolean(options.mockStartIdle)
    this.bridgeDir = options.bridgeDir
    this.preferStandaloneBridge = Boolean(options.preferStandaloneBridge)
    this.pythonResolver = options.pythonResolver ?? resolvePythonRuntime
    this.onStateChange = options.onStateChange
    this.onVolumeChange = options.onVolumeChange
    this.onAudioSystemChange = options.onAudioSystemChange
    this.onTelemetryChange = options.onTelemetryChange
    this.onLuminanceChange = options.onLuminanceChange
    this.onFullscreenChange = options.onFullscreenChange
    this.onDragApproach = options.onDragApproach
    this.onPowerStatus = options.onPowerStatus
    this.onBluetoothConnected = options.onBluetoothConnected
    this.onClipboardSequence = options.onClipboardSequence
  }

  public start(): void {
    this.destroyed = false
    if (this.forceMock) {
      this.startMockProvider()
      return
    }
    this.spawnSidecar()
  }

  public getState(): MediaState {
    return this.state
  }

  public getVolumeState(): VolumeState {
    return { ...this.volumeState }
  }

  public getAudioSystemState(): AudioSystemState {
    return {
      ...this.audioSystemState,
      sessions: this.audioSystemState.sessions.map((s) => ({ ...s })),
      outputDevices: this.audioSystemState.outputDevices.map((d) => ({ ...d })),
      mic: { ...this.audioSystemState.mic }
    }
  }

  public getTelemetryState(): TelemetryState {
    return { ...this.telemetryState }
  }

  public getLuminanceState(): LuminanceState {
    return { ...this.luminanceState }
  }

  /**
   * 透過原生 Win32/DWM 橋接強制清除視窗非客戶端標題列樣式並停用 DWM 非客戶端繪製
   */
  public patchWindowFrame(hwnd: number): void {
    if (!Number.isFinite(hwnd) || hwnd <= 0) return
    this.lastPatchedHwnd = Math.trunc(hwnd)
    if (!this.activeMockMode && this.child) {
      this.writeToSidecar({
        type: 'patch_window_frame',
        hwnd: this.lastPatchedHwnd
      })
    }
  }

  /**
   * 設定頂端一甩拖放感應（僅於開關開啟、收合態且非隱藏時啟用，平時零額外負載）
   */
  public setDragApproachConfig(enabled: boolean, zone: DragApproachZone | null): void {
    this.dragApproachRequested = enabled
    if (zone) {
      this.dragApproachZone = zone
    }
    const effectiveZone = zone ?? this.dragApproachZone
    const sig = `${enabled}:${effectiveZone ? `${effectiveZone.left},${effectiveZone.top},${effectiveZone.right},${effectiveZone.bottom},${effectiveZone.monitorTop},${effectiveZone.dpiScale}` : 'none'}`
    if (this.activeMockMode || !this.child || sig === this.lastDragApproachConfigSig) {
      return
    }
    this.lastDragApproachConfigSig = sig
    this.writeToSidecar({
      type: 'drag-approach',
      enabled,
      ...(effectiveZone ? { zone: effectiveZone } : {})
    })
  }

  public setPowerWatcherEnabled(enabled: boolean): void {
    this.powerWatcherEnabled = enabled
    if (!this.activeMockMode && this.child) {
      this.writeToSidecar({ type: 'power', enabled })
    }
  }

  public queryPowerStatus(): void {
    if (!this.activeMockMode && this.child) {
      this.writeToSidecar({ type: 'power', action: 'query' })
    }
  }

  public setBluetoothWatcherEnabled(enabled: boolean): void {
    this.bluetoothWatcherEnabled = enabled
    if (!this.activeMockMode && this.child) {
      this.writeToSidecar({ type: 'bluetooth', enabled })
    }
  }

  /**
   * 僅於畫面實際顯示頻譜條且視窗可見／未鎖定時啟用 30fps WASAPI 頻譜採樣，
   * 避免收合 HUD、其他分頁、視窗隱藏或鎖定螢幕期間背景空跑 FFT 與 stdout IPC。
   */
  public setSpectrumActive(active: boolean): void {
    if (this.spectrumConsumerVisible === active && this.lastSpectrumEnabledSent === active) {
      return
    }
    this.spectrumConsumerVisible = active
    if (!active && this.state.spectrum.some((v) => v > 0)) {
      this.emitState({
        ...this.state,
        spectrum: [...EMPTY_SPECTRUM]
      })
    }
    if (this.activeMockMode) {
      this.syncMockTimers()
      return
    }
    if (this.child && this.lastSpectrumEnabledSent !== active) {
      this.lastSpectrumEnabledSent = active
      this.writeToSidecar({ type: 'spectrum', enabled: active })
    }
  }

  public setLuminanceSampling(
    enabled: boolean,
    rect: ScreenSampleRect | null,
    forceSampleNow = false
  ): void {
    this.luminanceRequested = enabled
    if (rect) {
      this.luminanceRect = rect
    }
    const effectiveRect = rect ?? this.luminanceRect
    const sig = `${enabled}:${effectiveRect ? `${effectiveRect.left},${effectiveRect.top},${effectiveRect.right},${effectiveRect.bottom},${effectiveRect.monitorLeft},${effectiveRect.monitorTop},${effectiveRect.monitorRight},${effectiveRect.monitorBottom}` : 'none'}`
    if (this.luminanceState.active !== enabled) {
      this.emitLuminance({
        ...this.luminanceState,
        active: enabled
      })
    }
    if (this.activeMockMode || !this.child) {
      return
    }
    if (sig !== this.lastLuminanceConfigSig) {
      this.lastLuminanceConfigSig = sig
      this.writeToSidecar({
        type: 'luminance',
        enabled,
        ...(effectiveRect ? { rect: effectiveRect } : {})
      })
    }
    if (enabled && forceSampleNow && effectiveRect) {
      this.writeToSidecar({
        type: 'luminance',
        action: 'sample-once',
        rect: effectiveRect
      })
    }
  }

  /**
   * 模擬模式／自動化測試用亮度注入鉤子：
   * 遵循與原生採樣相同的感知亮度公式與 115 / 145 遲滯區間防閃爍演算法
   */
  public simulateLuminance(input: ThemeSimulateLuminanceInput): LuminanceState {
    const r = typeof input.r === 'number' ? input.r : (input.luminance ?? 220)
    const g = typeof input.g === 'number' ? input.g : (input.luminance ?? 220)
    const b = typeof input.b === 'number' ? input.b : (input.luminance ?? 220)
    const lum =
      typeof input.luminance === 'number'
        ? Math.max(0, Math.min(255, Math.round(input.luminance * 100) / 100))
        : computePerceivedLuminance(r, g, b)
    const nextSuggested = evaluateLuminanceHysteresis(lum, this.luminanceState.suggestedTheme)
    const nextState: LuminanceState = {
      luminance: lum,
      avgR: Math.round(r * 10) / 10,
      avgG: Math.round(g * 10) / 10,
      avgB: Math.round(b * 10) / 10,
      sampleCount: 10,
      suggestedTheme: nextSuggested,
      active: this.luminanceRequested,
      updatedAt: Date.now()
    }
    this.emitLuminance(nextState)
    return this.getLuminanceState()
  }

  public isMockMode(): boolean {
    return this.activeMockMode
  }

  public reconnect(): void {
    this.consecutiveFailures = 0
    this.clearRestartTimer()
    this.stopMockProvider()
    this.killSidecar()

    if (this.forceMock) {
      this.startMockProvider()
      return
    }
    this.spawnSidecar()
  }

  public selectSession(sessionKey: string | null): MediaState {
    const normalized =
      typeof sessionKey === 'string' && sessionKey.trim().length > 0 ? sessionKey.trim() : null
    this.selectedSessionKey = normalized

    if (this.activeMockMode) {
      if (this.mockStartIdle) {
        return this.getState()
      }
      this.mockActiveSession = normalized === 'mock-spotify' ? 'mock-spotify' : 'mock-primary'
      this.mockLastTickMs = Date.now()
      this.publishMockState()
      this.syncMockTimers()
      return this.getState()
    }

    this.playbackAnchor = null
    this.emitState({
      ...this.state,
      selectedSessionKey: normalized
    })
    if (this.child) {
      this.writeToSidecar({
        type: 'select-session',
        sessionKey: normalized
      })
    }
    return this.getState()
  }

  public sendControl(input: MediaControlInput): void {
    if (this.activeMockMode) {
      this.handleMockControl(input)
      return
    }
    if (input.action === 'seek' && typeof input.positionSec === 'number') {
      const nowMs = Date.now()
      this.playbackAnchor = applyExplicitSeekToAnchor(this.playbackAnchor, input.positionSec, nowMs)
      if (this.state.track) {
        const clamped =
          this.state.track.durationSec > 0
            ? Math.min(this.state.track.durationSec, Math.max(0, input.positionSec))
            : Math.max(0, input.positionSec)
        this.emitState({
          ...this.state,
          track: {
            ...this.state.track,
            positionSec: Math.round(clamped * 100) / 100,
            updatedAt: nowMs
          }
        })
      }
    }
    this.writeToSidecar({
      type: 'control',
      action: input.action,
      ...(typeof input.positionSec === 'number' ? { positionSec: input.positionSec } : {})
    })
  }

  public adjustVolume(deltaPercent: number): VolumeState {
    const safeDelta = Math.max(-20, Math.min(20, Math.round(deltaPercent)))
    const optimisticLevel = Math.max(0, Math.min(100, this.volumeState.level + safeDelta))
    const optimisticMuted = safeDelta > 0 && optimisticLevel > 0 ? false : this.volumeState.muted
    this.emitVolume({
      ...this.volumeState,
      level: optimisticLevel,
      muted: optimisticMuted,
      available: true,
      updatedAt: Date.now()
    })
    if (!this.activeMockMode && this.child) {
      this.writeToSidecar({ type: 'volume', action: 'adjust', delta: safeDelta })
    }
    return this.getVolumeState()
  }

  public toggleMute(): VolumeState {
    this.emitVolume({
      ...this.volumeState,
      muted: !this.volumeState.muted,
      available: true,
      updatedAt: Date.now()
    })
    if (!this.activeMockMode && this.child) {
      this.writeToSidecar({ type: 'volume', action: 'toggle-mute' })
    }
    return this.getVolumeState()
  }

  public refreshAudioSystem(): AudioSystemState {
    if (!this.activeMockMode && this.child) {
      this.writeToSidecar({ type: 'audio-refresh' })
    }
    return this.getAudioSystemState()
  }

  public setSessionVolume(pid: number, volume: number): AudioSystemState {
    const clamped = Math.max(0, Math.min(100, Math.round(volume)))
    this.emitAudioSystem({
      ...this.audioSystemState,
      sessions: this.audioSystemState.sessions.map((s) =>
        s.pid === pid ? { ...s, volume: clamped, muted: clamped > 0 ? false : s.muted } : s
      ),
      updatedAt: Date.now()
    })
    if (!this.activeMockMode && this.child) {
      this.writeToSidecar({ type: 'session-volume', pid, volume: clamped })
    }
    return this.getAudioSystemState()
  }

  public toggleSessionMute(pid: number, explicitMuted?: boolean): AudioSystemState {
    this.emitAudioSystem({
      ...this.audioSystemState,
      sessions: this.audioSystemState.sessions.map((s) =>
        s.pid === pid
          ? { ...s, muted: explicitMuted === undefined ? !s.muted : explicitMuted }
          : s
      ),
      updatedAt: Date.now()
    })
    if (!this.activeMockMode && this.child) {
      this.writeToSidecar({
        type: 'session-mute',
        pid,
        ...(typeof explicitMuted === 'boolean' ? { muted: explicitMuted } : {})
      })
    }
    return this.getAudioSystemState()
  }

  public setOutputDevice(deviceId: string): AudioSystemState {
    if (this.activeMockMode) {
      this.emitAudioSystem({
        ...this.audioSystemState,
        outputDevices: this.audioSystemState.outputDevices.map((d) => ({
          ...d,
          isDefault: d.id === deviceId
        })),
        outputSwitchMessage: null,
        updatedAt: Date.now()
      })
      return this.getAudioSystemState()
    }
    if (this.child) {
      this.writeToSidecar({ type: 'set-output-device', deviceId })
    }
    return this.getAudioSystemState()
  }

  public toggleMicMute(): AudioSystemState {
    const nextMuted = !this.audioSystemState.mic.muted
    this.emitAudioSystem({
      ...this.audioSystemState,
      mic: {
        ...this.audioSystemState.mic,
        muted: nextMuted
      },
      updatedAt: Date.now()
    })
    if (!this.activeMockMode && this.child) {
      this.writeToSidecar({ type: 'mic', action: 'toggle-mute' })
    }
    return this.getAudioSystemState()
  }

  public setTelemetryActive(active: boolean): TelemetryState {
    this.telemetryRequested = active
    if (this.activeMockMode) {
      this.syncMockTelemetryTimer()
      if (active) {
        this.publishMockTelemetry()
      } else {
        this.emitTelemetry({ ...this.telemetryState, active: false })
      }
      return this.getTelemetryState()
    }

    this.emitTelemetry({ ...this.telemetryState, active })
    if (this.child) {
      this.writeToSidecar({ type: 'telemetry', enabled: active })
    }
    return this.getTelemetryState()
  }

  public destroy(): void {
    this.destroyed = true
    this.clearRestartTimer()
    this.stopMockProvider()
    this.killSidecar()
  }

  private emitState(next: MediaState): void {
    this.state = next
    this.onStateChange(next)
  }

  private emitVolume(next: VolumeState): void {
    this.volumeState = next
    this.onVolumeChange?.({ ...next })
  }

  private emitAudioSystem(next: AudioSystemState): void {
    this.audioSystemState = next
    this.onAudioSystemChange?.(this.getAudioSystemState())
  }

  private emitTelemetry(next: TelemetryState): void {
    this.telemetryState = next
    this.onTelemetryChange?.({ ...next })
  }

  private emitLuminance(next: LuminanceState): void {
    this.luminanceState = next
    this.onLuminanceChange?.({ ...next })
  }

  private writeToSidecar(payload: Record<string, unknown>): void {
    if (!this.child || this.child.killed || !this.child.stdin.writable) {
      return
    }
    try {
      this.child.stdin.write(`${JSON.stringify(payload)}\n`)
    } catch {
      // 忽略寫入失敗，交由行程結束事件自動重連
    }
  }

  private appendStderr(text: string): void {
    if (!text) return
    const combined = this.stderrBuffer ? `${this.stderrBuffer}${text}` : text
    this.stderrBuffer =
      combined.length > MAX_STDERR_CHARS
        ? combined.slice(combined.length - MAX_STDERR_CHARS)
        : combined
  }

  private getTrimmedStderr(): string {
    return this.stderrBuffer.trim()
  }

  private spawnSidecar(): void {
    if (this.destroyed) return
    this.stopMockProvider()
    this.killSidecar()
    this.playbackAnchor = null
    this.parser.reset()
    this.stderrDecoder = new StringDecoder('utf8')
    this.stderrBuffer = ''

    const resolved = resolveBridgeLaunchPlan({
      bridgeDir: this.bridgeDir,
      preferStandalone: this.preferStandaloneBridge,
      pythonResolver: this.pythonResolver
    })

    if (!resolved.plan) {
      this.emitState({
        ...DEFAULT_MEDIA_STATE,
        bridgeStatus: 'disconnected',
        bridgeMode: 'unavailable',
        bridgeScriptPath: resolved.checkedPath,
        pythonExecutable: '未偵測到可用執行環境',
        lastExitCode: null,
        lastStderr: resolved.attemptedSummary,
        errorMessage: resolved.errorMessage ?? '找不到可用的原生媒體橋接'
      })
      return
    }

    const plan = resolved.plan
    const scriptPath = plan.scriptOrExePath
    const pythonDisplay = plan.runtimeDisplay
    const activeBridgeMode: BridgeRuntimeMode = plan.mode

    this.emitState({
      ...this.state,
      bridgeStatus: 'reconnecting',
      bridgeMode: activeBridgeMode,
      bridgeScriptPath: scriptPath,
      pythonExecutable: pythonDisplay,
      lastExitCode: null,
      lastStderr: '',
      errorMessage: null
    })

    let proc: ChildProcessWithoutNullStreams
    try {
      proc = spawn(plan.command, plan.args, {
        cwd: plan.cwd,
        env: plan.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.appendStderr(msg)
      this.handleSidecarFailure({
        exitCode: null,
        reason: `無法啟動原生橋接程序：${msg}`,
        scriptPath,
        pythonExecutable: pythonDisplay,
        bridgeMode: activeBridgeMode
      })
      return
    }

    this.child = proc
    let receivedReady = false
    let handledFailure = false

    const failOnce = (exitCode: number | null, reason: string): void => {
      if (handledFailure) return
      handledFailure = true
      this.handleSidecarFailure({
        exitCode,
        reason,
        scriptPath,
        pythonExecutable: pythonDisplay,
        bridgeMode: activeBridgeMode
      })
    }

    proc.stderr.on('data', (chunk: Buffer) => {
      this.appendStderr(this.stderrDecoder.write(chunk))
    })

    proc.stdout.on('data', (chunk: Buffer) => {
      const { messages } = this.parser.push(chunk)
      for (const msg of messages) {
        if (msg.type === 'status' && msg.ready) {
          receivedReady = true
          this.consecutiveFailures = 0
          this.emitState({
            ...this.state,
            bridgeStatus: 'connected',
            bridgeMode: activeBridgeMode,
            smtcConnected: msg.smtcConnected ?? true,
            wasapiReady: msg.wasapiReady ?? this.state.wasapiReady,
            wasapiDevice: msg.wasapiDevice ?? this.state.wasapiDevice,
            lastHeartbeatAt: Date.now(),
            bridgeScriptPath: scriptPath,
            pythonExecutable: pythonDisplay,
            lastExitCode: null,
            lastStderr: this.getTrimmedStderr(),
            errorMessage: null
          })
          if (this.telemetryRequested) {
            this.writeToSidecar({ type: 'telemetry', enabled: true })
          }
          if (this.luminanceRequested) {
            this.lastLuminanceConfigSig = ''
            this.writeToSidecar({
              type: 'luminance',
              enabled: true,
              ...(this.luminanceRect ? { rect: this.luminanceRect } : {})
            })
          }
          if (this.lastPatchedHwnd && this.lastPatchedHwnd > 0) {
            this.writeToSidecar({
              type: 'patch_window_frame',
              hwnd: this.lastPatchedHwnd
            })
          }
          this.lastDragApproachConfigSig = ''
          this.writeToSidecar({
            type: 'drag-approach',
            enabled: this.dragApproachRequested,
            ...(this.dragApproachZone ? { zone: this.dragApproachZone } : {})
          })
          this.lastSpectrumEnabledSent = this.spectrumConsumerVisible
          this.writeToSidecar({ type: 'spectrum', enabled: this.spectrumConsumerVisible })
          this.writeToSidecar({ type: 'power', enabled: this.powerWatcherEnabled })
          this.writeToSidecar({ type: 'bluetooth', enabled: this.bluetoothWatcherEnabled })
          if (this.selectedSessionKey !== null) {
            this.writeToSidecar({
              type: 'select-session',
              sessionKey: this.selectedSessionKey
            })
          }
        } else if (msg.type === 'heartbeat') {
          this.emitState({
            ...this.state,
            bridgeStatus: 'connected',
            smtcConnected: msg.smtcConnected,
            wasapiReady: msg.wasapiReady,
            lastHeartbeatAt: msg.timestamp,
            lastStderr: this.getTrimmedStderr(),
            errorMessage: null
          })
        } else if (msg.type === 'media') {
          const nowMs = Date.now()
          const nextSessions = msg.sessions ?? []
          const nextActiveSessionKey = msg.activeSessionKey ?? null
          const nextSelectedSessionKey = msg.selectedSessionKey ?? null
          this.selectedSessionKey = nextSelectedSessionKey
          if (nextActiveSessionKey !== this.state.activeSessionKey) {
            this.playbackAnchor = null
          }
          if (!msg.hasMedia || !msg.track) {
            this.playbackAnchor = null
            this.emitState({
              ...this.state,
              bridgeStatus: 'connected',
              smtcConnected: true,
              hasMedia: false,
              track: null,
              sessions: nextSessions,
              activeSessionKey: null,
              selectedSessionKey: nextSelectedSessionKey,
              spectrum: [...EMPTY_SPECTRUM]
            })
          } else {
            const nextAnchor = reconcilePlaybackAnchor(this.playbackAnchor, msg.track, nowMs)
            this.playbackAnchor = nextAnchor
            const reconciledPos =
              Math.round(computeAnchoredPositionSec(nextAnchor, nowMs) * 100) / 100
            const sanitizedTrack: MediaTrackInfo = {
              ...msg.track,
              positionSec: reconciledPos,
              updatedAt: nowMs
            }
            const isPlaying = sanitizedTrack.status === 'playing'
            this.emitState({
              ...this.state,
              bridgeStatus: 'connected',
              smtcConnected: true,
              hasMedia: true,
              track: sanitizedTrack,
              sessions: nextSessions,
              activeSessionKey: nextActiveSessionKey,
              selectedSessionKey: nextSelectedSessionKey,
              spectrum: isPlaying ? this.state.spectrum : [...EMPTY_SPECTRUM]
            })
          }
        } else if (msg.type === 'spectrum') {
          const incoming = normalizeSpectrum(msg.bands)
          const isAllZero = incoming.every((v) => v === 0)
          const currentAllZero = this.state.spectrum.every((v) => v === 0)
          if (
            (!this.spectrumConsumerVisible ||
              !this.state.hasMedia ||
              this.state.track?.status !== 'playing') &&
            !isAllZero
          ) {
            continue
          }
          if (isAllZero && currentAllZero) {
            continue
          }
          this.emitState({
            ...this.state,
            spectrum: incoming
          })
        } else if (msg.type === 'volume') {
          this.emitVolume({
            level: msg.level,
            muted: msg.muted,
            available: msg.available,
            updatedAt: Date.now()
          })
        } else if (msg.type === 'audio-sessions') {
          this.emitAudioSystem({
            ...this.audioSystemState,
            sessions: msg.sessions,
            updatedAt: Date.now()
          })
        } else if (msg.type === 'audio-devices') {
          this.emitAudioSystem({
            ...this.audioSystemState,
            outputDevices: msg.devices,
            canSwitchOutput: msg.canSwitch ?? this.audioSystemState.canSwitchOutput,
            outputSwitchMessage: msg.message ?? null,
            updatedAt: Date.now()
          })
        } else if (msg.type === 'mic') {
          this.emitAudioSystem({
            ...this.audioSystemState,
            mic: {
              muted: msg.muted,
              available: msg.available,
              deviceName: msg.deviceName ?? this.audioSystemState.mic.deviceName
            },
            updatedAt: Date.now()
          })
        } else if (msg.type === 'telemetry') {
          this.emitTelemetry({
            active: this.telemetryRequested,
            cpuPercent: Math.max(0, Math.min(100, msg.cpuPercent)),
            memoryPercent: Math.max(0, Math.min(100, msg.memoryPercent)),
            memoryUsedGb: Math.max(0, msg.memoryUsedGb),
            memoryTotalGb: Math.max(0, msg.memoryTotalGb),
            netDownBytesPerSec: Math.max(0, msg.netDownBytesPerSec),
            netUpBytesPerSec: Math.max(0, msg.netUpBytesPerSec),
            gpuTempC: msg.gpuTempC ?? null,
            gpuLoadPercent: msg.gpuLoadPercent ?? null,
            updatedAt: msg.timestamp ?? Date.now()
          })
        } else if (msg.type === 'fullscreen') {
          this.onFullscreenChange?.({
            isFullscreen: msg.isFullscreen,
            processName: msg.processName ?? '',
            windowTitle: msg.windowTitle ?? ''
          })
        } else if (msg.type === 'luminance') {
          const nextSuggested = evaluateLuminanceHysteresis(
            msg.luminance,
            this.luminanceState.suggestedTheme
          )
          this.emitLuminance({
            luminance: msg.luminance,
            avgR: msg.avgR,
            avgG: msg.avgG,
            avgB: msg.avgB,
            sampleCount: msg.sampleCount,
            suggestedTheme: nextSuggested,
            active: this.luminanceRequested,
            updatedAt: msg.timestamp ?? Date.now()
          })
        } else if (msg.type === 'drag-approach') {
          this.onDragApproach?.(msg.phase)
        } else if (msg.type === 'clipboard-seq') {
          this.onClipboardSequence?.(msg.seq)
        } else if (msg.type === 'power-status') {
          this.onPowerStatus?.({
            hasBattery: msg.hasBattery,
            onAc: msg.onAc,
            batteryPercent: msg.batteryPercent,
            isCharging: msg.isCharging,
            updatedAt: msg.timestamp ?? Date.now()
          })
        } else if (msg.type === 'bluetooth-event') {
          if (msg.event === 'connected' && msg.deviceName) {
            this.onBluetoothConnected?.({
              deviceName: msg.deviceName,
              batteryPercent: msg.batteryPercent ?? null,
              timestamp: msg.timestamp ?? Date.now()
            })
          }
        } else if (msg.type === 'error') {
          this.appendStderr(`[bridge-error] ${msg.message}\n`)
          if (!receivedReady) {
            failOnce(null, msg.message)
          } else {
            this.emitState({
              ...this.state,
              lastStderr: this.getTrimmedStderr(),
              errorMessage: msg.message
            })
          }
        }
      }
    })

    proc.on('error', (err) => {
      if (this.child === proc) {
        this.child = null
        this.appendStderr(this.stderrDecoder.end())
        this.appendStderr(`\n${err.message}`)
        failOnce(null, `原生橋接啟動錯誤：${err.message}`)
      }
    })

    proc.on('exit', (code, signal) => {
      if (this.child === proc) {
        this.child = null
        this.appendStderr(this.stderrDecoder.end())
        if (!this.destroyed && !this.activeMockMode) {
          const detail =
            code !== null
              ? `原生媒體橋接已異常中止（退出碼 ${code}）`
              : signal
                ? `原生媒體橋接已遭訊號中止（${signal}）`
                : '原生媒體橋接已意外中斷'
          failOnce(code, detail)
        }
      }
    })
  }

  /**
   * 實機模式下嚴禁靜默降級為假歌（Mock 模式僅限明確傳入 --mock-media 或 PUREISLAND_MOCK_MEDIA=1）。
   * 橋接啟動失敗或中斷時，保留完整診斷資訊並將狀態標記為「媒體橋接未連線」。
   */
  private handleSidecarFailure(info: {
    exitCode: number | null
    reason: string
    scriptPath: string
    pythonExecutable: string
    bridgeMode: BridgeRuntimeMode
  }): void {
    if (this.destroyed) return
    this.killSidecar()
    this.consecutiveFailures += 1

    const stderrText = this.getTrimmedStderr()
    const baseDisconnectedState: MediaState = {
      ...DEFAULT_MEDIA_STATE,
      bridgeStatus: 'disconnected',
      bridgeMode: info.bridgeMode,
      hasMedia: false,
      track: null,
      spectrum: [...EMPTY_SPECTRUM],
      smtcConnected: false,
      wasapiReady: false,
      wasapiDevice: '',
      lastHeartbeatAt: this.state.lastHeartbeatAt,
      bridgeScriptPath: info.scriptPath,
      pythonExecutable: info.pythonExecutable,
      lastExitCode: info.exitCode,
      lastStderr: stderrText,
      errorMessage: info.reason
    }

    if (this.consecutiveFailures >= MAX_SIDECAR_FAILURES) {
      this.clearRestartTimer()
      this.emitState({
        ...baseDisconnectedState,
        bridgeStatus: 'disconnected',
        errorMessage: `${info.reason}（已重試 ${MAX_SIDECAR_FAILURES} 次仍無法連線，請至「設定 → 系統診斷」檢視詳細錯誤）`
      })
      return
    }

    const delayMs = Math.min(30_000, 1000 * 2 ** (this.consecutiveFailures - 1))
    this.emitState({
      ...baseDisconnectedState,
      bridgeStatus: 'reconnecting'
    })

    this.clearRestartTimer()
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      this.spawnSidecar()
    }, delayMs)
  }

  private killSidecar(): void {
    if (!this.child) return
    const proc = this.child
    this.child = null
    this.lastSpectrumEnabledSent = null
    try {
      proc.stdout.removeAllListeners()
      proc.stderr.removeAllListeners()
      proc.removeAllListeners('error')
      proc.removeAllListeners('exit')
    } catch {
      // 忽略卸除監聽器例外
    }
    try {
      if (proc.stdin.writable) {
        proc.stdin.write('{"type":"shutdown"}\n')
        proc.stdin.end()
      }
    } catch {
      // 忽略關閉階段寫入錯誤
    }
    try {
      proc.kill()
    } catch {
      // 忽略已結束行程
    }
  }

  private clearRestartTimer(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
  }

  // ========================
  // 決定性中文模擬提供者（媒體、混音、輸出裝置、麥克風與遙測）
  // ========================

  private startMockProvider(): void {
    this.stopMockProvider()
    this.activeMockMode = true
    this.selectedSessionKey = null
    this.mockActiveSession = 'mock-primary'
    this.mockTrackIndex = 0
    this.mockStatus = 'playing'
    this.mockPositionSec = MOCK_TRACKS[0].initialPositionSec
    this.mockSpotifyStatus = 'paused'
    this.mockSpotifyPositionSec = MOCK_SPOTIFY_SEED.initialPositionSec
    this.mockLastTickMs = Date.now()
    this.mockPhase = 0

    this.emitVolume({
      level: 64,
      muted: false,
      available: true,
      updatedAt: Date.now()
    })

    this.emitAudioSystem({
      sessions: [
        { pid: 1001, sessionId: '1001:0', name: 'Google Chrome', volume: 82, muted: false },
        { pid: 1002, sessionId: '1002:1', name: 'Spotify', volume: 70, muted: false },
        { pid: 1003, sessionId: '1003:2', name: 'Discord', volume: 60, muted: false }
      ],
      outputDevices: [
        { id: 'mock-headset', name: '無線耳機（模擬預設）', isDefault: true },
        { id: 'mock-speakers', name: '桌面立體聲喇叭', isDefault: false },
        { id: 'mock-display', name: '螢幕內建音訊輸出', isDefault: false }
      ],
      canSwitchOutput: true,
      outputSwitchMessage: null,
      mic: {
        muted: false,
        available: true,
        deviceName: '桌面電容麥克風（模擬）'
      },
      updatedAt: Date.now()
    })

    this.publishMockTelemetry()
    this.publishMockState()
    this.syncMockTimers()
    this.syncMockTelemetryTimer()
  }

  private stopMockProvider(): void {
    this.activeMockMode = false
    if (this.mockSpectrumTimer) {
      clearInterval(this.mockSpectrumTimer)
      this.mockSpectrumTimer = null
    }
    if (this.mockProgressTimer) {
      clearInterval(this.mockProgressTimer)
      this.mockProgressTimer = null
    }
    if (this.mockTelemetryTimer) {
      clearInterval(this.mockTelemetryTimer)
      this.mockTelemetryTimer = null
    }
  }

  private publishMockTelemetry(): void {
    const wave = Math.sin(this.mockPhase * 0.5)
    this.emitTelemetry({
      active: this.telemetryRequested,
      cpuPercent: Math.round((18.5 + wave * 3.2) * 10) / 10,
      memoryPercent: 54.2,
      memoryUsedGb: 17.3,
      memoryTotalGb: 32.0,
      netDownBytesPerSec: Math.round(248_000 + Math.abs(wave) * 95_000),
      netUpBytesPerSec: Math.round(36_000 + Math.abs(wave) * 14_000),
      gpuTempC: 46,
      gpuLoadPercent: 22,
      updatedAt: Date.now()
    })
  }

  private syncMockTelemetryTimer(): void {
    if (this.mockTelemetryTimer) {
      clearInterval(this.mockTelemetryTimer)
      this.mockTelemetryTimer = null
    }
    if (!this.activeMockMode || !this.telemetryRequested) {
      return
    }
    this.mockTelemetryTimer = setInterval(() => {
      if (!this.activeMockMode || !this.telemetryRequested) return
      this.publishMockTelemetry()
    }, 2000)
  }

  private getActiveMockStatus(): 'playing' | 'paused' {
    if (this.mockStartIdle) return 'paused'
    return this.mockActiveSession === 'mock-spotify' ? this.mockSpotifyStatus : this.mockStatus
  }

  private buildMockSessions(): MediaSessionSummary[] {
    if (this.mockStartIdle) return []
    const primarySeed = MOCK_TRACKS[this.mockTrackIndex]
    return [
      {
        sessionKey: 'mock-primary',
        sourceApp: primarySeed.sourceApp,
        title: primarySeed.title,
        artist: primarySeed.artist,
        status: this.mockStatus,
        isActive: this.mockActiveSession === 'mock-primary'
      },
      {
        sessionKey: 'mock-spotify',
        sourceApp: MOCK_SPOTIFY_SEED.sourceApp,
        title: MOCK_SPOTIFY_SEED.title,
        artist: MOCK_SPOTIFY_SEED.artist,
        status: this.mockSpotifyStatus,
        isActive: this.mockActiveSession === 'mock-spotify'
      }
    ]
  }

  private buildMockTrack(): MediaTrackInfo {
    if (this.mockActiveSession === 'mock-spotify') {
      return {
        title: MOCK_SPOTIFY_SEED.title,
        artist: MOCK_SPOTIFY_SEED.artist,
        album: MOCK_SPOTIFY_SEED.album,
        sourceApp: MOCK_SPOTIFY_SEED.sourceApp,
        thumbnailDataUrl: MOCK_SPOTIFY_SEED.thumbnailDataUrl,
        status: this.mockSpotifyStatus,
        positionSec: Math.round(this.mockSpotifyPositionSec * 10) / 10,
        durationSec: MOCK_SPOTIFY_SEED.durationSec,
        canPlay: true,
        canPause: true,
        canNext: true,
        canPrevious: true,
        canSeek: true,
        updatedAt: Date.now()
      }
    }
    const seed = MOCK_TRACKS[this.mockTrackIndex]
    return {
      title: seed.title,
      artist: seed.artist,
      album: seed.album,
      sourceApp: seed.sourceApp,
      thumbnailDataUrl: seed.thumbnailDataUrl,
      status: this.mockStatus,
      positionSec: Math.round(this.mockPositionSec * 10) / 10,
      durationSec: seed.durationSec,
      canPlay: true,
      canPause: true,
      canNext: true,
      canPrevious: true,
      canSeek: true,
      updatedAt: Date.now()
    }
  }

  private computeMockSpectrum(): number[] {
    if (this.getActiveMockStatus() !== 'playing') {
      return [...EMPTY_SPECTRUM]
    }
    const p = this.mockPhase
    const bands: number[] = []
    for (let i = 0; i < SPECTRUM_BAND_COUNT; i++) {
      const wave1 = Math.sin(p * (1.2 + i * 0.27) + i * 0.85)
      const wave2 = Math.cos(p * (0.7 + i * 0.19) - i * 0.45)
      const envelope = 1 - Math.abs(i - 3.2) * 0.11
      const val = Math.max(0.14, Math.min(0.95, (0.5 + 0.28 * wave1 + 0.16 * wave2) * envelope))
      bands.push(Math.round(val * 1000) / 1000)
    }
    return bands
  }

  private publishMockState(): void {
    const hasMedia = !this.mockStartIdle
    this.emitState({
      bridgeStatus: 'mock',
      bridgeMode: 'mock',
      hasMedia,
      track: hasMedia ? this.buildMockTrack() : null,
      sessions: this.buildMockSessions(),
      activeSessionKey: hasMedia ? this.mockActiveSession : null,
      selectedSessionKey: hasMedia ? this.selectedSessionKey : null,
      spectrum: hasMedia ? this.computeMockSpectrum() : [...EMPTY_SPECTRUM],
      smtcConnected: false,
      wasapiReady: false,
      wasapiDevice: '模擬 WASAPI 輸出裝置',
      lastHeartbeatAt: Date.now(),
      bridgeScriptPath: this.mockStartIdle
        ? '模擬待機模式（--mock-media --mock-idle）'
        : '模擬模式（--mock-media）',
      pythonExecutable: '內建決定性模擬提供者',
      lastExitCode: null,
      lastStderr: '',
      errorMessage: null
    })
  }

  private syncMockTimers(): void {
    if (this.mockSpectrumTimer) {
      clearInterval(this.mockSpectrumTimer)
      this.mockSpectrumTimer = null
    }

    if (!this.activeMockMode || this.getActiveMockStatus() !== 'playing') {
      if (this.mockProgressTimer) {
        clearInterval(this.mockProgressTimer)
        this.mockProgressTimer = null
      }
      return
    }

    if (this.spectrumConsumerVisible) {
      this.mockSpectrumTimer = setInterval(() => {
        if (
          !this.activeMockMode ||
          !this.spectrumConsumerVisible ||
          this.getActiveMockStatus() !== 'playing'
        ) {
          return
        }
        this.mockPhase += 0.14
        this.emitState({
          ...this.state,
          spectrum: this.computeMockSpectrum()
        })
      }, SPECTRUM_FPS_MS)
    }

    // 播放中切換頻譜可視狀態時不可重設 mockProgressTimer，避免遺失進度並觸發 >1.8s 回拉校準
    if (this.mockProgressTimer) {
      return
    }

    this.mockLastTickMs = Date.now()
    this.mockProgressTimer = setInterval(() => {
      if (!this.activeMockMode || this.getActiveMockStatus() !== 'playing') return
      const now = Date.now()
      const elapsedSec = (now - this.mockLastTickMs) / 1000
      this.mockLastTickMs = now
      if (this.mockActiveSession === 'mock-spotify') {
        this.mockSpotifyPositionSec += elapsedSec
        if (this.mockSpotifyPositionSec >= MOCK_SPOTIFY_SEED.durationSec) {
          this.mockSpotifyPositionSec = 0
        }
      } else {
        const seed = MOCK_TRACKS[this.mockTrackIndex]
        this.mockPositionSec += elapsedSec
        if (this.mockPositionSec >= seed.durationSec) {
          this.mockTrackIndex = (this.mockTrackIndex + 1) % MOCK_TRACKS.length
          this.mockPositionSec = 0
        }
      }
      this.publishMockState()
    }, 500)
  }

  private handleMockControl(input: MediaControlInput): void {
    if (this.mockStartIdle) return
    if (this.mockActiveSession === 'mock-spotify') {
      switch (input.action) {
        case 'play':
          this.mockSpotifyStatus = 'playing'
          break
        case 'pause':
          this.mockSpotifyStatus = 'paused'
          break
        case 'toggle':
          this.mockSpotifyStatus = this.mockSpotifyStatus === 'playing' ? 'paused' : 'playing'
          break
        case 'next':
        case 'previous':
          this.mockSpotifyPositionSec = 0
          break
        case 'seek':
          if (typeof input.positionSec === 'number') {
            this.mockSpotifyPositionSec = Math.max(
              0,
              Math.min(MOCK_SPOTIFY_SEED.durationSec, input.positionSec)
            )
          }
          break
      }
      this.mockLastTickMs = Date.now()
      this.publishMockState()
      this.syncMockTimers()
      return
    }
    const seed = MOCK_TRACKS[this.mockTrackIndex]
    switch (input.action) {
      case 'play':
        this.mockStatus = 'playing'
        break
      case 'pause':
        this.mockStatus = 'paused'
        break
      case 'toggle':
        this.mockStatus = this.mockStatus === 'playing' ? 'paused' : 'playing'
        break
      case 'next':
        this.mockTrackIndex = (this.mockTrackIndex + 1) % MOCK_TRACKS.length
        this.mockPositionSec = 0
        break
      case 'previous':
        if (this.mockPositionSec > 5) {
          this.mockPositionSec = 0
        } else {
          this.mockTrackIndex = (this.mockTrackIndex - 1 + MOCK_TRACKS.length) % MOCK_TRACKS.length
          this.mockPositionSec = 0
        }
        break
      case 'seek':
        if (typeof input.positionSec === 'number') {
          this.mockPositionSec = Math.max(0, Math.min(seed.durationSec, input.positionSec))
        }
        break
    }
    this.mockLastTickMs = Date.now()
    this.publishMockState()
    this.syncMockTimers()
  }
}
