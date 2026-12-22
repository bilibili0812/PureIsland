import { execFile } from 'child_process'
import {
  Menu,
  Notification,
  app,
  nativeImage,
  nativeTheme,
  powerMonitor,
  type MenuItemConstructorOptions
} from 'electron'
import { existsSync, promises as fs } from 'fs'
import { dirname, join } from 'path'
import { promisify } from 'util'
import { LowBatteryAlertTracker } from '@shared/hudPriority'
import { buildCommittedPositionSettingsPatch } from '@shared/windowDrag'
import {
  THEME_MODE_LABELS,
  THEME_MODE_ORDER,
  resolveEffectiveTheme
} from '@shared/themeEngine'
import {
  DEFAULT_SETTINGS,
  IPC_CHANNELS,
  type BluetoothHudEvent,
  type DiagnosticsSnapshot,
  type GlobalHotkeyAction,
  type IslandCommandEvent,
  type PowerHudEvent,
  type PowerStatus,
  type ResolvedTheme,
  type ThemeRuntimeState,
  type TimerState,
  type WindowPositionState
} from '@shared/types'
import { ClipboardService } from './clipboardService'
import { DownloadWatcherService } from './downloadWatcherService'
import { registerIpcHandlers } from './ipcHandlers'
import { LyricsService } from './lyricsService'
import { MediaService } from './mediaService'
import { NotesTimerService } from './notesTimerService'
import { resolvePythonRuntime, resolveStandaloneBridgeExe } from './pythonResolver'
import { SettingsService } from './settingsService'
import { MAX_THUMBNAIL_SOURCE_BYTES, ShelfService } from './shelfService'
import { TrayManager } from './trayManager'
import { WeatherService } from './weatherService'
import { WindowManager } from './windowManager'

const execFileAsync = promisify(execFile)

const cliArgs = process.argv.slice(1)
const useMockMedia = cliArgs.includes('--mock-media') || process.env['PUREISLAND_MOCK_MEDIA'] === '1'
const mockStartIdle = cliArgs.includes('--mock-idle') || process.env['PUREISLAND_MOCK_IDLE'] === '1'
const isTestMode = cliArgs.includes('--test-mode') || process.env['PUREISLAND_TEST_MODE'] === '1'

const customUserDataArg = cliArgs.find((arg) => arg.startsWith('--user-data-dir='))
if (customUserDataArg) {
  const customDir = customUserDataArg.slice('--user-data-dir='.length).trim()
  if (customDir) {
    app.setPath('userData', customDir)
  }
}

app.setAppUserModelId('com.pureisland.desktop')

const gotLock = isTestMode ? true : app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

function resolveResourcesDir(): string {
  if (app.isPackaged) {
    const packagedRes = join(process.resourcesPath, 'resources')
    if (existsSync(packagedRes)) return packagedRes
    return join(app.getAppPath(), 'resources')
  }
  return join(app.getAppPath(), 'resources')
}

function resolveBridgeDir(): string {
  const candidates = app.isPackaged
    ? [
        join(process.resourcesPath, 'native-bridge'),
        join(dirname(app.getPath('exe')), 'resources', 'native-bridge'),
        join(app.getAppPath(), 'native-bridge')
      ]
    : [
        join(app.getAppPath(), 'native-bridge'),
        join(process.cwd(), 'native-bridge'),
        join(__dirname, '../../native-bridge')
      ]
  for (const dir of candidates) {
    if (resolveStandaloneBridgeExe(dir) || existsSync(join(dir, 'bridge.py'))) {
      return dir
    }
  }
  return candidates[0]
}

/**
 * 透過獨立封裝橋接執行檔或本機 Python Pillow 離線轉換為 WebP，並依 EXIF 方向校正後徹底移除所有 EXIF／中繼資料
 */
