import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  IPC_CHANNELS,
  type AppSettings,
  type AppSettingsPatch,
  type AudioSystemState,
  type BluetoothHudEvent,
  type BluetoothSimulateInput,
  type ClipboardSuggestion,
  type DiagnosticsSnapshot,
  type DisplayInfo,
  type DownloadCompletedEvent,
  type DownloadSimulateInput,
  type DownloadState,
  type HitRect,
  type HotkeyStatusEntry,
  type IslandCommandEvent,
  type IslandMode,
  type LyricsState,
  type MediaControlInput,
  type MediaState,
  type NotesState,
  type PowerHudEvent,
  type PowerSimulateInput,
  type SettingsUpdateResult,
  type ShelfItem,
  type ShelfWebpResult,
  type TelemetryState,
  type ThemeRuntimeState,
  type ThemeSimulateLuminanceInput,
  type TimerState,
  type VolumeState,
  type WeatherCity,
  type WeatherState,
  type WindowPositionState
} from '@shared/types'

export interface PureIslandApi {
  window: {
    setIgnoreMouseEvents: (ignore: boolean) => Promise<void>
    updateHitRect: (rect: HitRect) => void
    notifyIslandMode: (mode: IslandMode) => void
    clearFullscreenOverride: () => void
    getDisplays: () => Promise<DisplayInfo[]>
    getPosition: () => Promise<WindowPositionState>
    dragPrepare: () => Promise<void>
    dragStart: () => Promise<WindowPositionState>
    dragMove: () => Promise<WindowPositionState>
    dragEnd: () => Promise<WindowPositionState>
    resetPosition: () => Promise<WindowPositionState>
    showContextMenu: () => Promise<void>
    hideTemporarily: () => Promise<void>
  }
  theme: {
    getState: () => Promise<ThemeRuntimeState>
    simulateLuminance: (input: ThemeSimulateLuminanceInput) => Promise<ThemeRuntimeState>
    onUpdated: (listener: (state: ThemeRuntimeState) => void) => () => void
  }
  media: {
    getState: () => Promise<MediaState>
    control: (input: MediaControlInput) => Promise<void>
    selectSession: (sessionKey: string | null) => Promise<MediaState>
    setSpectrumActive: (active: boolean) => Promise<void>
    reconnect: () => Promise<void>
    onStateUpdated: (listener: (state: MediaState) => void) => () => void
  }
  lyrics: {
    getState: () => Promise<LyricsState>
    onStateUpdated: (listener: (state: LyricsState) => void) => () => void
  }
  weather: {
    getState: () => Promise<WeatherState>
    refresh: () => Promise<WeatherState>
    searchCity: (query: string) => Promise<WeatherCity[]>
    onStateUpdated: (listener: (state: WeatherState) => void) => () => void
  }
  downloads: {
    getState: () => Promise<DownloadState>
    openFile: (filePath: string) => Promise<boolean>
    revealFile: (filePath: string) => Promise<boolean>
    addToShelf: (filePath: string) => Promise<ShelfItem[]>
    simulate: (input: DownloadSimulateInput) => Promise<DownloadState>
    onStateUpdated: (listener: (state: DownloadState) => void) => () => void
    onCompleted: (listener: (event: DownloadCompletedEvent) => void) => () => void
  }
  liveActivities: {
    onPowerEvent: (listener: (event: PowerHudEvent) => void) => () => void
    onBluetoothEvent: (listener: (event: BluetoothHudEvent) => void) => () => void
    simulatePower: (input: PowerSimulateInput) => Promise<PowerHudEvent>
    simulateBluetooth: (input: BluetoothSimulateInput) => Promise<BluetoothHudEvent>
    simulateDragApproach: (phase: 'enter' | 'leave') => Promise<{ ok: boolean; phase: 'enter' | 'leave' }>
  }
  volume: {
    getState: () => Promise<VolumeState>
    adjust: (delta: number) => Promise<VolumeState>
    toggleMute: () => Promise<VolumeState>
    onStateUpdated: (listener: (state: VolumeState) => void) => () => void
  }
  audio: {
    getState: () => Promise<AudioSystemState>
    refresh: () => Promise<AudioSystemState>
    setSessionVolume: (pid: number, volume: number) => Promise<AudioSystemState>
    toggleSessionMute: (pid: number, muted?: boolean) => Promise<AudioSystemState>
    setOutputDevice: (deviceId: string) => Promise<AudioSystemState>
    toggleMicMute: () => Promise<AudioSystemState>
    onStateUpdated: (listener: (state: AudioSystemState) => void) => () => void
  }
  shelf: {
    list: () => Promise<ShelfItem[]>
    addFiles: (filePaths: string[]) => Promise<ShelfItem[]>
    addText: (text: string) => Promise<ShelfItem[]>
    remove: (id: string) => Promise<ShelfItem[]>
    clear: () => Promise<ShelfItem[]>
    cleanMissing: () => Promise<ShelfItem[]>
    convertToWebp: (id: string, replaceOriginalCard?: boolean) => Promise<ShelfWebpResult>
    copyItem: (id: string) => Promise<boolean>
    revealInExplorer: (id: string) => Promise<boolean>
    openUrl: (url: string) => Promise<boolean>
    startDrag: (id: string) => void
    getPathForFile: (file: File) => string
    onUpdated: (listener: (items: ShelfItem[]) => void) => () => void
  }
  clipboard: {
    acceptSuggestion: (id: string) => Promise<ShelfItem[]>
    dismissSuggestion: (id: string) => Promise<void>
    onSuggestion: (listener: (suggestion: ClipboardSuggestion) => void) => () => void
  }
  notes: {
    getState: () => Promise<NotesState>
    create: (title?: string) => Promise<NotesState>
    update: (payload: { id: string; title?: string; content?: string }) => Promise<NotesState>
    quickAppend: (text: string) => Promise<NotesState>
    delete: (id: string) => Promise<NotesState>
    setActive: (id: string) => Promise<NotesState>
    copyText: (text: string) => Promise<boolean>
  }
  timer: {
    getState: () => Promise<TimerState>
    start: (durationMs: number, label?: string) => Promise<TimerState>
    pause: () => Promise<TimerState>
    resume: () => Promise<TimerState>
    reset: () => Promise<TimerState>
    toggle: () => Promise<TimerState>
    onStateUpdated: (listener: (state: TimerState) => void) => () => void
    onCompleted: (listener: (state: TimerState) => void) => () => void
  }
  telemetry: {
    setActive: (active: boolean) => Promise<TelemetryState>
    onUpdated: (listener: (state: TelemetryState) => void) => () => void
    getDiagnostics: () => Promise<DiagnosticsSnapshot>
  }
  settings: {
    get: () => Promise<AppSettings>
    update: (patch: AppSettingsPatch) => Promise<SettingsUpdateResult>
    reset: () => Promise<SettingsUpdateResult>
    getHotkeyStatuses: () => Promise<HotkeyStatusEntry[]>
    onUpdated: (listener: (settings: AppSettings) => void) => () => void
    onHotkeyStatusesUpdated: (listener: (statuses: HotkeyStatusEntry[]) => void) => () => void
  }
  island: {
    onCommand: (listener: (event: IslandCommandEvent) => void) => () => void
  }
  app: {
    getInfo: () => Promise<{ version: string; isMockMedia: boolean }>
    quit: () => Promise<void>
  }
}

