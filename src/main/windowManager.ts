import { BrowserWindow, screen, type Display } from 'electron'
import { join } from 'path'
import type { DragApproachZone } from '@shared/hudPriority'
import { computeFullscreenVisibility } from '@shared/islandStateMachine'
import type {
  AppSettings,
  DisplayInfo,
  FullscreenStatus,
  HitRect,
  IslandMode,
  WindowPositionState
} from '@shared/types'
import {
  DEFAULT_WINDOW_HEIGHT_PX,
  DEFAULT_WINDOW_WIDTH_PX,
  clampWindowPositionToDisplays,
  computeDefaultTopCenterOrigin,
  resolveWindowOriginFromSettings,
  selectDisplayForPoint,
  type ClampedWindowDragResult,
  type DisplayWorkArea
} from '@shared/windowDrag'

export const WINDOW_WIDTH = DEFAULT_WINDOW_WIDTH_PX
export const WINDOW_HEIGHT = DEFAULT_WINDOW_HEIGHT_PX

const HIT_PADDING_PX = 2
const CURSOR_POLL_INTERVAL_MS = 50

export interface ScreenSampleRect {
  left: number
  top: number
  right: number
  bottom: number
  monitorLeft: number
  monitorTop: number
  monitorRight: number
  monitorBottom: number
}

export class WindowManager {
  private window: BrowserWindow | null = null
  private currentSettings: AppSettings
  private isHiddenForFullscreen = false
  private manualHidden = false
  private systemFullscreen = false
  private fullscreenProcessName = ''
  private fullscreenWindowTitle = ''
  private suppressedByWhitelist = false
  private manualOverrideInFullscreen = false
  private readonly onLayoutOrVisibilityChange?: (forceLuminanceSample?: boolean) => void
  private readonly onRequestPatchFrame?: (hwnd: number) => void
  private lastIgnoreMouseEvents: boolean | null = null
  private islandMode: IslandMode = 'collapsed'
  private dragApproachActive = false

  // 靈動島自由拖動狀態
  private isDraggingWindow = false
  private dragStartWinOrigin: { x: number; y: number } | null = null
  private dragStartDisplayId: number | null = null
  private lastDragResult: ClampedWindowDragResult | null = null
  private temporarilyAdjustedForExpanded = false

  private hitRect: HitRect = {
    x: (WINDOW_WIDTH - 196) / 2,
    y: 10,
    width: 196,
    height: 36
  }
  private cursorTimer: NodeJS.Timeout | null = null
  private lastCursorPos: { x: number; y: number } | null = null

  constructor(
    initialSettings: AppSettings,
    onLayoutOrVisibilityChange?: (forceLuminanceSample?: boolean) => void,
    onRequestPatchFrame?: (hwnd: number) => void
  ) {
    this.currentSettings = initialSettings
    this.onLayoutOrVisibilityChange = onLayoutOrVisibilityChange
    this.onRequestPatchFrame = onRequestPatchFrame
  }

  public getNativeHwnd(): number | null {
    const win = this.getWindow()
    if (!win) return null
    try {
      const handleBuf = win.getNativeWindowHandle()
      if (handleBuf.length >= 8) {
        return Number(handleBuf.readBigUInt64LE(0))
      }
      if (handleBuf.length >= 4) {
        return handleBuf.readUInt32LE(0)
      }
    } catch {
      return null
    }
    return null
  }

  public requestPatchWindowFrame(): void {
    const hwnd = this.getNativeHwnd()
    if (hwnd && hwnd > 0) {
      this.onRequestPatchFrame?.(hwnd)
    }
  }

  public createWindow(): BrowserWindow {
    const { x, y } = this.computeInitialOrSettingsOrigin(this.currentSettings)

    const win = new BrowserWindow({
      width: WINDOW_WIDTH,
      height: WINDOW_HEIGHT,
      x,
      y,
      title: '',
      type: 'toolbar',
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      autoHideMenuBar: true,
      roundedCorners: false,
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        spellcheck: false
      }
    })

