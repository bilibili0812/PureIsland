import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_HOVER_ENTER_DELAY_MS,
  DEFAULT_HOVER_LEAVE_DEBOUNCE_MS,
  DEFAULT_IDLE_OPACITY,
  HOVER_SOLID_SCALE,
  HoverAntiFlickerScheduler,
  INITIAL_ISLAND_STATE,
  computeFullscreenVisibility,
  islandReducer,
  resolveCollapsedVisualStage,
  type IslandMachineState
} from '@shared/islandStateMachine'

describe('靈動島狀態機（islandReducer）', () => {
  it('滑鼠移入應從收合態展開，移出後應回復收合態', () => {
    const expanded = islandReducer(INITIAL_ISLAND_STATE, { type: 'HOVER_ENTER' })
    expect(expanded.mode).toBe('expanded')

    const collapsed = islandReducer(expanded, { type: 'HOVER_LEAVE' })
    expect(collapsed.mode).toBe('collapsed')
  })

  it('釘選展開或輸入聚焦鎖定時，滑鼠移出不得自動收合', () => {
    const pinnedState: IslandMachineState = {
      ...INITIAL_ISLAND_STATE,
      mode: 'expanded',
      pinned: true
    }
    expect(islandReducer(pinnedState, { type: 'HOVER_LEAVE' }).mode).toBe('expanded')

    const focusLockedState: IslandMachineState = {
      ...INITIAL_ISLAND_STATE,
      mode: 'expanded',
      focusLocked: true
    }
    expect(islandReducer(focusLockedState, { type: 'HOVER_LEAVE' }).mode).toBe('expanded')
  })

  it('收合態拖入檔案時應進入拖放預覽態，中途取消後應回到收合態', () => {
    const dragTarget = islandReducer(INITIAL_ISLAND_STATE, { type: 'DRAG_ENTER' })
    expect(dragTarget.mode).toBe('drag-target')
    expect(dragTarget.isDragOver).toBe(true)

    const cancelled = islandReducer(dragTarget, { type: 'DRAG_LEAVE' })
    expect(cancelled.mode).toBe('collapsed')
    expect(cancelled.isDragOver).toBe(false)
  })

  it('展開態拖入檔案時應維持展開並自動切至暫存架分頁，放開後完成入架', () => {
    const expandedMedia: IslandMachineState = {
      ...INITIAL_ISLAND_STATE,
      mode: 'expanded',
      activeTab: 'media'
    }
    const dragging = islandReducer(expandedMedia, { type: 'DRAG_ENTER' })
    expect(dragging.mode).toBe('expanded')
    expect(dragging.activeTab).toBe('shelf')
    expect(dragging.isDragOver).toBe(true)

    const dropped = islandReducer(dragging, { type: 'DROP_COMPLETED' })
    expect(dropped.mode).toBe('expanded')
    expect(dropped.activeTab).toBe('shelf')
    expect(dropped.isDragOver).toBe(false)
  })

  it('快捷鍵切換與強制收合指令應正確解除釘選與聚焦鎖定', () => {
    const lockedExpanded: IslandMachineState = {
      ...INITIAL_ISLAND_STATE,
      mode: 'expanded',
      activeTab: 'notes',
      pinned: true,
      focusLocked: true
    }
    const toggled = islandReducer(lockedExpanded, { type: 'COMMAND_TOGGLE' })
    expect(toggled.mode).toBe('collapsed')
    expect(toggled.pinned).toBe(false)
    expect(toggled.focusLocked).toBe(false)

    const reopened = islandReducer(toggled, { type: 'COMMAND_EXPAND', tab: 'settings' })
    expect(reopened.mode).toBe('expanded')
    expect(reopened.activeTab).toBe('settings')
  })

  it('計時完成脈動狀態可正確觸發與清除', () => {
    const pulsing = islandReducer(INITIAL_ISLAND_STATE, { type: 'TRIGGER_PULSE' })
    expect(pulsing.pulsing).toBe(true)

    const cleared = islandReducer(pulsing, { type: 'CLEAR_PULSE' })
    expect(cleared.pulsing).toBe(false)
  })

  it('神速指令列開啟與關閉應正確轉換，且開啟期間滑鼠移出不得自動收合', () => {
    const cmdOpen = islandReducer(INITIAL_ISLAND_STATE, { type: 'OPEN_COMMAND_BAR' })
    expect(cmdOpen.mode).toBe('command-bar')

    expect(islandReducer(cmdOpen, { type: 'HOVER_LEAVE' }).mode).toBe('command-bar')

    const cmdClosed = islandReducer(cmdOpen, { type: 'CLOSE_COMMAND_BAR' })
    expect(cmdClosed.mode).toBe('collapsed')
  })

  it('全螢幕自動隱藏邏輯應支援白名單豁免與全域快捷鍵臨時喚出覆寫', () => {
    // 一般全螢幕遊戲 -> 應自動隱藏
    expect(
      computeFullscreenVisibility({
        hideInFullscreen: true,
        isFullscreen: true,
        processName: 'VALORANT.exe',
        whitelist: ['chrome.exe'],
        manualOverride: false
      })
    ).toEqual({ shouldHide: true, suppressedByWhitelist: false })

    // 在排除白名單中（不分大小寫、省略 .exe 亦相容）-> 豁免不隱藏
    expect(
      computeFullscreenVisibility({
        hideInFullscreen: true,
        isFullscreen: true,
        processName: 'Chrome.exe',
        whitelist: ['chrome'],
        manualOverride: false
      })
    ).toEqual({ shouldHide: false, suppressedByWhitelist: true })

    // 透過全域快捷鍵臨時喚出 -> 不隱藏，直到收合恢復
    expect(
      computeFullscreenVisibility({
        hideInFullscreen: true,
        isFullscreen: true,
        processName: 'VALORANT.exe',
        whitelist: [],
        manualOverride: true
      })
    ).toEqual({ shouldHide: false, suppressedByWhitelist: false })
  })
})

