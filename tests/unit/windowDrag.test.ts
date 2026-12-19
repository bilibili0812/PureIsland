import { describe, expect, it } from 'vitest'
import {
  DRAG_START_THRESHOLD_PX,
  TOP_CENTER_SNAP_RADIUS_PX,
  clampWindowPositionToDisplays,
  computeDefaultTopCenterOrigin,
  hasExceededDragThreshold,
  resolveWindowOriginFromSettings,
  type DisplayWorkArea
} from '@shared/windowDrag'
import type { HitRect } from '@shared/types'

const PRIMARY_DISPLAY: DisplayWorkArea = {
  id: 1,
  isPrimary: true,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 }
}

const RIGHT_DISPLAY: DisplayWorkArea = {
  id: 2,
  isPrimary: false,
  bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
  workArea: { x: 1920, y: 0, width: 1920, height: 1040 }
}

const LEFT_DISPLAY: DisplayWorkArea = {
  id: 3,
  isPrimary: false,
  bounds: { x: -1920, y: 0, width: 1920, height: 1080 },
  workArea: { x: -1920, y: 0, width: 1920, height: 1040 }
}

const COLLAPSED_HIT_RECT: HitRect = {
  x: 180,
  y: 10,
  width: 200,
  height: 36
}

describe('靈動島自由拖動門檻、螢幕邊界夾緊與磁吸歸位（windowDrag）', () => {
  it('點擊 vs 拖動 6px 門檻：<= 6px 視為點擊，嚴格 > 6px 才進入拖動', () => {
    expect(DRAG_START_THRESHOLD_PX).toBe(6)
    expect(hasExceededDragThreshold(0, 0)).toBe(false)
    expect(hasExceededDragThreshold(6, 0)).toBe(false)
    expect(hasExceededDragThreshold(0, -6)).toBe(false)
    expect(hasExceededDragThreshold(4, 4)).toBe(false) // hypot ≈ 5.66 <= 6
    expect(hasExceededDragThreshold(6.1, 0)).toBe(true)
    expect(hasExceededDragThreshold(5, 4)).toBe(true) // hypot ≈ 6.40 > 6
    expect(hasExceededDragThreshold(-5, -5)).toBe(true)
  })

  it('單螢幕拖動不可將膠囊拖出可視工作區（四邊界夾緊保護）', () => {
    // 往左上拖出界外 -> 膠囊左緣與上緣必須剛好貼齊 workArea (0, 0)
    const topLeft = clampWindowPositionToDisplays({
      desiredX: -999,
      desiredY: -500,
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    expect(topLeft.x + COLLAPSED_HIT_RECT.x).toBe(0)
    expect(topLeft.y + COLLAPSED_HIT_RECT.y).toBe(0)
    expect(topLeft.displayId).toBe(1)

    // 往右下拖出界外 -> 膠囊右緣與下緣不可超過 workArea (1920, 1040)
    const bottomRight = clampWindowPositionToDisplays({
      desiredX: 3000,
      desiredY: 2000,
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    expect(bottomRight.x + COLLAPSED_HIT_RECT.x + COLLAPSED_HIT_RECT.width).toBe(1920)
    expect(bottomRight.y + COLLAPSED_HIT_RECT.y + COLLAPSED_HIT_RECT.height).toBe(1040)
  })

  it('支援跨多螢幕自由拖移（右側延伸螢幕與左側負座標螢幕）並夾緊至所屬螢幕', () => {
    const movedToRight = clampWindowPositionToDisplays({
      desiredX: 2100,
      desiredY: 160,
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY, RIGHT_DISPLAY],
      topOffsetPx: 10
    })
    expect(movedToRight.displayId).toBe(2)
    expect(movedToRight.x).toBe(2100)
    expect(movedToRight.relativeX).toBe(2100 - 1920)
    expect(movedToRight.relativeY).toBe(160)

    const movedToLeft = clampWindowPositionToDisplays({
      desiredX: -1500,
      desiredY: 240,
      hitRect: COLLAPSED_HIT_RECT,
      displays: [LEFT_DISPLAY, PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    expect(movedToLeft.displayId).toBe(3)
    expect(movedToLeft.relativeX).toBe(420)
    expect(movedToLeft.relativeY).toBe(240)
  })

  it('接近螢幕頂端正中央 < 24px 時自動磁吸對齊，>= 24px 則保留自訂座標', () => {
    expect(TOP_CENTER_SNAP_RADIUS_PX).toBe(24)
    const anchor = computeDefaultTopCenterOrigin(PRIMARY_DISPLAY, 10, 0, 560)
    expect(anchor).toEqual({ x: 680, y: 10 })

    // 距離 15px（< 24px）-> 自動磁吸回頂端正中央
    const snapped = clampWindowPositionToDisplays({
      desiredX: anchor.x + 12,
      desiredY: anchor.y + 9, // hypot(12, 9) = 15 < 24
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    expect(snapped.snappedToTopCenter).toBe(true)
    expect(snapped.x).toBe(anchor.x)
    expect(snapped.y).toBe(anchor.y)

    // 距離 30px（>= 24px）-> 保留自由拖動位置
    const freePos = clampWindowPositionToDisplays({
      desiredX: anchor.x + 30,
      desiredY: anchor.y,
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    expect(freePos.snappedToTopCenter).toBe(false)
    expect(freePos.x).toBe(anchor.x + 30)
    expect(freePos.y).toBe(anchor.y)
  })

  it('從持久化設定還原座標：存在 customPosition 時還原原位，無則置頂置中，螢幕離線時安全退回主螢幕', () => {
    const restored = resolveWindowOriginFromSettings(
      [PRIMARY_DISPLAY, RIGHT_DISPLAY],
      {
        displayId: 2,
        topOffsetPx: 10,
        horizontalOffsetPx: 0,
        customPosition: { displayId: 2, relativeX: 250, relativeY: 320 }
      },
      COLLAPSED_HIT_RECT
    )
    expect(restored.isCustom).toBe(true)
    expect(restored.display?.id).toBe(2)
    expect(restored.x).toBe(1920 + 250)
    expect(restored.y).toBe(320)

    // 若原延伸螢幕已拔除 -> 安全降級夾緊回主螢幕工作區
    const disconnected = resolveWindowOriginFromSettings(
      [PRIMARY_DISPLAY],
      {
        displayId: 2,
        topOffsetPx: 10,
        horizontalOffsetPx: 0,
        customPosition: { displayId: 2, relativeX: 250, relativeY: 320 }
      },
      COLLAPSED_HIT_RECT
    )
    expect(disconnected.display?.id).toBe(1)
    expect(disconnected.x).toBe(250)
    expect(disconnected.y).toBe(320)

    // 無自訂位置 -> 頂端置中
    const topCenter = resolveWindowOriginFromSettings(
      [PRIMARY_DISPLAY],
      {
        displayId: null,
        topOffsetPx: 10,
        horizontalOffsetPx: 0,
        customPosition: null
      },
      COLLAPSED_HIT_RECT
    )
    expect(topCenter.isCustom).toBe(false)
    expect(topCenter.x).toBe(680)
    expect(topCenter.y).toBe(10)
  })
})
