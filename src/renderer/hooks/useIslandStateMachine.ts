import { useCallback, useEffect, useReducer, useRef } from 'react'
import {
  DEFAULT_HOVER_ENTER_DELAY_MS,
  DEFAULT_HOVER_EXPAND_DELAY_MS,
  DEFAULT_HOVER_LEAVE_DEBOUNCE_MS,
  DEFAULT_WHEEL_LOCK_DURATION_MS,
  HoverAntiFlickerScheduler,
  INITIAL_ISLAND_STATE,
  islandReducer,
  type IslandMachineAction,
  type IslandMachineState
} from '@shared/islandStateMachine'
import type { ExpandTriggerMode, IslandTab } from '@shared/types'

export {
  DEFAULT_HOVER_ENTER_DELAY_MS,
  DEFAULT_HOVER_EXPAND_DELAY_MS,
  DEFAULT_HOVER_LEAVE_DEBOUNCE_MS,
  DEFAULT_WHEEL_LOCK_DURATION_MS,
  HoverAntiFlickerScheduler,
  INITIAL_ISLAND_STATE,
  islandReducer
}
export type { IslandMachineAction, IslandMachineState }

export interface UseIslandStateMachineOptions {
  autoCollapseDelayMs: number
  expandTriggerMode?: ExpandTriggerMode
  hoverExpandDelayMs?: number
}

export function useIslandStateMachine({
  autoCollapseDelayMs,
  expandTriggerMode = 'click',
  hoverExpandDelayMs = DEFAULT_HOVER_EXPAND_DELAY_MS
}: UseIslandStateMachineOptions) {
  const [state, dispatch] = useReducer(islandReducer, INITIAL_ISLAND_STATE)
  const pulseTimerRef = useRef<number | null>(null)
  const modeRef = useRef(state.mode)
  modeRef.current = state.mode

  const schedulerRef = useRef<HoverAntiFlickerScheduler | null>(null)
  if (!schedulerRef.current) {
    schedulerRef.current = new HoverAntiFlickerScheduler({
      expandTriggerMode,
      enterDelayMs: hoverExpandDelayMs,
      leaveDelayMs: autoCollapseDelayMs,
      onEnter: () => dispatch({ type: 'HOVER_ENTER' }),
      onLeave: () => dispatch({ type: 'HOVER_LEAVE' }),
      scheduleFn: (cb, ms) => window.setTimeout(cb, ms),
      cancelFn: (h) => window.clearTimeout(h as number),
      nowFn: () => performance.now()
    })
  }

  useEffect(() => {
    schedulerRef.current?.setExpandTriggerMode(expandTriggerMode)
    schedulerRef.current?.setDelays(hoverExpandDelayMs, autoCollapseDelayMs)
  }, [expandTriggerMode, hoverExpandDelayMs, autoCollapseDelayMs])

  useEffect(() => {
    const scheduler = schedulerRef.current
    return () => {
      scheduler?.clearAll()
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current)
      }
    }
  }, [])

  const handlePointerEnter = useCallback(() => {
    schedulerRef.current?.pointerEnter(modeRef.current === 'collapsed')
  }, [])

  const handlePointerLeave = useCallback(() => {
    schedulerRef.current?.pointerLeave()
  }, [])

  const blockHoverExpandFor = useCallback((durationMs: number) => {
    schedulerRef.current?.blockEnterFor(durationMs)
  }, [])

  const notifyWheelActivity = useCallback((durationMs: number = DEFAULT_WHEEL_LOCK_DURATION_MS) => {
    schedulerRef.current?.notifyWheelActivity(durationMs)
  }, [])

  const triggerPulse = useCallback((durationMs = 3600) => {
    dispatch({ type: 'TRIGGER_PULSE' })
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current)
    }
    pulseTimerRef.current = window.setTimeout(() => {
      pulseTimerRef.current = null
      dispatch({ type: 'CLEAR_PULSE' })
    }, durationMs)
  }, [])

  const selectTab = useCallback((tab: IslandTab) => {
    schedulerRef.current?.clearAll()
    dispatch({ type: 'SELECT_TAB', tab })
  }, [])

  const expandNow = useCallback((tab?: IslandTab, pinned?: boolean) => {
    schedulerRef.current?.clearAll()
    dispatch({ type: 'COMMAND_EXPAND', tab, pinned })
  }, [])

  const collapseNow = useCallback(() => {
    schedulerRef.current?.clearAll()
    schedulerRef.current?.blockEnterFor(500)
    dispatch({ type: 'COMMAND_COLLAPSE' })
  }, [])

  const toggleNow = useCallback(() => {
    schedulerRef.current?.clearAll()
    schedulerRef.current?.blockEnterFor(500)
    dispatch({ type: 'COMMAND_TOGGLE' })
  }, [])

  const openCommandBar = useCallback(() => {
    schedulerRef.current?.clearAll()
    schedulerRef.current?.blockEnterFor(500)
    dispatch({ type: 'OPEN_COMMAND_BAR' })
  }, [])

  const closeCommandBar = useCallback(() => {
    schedulerRef.current?.clearAll()
    schedulerRef.current?.blockEnterFor(500)
    dispatch({ type: 'CLOSE_COMMAND_BAR' })
  }, [])

  const togglePin = useCallback(() => {
    dispatch({ type: 'TOGGLE_PIN' })
  }, [])

  const setFocusLock = useCallback((locked: boolean) => {
    dispatch({ type: 'SET_FOCUS_LOCK', locked })
  }, [])

  const notifyDragEnter = useCallback(() => {
    schedulerRef.current?.clearAll()
    dispatch({ type: 'DRAG_ENTER' })
  }, [])

  const notifyDragLeave = useCallback(() => {
    dispatch({ type: 'DRAG_LEAVE' })
  }, [])

  const notifyDropCompleted = useCallback(() => {
    schedulerRef.current?.clearAll()
    dispatch({ type: 'DROP_COMPLETED' })
  }, [])

  return {
    state,
    handlePointerEnter,
    handlePointerLeave,
    blockHoverExpandFor,
    notifyWheelActivity,
    selectTab,
    expandNow,
    collapseNow,
    toggleNow,
    openCommandBar,
    closeCommandBar,
    togglePin,
    setFocusLock,
    notifyDragEnter,
    notifyDragLeave,
    notifyDropCompleted,
    triggerPulse
  }
}
