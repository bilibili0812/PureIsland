import { app, globalShortcut } from 'electron'
import { join } from 'path'
import { detectHotkeyConflict, normalizeAccelerator } from '@shared/hotkeys'
import {
  AppSettingsSchema,
  DEFAULT_GLOBAL_HOTKEYS,
  DEFAULT_LOCAL_HOTKEYS,
  DEFAULT_MOUSE_GESTURES,
  DEFAULT_SETTINGS,
  GLOBAL_HOTKEY_LABELS,
  GLOBAL_HOTKEY_ORDER,
  type AppSettings,
  type AppSettingsPatch,
  type GlobalHotkeyAction,
  type HotkeyStatusEntry,
  type SettingsUpdateResult
} from '@shared/types'
import { atomicWriteJson, readValidatedJson } from './storage'

export interface SettingsServiceOptions {
  userDataDir: string
  disableSystemIntegration?: boolean
  onHotkeyTriggered: (action: GlobalHotkeyAction) => void
  onSettingsChanged: (settings: AppSettings, hotkeyStatuses: HotkeyStatusEntry[]) => void
}

export class SettingsService {
  private readonly filePath: string
  private readonly disableSystemIntegration: boolean
  private readonly onHotkeyTriggered: (action: GlobalHotkeyAction) => void
  private readonly onSettingsChanged: (
    settings: AppSettings,
    hotkeyStatuses: HotkeyStatusEntry[]
  ) => void

  private settings: AppSettings = {
    ...DEFAULT_SETTINGS,
    hotkeys: { ...DEFAULT_GLOBAL_HOTKEYS },
    localHotkeys: { ...DEFAULT_LOCAL_HOTKEYS },
    gestures: { ...DEFAULT_MOUSE_GESTURES }
  }
  private registeredAccelerators = new Set<string>()
  private hotkeyStatuses: HotkeyStatusEntry[] = []

  constructor(options: SettingsServiceOptions) {
    this.filePath = join(options.userDataDir, 'settings.json')
    this.disableSystemIntegration = Boolean(options.disableSystemIntegration)
    this.onHotkeyTriggered = options.onHotkeyTriggered
    this.onSettingsChanged = options.onSettingsChanged
  }

  public async init(): Promise<AppSettings> {
    const { data } = await readValidatedJson<AppSettings>(
      this.filePath,
      AppSettingsSchema,
      () => ({
        ...DEFAULT_SETTINGS,
        hotkeys: { ...DEFAULT_GLOBAL_HOTKEYS },
        localHotkeys: { ...DEFAULT_LOCAL_HOTKEYS },
        gestures: { ...DEFAULT_MOUSE_GESTURES }
      })
    )
    // 確保舊版 globalShortcut 與新版 hotkeys.toggleIsland 一致
    if (data.globalShortcut && !data.hotkeys.toggleIsland) {
      data.hotkeys.toggleIsland = data.globalShortcut
    } else {
      data.globalShortcut = data.hotkeys.toggleIsland
    }
    this.settings = data
    this.applyAllGlobalHotkeys()
    this.applyLaunchAtStartup(this.settings.launchAtStartup)
    return this.getSettings()
  }

  public getSettings(): AppSettings {
    return {
      ...this.settings,
      customPosition: this.settings.customPosition ? { ...this.settings.customPosition } : null,
      weatherCustomCity: this.settings.weatherCustomCity
        ? { ...this.settings.weatherCustomCity }
        : null,
      hotkeys: { ...this.settings.hotkeys },
      localHotkeys: { ...this.settings.localHotkeys },
      gestures: { ...this.settings.gestures },
      fullscreenWhitelist: [...this.settings.fullscreenWhitelist]
    }
  }

  public getHotkeyStatuses(): HotkeyStatusEntry[] {
    return this.hotkeyStatuses.map((s) => ({ ...s }))
  }