async function convertToWebpWithPillow(
  bridgeDir: string,
  sourcePath: string,
  outputPath: string
): Promise<{ outputPath: string; outputSizeBytes: number }> {
  const standaloneExe = app.isPackaged ? resolveStandaloneBridgeExe(bridgeDir) : null

  if (standaloneExe) {
    await execFileAsync(standaloneExe, ['--convert-webp', sourcePath, outputPath], {
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8'
      },
      windowsHide: true,
      timeout: 15_000
    })
  } else {
    const probe = resolvePythonRuntime(bridgeDir)
    if (!probe.runtime) {
      const fallbackStandalone = resolveStandaloneBridgeExe(bridgeDir)
      if (!fallbackStandalone) {
        throw new Error('找不到獨立原生橋接或 Python 3 執行環境，無法進行離線 WebP 轉換')
      }
      await execFileAsync(fallbackStandalone, ['--convert-webp', sourcePath, outputPath], {
        windowsHide: true,
        timeout: 15_000
      })
    } else {
      const script = [
        'import sys',
        'from PIL import Image, ImageOps',
        'src, dst = sys.argv[1], sys.argv[2]',
        'with Image.open(src) as im:',
        '    im = ImageOps.exif_transpose(im)',
        '    if im.mode not in ("RGB", "RGBA"):',
        '        im = im.convert("RGBA" if "A" in im.getbands() else "RGB")',
        '    # 不帶入 exif / icc_profile，確保所有隱私中繼資料皆已剝除',
        '    im.save(dst, format="WEBP", quality=82, method=4)'
      ].join('\n')

      await execFileAsync(
        probe.runtime.command,
        [...probe.runtime.prefixArgs, '-c', script, sourcePath, outputPath],
        {
          env: probe.runtime.env,
          windowsHide: true,
          timeout: 15_000
        }
      )
    }
  }

  const outStat = await fs.stat(outputPath)
  return {
    outputPath,
    outputSizeBytes: outStat.size
  }
}

let windowManager: WindowManager | null = null
let mediaService: MediaService | null = null
let lyricsService: LyricsService | null = null
let weatherService: WeatherService | null = null
let downloadWatcherService: DownloadWatcherService | null = null
let shelfService: ShelfService | null = null
let clipboardService: ClipboardService | null = null
let notesTimerService: NotesTimerService | null = null
let settingsService: SettingsService | null = null
let trayManager: TrayManager | null = null
const powerAlertTracker = new LowBatteryAlertTracker()
let liveEventSeq = 0
let spectrumConsumerVisible = true
let dragApproachLeaveTimer: NodeJS.Timeout | null = null
let lastLyricsDispatchKey = ''

const handleNativeThemeUpdated = (): void => {
  broadcastThemeState()
}

const handlePowerOnAc = (): void => {
  mediaService?.queryPowerStatus()
}

const handlePowerOnBattery = (): void => {
  mediaService?.queryPowerStatus()
}

const handleScreenLocked = (): void => {
  windowManager?.setScreenLocked(true)
  clipboardService?.setPaused(true)
  syncLuminanceSampler(false)
  syncDragApproachWatcher()
  syncSpectrumActive()
}

const handleScreenUnlocked = (): void => {
  windowManager?.setScreenLocked(false)
  clipboardService?.setPaused(false)
  syncLuminanceSampler(true)
  syncDragApproachWatcher()
  syncSpectrumActive()
}

let disposeIpc: (() => void) | null = null

function sendToRenderer<T>(channel: string, payload: T): void {
  const win = windowManager?.getWindow()
  if (win && !win.webContents.isDestroyed()) {
    win.webContents.send(channel, payload)
  }
}

function dispatchIslandCommand(command: IslandCommandEvent): void {
  if (
    command.type === 'expand' ||
    command.type === 'open-tab' ||
    command.type === 'open-guide' ||
    command.type === 'open-command-bar' ||
    command.type === 'open-notes-focus' ||
    command.type === 'toggle'
  ) {
    windowManager?.summonTemporarily()
  }
  sendToRenderer(IPC_CHANNELS.ISLAND_COMMAND, command)
}

