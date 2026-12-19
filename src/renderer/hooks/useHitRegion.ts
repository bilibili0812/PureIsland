import { useEffect, useRef, type RefObject } from 'react'
import type { HitRect, IslandMode, IslandTab } from '@shared/types'

const COLLAPSED_BUFFER_PX = 2
const EXPANDED_BUFFER_PX = 0
const ANIMATION_TRACK_DURATION_MS = 520

interface UseHitRegionOptions {
  targetRef: RefObject<HTMLElement | null>
  mode: IslandMode
  activeTab: IslandTab
  isDragOver: boolean
  isDraggingWindow?: boolean
  layoutKey?: string
}

/**
 * 像素級點擊穿透邊界追蹤：
 * - 追蹤膠囊實際渲染出的 DOM 外框（getBoundingClientRect），即時同步給主程序。
 * - 即使在展開動畫過渡期間或輸入聚焦鎖定狀態下，膠囊外的透明留白區仍 100% 啟用穿透，
 *   確保絕不誤攔截底層視窗（如最大化瀏覽器分頁列）的點擊。
 */
export function useHitRegion({
  targetRef,
  mode,
  activeTab,
  isDragOver,
  isDraggingWindow = false,
  layoutKey = ''
}: UseHitRegionOptions): void {
  const lastIgnoreRef = useRef<boolean | null>(null)
  const lastRectRef = useRef<HitRect | null>(null)
  const isDragOverRef = useRef(isDragOver)
  const isDraggingWindowRef = useRef(isDraggingWindow)
  const modeRef = useRef(mode)
  isDragOverRef.current = isDragOver
  isDraggingWindowRef.current = isDraggingWindow
  modeRef.current = mode

  useEffect(() => {
    const syncRect = (): HitRect | null => {
      const el = targetRef.current
      if (!el) return null
      const rect = el.getBoundingClientRect()
      const next: HitRect = {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      }
      const prev = lastRectRef.current
      if (
        !prev ||
        prev.x !== next.x ||
        prev.y !== next.y ||
        prev.width !== next.width ||
        prev.height !== next.height
      ) {
        lastRectRef.current = next
        window.pureIsland?.window.updateHitRect(next)
      }
      return next
    }

    syncRect()

    let rafId: number | null = null
    const startedAt = performance.now()
    const trackSpring = (now: number): void => {
      syncRect()
      if (now - startedAt < ANIMATION_TRACK_DURATION_MS) {
        rafId = window.requestAnimationFrame(trackSpring)
      } else {
        rafId = null
      }
    }
    rafId = window.requestAnimationFrame(trackSpring)

    const el = targetRef.current
    const observer =
      el && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            syncRect()
          })
        : null
    if (el && observer) {
      observer.observe(el)
    }

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
      }
      observer?.disconnect()
    }
  }, [targetRef, mode, activeTab, layoutKey])

  useEffect(() => {
    const applyIgnore = (ignore: boolean): void => {
      if (lastIgnoreRef.current === ignore) return
      lastIgnoreRef.current = ignore
      void window.pureIsland?.window.setIgnoreMouseEvents(ignore)
    }

    const isPointInside = (clientX: number, clientY: number): boolean => {
      const el = targetRef.current
      if (!el) return false
      const rect = el.getBoundingClientRect()
      const pad = modeRef.current === 'collapsed' ? COLLAPSED_BUFFER_PX : EXPANDED_BUFFER_PX
      return (
        clientX >= rect.left - pad &&
        clientX <= rect.right + pad &&
        clientY >= rect.top - pad &&
        clientY <= rect.bottom + pad
      )
    }

    const handleMouseMove = (event: MouseEvent): void => {
      if (isDragOverRef.current || isDraggingWindowRef.current) {
        applyIgnore(false)
        return
      }
      const inside = isPointInside(event.clientX, event.clientY)
      applyIgnore(!inside)
    }

    const handleWindowLeave = (): void => {
      if (!isDragOverRef.current && !isDraggingWindowRef.current) {
        applyIgnore(true)
      }
    }

    window.addEventListener('mousemove', handleMouseMove, { passive: true })
    document.addEventListener('mouseleave', handleWindowLeave)

    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseleave', handleWindowLeave)
    }
  }, [targetRef])
}