describe('防閃爍進入／離開排程器（HoverAntiFlickerScheduler）', () => {
  it('預設進入延遲為 120ms、離開防抖為 260ms，快速劃過頂端不得觸發展開閃爍', () => {
    vi.useFakeTimers()
    expect(DEFAULT_HOVER_ENTER_DELAY_MS).toBe(120)
    expect(DEFAULT_HOVER_LEAVE_DEBOUNCE_MS).toBe(260)

    const onEnter = vi.fn()
    const onLeave = vi.fn()
    const scheduler = new HoverAntiFlickerScheduler({ onEnter, onLeave })

    // 游標快速劃過膠囊僅停留 80ms（低於 120ms 進入延遲）
    scheduler.pointerEnter(true)
    vi.advanceTimersByTime(80)
    scheduler.pointerLeave()
    vi.advanceTimersByTime(300)

    expect(onEnter).not.toHaveBeenCalled()
    expect(onLeave).toHaveBeenCalledTimes(1)

    // 游標穩定停留滿 120ms -> 展開
    scheduler.pointerEnter(true)
    vi.advanceTimersByTime(120)
    expect(onEnter).toHaveBeenCalledTimes(1)

    // 展開後短暫移出 180ms（低於 260ms 防抖）又移回 -> 不應收合
    onLeave.mockClear()
    scheduler.pointerLeave()
    vi.advanceTimersByTime(180)
    scheduler.pointerEnter(false)
    vi.advanceTimersByTime(200)
    expect(onLeave).not.toHaveBeenCalled()

    // 移出滿 260ms -> 平滑收合
    scheduler.pointerLeave()
    vi.advanceTimersByTime(260)
    expect(onLeave).toHaveBeenCalledTimes(1)

    scheduler.clearAll()
    vi.useRealTimers()
  })

  it('冷卻保護期間（例如收合或調整音量 HUD 時）應屏蔽誤觸發展開', () => {
    vi.useFakeTimers()
    let now = 1000
    const onEnter = vi.fn()
    const onLeave = vi.fn()
    const scheduler = new HoverAntiFlickerScheduler({
      onEnter,
      onLeave,
      nowFn: () => now
    })

    scheduler.blockEnterFor(500)
    scheduler.pointerEnter(true)
    vi.advanceTimersByTime(200)
    expect(onEnter).not.toHaveBeenCalled()

    now += 600
    scheduler.pointerEnter(true)
    vi.advanceTimersByTime(120)
    expect(onEnter).toHaveBeenCalledTimes(1)

    scheduler.clearAll()
    vi.useRealTimers()
  })

  it('點擊展開模式（click）下，滑鼠懸停收合膠囊絕不自動展開，離開展開態仍可防抖收合', () => {
    vi.useFakeTimers()
    const onEnter = vi.fn()
    const onLeave = vi.fn()
    const scheduler = new HoverAntiFlickerScheduler({
      expandTriggerMode: 'click',
      enterDelayMs: 450,
      leaveDelayMs: 260,
      onEnter,
      onLeave
    })

    // 游標停留收合膠囊長達 2 秒亦不可誤觸自動展開
    scheduler.pointerEnter(true)
    vi.advanceTimersByTime(2000)
    expect(onEnter).not.toHaveBeenCalled()

    // 若使用者手動點擊展開後滑鼠移開，仍照常在 260ms 後自動收合
    scheduler.pointerLeave()
    vi.advanceTimersByTime(260)
    expect(onLeave).toHaveBeenCalledTimes(1)

    scheduler.clearAll()
    vi.useRealTimers()
  })

  it('懸停展開模式下，偵測到滾輪活動須立即取消待展開計時器並在 1.2 秒音量 HUD 期間鎖定', () => {
    vi.useFakeTimers()
    let now = 5000
    const onEnter = vi.fn()
    const onLeave = vi.fn()
    const scheduler = new HoverAntiFlickerScheduler({
      expandTriggerMode: 'hover',
      enterDelayMs: 450,
      leaveDelayMs: 260,
      onEnter,
      onLeave,
      nowFn: () => now
    })

    // 滑鼠移入開始倒數 450ms
    scheduler.pointerEnter(true)
    vi.advanceTimersByTime(250)
    now += 250

    // 在 250ms 時使用者開始滾輪調音量 -> 立即取消待展開並鎖定 1200ms
    scheduler.notifyWheelActivity(1200)
    expect(scheduler.isEnterBlocked()).toBe(true)

    // 再經過 1000ms（仍在鎖定期內），即使重新觸發 pointerEnter 也絕不可展開
    vi.advanceTimersByTime(1000)
    now += 1000
    scheduler.pointerEnter(true)
    vi.advanceTimersByTime(500)
    expect(onEnter).not.toHaveBeenCalled()

    // 超過 1200ms 鎖定期結束後，游標再次懸停滿 450ms 才可正常展開
    now += 400
    expect(scheduler.isEnterBlocked()).toBe(false)
    scheduler.pointerEnter(true)
    vi.advanceTimersByTime(449)
    expect(onEnter).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onEnter).toHaveBeenCalledTimes(1)

    scheduler.clearAll()
    vi.useRealTimers()
  })
})