function handleGlobalHotkey(action: GlobalHotkeyAction): void {
  switch (action) {
    case 'toggleIsland':
      dispatchIslandCommand({ type: 'toggle' })
      break
    case 'openCommandBar':
      dispatchIslandCommand({ type: 'open-command-bar' })
      break
    case 'openShelf':
      dispatchIslandCommand({ type: 'open-tab', tab: 'shelf' })
      break
    case 'openNotes':
      dispatchIslandCommand({ type: 'open-notes-focus' })
      break
    case 'toggleTimer':
      notesTimerService?.toggleTimer()
      break
    case 'toggleMicMute': {
      const next = mediaService?.toggleMicMute()
      if (next) {
        sendToRenderer(IPC_CHANNELS.ISLAND_COMMAND, {
          type: 'mic-hud',
          micMuted: next.mic.muted
        } satisfies IslandCommandEvent)
      }
      break
    }
    case 'togglePin':
      dispatchIslandCommand({ type: 'toggle-pin' })
      break
  }
}

function showTimerCompleteNotification(state: TimerState, resourcesDir: string): void {
  if (isTestMode || !Notification.isSupported()) return
  const iconPath = join(resourcesDir, 'icon.png')
  const body = state.label
    ? `「${state.label}」的倒數時間已經到了！`
    : '你設定的倒數計時已經完成！'
  const notification = new Notification({
    title: 'PureIsland 計時完成',
    body,
    icon: existsSync(iconPath) ? iconPath : undefined,
    silent: false
  })
  notification.on('click', () => {
    dispatchIslandCommand({ type: 'open-tab', tab: 'timer' })
  })
  notification.show()
}

function buildThemeRuntimeState(): ThemeRuntimeState {
  const mode = settingsService?.getSettings().themeMode ?? 'auto'
  const systemTheme: ResolvedTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  const luminance = mediaService?.getLuminanceState() ?? {
    luminance: 220,
    avgR: 220,
    avgG: 220,
    avgB: 220,
    sampleCount: 0,
    suggestedTheme: 'light',
    active: false,
    updatedAt: 0
  }
  const sampledTheme: ResolvedTheme = luminance.suggestedTheme
  const resolvedTheme = resolveEffectiveTheme({
    mode,
    sampledTheme,
    systemTheme
  })
  return {
    mode,
    resolvedTheme,
    systemTheme,
    sampledTheme,
    luminance
  }
}

function broadcastThemeState(): void {
  sendToRenderer(IPC_CHANNELS.THEME_STATE_UPDATED, buildThemeRuntimeState())
}

function syncLuminanceSampler(forceSampleNow = false): void {
  if (!mediaService || !settingsService || !windowManager) return
  const settings = settingsService.getSettings()
  const shouldSample = settings.themeMode === 'auto' && !windowManager.isHidden()
  const rect = shouldSample ? windowManager.getCapsuleScreenRect() : null
  mediaService.setLuminanceSampling(shouldSample, rect, forceSampleNow)
}

function syncSpectrumActive(): void {
  if (!mediaService || !windowManager) return
  mediaService.setSpectrumActive(spectrumConsumerVisible && !windowManager.isHidden())
}

async function resetIslandPosition(): Promise<WindowPositionState> {
  if (settingsService) {
    await settingsService.update({
      customPosition: null,
      displayId: null,
      horizontalOffsetPx: 0,
      topOffsetPx: DEFAULT_SETTINGS.topOffsetPx
    })
  }
  windowManager?.reposition(true)
  syncLuminanceSampler(true)
  return (
    windowManager?.getPositionState() ?? {
      x: 0,
      y: DEFAULT_SETTINGS.topOffsetPx,
      displayId: 0,
      relativeX: 0,
      relativeY: DEFAULT_SETTINGS.topOffsetPx,
      snappedToTopCenter: true,
      isCustom: false
    }
  )
}

