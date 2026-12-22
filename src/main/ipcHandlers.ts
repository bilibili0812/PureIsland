import { clipboard, ipcMain, nativeImage, shell } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import type { ZodType, ZodTypeDef } from 'zod'
import {
  AppSettingsPatchSchema,
  AudioSessionMuteInputSchema,
  AudioSessionVolumeInputSchema,
  AudioSetOutputDeviceInputSchema,
  BluetoothSimulateInputSchema,
  ClipboardSuggestionIdInputSchema,
  CopyTextInputSchema,
  DownloadFilePathInputSchema,
  DownloadSimulateInputSchema,
  DragApproachSimulateInputSchema,
  HitRectSchema,
  IPC_CHANNELS,
  IslandModeNotifyInputSchema,
  MediaControlInputSchema,
  MediaSelectSessionInputSchema,
  MediaSetSpectrumActiveInputSchema,
  NoteCreateInputSchema,
  NoteIdInputSchema,
  NoteQuickAppendInputSchema,
  NoteUpdateInputSchema,
  OpenExternalUrlInputSchema,
  PowerSimulateInputSchema,
  SetIgnoreMouseEventsInputSchema,
  ShelfAddFilesInputSchema,
  ShelfAddTextInputSchema,
  ShelfConvertWebpInputSchema,
  ShelfItemIdInputSchema,
  TelemetryToggleInputSchema,
  ThemeSimulateLuminanceInputSchema,
  TimerStartInputSchema,
  VolumeAdjustInputSchema,
  WeatherCitySearchInputSchema,
  WindowDragEndInputSchema,
  WindowDragMoveInputSchema,
  WindowDragStartInputSchema,
  type BluetoothHudEvent,
  type DiagnosticsSnapshot,
  type PowerHudEvent,
  type ThemeRuntimeState,
  type WindowPositionState
} from '@shared/types'
import type { ClipboardService } from './clipboardService'
import type { DownloadWatcherService } from './downloadWatcherService'
import type { LyricsService } from './lyricsService'
import type { MediaService } from './mediaService'
import type { NotesTimerService } from './notesTimerService'
import type { SettingsService } from './settingsService'
import type { ShelfService } from './shelfService'
import type { WeatherService } from './weatherService'
import type { WindowManager } from './windowManager'

/**
 * 強型別 IPC 參數驗證輔助函式（將英文預設訊息轉為自然台灣繁體中文）
 */