  public async update(patch: AppSettingsPatch): Promise<SettingsUpdateResult> {
    const nextHotkeys = {
      ...this.settings.hotkeys,
      ...(patch.hotkeys ?? {})
    }
    if (patch.globalShortcut !== undefined && patch.hotkeys?.toggleIsland === undefined) {
      nextHotkeys.toggleIsland = patch.globalShortcut
    }

    const nextLocalHotkeys = {
      ...this.settings.localHotkeys,
      ...(patch.localHotkeys ?? {})
    }

    // 正規化所有快捷鍵字串並檢核內部衝突
    for (const action of GLOBAL_HOTKEY_ORDER) {
      nextHotkeys[action] = normalizeAccelerator(nextHotkeys[action])
    }
    for (const [k, v] of Object.entries(nextLocalHotkeys) as Array<
      [keyof typeof nextLocalHotkeys, string]
    >) {
      nextLocalHotkeys[k] = normalizeAccelerator(v)
    }

    for (const action of GLOBAL_HOTKEY_ORDER) {
      const accel = nextHotkeys[action]
      if (!accel) continue
      const conflict = detectHotkeyConflict(
        accel,
        'global',
        action,
        nextHotkeys,
        nextLocalHotkeys
      )
      if (conflict.hasConflict) {
        return {
          settings: this.getSettings(),
          shortcutError: `「${GLOBAL_HOTKEY_LABELS[action]}」與${conflict.conflictLabel}重複，請更換其他組合鍵`,
          hotkeyStatuses: this.getHotkeyStatuses()
        }
      }
    }

    const merged = AppSettingsSchema.parse({
      ...this.settings,
      ...patch,
      globalShortcut: nextHotkeys.toggleIsland,
      hotkeys: nextHotkeys,
      localHotkeys: nextLocalHotkeys,
      gestures: {
        ...this.settings.gestures,
        ...(patch.gestures ?? {})
      },
      fullscreenWhitelist:
        patch.fullscreenWhitelist !== undefined
          ? patch.fullscreenWhitelist
          : this.settings.fullscreenWhitelist
    })

    const launchChanged = merged.launchAtStartup !== this.settings.launchAtStartup
    this.settings = merged

    this.applyAllGlobalHotkeys()

    const occupiedEntries = this.hotkeyStatuses.filter((s) => s.status === 'occupied')
    const shortcutError =
      occupiedEntries.length > 0
        ? occupiedEntries
            .map((e) => `「${GLOBAL_HOTKEY_LABELS[e.action]}」（${e.accelerator}）${e.message}`)
            .join('；')
        : null

    if (launchChanged) {
      this.applyLaunchAtStartup(this.settings.launchAtStartup)
    }

    await atomicWriteJson(this.filePath, this.settings)
    const snapshot = this.getSettings()
    const statuses = this.getHotkeyStatuses()
    this.onSettingsChanged(snapshot, statuses)

    return {
      settings: snapshot,
      shortcutError,
      hotkeyStatuses: statuses
    }
  }

  public async reset(): Promise<SettingsUpdateResult> {
    return this.update({
      ...DEFAULT_SETTINGS,
      customPosition: null,
      weatherCustomCity: null,
      hotkeys: { ...DEFAULT_GLOBAL_HOTKEYS },
      localHotkeys: { ...DEFAULT_LOCAL_HOTKEYS },
      gestures: { ...DEFAULT_MOUSE_GESTURES },
      fullscreenWhitelist: []
    })
  }

  public destroy(): void {
    this.unregisterAllGlobalHotkeys()
  }

  private unregisterAllGlobalHotkeys(): void {
    if (!this.disableSystemIntegration) {
      for (const accel of this.registeredAccelerators) {
        try {
          globalShortcut.unregister(accel)
        } catch {
          // 忽略反註冊例外
        }
      }
    }
    this.registeredAccelerators.clear()
  }

  private applyAllGlobalHotkeys(): void {
    this.unregisterAllGlobalHotkeys()
    const nextStatuses: HotkeyStatusEntry[] = []

    for (const action of GLOBAL_HOTKEY_ORDER) {
      const accel = normalizeAccelerator(this.settings.hotkeys[action])
      if (!accel) {
        nextStatuses.push({
          action,
          accelerator: '',
          status: 'disabled',
          message: '已停用'
        })
        continue
      }

      if (this.disableSystemIntegration) {
        this.registeredAccelerators.add(accel)
        nextStatuses.push({
          action,
          accelerator: accel,
          status: 'active',
          message: '已生效'
        })
        continue
      }

      let ok = false
      try {
        ok = globalShortcut.register(accel, () => {
          this.onHotkeyTriggered(action)
        })
      } catch {
        ok = false
      }

      if (ok) {
        this.registeredAccelerators.add(accel)
        nextStatuses.push({
          action,
          accelerator: accel,
          status: 'active',
          message: '已生效'
        })
      } else {
        nextStatuses.push({
          action,
          accelerator: accel,
          status: 'occupied',
          message: '已被系統或其他軟體佔用'
        })
      }
    }

    this.hotkeyStatuses = nextStatuses
  }

  private applyLaunchAtStartup(enabled: boolean): void {
    if (this.disableSystemIntegration || !app.isPackaged) {
      return
    }
    try {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        path: process.execPath
      })
    } catch {
      // 忽略受限權限環境的啟動項目寫入錯誤
    }
  }
}