async function commitDraggedWindowPosition(
  finalState: WindowPositionState
): Promise<WindowPositionState> {
  if (!settingsService || !windowManager) return finalState
  const displays = windowManager.getDisplays()
  const matchedDisplay = displays.find((d) => d.id === finalState.displayId)
  const isPrimary = matchedDisplay?.isPrimary ?? true
  await settingsService.update(buildCommittedPositionSettingsPatch(finalState, isPrimary))
  syncLuminanceSampler(true)
  return windowManager.getPositionState()
}

function syncDragApproachWatcher(): void {
  if (!mediaService || !settingsService || !windowManager) return
  const settings = settingsService.getSettings()
  const mode = windowManager.getIslandMode()
  const shouldSense =
    settings.topEdgeDragDropEnabled &&
    !windowManager.isHidden() &&
    (mode === 'collapsed' || mode === 'drag-target')
  const zone = shouldSense ? windowManager.getTopDragHotzoneScreenRect() : null
  mediaService.setDragApproachConfig(shouldSense, zone)
}

function handleDragApproachPhase(phase: 'enter' | 'leave'): void {
  if (!windowManager || !settingsService) return
  const settings = settingsService.getSettings()
  if (phase === 'enter' && !settings.topEdgeDragDropEnabled) return
  if (windowManager.isHidden()) return

  if (phase === 'enter') {
    if (dragApproachLeaveTimer) {
      clearTimeout(dragApproachLeaveTimer)
      dragApproachLeaveTimer = null
    }
    windowManager.setDragApproachActive(true)
    sendToRenderer(IPC_CHANNELS.ISLAND_COMMAND, {
      type: 'drag-approach-enter'
    } satisfies IslandCommandEvent)
  } else {
    sendToRenderer(IPC_CHANNELS.ISLAND_COMMAND, {
      type: 'drag-approach-leave'
    } satisfies IslandCommandEvent)
    // 允許 300ms 內落入 drop；若未成行則交由渲染層轉回 collapsed 並由 WindowManager 自動恢復穿透
    if (dragApproachLeaveTimer) {
      clearTimeout(dragApproachLeaveTimer)
    }
    dragApproachLeaveTimer = setTimeout(() => {
      dragApproachLeaveTimer = null
      if (windowManager && windowManager.getIslandMode() !== 'drag-target') {
        windowManager.setDragApproachActive(false)
      }
    }, 340)
  }
}

function handlePowerStatusUpdate(status: PowerStatus): void {
  if (!settingsService?.getSettings().powerHudEnabled) return
  const kind = powerAlertTracker.evaluate({
    hasBattery: status.hasBattery,
    onAc: status.onAc,
    batteryPercent: status.batteryPercent
  })
  if (!kind) return
  liveEventSeq += 1
  const event: PowerHudEvent = {
    id: `pwr-${Date.now()}-${liveEventSeq}`,
    kind,
    batteryPercent: status.batteryPercent,
    onAc: status.onAc,
    isCharging: status.isCharging,
    timestamp: Date.now()
  }
  sendToRenderer(IPC_CHANNELS.LIVE_POWER_EVENT, event)
}

function emitSimulatedPowerEvent(
  kind: PowerHudEvent['kind'],
  batteryPercent: number
): PowerHudEvent {
  liveEventSeq += 1
  const onAc = kind === 'plugged-in'
  const event: PowerHudEvent = {
    id: `pwr-sim-${Date.now()}-${liveEventSeq}`,
    kind,
    batteryPercent: Math.max(0, Math.min(100, Math.round(batteryPercent))),
    onAc,
    isCharging: onAc && batteryPercent < 100,
    timestamp: Date.now()
  }
  sendToRenderer(IPC_CHANNELS.LIVE_POWER_EVENT, event)
  return event
}

