import { useCallback, useEffect, useRef, useState } from 'react'
import { DRAG_START_THRESHOLD_PX, hasExceededDragThreshold } from '@shared/windowDrag'

const INTERACTIVE_TAGS = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A', 'LABEL'])

function isInteractiveTarget(target: EventTarget | null, boundary: HTMLElement | null): boolean {
  let node = target instanceof HTMLElement ? target : null
  while (node && node !== boundary) {
    if (
      INTERACTIVE_TAGS.has(node.tagName) ||
      node.getAttribute('role') === 'slider' ||
      node.getAttribute('role') === 'switch' ||
      node.dataset.noDrag === 'true'
    ) {
      return true
    }
    node = node.parentElement
  }
  return false
}

export interface UseWindowDragResult {
  isDraggingWindow: boolean
  beginPotentialDrag: (event: React.PointerEvent<HTMLElement>) => void
  consumeSuppressedClick: () => boolean
}

/**
 * 靈動島本體自由拖動鉤子：
 * - 僅響應滑鼠左鍵（button === 0）且略過按鈕／輸入框／滑桿等互動元素。
 * - 位移嚴格超過 6px 才進入拖動狀態；拖動放開後立即抑制隨後的 click／dblclick，嚴防誤觸展開。
 * - 透過 requestAnimationFrame 合併高頻移動事件，經由主程序 win.setPosition(x, y) 絲滑跟隨。
 */
export function useWindowDrag(): UseWindowDragResult {
  const [isDraggingWindow, setIsDraggingWindow] = useState(false)
  const suppressClickRef = useRef(false)
  const suppressClearTimerRef = useRef<number | null>(null)
  const cleanupRef = useRef<(() => void) | null>(null)

  const scheduleSuppressClear = useCallback(() => {
    if (suppressClearTimerRef.current !== null) {
      window.clearTimeout(suppressClearTimerRef.current)
    }
    suppressClearTimerRef.current = window.setTimeout(() => {
      suppressClearTimerRef.current = null
      suppressClickRef.current = false
    }, 360)
  }, [])

  const consumeSuppressedClick = useCallback((): boolean => {
    if (!suppressClickRef.current) return false
    suppressClickRef.current = false
    if (suppressClearTimerRef.current !== null) {
      window.clearTimeout(suppressClearTimerRef.current)
      suppressClearTimerRef.current = null
    }
    return true
  }, [])

  useEffect(() => {
    return () => {
      cleanupRef.current?.()
      cleanupRef.current = null
      if (suppressClearTimerRef.current !== null) {
        window.clearTimeout(suppressClearTimerRef.current)
        suppressClearTimerRef.current = null
      }
    }
  }, [])

  const beginPotentialDrag = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      if (isInteractiveTarget(event.target, event.currentTarget)) return

      cleanupRef.current?.()
      cleanupRef.current = null

      const startScreenX = event.screenX
      const startScreenY = event.screenY
      const pointerId = event.pointerId
      const captureTarget = event.currentTarget

      let dragActive = false
      let lastDeltaX = 0
      let lastDeltaY = 0
      let rafId: number | null = null
      let finalized = false

      const flushMove = (): void => {
        rafId = null
        if (!dragActive || finalized) return
        void window.pureIsland?.window.dragMove(lastDeltaX, lastDeltaY)
      }

      const handlePointerMove = (moveEvent: PointerEvent): void => {
        if (finalized) return
        const dx = moveEvent.screenX - startScreenX
        const dy = moveEvent.screenY - startScreenY
        lastDeltaX = dx
        lastDeltaY = dy

        if (!dragActive) {
          if (!hasExceededDragThreshold(dx, dy, DRAG_START_THRESHOLD_PX)) {
            return
          }
          dragActive = true
          setIsDraggingWindow(true)
          try {
            captureTarget.setPointerCapture(pointerId)
          } catch {
            // 忽略合成測試事件不支援 pointer capture 的情況
          }
          void window.pureIsland?.window.dragStart(startScreenX, startScreenY)
          void window.pureIsland?.window.dragMove(dx, dy)
          return
        }

        if (rafId === null) {
          rafId = window.requestAnimationFrame(flushMove)
        }
      }

      const finishDrag = (endEvent?: PointerEvent): void => {
        if (finalized) return
        finalized = true

        if (rafId !== null) {
          window.cancelAnimationFrame(rafId)
          rafId = null
        }

        window.removeEventListener('pointermove', handlePointerMove)
        window.removeEventListener('pointerup', handlePointerUp)
        window.removeEventListener('pointercancel', handlePointerCancel)
        window.removeEventListener('blur', handleWindowBlur)
        cleanupRef.current = null

        try {
          if (captureTarget.hasPointerCapture?.(pointerId)) {
            captureTarget.releasePointerCapture(pointerId)
          }
        } catch {
          // 忽略釋放失敗
        }

        if (dragActive) {
          const finalDx = endEvent ? endEvent.screenX - startScreenX : lastDeltaX
          const finalDy = endEvent ? endEvent.screenY - startScreenY : lastDeltaY
          suppressClickRef.current = true
          scheduleSuppressClear()
          setIsDraggingWindow(false)
          void window.pureIsland?.window.dragEnd(finalDx, finalDy)
        }
      }

      const handlePointerUp = (upEvent: PointerEvent): void => {
        finishDrag(upEvent)
      }

      const handlePointerCancel = (): void => {
        finishDrag()
      }

      const handleWindowBlur = (): void => {
        finishDrag()
      }

      cleanupRef.current = () => {
        finishDrag()
      }

      window.addEventListener('pointermove', handlePointerMove, { passive: true })
      window.addEventListener('pointerup', handlePointerUp)
      window.addEventListener('pointercancel', handlePointerCancel)
      window.addEventListener('blur', handleWindowBlur)
    },
    [scheduleSuppressClear]
  )

  return {
    isDraggingWindow,
    beginPotentialDrag,
    consumeSuppressedClick
  }
}
