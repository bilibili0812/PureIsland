import type { ExpandTriggerMode, IslandMode, IslandTab } from './types'

export const DEFAULT_HOVER_ENTER_DELAY_MS = 120
export const DEFAULT_HOVER_EXPAND_DELAY_MS = 450
export const DEFAULT_HOVER_LEAVE_DEBOUNCE_MS = 260
export const DEFAULT_WHEEL_LOCK_DURATION_MS = 1200

export const DEFAULT_IDLE_OPACITY = 0.48
export const MIN_IDLE_OPACITY = 0.25
export const MAX_IDLE_OPACITY = 0.95
export const HOVER_SOLID_SCALE = 1.02
export const HOVER_SOLID_TRANSITION_MS = 180

export type IslandVisualStage = 'idle-translucent' | 'solid' | 'hover-solid' | 'expanded'

export interface CollapsedVisualStageInput {
  mode: IslandMode
  isHovered: boolean
  isDraggingWindow: boolean
  idleTranslucentEnabled: boolean
  idleOpacity: number
  hasActiveLyricDisplay: boolean
  hasActiveHud: boolean
  pulsing: boolean
}

export interface CollapsedVisualStageResult {
  stage: IslandVisualStage
  opacity: number
  scale: number
}

/**
 * 三段式懸浮視覺層次判定純函式：
 * 1. 非收合態（expanded / drag-target / command-bar）-> `expanded`，完全不透明（1）。
 * 2. 收合態＋游標懸停或拖動中 -> `hover-solid`，完全不透明（1），純懸停時輕微浮起（scale 1.02）。
 * 3. 收合態＋有詞豁免／即時 HUD／脈動／停用待機半透明 -> `solid`，強制保持完全不透明（1）。
 * 4. 收合態＋待機無詞無 HUD -> `idle-translucent`，平滑過渡至使用者設定的柔和半透明（預設 0.48）。
 */
export function resolveCollapsedVisualStage(
  input: CollapsedVisualStageInput
): CollapsedVisualStageResult {
  if (input.mode !== 'collapsed') {
    return {
      stage: 'expanded',
      opacity: 1,
      scale: 1
    }
  }

  if (input.isHovered || input.isDraggingWindow) {
    return {
      stage: 'hover-solid',
      opacity: 1,
      scale: input.isHovered && !input.isDraggingWindow && !input.pulsing ? HOVER_SOLID_SCALE : 1
    }
  }

  if (
    !input.idleTranslucentEnabled ||
    input.hasActiveLyricDisplay ||
    input.hasActiveHud ||
    input.pulsing
  ) {
    return {
      stage: 'solid',
      opacity: 1,
      scale: 1
    }
  }

  const safeOpacity = Number.isFinite(input.idleOpacity)
    ? Math.max(MIN_IDLE_OPACITY, Math.min(MAX_IDLE_OPACITY, input.idleOpacity))
    : DEFAULT_IDLE_OPACITY

  return {
    stage: 'idle-translucent',
    opacity: Math.round(safeOpacity * 100) / 100,
    scale: 1
  }
}

export interface IslandMachineState {
  mode: IslandMode
  activeTab: IslandTab
  pinned: boolean
  focusLocked: boolean
  isDragOver: boolean
  pulsing: boolean
}

export type IslandMachineAction =
  | { type: 'HOVER_ENTER' }
  | { type: 'HOVER_LEAVE' }
  | { type: 'DRAG_ENTER' }
  | { type: 'DRAG_LEAVE' }
  | { type: 'DROP_COMPLETED' }
  | { type: 'SELECT_TAB'; tab: IslandTab }
  | { type: 'TOGGLE_PIN' }
  | { type: 'SET_PIN'; pinned: boolean }
  | { type: 'SET_FOCUS_LOCK'; locked: boolean }
  | { type: 'OPEN_COMMAND_BAR' }
  | { type: 'CLOSE_COMMAND_BAR' }
  | { type: 'COMMAND_TOGGLE' }
  | { type: 'COMMAND_EXPAND'; tab?: IslandTab; pinned?: boolean }
  | { type: 'COMMAND_COLLAPSE' }
  | { type: 'TRIGGER_PULSE' }
  | { type: 'CLEAR_PULSE' }

export const INITIAL_ISLAND_STATE: IslandMachineState = {
  mode: 'collapsed',
  activeTab: 'media',
  pinned: false,
  focusLocked: false,
  isDragOver: false,
  pulsing: false
}

/**
 * 純函式靈動島狀態機 Reducer（支援收合、拖放預覽、展開與神速指令列四態轉換）
 */