function emitSimulatedBluetoothEvent(
  deviceName: string,
  batteryPercent: number | null
): BluetoothHudEvent {
  liveEventSeq += 1
  const event: BluetoothHudEvent = {
    id: `bt-sim-${Date.now()}-${liveEventSeq}`,
    deviceName,
    batteryPercent,
    connected: true,
    timestamp: Date.now()
  }
  sendToRenderer(IPC_CHANNELS.LIVE_BLUETOOTH_EVENT, event)
  return event
}

function showCapsuleContextMenu(): void {
  const win = windowManager?.getWindow()
  if (!win || !settingsService) return
  const settings = settingsService.getSettings()
  const themeSubmenu: MenuItemConstructorOptions[] = THEME_MODE_ORDER.map((mode) => ({
    label: THEME_MODE_LABELS[mode],
    type: 'radio',
    checked: settings.themeMode === mode,
    click: () => {
      void settingsService?.update({ themeMode: mode })
    }
  }))

  const menu = Menu.buildFromTemplate([
    {
      label: '展開靈動島',
      click: () => dispatchIslandCommand({ type: 'expand' })
    },
    {
      label: '外觀模式',
      submenu: themeSubmenu
    },
    {
      label: '開啟設定',
      click: () => dispatchIslandCommand({ type: 'open-tab', tab: 'settings' })
    },
    {
      label: '重設靈動島位置（置頂置中）',
      click: () => {
        void resetIslandPosition()
      }
    },
    {
      label: '使用說明與速查',
      click: () => dispatchIslandCommand({ type: 'open-guide' })
    },
    { type: 'separator' },
    {
      label: '暫時隱藏（按快捷鍵喚回）',
      click: () => windowManager?.hideTemporarily()
    },
    {
      label: '完全結束 PureIsland',
      click: () => app.quit()
    }
  ])
  menu.popup({ window: win })
}

function buildDiagnosticsSnapshot(): DiagnosticsSnapshot {
  const media = mediaService!.getState()
  const volume = mediaService!.getVolumeState()
  const audio = mediaService!.getAudioSystemState()
  const telemetry = mediaService!.getTelemetryState()
  return {
    bridgeStatus: media.bridgeStatus,
    bridgeMode: media.bridgeMode,
    smtcConnected: media.smtcConnected,
    wasapiReady: media.wasapiReady,
    wasapiDevice: media.wasapiDevice,
    volumeAvailable: volume.available,
    micAvailable: audio.mic.available,
    micDeviceName: audio.mic.deviceName,
    lastHeartbeatAt: media.lastHeartbeatAt,
    bridgeScriptPath: media.bridgeScriptPath,
    pythonExecutable: media.pythonExecutable,
    lastExitCode: media.lastExitCode,
    lastStderr: media.lastStderr,
    errorMessage: media.errorMessage,
    fullscreen: windowManager!.getFullscreenStatus(),
    hotkeyStatuses: settingsService!.getHotkeyStatuses(),
    telemetry
  }
}

