import { useEffect, useRef, type RefObject } from 'react'
import type { HitRect, IslandMode, IslandTab } from '@shared/types'

const ANIMATION_TRACK_DURATION_MS = 520

interface UseHitRegionOptions {
  targetRef: RefObject<HTMLElement | null>
  mode: IslandMode
  activeTab: IslandTab
  layoutKey?: string
}

/**
 * 像素級點擊穿透邊界追蹤（零渲染層全域滑鼠監聽）：
 * - 僅追蹤膠囊實際渲染出的 DOM 外框（getBoundingClientRect），即時同步給主程序。
 * - 點擊穿透與懸停狀態切換皆由主程序單一低負載定時器（50ms）配合 screen.getCursorScreenPoint()
 *   判定並去重呼叫 win.setIgnoreMouseEvents(boolean)，徹底移除 { forward: true } 常駐轉發勾子。
 */
export function useHitRegion({
  targetRef,
  mode,
  activeTab,
  layoutKey = ''
}: UseHitRegionOptions): void {
  const lastRectRef = useRef<HitRect | null>(null)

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
}