export function islandReducer(
  state: IslandMachineState,
  action: IslandMachineAction
): IslandMachineState {
  switch (action.type) {
    case 'HOVER_ENTER': {
      if (state.mode !== 'collapsed') {
        return state
      }
      return {
        ...state,
        mode: 'expanded'
      }
    }

    case 'HOVER_LEAVE': {
      if (state.pinned || state.focusLocked || state.isDragOver || state.mode === 'command-bar') {
        return state
      }
      if (state.mode === 'collapsed') {
        return state
      }
      return {
        ...state,
        mode: 'collapsed'
      }
    }

    case 'DRAG_ENTER': {
      if (state.mode === 'expanded') {
        return {
          ...state,
          isDragOver: true,
          activeTab: 'shelf'
        }
      }
      return {
        ...state,
        mode: 'drag-target',
        isDragOver: true
      }
    }

    case 'DRAG_LEAVE': {
      if (!state.isDragOver && state.mode !== 'drag-target') {
        return state
      }
      if (state.mode === 'drag-target') {
        return {
          ...state,
          mode: 'collapsed',
          isDragOver: false
        }
      }
      return {
        ...state,
        isDragOver: false
      }
    }

    case 'DROP_COMPLETED': {
      return {
        ...state,
        mode: 'expanded',
        activeTab: 'shelf',
        isDragOver: false
      }
    }

    case 'SELECT_TAB': {
      return {
        ...state,
        mode: 'expanded',
        activeTab: action.tab
      }
    }

    case 'TOGGLE_PIN': {
      if (state.mode === 'collapsed') {
        return {
          ...state,
          mode: 'expanded',
          pinned: true
        }
      }
      return {
        ...state,
        pinned: !state.pinned
      }
    }

    case 'SET_PIN': {
      return {
        ...state,
        pinned: action.pinned
      }
    }

    case 'SET_FOCUS_LOCK': {
      return {
        ...state,
        focusLocked: action.locked
      }
    }

    case 'OPEN_COMMAND_BAR': {
      if (state.mode === 'command-bar') {
        return {
          ...state,
          mode: 'collapsed',
          focusLocked: false,
          isDragOver: false
        }
      }
      return {
        ...state,
        mode: 'command-bar',
        isDragOver: false
      }
    }

    case 'CLOSE_COMMAND_BAR': {
      if (state.mode !== 'command-bar') return state
      return {
        ...state,
        mode: 'collapsed',
        focusLocked: false
      }
    }

    case 'COMMAND_TOGGLE': {
      if (state.mode === 'expanded' || state.mode === 'command-bar') {
        return {
          ...state,
          mode: 'collapsed',
          pinned: false,
          focusLocked: false,
          isDragOver: false
        }
      }
      return {
        ...state,
        mode: 'expanded',
        isDragOver: false
      }
    }

    case 'COMMAND_EXPAND': {
      return {
        ...state,
        mode: 'expanded',
        activeTab: action.tab ?? state.activeTab,
        pinned: action.pinned ?? state.pinned,
        isDragOver: false
      }
    }

    case 'COMMAND_COLLAPSE': {
      return {
        ...state,
        mode: 'collapsed',
        pinned: false,
        focusLocked: false,
        isDragOver: false
      }
    }

    case 'TRIGGER_PULSE': {
      return {
        ...state,
        pulsing: true
      }
    }

    case 'CLEAR_PULSE': {
      return {
        ...state,
        pulsing: false
      }
    }

    default:
      return state
  }
}

/**
 * 全螢幕自動隱身決策純函式（支援白名單排除與全域快捷鍵臨時喚出覆寫）
 */
export interface FullscreenVisibilityInput {
  hideInFullscreen: boolean
  isFullscreen: boolean
  processName: string
  whitelist: readonly string[]
  manualOverride: boolean
}

export interface FullscreenVisibilityDecision {
  shouldHide: boolean
  suppressedByWhitelist: boolean
}

export function computeFullscreenVisibility(
  input: FullscreenVisibilityInput
): FullscreenVisibilityDecision {
  if (!input.isFullscreen) {
    return { shouldHide: false, suppressedByWhitelist: false }
  }

  const normalizedProc = input.processName.trim().toLowerCase()
  const procWithoutExe = normalizedProc.endsWith('.exe')
    ? normalizedProc.slice(0, -4)
    : normalizedProc

  const suppressedByWhitelist =
    normalizedProc.length > 0 &&
    input.whitelist.some((entry) => {
      const cleaned = entry.trim().toLowerCase()
      if (!cleaned) return false
      const cleanedWithoutExe = cleaned.endsWith('.exe') ? cleaned.slice(0, -4) : cleaned
      return cleaned === normalizedProc || cleanedWithoutExe === procWithoutExe
    })

  if (!input.hideInFullscreen || suppressedByWhitelist || input.manualOverride) {
    return { shouldHide: false, suppressedByWhitelist }
  }

  return { shouldHide: true, suppressedByWhitelist: false }
}

