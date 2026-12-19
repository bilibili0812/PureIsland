import { Menu, Tray, app, nativeImage, type MenuItemConstructorOptions } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { THEME_MODE_LABELS, THEME_MODE_ORDER } from '@shared/themeEngine'
import type { AppSettings, DisplayInfo, ThemeMode } from '@shared/types'

export interface TrayManagerOptions {
  resourcesDir: string
  getSettings: () => AppSettings
  getDisplays: () => DisplayInfo[]
  onToggleIsland: () => void
  onSelectThemeMode: (mode: ThemeMode) => void
  onSelectDisplay: (displayId: number | null) => void
  onResetPosition: () => void
  onToggleLaunchAtStartup: (enabled: boolean) => void
  onOpenSettings: () => void
  onOpenGuide: () => void
  onReconnectMedia: () => void
  onHideTemporarily: () => void
  onQuit: () => void
}

export class TrayManager {
  private tray: Tray | null = null
  private readonly options: TrayManagerOptions

  constructor(options: TrayManagerOptions) {
    this.options = options
  }

  public init(): void {
    if (this.tray) return
    const icon = this.loadTrayIcon()
    const tray = new Tray(icon)
    tray.setToolTip('PureIsland — 純白極簡靈動島')

    tray.on('click', () => {
      this.options.onToggleIsland()
    })

    tray.on('right-click', () => {
      this.refreshMenu()
      tray.popUpContextMenu()
    })

    this.tray = tray
    this.refreshMenu()
  }

  public refreshMenu(): void {
    if (!this.tray) return
    const settings = this.options.getSettings()
    const displays = this.options.getDisplays()

    const displaySubmenu: MenuItemConstructorOptions[] = [
      {
        label: '自動跟隨主螢幕',
        type: 'radio',
        checked: settings.displayId === null,
        click: () => this.options.onSelectDisplay(null)
      },
      { type: 'separator' },
      ...displays.map<MenuItemConstructorOptions>((d) => ({
        label: `${d.label}（${d.width}×${d.height}）`,
        type: 'radio',
        checked: settings.displayId === d.id,
        click: () => this.options.onSelectDisplay(d.id)
      }))
    ]

    const themeSubmenu: MenuItemConstructorOptions[] = THEME_MODE_ORDER.map((mode) => ({
      label: THEME_MODE_LABELS[mode],
      type: 'radio',
      checked: settings.themeMode === mode,
      click: () => this.options.onSelectThemeMode(mode)
    }))

    const menu = Menu.buildFromTemplate([
      {
        label: '展開／收合靈動島',
        click: () => this.options.onToggleIsland()
      },
      {
        label: '外觀模式',
        submenu: themeSubmenu
      },
      {
        label: '切換顯示螢幕',
        submenu: displaySubmenu
      },
      {
        label: '重設靈動島位置（置頂置中）',
        click: () => this.options.onResetPosition()
      },
      { type: 'separator' },
      {
        label: '開機自動啟動',
        type: 'checkbox',
        checked: settings.launchAtStartup,
        click: (menuItem) => this.options.onToggleLaunchAtStartup(menuItem.checked)
      },
      {
        label: '開啟設定',
        click: () => this.options.onOpenSettings()
      },
      {
        label: '使用說明與速查',
        click: () => this.options.onOpenGuide()
      },
      {
        label: '重新連線媒體橋接',
        click: () => this.options.onReconnectMedia()
      },
      { type: 'separator' },
      {
        label: '暫時隱藏（按快捷鍵喚回）',
        click: () => this.options.onHideTemporarily()
      },
      {
        label: '完全結束 PureIsland',
        click: () => this.options.onQuit()
      }
    ])

    this.tray.setContextMenu(menu)
  }

  public destroy(): void {
    if (this.tray) {
      this.tray.destroy()
      this.tray = null
    }
  }

  private loadTrayIcon(): Electron.NativeImage {
    const candidates = [
      join(this.options.resourcesDir, 'tray-icon.png'),
      join(this.options.resourcesDir, 'icon.png'),
      join(app.getAppPath(), 'resources', 'tray-icon.png')
    ]
    for (const candidate of candidates) {
      if (existsSync(candidate)) {
        const img = nativeImage.createFromPath(candidate)
        if (!img.isEmpty()) {
          return img.resize({ width: 16, height: 16 })
        }
      }
    }
    return nativeImage.createEmpty()
  }
}