export function parseIpcPayload<T>(
  schema: ZodType<T, ZodTypeDef, unknown>,
  raw: unknown,
  channelName: string
): T {
  const result = schema.safeParse(raw)
  if (!result.success) {
    const reason = result.error.issues
      .map((issue) => {
        const field = issue.path.join('.') || '參數'
        const localizedMsg = /^[A-Za-z0-9 ,._\-'"()]+$/.test(issue.message)
          ? '格式或數值不符合規格'
          : issue.message
        return `${field}：${localizedMsg}`
      })
      .join('；')
    throw new Error(`IPC 通道「${channelName}」參數驗證失敗：${reason}`)
  }
  return result.data
}

/**
 * 匯出各通道的 zod 驗證表，確保測試與主程序完全同步
 */
export const IPC_VALIDATION_SCHEMAS = {
  [IPC_CHANNELS.WINDOW_SET_IGNORE_MOUSE]: SetIgnoreMouseEventsInputSchema,
  [IPC_CHANNELS.WINDOW_NOTIFY_ISLAND_MODE]: IslandModeNotifyInputSchema,
  [IPC_CHANNELS.WINDOW_DRAG_START]: WindowDragStartInputSchema,
  [IPC_CHANNELS.WINDOW_DRAG_MOVE]: WindowDragMoveInputSchema,
  [IPC_CHANNELS.WINDOW_DRAG_END]: WindowDragEndInputSchema,
  'window:update-hit-rect': HitRectSchema,
  [IPC_CHANNELS.MEDIA_CONTROL]: MediaControlInputSchema,
  [IPC_CHANNELS.MEDIA_SELECT_SESSION]: MediaSelectSessionInputSchema,
  [IPC_CHANNELS.MEDIA_SET_SPECTRUM_ACTIVE]: MediaSetSpectrumActiveInputSchema,
  [IPC_CHANNELS.WEATHER_SEARCH_CITY]: WeatherCitySearchInputSchema,
  [IPC_CHANNELS.VOLUME_ADJUST]: VolumeAdjustInputSchema,
  [IPC_CHANNELS.AUDIO_SET_SESSION_VOLUME]: AudioSessionVolumeInputSchema,
  [IPC_CHANNELS.AUDIO_TOGGLE_SESSION_MUTE]: AudioSessionMuteInputSchema,
  [IPC_CHANNELS.AUDIO_SET_OUTPUT_DEVICE]: AudioSetOutputDeviceInputSchema,
  [IPC_CHANNELS.SHELF_ADD_FILES]: ShelfAddFilesInputSchema,
  [IPC_CHANNELS.SHELF_ADD_TEXT]: ShelfAddTextInputSchema,
  [IPC_CHANNELS.SHELF_REMOVE]: ShelfItemIdInputSchema,
  [IPC_CHANNELS.SHELF_COPY_ITEM]: ShelfItemIdInputSchema,
  [IPC_CHANNELS.SHELF_REVEAL_IN_EXPLORER]: ShelfItemIdInputSchema,
  [IPC_CHANNELS.SHELF_OPEN_URL]: OpenExternalUrlInputSchema,
  [IPC_CHANNELS.SHELF_CONVERT_WEBP]: ShelfConvertWebpInputSchema,
  [IPC_CHANNELS.SHELF_START_DRAG]: ShelfItemIdInputSchema,
  [IPC_CHANNELS.CLIPBOARD_ACCEPT_SUGGESTION]: ClipboardSuggestionIdInputSchema,
  [IPC_CHANNELS.CLIPBOARD_DISMISS_SUGGESTION]: ClipboardSuggestionIdInputSchema,
  [IPC_CHANNELS.DOWNLOAD_OPEN_FILE]: DownloadFilePathInputSchema,
  [IPC_CHANNELS.DOWNLOAD_REVEAL_FILE]: DownloadFilePathInputSchema,
  [IPC_CHANNELS.DOWNLOAD_ADD_TO_SHELF]: DownloadFilePathInputSchema,
  [IPC_CHANNELS.DOWNLOAD_SIMULATE]: DownloadSimulateInputSchema,
  [IPC_CHANNELS.LIVE_SIMULATE_POWER]: PowerSimulateInputSchema,
  [IPC_CHANNELS.LIVE_SIMULATE_BLUETOOTH]: BluetoothSimulateInputSchema,
  [IPC_CHANNELS.LIVE_SIMULATE_DRAG_APPROACH]: DragApproachSimulateInputSchema,
  [IPC_CHANNELS.NOTES_CREATE]: NoteCreateInputSchema,
  [IPC_CHANNELS.NOTES_UPDATE]: NoteUpdateInputSchema,
  [IPC_CHANNELS.NOTES_QUICK_APPEND]: NoteQuickAppendInputSchema,
  [IPC_CHANNELS.NOTES_DELETE]: NoteIdInputSchema,
  [IPC_CHANNELS.NOTES_SET_ACTIVE]: NoteIdInputSchema,
  [IPC_CHANNELS.NOTES_COPY_TEXT]: CopyTextInputSchema,
  [IPC_CHANNELS.TIMER_START]: TimerStartInputSchema,
  [IPC_CHANNELS.TELEMETRY_SET_ACTIVE]: TelemetryToggleInputSchema,
  [IPC_CHANNELS.THEME_SIMULATE_LUMINANCE]: ThemeSimulateLuminanceInputSchema,
  [IPC_CHANNELS.SETTINGS_UPDATE]: AppSettingsPatchSchema
} as const

export interface RegisterIpcDependencies {
  windowManager: WindowManager
  mediaService: MediaService
  lyricsService: LyricsService
  weatherService: WeatherService
  downloadWatcherService: DownloadWatcherService
  shelfService: ShelfService
  clipboardService: ClipboardService
  notesTimerService: NotesTimerService
  settingsService: SettingsService
  resourcesDir: string
  appVersion: string
  getDiagnostics: () => DiagnosticsSnapshot
  getThemeState: () => ThemeRuntimeState
  onSimulatePowerEvent: (kind: PowerHudEvent['kind'], batteryPercent: number) => PowerHudEvent
  onSimulateBluetoothEvent: (deviceName: string, batteryPercent: number | null) => BluetoothHudEvent
  onSimulateDragApproach: (phase: 'enter' | 'leave') => void
  onCommitWindowDrag: (finalState: WindowPositionState) => Promise<WindowPositionState>
  onResetWindowPosition: () => Promise<WindowPositionState>
  onSetSpectrumActive: (active: boolean) => void
  onShowCapsuleContextMenu: () => void
  onHideTemporarily: () => void
  onQuitApp: () => void
}

function loadDragIcon(resourcesDir: string, preferredPath?: string): Electron.NativeImage {
  if (preferredPath && existsSync(preferredPath)) {
    const img = nativeImage.createFromPath(preferredPath)
    if (!img.isEmpty()) {
      return img.resize({ width: 48, height: 48 })
    }
  }
  const fallbackCandidates = [join(resourcesDir, 'drag-icon.png'), join(resourcesDir, 'icon.png')]
  for (const candidate of fallbackCandidates) {
    if (existsSync(candidate)) {
      const img = nativeImage.createFromPath(candidate)
      if (!img.isEmpty()) {
        return img.resize({ width: 48, height: 48 })
      }
    }
  }
  return nativeImage.createEmpty()
}

export function registerIpcHandlers(deps: RegisterIpcDependencies): () => void {
  const {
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
    appVersion,
    getDiagnostics,
    getThemeState,
    onSimulatePowerEvent,
    onSimulateBluetoothEvent,
    onSimulateDragApproach,
    onCommitWindowDrag,
    onResetWindowPosition,
    onSetSpectrumActive,
    onShowCapsuleContextMenu,
    onHideTemporarily,
    onQuitApp
  } = deps

  const handleChannels: string[] = []

  const registerHandle = <T>(
    channel: string,
    handler: (event: Electron.IpcMainInvokeEvent, raw: unknown) => T | Promise<T>
  ): void => {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, handler)
    handleChannels.push(channel)
  }

  // ========================
  // 視窗與點擊穿透
  // ========================

  registerHandle(IPC_CHANNELS.WINDOW_SET_IGNORE_MOUSE, (_event, raw) => {
    const input = parseIpcPayload(
      SetIgnoreMouseEventsInputSchema,
      raw,
      IPC_CHANNELS.WINDOW_SET_IGNORE_MOUSE
    )
    windowManager.setIgnoreMouseEvents(input.ignore)
  })

  const onUpdateHitRect = (_event: Electron.IpcMainEvent, raw: unknown): void => {
    const result = HitRectSchema.safeParse(raw)
    if (result.success) {
      windowManager.setHitRect(result.data)
    }
  }
  ipcMain.on('window:update-hit-rect', onUpdateHitRect)

  const onClearFullscreenOverride = (): void => {
    windowManager.clearFullscreenOverride()
  }
  ipcMain.on('window:clear-fullscreen-override', onClearFullscreenOverride)

  const onIslandModeChanged = (_event: Electron.IpcMainEvent, raw: unknown): void => {
    const result = IslandModeNotifyInputSchema.safeParse(raw)
    if (result.success) {
      windowManager.setIslandMode(result.data.mode)
    }
  }
  ipcMain.on(IPC_CHANNELS.WINDOW_NOTIFY_ISLAND_MODE, onIslandModeChanged)

  registerHandle(IPC_CHANNELS.WINDOW_GET_DISPLAYS, () => windowManager.getDisplays())

  registerHandle(IPC_CHANNELS.WINDOW_GET_POSITION, () => windowManager.getPositionState())

  registerHandle(IPC_CHANNELS.WINDOW_DRAG_PREPARE, () => {
    windowManager.prepareWindowDrag()
  })

  registerHandle(IPC_CHANNELS.WINDOW_DRAG_START, (_event, raw) => {
    parseIpcPayload(WindowDragStartInputSchema, raw, IPC_CHANNELS.WINDOW_DRAG_START)
    return windowManager.startWindowDrag()
  })

  registerHandle(IPC_CHANNELS.WINDOW_DRAG_MOVE, (_event, raw) => {
    parseIpcPayload(WindowDragMoveInputSchema, raw, IPC_CHANNELS.WINDOW_DRAG_MOVE)
    return windowManager.moveWindowDrag()
  })

  registerHandle(IPC_CHANNELS.WINDOW_DRAG_END, async (_event, raw) => {
    parseIpcPayload(WindowDragEndInputSchema, raw, IPC_CHANNELS.WINDOW_DRAG_END)
    const finalState = windowManager.endWindowDrag()
    return onCommitWindowDrag(finalState)
  })

  registerHandle(IPC_CHANNELS.WINDOW_RESET_POSITION, () => onResetWindowPosition())

  registerHandle(IPC_CHANNELS.WINDOW_SHOW_CONTEXT_MENU, () => {
    onShowCapsuleContextMenu()
  })

  registerHandle(IPC_CHANNELS.WINDOW_HIDE_TEMPORARILY, () => {
    onHideTemporarily()
  })

  // ========================
  // 外觀主題與畫面亮度感應
  // ========================

  registerHandle(IPC_CHANNELS.THEME_GET_STATE, () => getThemeState())

  registerHandle(IPC_CHANNELS.THEME_SIMULATE_LUMINANCE, (_event, raw) => {
    const input = parseIpcPayload(
      ThemeSimulateLuminanceInputSchema,
      raw,
      IPC_CHANNELS.THEME_SIMULATE_LUMINANCE
    )
    mediaService.simulateLuminance(input)
    return getThemeState()
  })

  // ========================
  // 媒體、頻譜、主音量、分程式混音、輸出裝置與麥克風
  // ========================

  registerHandle(IPC_CHANNELS.MEDIA_GET_STATE, () => mediaService.getState())

  registerHandle(IPC_CHANNELS.MEDIA_CONTROL, (_event, raw) => {
    const input = parseIpcPayload(MediaControlInputSchema, raw, IPC_CHANNELS.MEDIA_CONTROL)
    mediaService.sendControl(input)
  })

  registerHandle(IPC_CHANNELS.MEDIA_SELECT_SESSION, (_event, raw) => {
    const input = parseIpcPayload(
      MediaSelectSessionInputSchema,
      raw,
      IPC_CHANNELS.MEDIA_SELECT_SESSION
    )
    return mediaService.selectSession(input.sessionKey)
  })

  registerHandle(IPC_CHANNELS.MEDIA_SET_SPECTRUM_ACTIVE, (_event, raw) => {
    const input = parseIpcPayload(
      MediaSetSpectrumActiveInputSchema,
      raw,
      IPC_CHANNELS.MEDIA_SET_SPECTRUM_ACTIVE
    )
    onSetSpectrumActive(input.active)
  })

  registerHandle(IPC_CHANNELS.MEDIA_RECONNECT, () => {
    mediaService.reconnect()
  })

  registerHandle(IPC_CHANNELS.LYRICS_GET_STATE, () => lyricsService.getState())

  // ========================
  // 待機極簡天氣（IP 自動偵測與自訂城市）
  // ========================

  registerHandle(IPC_CHANNELS.WEATHER_GET_STATE, () => weatherService.getState())

  registerHandle(IPC_CHANNELS.WEATHER_REFRESH, () => weatherService.refresh())

  registerHandle(IPC_CHANNELS.WEATHER_SEARCH_CITY, (_event, raw) => {
    const input = parseIpcPayload(
      WeatherCitySearchInputSchema,
      raw,
      IPC_CHANNELS.WEATHER_SEARCH_CITY
    )
    return weatherService.searchCities(input.query)
  })

  // ========================
  // 系統動態即時活動（下載附身、電源與藍牙、頂端一甩拖放模擬）
  // ========================

  registerHandle(IPC_CHANNELS.DOWNLOAD_GET_STATE, () => downloadWatcherService.getState())

  registerHandle(IPC_CHANNELS.DOWNLOAD_OPEN_FILE, async (_event, raw) => {
    const input = parseIpcPayload(
      DownloadFilePathInputSchema,
      raw,
      IPC_CHANNELS.DOWNLOAD_OPEN_FILE
    )
    if (!existsSync(input.filePath)) return false
    const errText = await shell.openPath(input.filePath)
    return errText === ''
  })

  registerHandle(IPC_CHANNELS.DOWNLOAD_REVEAL_FILE, (_event, raw) => {
    const input = parseIpcPayload(
      DownloadFilePathInputSchema,
      raw,
      IPC_CHANNELS.DOWNLOAD_REVEAL_FILE
    )
    if (!existsSync(input.filePath)) return false
    shell.showItemInFolder(input.filePath)
    return true
  })

  registerHandle(IPC_CHANNELS.DOWNLOAD_ADD_TO_SHELF, (_event, raw) => {
    const input = parseIpcPayload(
      DownloadFilePathInputSchema,
      raw,
      IPC_CHANNELS.DOWNLOAD_ADD_TO_SHELF
    )
    if (!existsSync(input.filePath)) {
      return shelfService.list()
    }
    return shelfService.addFiles([input.filePath])
  })

  registerHandle(IPC_CHANNELS.DOWNLOAD_SIMULATE, (_event, raw) => {
    const input = parseIpcPayload(
      DownloadSimulateInputSchema,
      raw,
      IPC_CHANNELS.DOWNLOAD_SIMULATE
    )
    return downloadWatcherService.simulate(input)
  })

  registerHandle(IPC_CHANNELS.LIVE_SIMULATE_POWER, (_event, raw) => {
    const input = parseIpcPayload(PowerSimulateInputSchema, raw, IPC_CHANNELS.LIVE_SIMULATE_POWER)
    return onSimulatePowerEvent(input.kind, input.batteryPercent)
  })

  registerHandle(IPC_CHANNELS.LIVE_SIMULATE_BLUETOOTH, (_event, raw) => {
    const input = parseIpcPayload(
      BluetoothSimulateInputSchema,
      raw,
      IPC_CHANNELS.LIVE_SIMULATE_BLUETOOTH
    )
    return onSimulateBluetoothEvent(input.deviceName, input.batteryPercent)
  })

  registerHandle(IPC_CHANNELS.LIVE_SIMULATE_DRAG_APPROACH, (_event, raw) => {
    const input = parseIpcPayload(
      DragApproachSimulateInputSchema,
      raw,
      IPC_CHANNELS.LIVE_SIMULATE_DRAG_APPROACH
    )
    onSimulateDragApproach(input.phase)
    return { ok: true, phase: input.phase }
  })

  registerHandle(IPC_CHANNELS.VOLUME_GET_STATE, () => mediaService.getVolumeState())

  registerHandle(IPC_CHANNELS.VOLUME_ADJUST, (_event, raw) => {
    const input = parseIpcPayload(VolumeAdjustInputSchema, raw, IPC_CHANNELS.VOLUME_ADJUST)
    return mediaService.adjustVolume(input.delta)
  })

  registerHandle(IPC_CHANNELS.VOLUME_TOGGLE_MUTE, () => mediaService.toggleMute())

  registerHandle(IPC_CHANNELS.AUDIO_GET_STATE, () => mediaService.getAudioSystemState())

  registerHandle(IPC_CHANNELS.AUDIO_REFRESH, () => mediaService.refreshAudioSystem())

  registerHandle(IPC_CHANNELS.AUDIO_SET_SESSION_VOLUME, (_event, raw) => {
    const input = parseIpcPayload(
      AudioSessionVolumeInputSchema,
      raw,
      IPC_CHANNELS.AUDIO_SET_SESSION_VOLUME
    )
    return mediaService.setSessionVolume(input.pid, input.volume)
  })

  registerHandle(IPC_CHANNELS.AUDIO_TOGGLE_SESSION_MUTE, (_event, raw) => {
    const input = parseIpcPayload(
      AudioSessionMuteInputSchema,
      raw,
      IPC_CHANNELS.AUDIO_TOGGLE_SESSION_MUTE
    )
    return mediaService.toggleSessionMute(input.pid, input.muted)
  })

  registerHandle(IPC_CHANNELS.AUDIO_SET_OUTPUT_DEVICE, (_event, raw) => {
    const input = parseIpcPayload(
      AudioSetOutputDeviceInputSchema,
      raw,
      IPC_CHANNELS.AUDIO_SET_OUTPUT_DEVICE
    )
    return mediaService.setOutputDevice(input.deviceId)
  })

  registerHandle(IPC_CHANNELS.AUDIO_TOGGLE_MIC_MUTE, () => mediaService.toggleMicMute())

  // ========================
  // 暫存架、WebP 離線壓縮與剪貼簿智慧收納
  // ========================

  registerHandle(IPC_CHANNELS.SHELF_LIST, () => shelfService.list())

  registerHandle(IPC_CHANNELS.SHELF_ADD_FILES, (_event, raw) => {
    const input = parseIpcPayload(ShelfAddFilesInputSchema, raw, IPC_CHANNELS.SHELF_ADD_FILES)
    return shelfService.addFiles(input.filePaths)
  })

  registerHandle(IPC_CHANNELS.SHELF_ADD_TEXT, (_event, raw) => {
    const input = parseIpcPayload(ShelfAddTextInputSchema, raw, IPC_CHANNELS.SHELF_ADD_TEXT)
    return shelfService.addText(input.text)
  })

  registerHandle(IPC_CHANNELS.SHELF_REMOVE, (_event, raw) => {
    const input = parseIpcPayload(ShelfItemIdInputSchema, raw, IPC_CHANNELS.SHELF_REMOVE)
    return shelfService.remove(input.id)
  })

  registerHandle(IPC_CHANNELS.SHELF_CLEAR, () => shelfService.clear())

  registerHandle(IPC_CHANNELS.SHELF_CLEAN_MISSING, () => shelfService.cleanMissing())

  registerHandle(IPC_CHANNELS.SHELF_CONVERT_WEBP, (_event, raw) => {
    const input = parseIpcPayload(
      ShelfConvertWebpInputSchema,
      raw,
      IPC_CHANNELS.SHELF_CONVERT_WEBP
    )
    return shelfService.convertImageToWebp(input.id, input.replaceOriginalCard)
  })

  registerHandle(IPC_CHANNELS.SHELF_COPY_ITEM, (_event, raw) => {
    const input = parseIpcPayload(ShelfItemIdInputSchema, raw, IPC_CHANNELS.SHELF_COPY_ITEM)
    const item = shelfService.getItemById(input.id)
    if (!item) return false

    if (item.kind === 'text' || item.kind === 'url') {
      const text = item.textContent ?? ''
      clipboardService.suppressOwnTextCopy(text)
      clipboard.writeText(text)
      return true
    }

    if (item.kind === 'image' && item.filePath && !item.missing && existsSync(item.filePath)) {
      const img = nativeImage.createFromPath(item.filePath)
      if (!img.isEmpty()) {
        clipboardService.suppressOwnImageCopy(img.toPNG())
        clipboard.writeImage(img)
        return true
      }
    }

    if (item.filePath) {
      clipboardService.suppressOwnTextCopy(item.filePath)
      clipboard.writeText(item.filePath)
      return true
    }
    return false
  })

  registerHandle(IPC_CHANNELS.SHELF_REVEAL_IN_EXPLORER, async (_event, raw) => {
    const input = parseIpcPayload(
      ShelfItemIdInputSchema,
      raw,
      IPC_CHANNELS.SHELF_REVEAL_IN_EXPLORER
    )
    const item = shelfService.getItemById(input.id)
    if (!item?.filePath) return false
    if (!existsSync(item.filePath)) {
      await shelfService.verifyFilesExistence()
      return false
    }
    shell.showItemInFolder(item.filePath)
    return true
  })

  registerHandle(IPC_CHANNELS.SHELF_OPEN_URL, async (_event, raw) => {
    const input = parseIpcPayload(OpenExternalUrlInputSchema, raw, IPC_CHANNELS.SHELF_OPEN_URL)
    const parsed = new URL(input.url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('僅允許開啟 HTTP 或 HTTPS 網址')
    }
    await shell.openExternal(input.url)
    return true
  })

  registerHandle(IPC_CHANNELS.CLIPBOARD_ACCEPT_SUGGESTION, (_event, raw) => {
    const input = parseIpcPayload(
      ClipboardSuggestionIdInputSchema,
      raw,
      IPC_CHANNELS.CLIPBOARD_ACCEPT_SUGGESTION
    )
    return clipboardService.acceptSuggestion(input.id)
  })

  registerHandle(IPC_CHANNELS.CLIPBOARD_DISMISS_SUGGESTION, (_event, raw) => {
    const input = parseIpcPayload(
      ClipboardSuggestionIdInputSchema,
      raw,
      IPC_CHANNELS.CLIPBOARD_DISMISS_SUGGESTION
    )
    clipboardService.dismissSuggestion(input.id)
  })

  const onStartDrag = (event: Electron.IpcMainEvent, raw: unknown): void => {
    const parsed = ShelfItemIdInputSchema.safeParse(raw)
    if (!parsed.success) return

    void shelfService.prepareDragPayload(parsed.data.id).then((payload) => {
      if (!payload || event.sender.isDestroyed()) return
      const icon = loadDragIcon(resourcesDir, payload.iconPath)
      event.sender.startDrag({
        file: payload.filePath,
        icon
      })
    })
  }
  ipcMain.on(IPC_CHANNELS.SHELF_START_DRAG, onStartDrag)

  // ========================
  // 便利貼
  // ========================

  registerHandle(IPC_CHANNELS.NOTES_GET_STATE, () => notesTimerService.getNotesState())

  registerHandle(IPC_CHANNELS.NOTES_CREATE, (_event, raw) => {
    const input = parseIpcPayload(NoteCreateInputSchema, raw ?? {}, IPC_CHANNELS.NOTES_CREATE)
    return notesTimerService.createNote(input.title)
  })

  registerHandle(IPC_CHANNELS.NOTES_UPDATE, (_event, raw) => {
    const input = parseIpcPayload(NoteUpdateInputSchema, raw, IPC_CHANNELS.NOTES_UPDATE)
    return notesTimerService.updateNote(input)
  })

  registerHandle(IPC_CHANNELS.NOTES_QUICK_APPEND, (_event, raw) => {
    const input = parseIpcPayload(
      NoteQuickAppendInputSchema,
      raw,
      IPC_CHANNELS.NOTES_QUICK_APPEND
    )
    return notesTimerService.quickAppendNote(input.text)
  })

  registerHandle(IPC_CHANNELS.NOTES_DELETE, (_event, raw) => {
    const input = parseIpcPayload(NoteIdInputSchema, raw, IPC_CHANNELS.NOTES_DELETE)
    return notesTimerService.deleteNote(input.id)
  })

  registerHandle(IPC_CHANNELS.NOTES_SET_ACTIVE, (_event, raw) => {
    const input = parseIpcPayload(NoteIdInputSchema, raw, IPC_CHANNELS.NOTES_SET_ACTIVE)
    return notesTimerService.setActiveNote(input.id)
  })

  registerHandle(IPC_CHANNELS.NOTES_COPY_TEXT, (_event, raw) => {
    const input = parseIpcPayload(CopyTextInputSchema, raw, IPC_CHANNELS.NOTES_COPY_TEXT)
    clipboardService.suppressOwnTextCopy(input.text)
    clipboard.writeText(input.text)
    return true
  })

  // ========================
  // 倒數計時器與專注統計
  // ========================

  registerHandle(IPC_CHANNELS.TIMER_GET_STATE, () => notesTimerService.getTimerState())

  registerHandle(IPC_CHANNELS.TIMER_START, (_event, raw) => {
    const input = parseIpcPayload(TimerStartInputSchema, raw, IPC_CHANNELS.TIMER_START)
    return notesTimerService.startTimer(input.durationMs, input.label ?? '')
  })

  registerHandle(IPC_CHANNELS.TIMER_PAUSE, () => notesTimerService.pauseTimer())

  registerHandle(IPC_CHANNELS.TIMER_RESUME, () => notesTimerService.resumeTimer())

  registerHandle(IPC_CHANNELS.TIMER_RESET, () => notesTimerService.resetTimer())

  registerHandle(IPC_CHANNELS.TIMER_TOGGLE, () => notesTimerService.toggleTimer())

  // ========================
  // 硬體微遙測與系統診斷
  // ========================

  registerHandle(IPC_CHANNELS.TELEMETRY_SET_ACTIVE, (_event, raw) => {
    const input = parseIpcPayload(
      TelemetryToggleInputSchema,
      raw,
      IPC_CHANNELS.TELEMETRY_SET_ACTIVE
    )
    const allowed = settingsService.getSettings().telemetryEnabled && input.active
    return mediaService.setTelemetryActive(allowed)
  })

  registerHandle(IPC_CHANNELS.DIAGNOSTICS_GET, () => getDiagnostics())

  // ========================
  // 設定與快捷鍵狀態
  // ========================

  registerHandle(IPC_CHANNELS.SETTINGS_GET, () => settingsService.getSettings())

  registerHandle(IPC_CHANNELS.SETTINGS_UPDATE, (_event, raw) => {
    const input = parseIpcPayload(AppSettingsPatchSchema, raw, IPC_CHANNELS.SETTINGS_UPDATE)
    return settingsService.update(input)
  })

  registerHandle(IPC_CHANNELS.SETTINGS_RESET, () => settingsService.reset())

  registerHandle(IPC_CHANNELS.SETTINGS_GET_HOTKEY_STATUSES, () =>
    settingsService.getHotkeyStatuses()
  )

  registerHandle(IPC_CHANNELS.APP_GET_INFO, () => ({
    version: appVersion,
    isMockMedia: mediaService.isMockMode()
  }))

  registerHandle(IPC_CHANNELS.APP_QUIT, () => {
    onQuitApp()
  })

  return () => {
    for (const channel of handleChannels) {
      ipcMain.removeHandler(channel)
    }
    ipcMain.removeListener('window:update-hit-rect', onUpdateHitRect)
    ipcMain.removeListener('window:clear-fullscreen-override', onClearFullscreenOverride)
    ipcMain.removeListener(IPC_CHANNELS.WINDOW_NOTIFY_ISLAND_MODE, onIslandModeChanged)
    ipcMain.removeListener(IPC_CHANNELS.SHELF_START_DRAG, onStartDrag)
  }
}