/**
 * 防閃爍進入／離開延遲排程器：
 * - 支援「點擊展開（click）」與「懸停自動展開（hover）」兩種觸發模式
 * - 滾輪優先鎖定保護：偵測到滾輪操作時立即取消待執行展開，並在音量 HUD 期間鎖定不誤觸展開
 */
export class HoverAntiFlickerScheduler {
  private expandTriggerMode: ExpandTriggerMode
  private enterDelayMs: number
  private leaveDelayMs: number
  private readonly onEnter: () => void
  private readonly onLeave: () => void
  private readonly scheduleFn: (cb: () => void, ms: number) => unknown
  private readonly cancelFn: (handle: unknown) => void
  private readonly nowFn: () => number

  private enterTimer: unknown = null
  private leaveTimer: unknown = null
  private blockedUntilMs = 0

  constructor(options: {
    expandTriggerMode?: ExpandTriggerMode
    enterDelayMs?: number
    leaveDelayMs?: number
    onEnter: () => void
    onLeave: () => void
    scheduleFn?: (cb: () => void, ms: number) => unknown
    cancelFn?: (handle: unknown) => void
    nowFn?: () => number
  }) {
    this.expandTriggerMode = options.expandTriggerMode ?? 'hover'
    this.enterDelayMs = options.enterDelayMs ?? DEFAULT_HOVER_ENTER_DELAY_MS
    this.leaveDelayMs = options.leaveDelayMs ?? DEFAULT_HOVER_LEAVE_DEBOUNCE_MS
    this.onEnter = options.onEnter
    this.onLeave = options.onLeave
    this.scheduleFn = options.scheduleFn ?? ((cb, ms) => setTimeout(cb, ms))
    this.cancelFn =
      options.cancelFn ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
    this.nowFn = options.nowFn ?? (() => Date.now())
  }

  public setExpandTriggerMode(mode: ExpandTriggerMode): void {
    this.expandTriggerMode = mode
    if (mode === 'click') {
      this.cancelEnter()
    }
  }

  public getExpandTriggerMode(): ExpandTriggerMode {
    return this.expandTriggerMode
  }

  public setDelays(enterDelayMs: number, leaveDelayMs: number): void {
    this.enterDelayMs = enterDelayMs
    this.leaveDelayMs = leaveDelayMs
  }

  public blockEnterFor(durationMs: number): void {
    this.cancelEnter()
    this.blockedUntilMs = Math.max(this.blockedUntilMs, this.nowFn() + durationMs)
  }

  /**
   * 滾輪優先鎖定保護（點擊／懸停兩種模式皆生效）：
   * 立即取消任何排程中的懸停展開，並於指定期間（預設 1200ms 音量 HUD 顯示期間）鎖定禁止自動展開。
   */
  public notifyWheelActivity(lockDurationMs: number = DEFAULT_WHEEL_LOCK_DURATION_MS): void {
    this.blockEnterFor(lockDurationMs)
  }

  public isEnterBlocked(): boolean {
    return this.nowFn() < this.blockedUntilMs
  }

  public pointerEnter(isCurrentlyCollapsed: boolean): void {
    this.cancelLeave()
    if (!isCurrentlyCollapsed) return
    if (this.expandTriggerMode !== 'hover') return
    if (this.nowFn() < this.blockedUntilMs) return
    this.cancelEnter()
    this.enterTimer = this.scheduleFn(() => {
      this.enterTimer = null
      if (this.expandTriggerMode !== 'hover') return
      if (this.nowFn() < this.blockedUntilMs) return
      this.onEnter()
    }, this.enterDelayMs)
  }

  public pointerLeave(): void {
    this.cancelEnter()
    this.cancelLeave()
    this.leaveTimer = this.scheduleFn(() => {
      this.leaveTimer = null
      this.onLeave()
    }, this.leaveDelayMs)
  }

  public clearAll(): void {
    this.cancelEnter()
    this.cancelLeave()
  }

  private cancelEnter(): void {
    if (this.enterTimer !== null) {
      this.cancelFn(this.enterTimer)
      this.enterTimer = null
    }
  }

  private cancelLeave(): void {
    if (this.leaveTimer !== null) {
      this.cancelFn(this.leaveTimer)
      this.leaveTimer = null
    }
  }
}
