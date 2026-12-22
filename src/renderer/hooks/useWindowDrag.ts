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
 * - 渲染層僅負責判定左鍵位移是否超過 6px 拖動門檻與放開事件，絕不以 e.screenX / e.screenY 推算視窗座標。
 * - 進入拖動後交由主程序單一 DIP 基準錨點（screen.getCursorScreenPoint() + win.getBounds()）
 *   與 16ms 拖動迴圈即時跟隨並執行遲滯磁吸；放開後抑制隨後的 click／dblclick，嚴防誤觸展開。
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

      const startClientX = event.clientX
      const startClientY = event.clientY
      const pointerId = event.pointerId
      const captureTarget = event.currentTarget

      // 左鍵按下當下先預存主程序 DIP 基準錨點（不啟動拖動、不阻礙點擊展開），跨越 6px 後零落後貼齊游標
      void window.pureIsland?.window.dragPrepare()

      let dragActive = false
      let rafId: number | null = null
      let finalized = false

      const flushMove = (): void => {
        rafId = null
        if (!dragActive || finalized) return
        void window.pureIsland?.window.dragMove()
      }

      const handlePointerMove = (moveEvent: PointerEvent): void => {
        if (finalized) return
        if (!dragActive) {
          // 視窗尚未開始移動前，clientX / clientY 差值純粹代表游標位移，不受跨螢幕 DPI 差異干擾
          const dx = moveEvent.clientX - startClientX
          const dy = moveEvent.clientY - startClientY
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
          void window.pureIsland?.window.dragStart()
          return
        }

        if (rafId === null) {
          rafId = window.requestAnimationFrame(flushMove)
        }
      }

      const finishDrag = (): void => {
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
          suppressClickRef.current = true
          scheduleSuppressClear()
          setIsDraggingWindow(false)
          void window.pureIsland?.window.dragEnd()
        }
      }

      const handlePointerUp = (): void => {
        finishDrag()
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