async function bootstrap(): Promise<void> {
  const userDataDir = app.getPath('userData')
  const resourcesDir = resolveResourcesDir()
  const bridgeDir = resolveBridgeDir()

  settingsService = new SettingsService({
    userDataDir,
    disableSystemIntegration: isTestMode,
    onHotkeyTriggered: (action) => handleGlobalHotkey(action),
    onSettingsChanged: (nextSettings, hotkeyStatuses) => {
      windowManager?.updateSettings(nextSettings)
      clipboardService?.setEnabled(nextSettings.clipboardWatcherEnabled)
      lyricsService?.setEnabled(nextSettings.syncedLyricsEnabled)
      lyricsService?.setYoutubeSubtitlesFallbackEnabled(nextSettings.youtubeSubtitlesFallbackEnabled)
      weatherService?.updateSettings(nextSettings)
      downloadWatcherService?.setEnabled(nextSettings.downloadWatcherEnabled)
      mediaService?.setPowerWatcherEnabled(nextSettings.powerHudEnabled)
      mediaService?.setBluetoothWatcherEnabled(nextSettings.bluetoothHudEnabled)
      if (!nextSettings.telemetryEnabled) {
        mediaService?.setTelemetryActive(false)
      }
      if (nextSettings.shelfAutoExpireDays > 0) {
        void shelfService?.purgeExpiredItems(nextSettings.shelfAutoExpireDays)
      }
      trayManager?.refreshMenu()
      syncLuminanceSampler()
      syncDragApproachWatcher()
      sendToRenderer(IPC_CHANNELS.SETTINGS_UPDATED, nextSettings)
      sendToRenderer(IPC_CHANNELS.HOTKEY_STATUSES_UPDATED, hotkeyStatuses)
      broadcastThemeState()
    }
  })
  const initialSettings = await settingsService.init()

  windowManager = new WindowManager(
    initialSettings,
    (forceLuminanceSample = false) => {
      syncLuminanceSampler(forceLuminanceSample)
      syncDragApproachWatcher()
      syncSpectrumActive()
    },
    (hwnd) => {
      mediaService?.patchWindowFrame(hwnd)
    },
    (hovered) => {
      sendToRenderer(IPC_CHANNELS.ISLAND_COMMAND, {
        type: 'cursor-hover',
        hovered
      } satisfies IslandCommandEvent)
    },
    (snapActive) => {
      sendToRenderer(IPC_CHANNELS.ISLAND_COMMAND, {
        type: 'drag-snap-preview',
        snapActive
      } satisfies IslandCommandEvent)
    }
  )

  shelfService = new ShelfService({
    userDataDir,
    thumbnailGenerator: async (filePath, cachePath) => {
      const stat = await fs.stat(filePath)
      if (stat.size <= 0 || stat.size > MAX_THUMBNAIL_SOURCE_BYTES) {
        return { dataUrl: null }
      }
      const img = nativeImage.createFromPath(filePath)
      if (img.isEmpty()) {
        return { dataUrl: null }
      }
      const size = img.getSize()
      if (size.width * size.height > 40_000_000) {
        return { dataUrl: null }
      }
      const targetSize = size.width >= size.height ? { width: 88 } : { height: 88 }
      const resized = img.resize({ ...targetSize, quality: 'good' })
      const pngBuffer = resized.toPNG()
      await fs.writeFile(cachePath, pngBuffer)
      const jpgDataUrl = `data:image/jpeg;base64,${resized.toJPEG(82).toString('base64')}`
      return {
        dataUrl: jpgDataUrl,
        cachedIconPath: cachePath
      }
    },
    webpConverter: (sourcePath, outputPath) =>
      convertToWebpWithPillow(bridgeDir, sourcePath, outputPath),
    onUpdated: (items) => {
      sendToRenderer(IPC_CHANNELS.SHELF_UPDATED, items)
    }
  })
  await shelfService.init(initialSettings.shelfAutoExpireDays)

  clipboardService = new ClipboardService({
    userDataDir,
    shelfService,
    enabled: initialSettings.clipboardWatcherEnabled,
    onSuggestion: (suggestion) => {
      sendToRenderer(IPC_CHANNELS.CLIPBOARD_SUGGESTION, suggestion)
    }
  })
  clipboardService.start()

  notesTimerService = new NotesTimerService({
    userDataDir,
    onTimerUpdated: (timerState) => {
      sendToRenderer(IPC_CHANNELS.TIMER_STATE_UPDATED, timerState)
    },
    onTimerCompleted: (timerState) => {
      sendToRenderer(IPC_CHANNELS.TIMER_COMPLETED, timerState)
      showTimerCompleteNotification(timerState, resourcesDir)
    }
  })
  await notesTimerService.init()

  lyricsService = new LyricsService({
    userDataDir,
    useMockMedia,
    onStateChange: (lyricsState) => {
      sendToRenderer(IPC_CHANNELS.LYRICS_STATE_UPDATED, lyricsState)
    }
  })
  await lyricsService.init(
    initialSettings.syncedLyricsEnabled,
    initialSettings.youtubeSubtitlesFallbackEnabled
  )

  weatherService = new WeatherService({
    useMockMedia,
    onStateChange: (weatherState) => {
      sendToRenderer(IPC_CHANNELS.WEATHER_STATE_UPDATED, weatherState)
    }
  })
  weatherService.init(initialSettings)

  downloadWatcherService = new DownloadWatcherService({
    downloadsDir: app.getPath('downloads'),
    userDataDir,
    enabled: initialSettings.downloadWatcherEnabled,
    onStateChange: (dlState) => {
      sendToRenderer(IPC_CHANNELS.DOWNLOAD_STATE_UPDATED, dlState)
    },
    onCompleted: (dlEvent) => {
      if (settingsService?.getSettings().downloadWatcherEnabled) {
        sendToRenderer(IPC_CHANNELS.DOWNLOAD_COMPLETED, dlEvent)
      }
    }
  })
  downloadWatcherService.start()

  mediaService = new MediaService({
    useMockMedia,
    mockStartIdle,
    bridgeDir,
    preferStandaloneBridge: app.isPackaged,
    onStateChange: (mediaState) => {
      sendToRenderer(IPC_CHANNELS.MEDIA_STATE_UPDATED, mediaState)
      const track = mediaState.hasMedia ? mediaState.track : null
      const lyricsKey = track
        ? `${mediaState.activeSessionKey ?? ''}|${track.sourceApp}|${track.title}|${track.artist}|${track.album}|${Math.round(track.durationSec)}`
        : 'none'
      if (lyricsKey !== lastLyricsDispatchKey) {
        lastLyricsDispatchKey = lyricsKey
        lyricsService?.handleMediaState(mediaState)
      }
    },
    onVolumeChange: (volumeState) => {
      sendToRenderer(IPC_CHANNELS.VOLUME_STATE_UPDATED, volumeState)
    },
    onAudioSystemChange: (audioState) => {
      sendToRenderer(IPC_CHANNELS.AUDIO_STATE_UPDATED, audioState)
    },
    onTelemetryChange: (telemetryState) => {
      sendToRenderer(IPC_CHANNELS.TELEMETRY_UPDATED, telemetryState)
    },
    onLuminanceChange: () => {
      broadcastThemeState()
    },
    onFullscreenChange: ({ isFullscreen, processName, windowTitle }) => {
      windowManager?.setFullscreenState(isFullscreen, processName, windowTitle)
    },
    onDragApproach: (phase) => {
      handleDragApproachPhase(phase)
    },
    onClipboardSequence: (seq) => {
      clipboardService?.notifyNativeSequence(seq)
    },
    onPowerStatus: (status) => {
      handlePowerStatusUpdate(status)
    },
    onBluetoothConnected: (bt) => {
      if (!settingsService?.getSettings().bluetoothHudEnabled) return
      liveEventSeq += 1
      const event: BluetoothHudEvent = {
        id: `bt-${Date.now()}-${liveEventSeq}`,
        deviceName: bt.deviceName,
        batteryPercent: bt.batteryPercent,
        connected: true,
        timestamp: bt.timestamp
      }
      sendToRenderer(IPC_CHANNELS.LIVE_BLUETOOTH_EVENT, event)
    }
  })
  mediaService.setPowerWatcherEnabled(initialSettings.powerHudEnabled)
  mediaService.setBluetoothWatcherEnabled(initialSettings.bluetoothHudEnabled)
  mediaService.start()

  nativeTheme.on('updated', handleNativeThemeUpdated)
  powerMonitor.on('on-ac', handlePowerOnAc)
  powerMonitor.on('on-battery', handlePowerOnBattery)
  powerMonitor.on('lock-screen', handleScreenLocked)
  powerMonitor.on('unlock-screen', handleScreenUnlocked)
  powerMonitor.on('suspend', handleScreenLocked)
  powerMonitor.on('resume', handleScreenUnlocked)

  disposeIpc = registerIpcHandlers({
    windowManager,
    mediaService,
    lyricsService,
    weatherService,
    downloadWatcherService,
    shelfService,
    clipboardService,
    notesTimerService,
    settingsService,
    resourcesDir,
    appVersion: app.getVersion(),
    getDiagnostics: buildDiagnosticsSnapshot,
    getThemeState: buildThemeRuntimeState,
    onSimulatePowerEvent: emitSimulatedPowerEvent,
    onSimulateBluetoothEvent: emitSimulatedBluetoothEvent,
    onSimulateDragApproach: handleDragApproachPhase,
    onCommitWindowDrag: commitDraggedWindowPosition,
    onResetWindowPosition: resetIslandPosition,
    onSetSpectrumActive: (active) => {
      spectrumConsumerVisible = active
      syncSpectrumActive()
    },
    onShowCapsuleContextMenu: showCapsuleContextMenu,
    onHideTemporarily: () => {
      windowManager?.hideTemporarily()
    },
    onQuitApp: () => {
      app.quit()
    }
  })

  windowManager.createWindow()
  syncLuminanceSampler()
  syncDragApproachWatcher()
  syncSpectrumActive()

  if (!isTestMode) {
    trayManager = new TrayManager({
      resourcesDir,
      getSettings: () => settingsService!.getSettings(),
      getDisplays: () => windowManager!.getDisplays(),
      onToggleIsland: () => dispatchIslandCommand({ type: 'toggle' }),
      onSelectThemeMode: (mode) => {
        void settingsService?.update({ themeMode: mode })
      },
      onSelectDisplay: (displayId) => {
        void settingsService?.update({ displayId, customPosition: null })
      },
      onResetPosition: () => {
        void resetIslandPosition()
      },
      onToggleLaunchAtStartup: (enabled) => {
        void settingsService?.update({ launchAtStartup: enabled })
      },
      onOpenSettings: () => dispatchIslandCommand({ type: 'open-tab', tab: 'settings' }),
      onOpenGuide: () => dispatchIslandCommand({ type: 'open-guide' }),
      onReconnectMedia: () => mediaService?.reconnect(),
      onHideTemporarily: () => windowManager?.hideTemporarily(),
      onQuit: () => app.quit()
    })
    trayManager.init()
  }
}