describe('三段式懸浮視覺狀態與有詞豁免規則（resolveCollapsedVisualStage）', () => {
  const baseCollapsed = {
    mode: 'collapsed' as const,
    isHovered: false,
    isDraggingWindow: false,
    idleTranslucentEnabled: true,
    idleOpacity: DEFAULT_IDLE_OPACITY,
    hasActiveLyricDisplay: false,
    hasActiveHud: false,
    pulsing: false
  }

  it('第一段待機半透明：收合無詞無 HUD 且未懸停時應進入 idle-translucent（預設 0.48）', () => {
    const res = resolveCollapsedVisualStage(baseCollapsed)
    expect(res).toEqual({
      stage: 'idle-translucent',
      opacity: 0.48,
      scale: 1
    })

    // 支援自訂待機透明度並安全夾緊至 0.25–0.95
    expect(resolveCollapsedVisualStage({ ...baseCollapsed, idleOpacity: 0.65 }).opacity).toBe(0.65)
    expect(resolveCollapsedVisualStage({ ...baseCollapsed, idleOpacity: 0.05 }).opacity).toBe(0.25)
    expect(resolveCollapsedVisualStage({ ...baseCollapsed, idleOpacity: 1.5 }).opacity).toBe(0.95)
  })

  it('有詞豁免規則：收合態正在顯示同步動態歌詞時強制保持清晰不透明（opacity = 1）', () => {
    const res = resolveCollapsedVisualStage({
      ...baseCollapsed,
      hasActiveLyricDisplay: true
    })
    expect(res).toEqual({
      stage: 'solid',
      opacity: 1,
      scale: 1
    })
  })

  it('即時 HUD（音量／麥克風／藍牙／電源／下載／剪貼簿）、脈動或停用半透明開關時皆維持不透明', () => {
    expect(resolveCollapsedVisualStage({ ...baseCollapsed, hasActiveHud: true })).toEqual({
      stage: 'solid',
      opacity: 1,
      scale: 1
    })
    expect(resolveCollapsedVisualStage({ ...baseCollapsed, pulsing: true })).toEqual({
      stage: 'solid',
      opacity: 1,
      scale: 1
    })
    expect(
      resolveCollapsedVisualStage({ ...baseCollapsed, idleTranslucentEnabled: false })
    ).toEqual({
      stage: 'solid',
      opacity: 1,
      scale: 1
    })
  })

  it('第二段懸停不透明：滑鼠移上收合膠囊應立即轉為 hover-solid（opacity = 1, scale = 1.02）', () => {
    const hovered = resolveCollapsedVisualStage({
      ...baseCollapsed,
      isHovered: true
    })
    expect(hovered).toEqual({
      stage: 'hover-solid',
      opacity: 1,
      scale: HOVER_SOLID_SCALE
    })

    // 拖動視窗期間亦保持完全不透明且不額外縮放
    const dragging = resolveCollapsedVisualStage({
      ...baseCollapsed,
      isHovered: true,
      isDraggingWindow: true
    })
    expect(dragging).toEqual({
      stage: 'hover-solid',
      opacity: 1,
      scale: 1
    })
  })

  it('第三段展開態與其他非收合型態一律維持完全清晰（expanded, opacity = 1）', () => {
    expect(resolveCollapsedVisualStage({ ...baseCollapsed, mode: 'expanded' })).toEqual({
      stage: 'expanded',
      opacity: 1,
      scale: 1
    })
    expect(resolveCollapsedVisualStage({ ...baseCollapsed, mode: 'drag-target' })).toEqual({
      stage: 'expanded',
      opacity: 1,
      scale: 1
    })
    expect(resolveCollapsedVisualStage({ ...baseCollapsed, mode: 'command-bar' })).toEqual({
      stage: 'expanded',
      opacity: 1,
      scale: 1
    })
  })
})