    win.setTitle('')
    win.setMenu(null)
    win.removeMenu()
    win.setMenuBarVisibility(false)
    win.setAlwaysOnTop(true, 'screen-saver')
    if (process.platform !== 'win32') {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false })
    }

    this.lastIgnoreMouseEvents = true
    win.setIgnoreMouseEvents(true, { forward: true })

    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) {
        this.requestPatchWindowFrame()
        if (!this.isHidden()) {
          win.showInactive()
          this.onLayoutOrVisibilityChange?.(true)
        }
      }
    })

    win.on('show', () => {
      if (this.manualHidden && !this.isHiddenForFullscreen) {
        this.manualHidden = false
        this.onLayoutOrVisibilityChange?.(false)
      }
      this.requestPatchWindowFrame()
    })

    win.on('focus', () => {
      this.requestPatchWindowFrame()
    })

    win.on('blur', () => {
      this.requestPatchWindowFrame()
    })

    win.on('page-title-updated', (event) => {
      event.preventDefault()
      if (!win.isDestroyed()) {
        win.setTitle('')
      }
    })

    win.on('closed', () => {
      this.stopCursorMonitor()
      this.lastIgnoreMouseEvents = null
      this.isDraggingWindow = false
      this.window = null
    })

    this.window = win
    this.bindDisplayEvents()
    this.startCursorMonitor()

    const rendererUrl = process.env['ELECTRON_RENDERER_URL']
    if (rendererUrl) {
      void win.loadURL(rendererUrl)
    } else {
      void win.loadFile(join(__dirname, '../renderer/index.html'))
    }

    return win
  }

  public getWindow(): BrowserWindow | null {
    return this.window && !this.window.isDestroyed() ? this.window : null
  }

  public getDisplays(): DisplayInfo[] {
    const primaryId = screen.getPrimaryDisplay().id
    return screen.getAllDisplays().map((d, index) => {
      const isPrimary = d.id === primaryId
      const rawLabel = d.label?.trim()
      const displayName = rawLabel
        ? rawLabel
        : isPrimary
          ? `主螢幕 ${index + 1}`
          : `延伸螢幕 ${index + 1}`
      return {
        id: d.id,
        label: isPrimary ? `${displayName}（主螢幕）` : displayName,
        width: d.size.width,
        height: d.size.height,
        scaleFactor: d.scaleFactor,
        isPrimary,
        bounds: { ...d.bounds }
      }
    })
  }

  public getPositionState(): WindowPositionState {
    const win = this.getWindow()
    const areas = this.getDisplayWorkAreas()
    if (!win) {
      const resolved = resolveWindowOriginFromSettings(
        areas,
        this.currentSettings,
        this.hitRect,
        WINDOW_WIDTH
      )
      const area = resolved.display?.workArea ?? { x: 0, y: 0, width: 1920, height: 1080 }
      return {
        x: resolved.x,
        y: resolved.y,
        displayId: resolved.display?.id ?? 0,
        relativeX: resolved.x - area.x,
        relativeY: resolved.y - area.y,
        snappedToTopCenter: !resolved.isCustom,
        isCustom: resolved.isCustom
      }
    }

    const bounds = win.getBounds()
    const capsuleCx = bounds.x + this.hitRect.x + this.hitRect.width / 2
    const capsuleCy = bounds.y + this.hitRect.y + this.hitRect.height / 2
    const active = selectDisplayForPoint(areas, capsuleCx, capsuleCy, this.currentSettings.displayId)
    const area = active?.workArea ?? { x: 0, y: 0, width: 1920, height: 1080 }
    const defaultOrigin = active
      ? computeDefaultTopCenterOrigin(
          active,
          this.currentSettings.topOffsetPx,
          this.currentSettings.horizontalOffsetPx,
          WINDOW_WIDTH
        )
      : { x: bounds.x, y: bounds.y }
    const isTopCenter =
      this.currentSettings.customPosition === null &&
      Math.hypot(bounds.x - defaultOrigin.x, bounds.y - defaultOrigin.y) <= 2

    return {
      x: bounds.x,
      y: bounds.y,
      displayId: active?.id ?? 0,
      relativeX: bounds.x - area.x,
      relativeY: bounds.y - area.y,
      snappedToTopCenter: isTopCenter,
      isCustom: this.currentSettings.customPosition !== null
    }
  }

  /**
   * 開始拖動靈動島本體：鎖定視窗初始座標與非穿透狀態，確保高速拖動絕不掉出焦點
   */
  public startWindowDrag(): WindowPositionState {
    const win = this.getWindow()
    if (!win) {
      return this.getPositionState()
    }
    const bounds = win.getBounds()
    const areas = this.getDisplayWorkAreas()
    const capsuleCx = bounds.x + this.hitRect.x + this.hitRect.width / 2
    const capsuleCy = bounds.y + this.hitRect.y + this.hitRect.height / 2
    const active = selectDisplayForPoint(areas, capsuleCx, capsuleCy, this.currentSettings.displayId)

    this.isDraggingWindow = true
    this.temporarilyAdjustedForExpanded = false
    this.dragStartWinOrigin = { x: bounds.x, y: bounds.y }
    this.dragStartDisplayId = active?.id ?? null
    this.lastDragResult = null
    this.setIgnoreMouseEvents(false)
    return this.getPositionState()
  }

  /**
   * 拖動進行中即時以 win.setPosition(x, y) 跟隨游標，並夾緊至所屬螢幕可視邊界（含頂端置中磁吸）
   */
  public moveWindowDrag(deltaX: number, deltaY: number): WindowPositionState {
    const win = this.getWindow()
    if (!win) {
      return this.getPositionState()
    }
    if (!this.isDraggingWindow || !this.dragStartWinOrigin) {
      this.startWindowDrag()
    }
    const startOrigin = this.dragStartWinOrigin ?? { x: win.getBounds().x, y: win.getBounds().y }
    const areas = this.getDisplayWorkAreas()
    const clamped = clampWindowPositionToDisplays({
      desiredX: startOrigin.x + deltaX,
      desiredY: startOrigin.y + deltaY,
      hitRect: this.hitRect,
      displays: areas,
      topOffsetPx: this.currentSettings.topOffsetPx,
      enableSnap: true,
      windowWidth: WINDOW_WIDTH,
      fallbackDisplayId: this.dragStartDisplayId ?? this.currentSettings.displayId
    })

    this.lastDragResult = clamped
    const current = win.getBounds()
    if (current.x !== clamped.x || current.y !== clamped.y) {
      win.setPosition(clamped.x, clamped.y, false)
    }

    return {
      x: clamped.x,
      y: clamped.y,
      displayId: clamped.displayId,
      relativeX: clamped.relativeX,
      relativeY: clamped.relativeY,
      snappedToTopCenter: clamped.snappedToTopCenter,
      isCustom: !clamped.snappedToTopCenter
    }
  }

  /**
   * 結束靈動島自由拖動：落地最終座標、同步推送實體像素座標給亮度採樣引擎並恢復點擊穿透判定
   */
  public endWindowDrag(deltaX: number, deltaY: number): WindowPositionState {
    let finalState: WindowPositionState
    if (this.isDraggingWindow && this.dragStartWinOrigin) {
      finalState = this.moveWindowDrag(deltaX, deltaY)
    } else if (this.lastDragResult) {
      finalState = {
        x: this.lastDragResult.x,
        y: this.lastDragResult.y,
        displayId: this.lastDragResult.displayId,
        relativeX: this.lastDragResult.relativeX,
        relativeY: this.lastDragResult.relativeY,
        snappedToTopCenter: this.lastDragResult.snappedToTopCenter,
        isCustom: !this.lastDragResult.snappedToTopCenter
      }
    } else {
      finalState = this.getPositionState()
    }

    const displayChanged =
      this.dragStartDisplayId !== null && finalState.displayId !== this.dragStartDisplayId
    this.isDraggingWindow = false
    this.dragStartWinOrigin = null
    this.dragStartDisplayId = null
    this.lastDragResult = null

    const win = this.getWindow()
    if (win) {
      // 跨不同 DPI 螢幕後修正視窗尺寸並重補 Win32/DWM 無框樣式，杜絕白條回歸
      const cur = win.getBounds()
      if (cur.width !== WINDOW_WIDTH || cur.height !== WINDOW_HEIGHT) {
        win.setBounds(
          { x: finalState.x, y: finalState.y, width: WINDOW_WIDTH, height: WINDOW_HEIGHT },
          false
        )
      }
      if (displayChanged) {
        this.requestPatchWindowFrame()
      }
    }

    this.recomputeCursorHitState()
    // 立即推送最新實體螢幕像素座標給 LuminanceSamplerWorker 並觸發單次背景採樣
    this.onLayoutOrVisibilityChange?.(true)
    return finalState
  }

  public updateSettings(settings: AppSettings): void {
    this.currentSettings = settings
    if (!this.isDraggingWindow) {
      this.reposition(true)
    }
    this.applyFullscreenVisibility()
  }

  public reposition(forceLuminanceSample = false): void {
    const win = this.getWindow()
    if (!win) return
    const { x, y } = this.computeInitialOrSettingsOrigin(this.currentSettings)
    this.temporarilyAdjustedForExpanded = false
    const current = win.getBounds()
    if (current.width === WINDOW_WIDTH && current.height === WINDOW_HEIGHT) {
      if (current.x !== x || current.y !== y) {
        win.setPosition(x, y, false)
      }
    } else {
      win.setBounds({ x, y, width: WINDOW_WIDTH, height: WINDOW_HEIGHT }, false)
    }
    this.onLayoutOrVisibilityChange?.(forceLuminanceSample)
  }

  public setIgnoreMouseEvents(ignore: boolean): void {
    const win = this.getWindow()
    if (!win) return
    const effectiveIgnore = this.isDraggingWindow ? false : ignore
    if (this.lastIgnoreMouseEvents === effectiveIgnore) return
    this.lastIgnoreMouseEvents = effectiveIgnore
    if (effectiveIgnore) {
      win.setIgnoreMouseEvents(true, { forward: true })
    } else {
      win.setIgnoreMouseEvents(false)
    }
  }

  public setHitRect(rect: HitRect): void {
    const changed =
      Math.abs(rect.x - this.hitRect.x) >= 4 ||
      Math.abs(rect.y - this.hitRect.y) >= 4 ||
      Math.abs(rect.width - this.hitRect.width) >= 6 ||
      Math.abs(rect.height - this.hitRect.height) >= 6
    this.hitRect = rect

    // 若使用者將收合膠囊拖到螢幕底部或邊緣，展開時自動確保完整面板不被裁切出螢幕工作區
    if (
      !this.isDraggingWindow &&
      this.currentSettings.customPosition !== null &&
      (this.islandMode === 'expanded' || this.islandMode === 'command-bar')
    ) {
      this.ensureExpandedWithinWorkArea()
    }

    if (changed) {
      this.onLayoutOrVisibilityChange?.(false)
    }
  }

  public isHidden(): boolean {
    return this.manualHidden || this.isHiddenForFullscreen
  }

  public getIslandMode(): IslandMode {
    return this.islandMode
  }

  public setIslandMode(mode: IslandMode): void {
    const changed = this.islandMode !== mode
    this.islandMode = mode
    if (mode !== 'drag-target' && this.dragApproachActive) {
      this.dragApproachActive = false
      this.recomputeCursorHitState()
    }

    if (
      !this.isDraggingWindow &&
      mode === 'collapsed' &&
      this.temporarilyAdjustedForExpanded &&
      this.currentSettings.customPosition !== null
    ) {
      this.reposition(true)
    } else if (
      !this.isDraggingWindow &&
      (mode === 'expanded' || mode === 'command-bar') &&
      this.currentSettings.customPosition !== null
    ) {
      this.ensureExpandedWithinWorkArea()
    }

    if (changed) {
      this.onLayoutOrVisibilityChange?.(false)
    }
  }

  /**
   * 頂端一甩拖放接棒控制：
   * - 進入時立即關閉點擊穿透，讓作業系統跨視窗拖放能直接落入 drag-target。
   * - 離開或取消時立即恢復依游標位置判定的點擊穿透，杜絕卡死阻擋底層視窗。
   */
  public setDragApproachActive(active: boolean): void {
    if (this.dragApproachActive === active) return
    this.dragApproachActive = active
    if (active) {
      this.setIgnoreMouseEvents(false)
    } else {
      this.recomputeCursorHitState()
    }
  }

  /**
   * 計算目標螢幕頂端中央的實體像素感應熱區（邏輯尺寸約 380×24px，隨 DPI 換算）
   */
  public getTopDragHotzoneScreenRect(): DragApproachZone | null {
    const win = this.getWindow()
    const display = win
      ? this.getActiveDisplayForBounds(win.getBounds())
      : this.getTargetDisplay(this.currentSettings.displayId)
    const { x: defaultWinX } = computeDefaultTopCenterOrigin(
      display,
      this.currentSettings.topOffsetPx,
      this.currentSettings.horizontalOffsetPx,
      WINDOW_WIDTH
    )
    const logicalWidth = 380
    const logicalHeight = Math.max(24, Math.min(32, this.currentSettings.topOffsetPx + 16))
    const desiredLeft = Math.round(defaultWinX + (WINDOW_WIDTH - logicalWidth) / 2)
    const clampedLeft = Math.max(
      display.bounds.x,
      Math.min(display.bounds.x + display.bounds.width - logicalWidth, desiredLeft)
    )

    const dipZone = {
      x: clampedLeft,
      y: display.bounds.y,
      width: Math.min(logicalWidth, display.bounds.width),
      height: logicalHeight
    }

    const physZone = screen.dipToScreenRect(null, dipZone)
    const physMonitor = screen.dipToScreenRect(null, display.bounds)

    return {
      left: physZone.x,
      top: physZone.y,
      right: physZone.x + physZone.width,
      bottom: physZone.y + physZone.height,
      monitorTop: physMonitor.y,
      dpiScale: display.scaleFactor || 1
    }
  }

  public hideTemporarily(): void {
    this.manualHidden = true
    this.setIgnoreMouseEvents(true)
    const win = this.getWindow()
    if (win && win.isVisible()) {
      win.hide()
    }
    this.onLayoutOrVisibilityChange?.(false)
  }

  public showFromHidden(): void {
    if (!this.manualHidden) return
    this.manualHidden = false
    const win = this.getWindow()
    if (win && !this.isHiddenForFullscreen) {
      win.showInactive()
      win.setAlwaysOnTop(true, 'screen-saver')
    }
    this.onLayoutOrVisibilityChange?.(true)
  }

  /**
   * 將目前膠囊所在邏輯座標轉為實體螢幕像素外框，供背景亮度採樣引擎於外部 16px 取樣
   * （自動匹配膠囊目前所在的真實螢幕，確保拖動至任意角落與延伸螢幕依然精準採樣）
   */
  public getCapsuleScreenRect(): ScreenSampleRect | null {
    const win = this.getWindow()
    if (!win) return null
    const winBounds = win.getBounds()
    const display = this.getActiveDisplayForBounds(winBounds)

    const dipCapsule = {
      x: Math.round(winBounds.x + this.hitRect.x),
      y: Math.round(winBounds.y + this.hitRect.y),
      width: Math.max(40, Math.round(this.hitRect.width)),
      height: Math.max(24, Math.round(this.hitRect.height))
    }

    const physCapsule = screen.dipToScreenRect(win, dipCapsule)
    const physMonitor = screen.dipToScreenRect(null, display.bounds)

    return {
      left: physCapsule.x,
      top: physCapsule.y,
      right: physCapsule.x + physCapsule.width,
      bottom: physCapsule.y + physCapsule.height,
      monitorLeft: physMonitor.x,
      monitorTop: physMonitor.y,
      monitorRight: physMonitor.x + physMonitor.width,
      monitorBottom: physMonitor.y + physMonitor.height
    }
  }

  public setFullscreenState(
    isFullscreen: boolean,
    processName = '',
    windowTitle = ''
  ): void {
    this.systemFullscreen = isFullscreen
    this.fullscreenProcessName = isFullscreen ? processName : ''
    this.fullscreenWindowTitle = isFullscreen ? windowTitle : ''
    if (!isFullscreen) {
      this.manualOverrideInFullscreen = false
    }
    this.applyFullscreenVisibility()
  }

  /**
   * 即使正在暫時隱藏或全螢幕隱藏中，透過全域快捷鍵或系統匣仍可立即喚出靈動島操作
   */
  public summonTemporarily(): void {
    if (this.manualHidden) {
      this.manualHidden = false
    }
    if (this.systemFullscreen) {
      this.manualOverrideInFullscreen = true
      this.applyFullscreenVisibility()
    }
    this.focusForInput()
    this.onLayoutOrVisibilityChange?.(false)
  }

  public clearFullscreenOverride(): void {
    if (this.manualOverrideInFullscreen) {
      this.manualOverrideInFullscreen = false
      this.applyFullscreenVisibility()
    }
  }

  public getFullscreenStatus(): FullscreenStatus {
    return {
      isFullscreen: this.systemFullscreen,
      processName: this.fullscreenProcessName,
      windowTitle: this.fullscreenWindowTitle,
      suppressedByWhitelist: this.suppressedByWhitelist,
      hidden: this.isHiddenForFullscreen
    }
  }

  public focusForInput(): void {
    const win = this.getWindow()
    if (!win) return
    this.setIgnoreMouseEvents(false)
    if (!win.isVisible()) {
      win.show()
    }
    win.setAlwaysOnTop(true, 'screen-saver')
    win.focus()
  }

  public destroy(): void {
    this.stopCursorMonitor()
    screen.removeListener('display-added', this.handleDisplayChange)
    screen.removeListener('display-removed', this.handleDisplayChange)
    screen.removeListener('display-metrics-changed', this.handleDisplayChange)
  }

  private ensureExpandedWithinWorkArea(): void {
    const win = this.getWindow()
    if (!win) return
    const bounds = win.getBounds()
    const areas = this.getDisplayWorkAreas()
    const clamped = clampWindowPositionToDisplays({
      desiredX: bounds.x,
      desiredY: bounds.y,
      hitRect: this.hitRect,
      displays: areas,
      topOffsetPx: this.currentSettings.topOffsetPx,
      enableSnap: false,
      windowWidth: WINDOW_WIDTH,
      fallbackDisplayId: this.currentSettings.displayId
    })
    if (clamped.x !== bounds.x || clamped.y !== bounds.y) {
      this.temporarilyAdjustedForExpanded = true
      win.setPosition(clamped.x, clamped.y, false)
    }
  }

  private getDisplayWorkAreas(): DisplayWorkArea[] {
    const primaryId = screen.getPrimaryDisplay().id
    return screen.getAllDisplays().map((d) => ({
      id: d.id,
      isPrimary: d.id === primaryId,
      bounds: { ...d.bounds },
      workArea: { ...d.workArea }
    }))
  }

  private computeInitialOrSettingsOrigin(settings: AppSettings): { x: number; y: number } {
    const areas = this.getDisplayWorkAreas()
    const resolved = resolveWindowOriginFromSettings(areas, settings, this.hitRect, WINDOW_WIDTH)
    return { x: resolved.x, y: resolved.y }
  }

  private getActiveDisplayForBounds(winBounds: Electron.Rectangle): Display {
    const centerPoint = {
      x: Math.round(winBounds.x + this.hitRect.x + this.hitRect.width / 2),
      y: Math.round(winBounds.y + this.hitRect.y + this.hitRect.height / 2)
    }
    try {
      return screen.getDisplayNearestPoint(centerPoint)
    } catch {
      return this.getTargetDisplay(this.currentSettings.displayId)
    }
  }

  private applyFullscreenVisibility(): void {
    const decision = computeFullscreenVisibility({
      hideInFullscreen: this.currentSettings.hideInFullscreen,
      isFullscreen: this.systemFullscreen,
      processName: this.fullscreenProcessName,
      whitelist: this.currentSettings.fullscreenWhitelist,
      manualOverride: this.manualOverrideInFullscreen
    })
    this.suppressedByWhitelist = decision.suppressedByWhitelist
    if (this.isHiddenForFullscreen === decision.shouldHide) return

    this.isHiddenForFullscreen = decision.shouldHide
    const win = this.getWindow()
    if (!win) return

    if (decision.shouldHide || this.manualHidden) {
      this.setIgnoreMouseEvents(true)
      win.hide()
    } else {
      win.showInactive()
      win.setAlwaysOnTop(true, 'screen-saver')
    }
    this.onLayoutOrVisibilityChange?.(false)
  }

  private getTargetDisplay(displayId: number | null): Display {
    if (displayId !== null) {
      const matched = screen.getAllDisplays().find((d) => d.id === displayId)
      if (matched) return matched
    }
    return screen.getPrimaryDisplay()
  }

  private readonly handleDisplayChange = (): void => {
    this.reposition(true)
  }

  private bindDisplayEvents(): void {
    screen.on('display-added', this.handleDisplayChange)
    screen.on('display-removed', this.handleDisplayChange)
    screen.on('display-metrics-changed', this.handleDisplayChange)
  }

  private recomputeCursorHitState(): void {
    const win = this.getWindow()
    if (!win || !win.isVisible() || this.isHidden()) {
      this.setIgnoreMouseEvents(true)
      return
    }
    if (this.isDraggingWindow || this.dragApproachActive) {
      this.setIgnoreMouseEvents(false)
      return
    }
    const cursor = screen.getCursorScreenPoint()
    const bounds = win.getBounds()
    const localX = cursor.x - bounds.x
    const localY = cursor.y - bounds.y
    const r = this.hitRect
    const inside =
      localX >= r.x - HIT_PADDING_PX &&
      localX <= r.x + r.width + HIT_PADDING_PX &&
      localY >= r.y - HIT_PADDING_PX &&
      localY <= r.y + r.height + HIT_PADDING_PX
    this.setIgnoreMouseEvents(!inside)
  }

  private startCursorMonitor(): void {
    this.stopCursorMonitor()
    this.cursorTimer = setInterval(() => {
      const win = this.getWindow()
      if (!win || !win.isVisible() || this.isHidden()) {
        return
      }
      if (this.isDraggingWindow || this.dragApproachActive) {
        this.setIgnoreMouseEvents(false)
        return
      }
      const cursor = screen.getCursorScreenPoint()
      if (
        this.lastCursorPos &&
        this.lastCursorPos.x === cursor.x &&
        this.lastCursorPos.y === cursor.y
      ) {
        return
      }
      this.lastCursorPos = { x: cursor.x, y: cursor.y }

      const bounds = win.getBounds()
      const localX = cursor.x - bounds.x
      const localY = cursor.y - bounds.y
      const r = this.hitRect
      const inside =
        localX >= r.x - HIT_PADDING_PX &&
        localX <= r.x + r.width + HIT_PADDING_PX &&
        localY >= r.y - HIT_PADDING_PX &&
        localY <= r.y + r.height + HIT_PADDING_PX

      this.setIgnoreMouseEvents(!inside)
    }, CURSOR_POLL_INTERVAL_MS)
  }

  private stopCursorMonitor(): void {
    if (this.cursorTimer) {
      clearInterval(this.cursorTimer)
      this.cursorTimer = null
    }
  }
}