app.on('second-instance', () => {
  dispatchIslandCommand({ type: 'expand' })
})

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  void bootstrap()
})

app.on('window-all-closed', () => {
  if (isTestMode) {
    app.quit()
  }
})

app.on('before-quit', () => {
  if (dragApproachLeaveTimer) {
    clearTimeout(dragApproachLeaveTimer)
    dragApproachLeaveTimer = null
  }
  nativeTheme.removeListener('updated', handleNativeThemeUpdated)
  powerMonitor.removeListener('on-ac', handlePowerOnAc)
  powerMonitor.removeListener('on-battery', handlePowerOnBattery)
  powerMonitor.removeListener('lock-screen', handleScreenLocked)
  powerMonitor.removeListener('unlock-screen', handleScreenUnlocked)
  powerMonitor.removeListener('suspend', handleScreenLocked)
  powerMonitor.removeListener('resume', handleScreenUnlocked)
  disposeIpc?.()
  disposeIpc = null
  trayManager?.destroy()
  trayManager = null
  clipboardService?.destroy()
  clipboardService = null
  downloadWatcherService?.destroy()
  downloadWatcherService = null
  lyricsService?.destroy()
  lyricsService = null
  weatherService?.destroy()
  weatherService = null
  mediaService?.destroy()
  mediaService = null
  notesTimerService?.destroy()
  notesTimerService = null
  settingsService?.destroy()
  settingsService = null
  windowManager?.destroy()
  windowManager = null
})