function subscribeChannel<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: T): void => {
    listener(payload)
  }
  ipcRenderer.on(channel, wrapped)
  return () => {
    ipcRenderer.removeListener(channel, wrapped)
  }
}

const api: PureIslandApi = {
  window: {
    setIgnoreMouseEvents: (ignore: boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_IGNORE_MOUSE, { ignore }),
    updateHitRect: (rect: HitRect) => {
      ipcRenderer.send('window:update-hit-rect', rect)
    },
    notifyIslandMode: (mode: IslandMode) => {
      ipcRenderer.send(IPC_CHANNELS.WINDOW_NOTIFY_ISLAND_MODE, { mode })
    },
    clearFullscreenOverride: () => {
      ipcRenderer.send('window:clear-fullscreen-override')
    },
    getDisplays: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_GET_DISPLAYS),
    getPosition: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_GET_POSITION),
    dragPrepare: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_DRAG_PREPARE),
    dragStart: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_DRAG_START),
    dragMove: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_DRAG_MOVE),
    dragEnd: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_DRAG_END),
    resetPosition: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_RESET_POSITION),
    showContextMenu: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SHOW_CONTEXT_MENU),
    hideTemporarily: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_HIDE_TEMPORARILY)
  },
  theme: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.THEME_GET_STATE),
    simulateLuminance: (input: ThemeSimulateLuminanceInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.THEME_SIMULATE_LUMINANCE, input),
    onUpdated: (listener) => subscribeChannel(IPC_CHANNELS.THEME_STATE_UPDATED, listener)
  },
  media: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_GET_STATE),
    control: (input: MediaControlInput) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_CONTROL, input),
    selectSession: (sessionKey: string | null) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_SELECT_SESSION, { sessionKey }),
    setSpectrumActive: (active: boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_SET_SPECTRUM_ACTIVE, { active }),
    reconnect: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_RECONNECT),
    onStateUpdated: (listener) => subscribeChannel(IPC_CHANNELS.MEDIA_STATE_UPDATED, listener)
  },
  lyrics: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.LYRICS_GET_STATE),
    onStateUpdated: (listener) => subscribeChannel(IPC_CHANNELS.LYRICS_STATE_UPDATED, listener)
  },
  weather: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.WEATHER_GET_STATE),
    refresh: () => ipcRenderer.invoke(IPC_CHANNELS.WEATHER_REFRESH),
    searchCity: (query: string) => ipcRenderer.invoke(IPC_CHANNELS.WEATHER_SEARCH_CITY, { query }),
    onStateUpdated: (listener) => subscribeChannel(IPC_CHANNELS.WEATHER_STATE_UPDATED, listener)
  },
  downloads: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_GET_STATE),
    openFile: (filePath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_OPEN_FILE, { filePath }),
    revealFile: (filePath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_REVEAL_FILE, { filePath }),
    addToShelf: (filePath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_ADD_TO_SHELF, { filePath }),
    simulate: (input: DownloadSimulateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_SIMULATE, input),
    onStateUpdated: (listener) => subscribeChannel(IPC_CHANNELS.DOWNLOAD_STATE_UPDATED, listener),
    onCompleted: (listener) => subscribeChannel(IPC_CHANNELS.DOWNLOAD_COMPLETED, listener)
  },
  liveActivities: {
    onPowerEvent: (listener) => subscribeChannel(IPC_CHANNELS.LIVE_POWER_EVENT, listener),
    onBluetoothEvent: (listener) => subscribeChannel(IPC_CHANNELS.LIVE_BLUETOOTH_EVENT, listener),
    simulatePower: (input: PowerSimulateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIVE_SIMULATE_POWER, input),
    simulateBluetooth: (input: BluetoothSimulateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIVE_SIMULATE_BLUETOOTH, input),
    simulateDragApproach: (phase: 'enter' | 'leave') =>
      ipcRenderer.invoke(IPC_CHANNELS.LIVE_SIMULATE_DRAG_APPROACH, { phase })
  },
  volume: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.VOLUME_GET_STATE),
    adjust: (delta: number) => ipcRenderer.invoke(IPC_CHANNELS.VOLUME_ADJUST, { delta }),
    toggleMute: () => ipcRenderer.invoke(IPC_CHANNELS.VOLUME_TOGGLE_MUTE),
    onStateUpdated: (listener) => subscribeChannel(IPC_CHANNELS.VOLUME_STATE_UPDATED, listener)
  },
  audio: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_GET_STATE),
    refresh: () => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_REFRESH),
    setSessionVolume: (pid: number, volume: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.AUDIO_SET_SESSION_VOLUME, { pid, volume }),
    toggleSessionMute: (pid: number, muted?: boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.AUDIO_TOGGLE_SESSION_MUTE, { pid, muted }),
    setOutputDevice: (deviceId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.AUDIO_SET_OUTPUT_DEVICE, { deviceId }),
    toggleMicMute: () => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_TOGGLE_MIC_MUTE),
    onStateUpdated: (listener) => subscribeChannel(IPC_CHANNELS.AUDIO_STATE_UPDATED, listener)
  },
  shelf: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.SHELF_LIST),
    addFiles: (filePaths: string[]) =>
      ipcRenderer.invoke(IPC_CHANNELS.SHELF_ADD_FILES, { filePaths }),
    addText: (text: string) => ipcRenderer.invoke(IPC_CHANNELS.SHELF_ADD_TEXT, { text }),
    remove: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.SHELF_REMOVE, { id }),
    clear: () => ipcRenderer.invoke(IPC_CHANNELS.SHELF_CLEAR),
    cleanMissing: () => ipcRenderer.invoke(IPC_CHANNELS.SHELF_CLEAN_MISSING),
    convertToWebp: (id: string, replaceOriginalCard = false) =>
      ipcRenderer.invoke(IPC_CHANNELS.SHELF_CONVERT_WEBP, { id, replaceOriginalCard }),
    copyItem: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.SHELF_COPY_ITEM, { id }),
    revealInExplorer: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.SHELF_REVEAL_IN_EXPLORER, { id }),
    openUrl: (url: string) => ipcRenderer.invoke(IPC_CHANNELS.SHELF_OPEN_URL, { url }),
    startDrag: (id: string) => {
      ipcRenderer.send(IPC_CHANNELS.SHELF_START_DRAG, { id })
    },
    getPathForFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    },
    onUpdated: (listener) => subscribeChannel(IPC_CHANNELS.SHELF_UPDATED, listener)
  },
  clipboard: {
    acceptSuggestion: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.CLIPBOARD_ACCEPT_SUGGESTION, { id }),
    dismissSuggestion: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.CLIPBOARD_DISMISS_SUGGESTION, { id }),
    onSuggestion: (listener) => subscribeChannel(IPC_CHANNELS.CLIPBOARD_SUGGESTION, listener)
  },
  notes: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.NOTES_GET_STATE),
    create: (title?: string) => ipcRenderer.invoke(IPC_CHANNELS.NOTES_CREATE, { title }),
    update: (payload) => ipcRenderer.invoke(IPC_CHANNELS.NOTES_UPDATE, payload),
    quickAppend: (text: string) => ipcRenderer.invoke(IPC_CHANNELS.NOTES_QUICK_APPEND, { text }),
    delete: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.NOTES_DELETE, { id }),
    setActive: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.NOTES_SET_ACTIVE, { id }),
    copyText: (text: string) => ipcRenderer.invoke(IPC_CHANNELS.NOTES_COPY_TEXT, { text })
  },
  timer: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.TIMER_GET_STATE),
    start: (durationMs: number, label?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.TIMER_START, { durationMs, label }),
    pause: () => ipcRenderer.invoke(IPC_CHANNELS.TIMER_PAUSE),
    resume: () => ipcRenderer.invoke(IPC_CHANNELS.TIMER_RESUME),
    reset: () => ipcRenderer.invoke(IPC_CHANNELS.TIMER_RESET),
    toggle: () => ipcRenderer.invoke(IPC_CHANNELS.TIMER_TOGGLE),
    onStateUpdated: (listener) => subscribeChannel(IPC_CHANNELS.TIMER_STATE_UPDATED, listener),
    onCompleted: (listener) => subscribeChannel(IPC_CHANNELS.TIMER_COMPLETED, listener)
  },
  telemetry: {
    setActive: (active: boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.TELEMETRY_SET_ACTIVE, { active }),
    onUpdated: (listener) => subscribeChannel(IPC_CHANNELS.TELEMETRY_UPDATED, listener),
    getDiagnostics: () => ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS_GET)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
    update: (patch: AppSettingsPatch) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch),
    reset: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_RESET),
    getHotkeyStatuses: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET_HOTKEY_STATUSES),
    onUpdated: (listener) => subscribeChannel(IPC_CHANNELS.SETTINGS_UPDATED, listener),
    onHotkeyStatusesUpdated: (listener) =>
      subscribeChannel(IPC_CHANNELS.HOTKEY_STATUSES_UPDATED, listener)
  },
  island: {
    onCommand: (listener) => subscribeChannel(IPC_CHANNELS.ISLAND_COMMAND, listener)
  },
  app: {
    getInfo: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO),
    quit: () => ipcRenderer.invoke(IPC_CHANNELS.APP_QUIT)
  }
}

contextBridge.exposeInMainWorld('pureIsland', api)
