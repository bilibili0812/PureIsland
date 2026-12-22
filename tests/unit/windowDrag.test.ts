import { describe, expect, it } from 'vitest'
import {
  DRAG_START_THRESHOLD_PX,
  TOP_CENTER_SNAP_ENTER_X_PX,
  TOP_CENTER_SNAP_ENTER_Y_OFFSET_PX,
  TOP_CENTER_SNAP_EXIT_X_PX,
  TOP_CENTER_SNAP_EXIT_Y_OFFSET_PX,
  buildCommittedPositionSettingsPatch,
  clampWindowPositionToDisplays,
  computeDefaultTopCenterOrigin,
  computeRawDragOrigin,
  computeWindowDragStep,
  createWindowDragSession,
  evaluateTopCenterSnapRect,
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

  it('接近螢幕頂端正中央寬鬆矩形磁吸帶（|dx|<=80 且 y<=defaultY+56）時磁吸對齊', () => {
    expect(TOP_CENTER_SNAP_ENTER_X_PX).toBe(80)
    expect(TOP_CENTER_SNAP_ENTER_Y_OFFSET_PX).toBe(56)
    expect(TOP_CENTER_SNAP_EXIT_X_PX).toBe(100)
    expect(TOP_CENTER_SNAP_EXIT_Y_OFFSET_PX).toBe(74)
    const anchor = computeDefaultTopCenterOrigin(PRIMARY_DISPLAY, 10, 0, 560)
    expect(anchor).toEqual({ x: 680, y: 10 })

    // 舊邊界外、新邊界內（dx=65, dy=48）-> 仍可順利磁吸歸位
    const newlySnapped = clampWindowPositionToDisplays({
      desiredX: anchor.x - 65,
      desiredY: anchor.y + 48,
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    expect(newlySnapped.snappedToTopCenter).toBe(true)
    expect(newlySnapped.x).toBe(anchor.x)
    expect(newlySnapped.y).toBe(anchor.y)

    // 偏右 80px、偏下 56px -> 仍位於進入矩形磁吸帶邊界內，自動磁吸歸位
    const snapped = clampWindowPositionToDisplays({
      desiredX: anchor.x + 80,
      desiredY: anchor.y + 56,
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    expect(snapped.snappedToTopCenter).toBe(true)
    expect(snapped.x).toBe(anchor.x)
    expect(snapped.y).toBe(anchor.y)

    // 推抵螢幕最頂緣（y <= defaultY）且水平誤差 65px -> 一律磁吸歸位
    const topEdgeSnapped = clampWindowPositionToDisplays({
      desiredX: anchor.x - 65,
      desiredY: anchor.y - 10,
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    expect(topEdgeSnapped.snappedToTopCenter).toBe(true)
    expect(topEdgeSnapped.x).toBe(anchor.x)
    expect(topEdgeSnapped.y).toBe(anchor.y)

    // 水平偏右 81px（> 80px）-> 保留自由拖動位置
    const freePos = clampWindowPositionToDisplays({
      desiredX: anchor.x + 81,
      desiredY: anchor.y,
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    expect(freePos.snappedToTopCenter).toBe(false)
    expect(freePos.x).toBe(anchor.x + 81)
    expect(freePos.y).toBe(anchor.y)
  })

  it('單一 DIP 基準錨點計算：在磁吸帶內反覆來回移動絕無累積誤差或抽搐', () => {
    const anchorOrigin = computeDefaultTopCenterOrigin(PRIMARY_DISPLAY, 10, 0, 560)
    let session = createWindowDragSession({
      startCursor: { x: 1100, y: 120 },
      startWindowPos: { x: anchorOrigin.x + 120, y: anchorOrigin.y + 100 },
      startDisplay: PRIMARY_DISPLAY,
      topOffsetPx: 10
    })
    expect(session.snapArmed).toBe(true)
    expect(session.isSnappedToTopCenter).toBe(false)

    // 反覆在寬鬆矩形磁吸帶內（|dx|<=100, y<=defaultY+74）震盪移動
    const cursorSequence = [
      { x: 980, y: 20 }, // raw = (680, 10), dx = 0, dy = 0 -> 吸附
      { x: 1045, y: 68 }, // raw = (745, 58), dx = 65, dy = 48 -> 維持吸附
      { x: 1070, y: 80 }, // raw = (770, 70), dx = 90, dy = 60 -> 遲滯區內維持吸附
      { x: 915, y: 20 }, // raw = (615, 10), dx = -65, dy = 0 -> 維持吸附
      { x: 1080, y: 94 }, // raw = (780, 84), dx = 100, dy = 74 -> 邊界仍維持吸附
      { x: 1085, y: 94 } // raw = (785, 84), dx = 105 > 100 -> 解除吸附且精準跳至 raw
    ]

    const outputs = cursorSequence.map((currCursor) => {
      const step = computeWindowDragStep({
        session,
        currCursor,
        hitRect: COLLAPSED_HIT_RECT,
        displays: [PRIMARY_DISPLAY],
        topOffsetPx: 10
      })
      session = step.nextSession
      return step
    })

    for (let i = 0; i < 5; i++) {
      expect(outputs[i].snappedToTopCenter).toBe(true)
      expect(outputs[i].x).toBe(anchorOrigin.x)
      expect(outputs[i].y).toBe(anchorOrigin.y)
    }

    // 第 6 步逃逸（dx = 105 > 100）-> 回到原始未污染座標 (680+105, 10+74)，無任何累積漂移
    expect(outputs[5].snappedToTopCenter).toBe(false)
    expect(outputs[5].x).toBe(anchorOrigin.x + 105)
    expect(outputs[5].y).toBe(anchorOrigin.y + 74)
    expect(computeRawDragOrigin(session, { x: 1100, y: 120 })).toEqual({
      x: anchorOrigin.x + 120,
      y: anchorOrigin.y + 100
    })
  })

  it('矩形遲滯磁吸邊界：水平 80/100px 與垂直 +56/+74px 脫離後需重新回到進入帶才再吸住', () => {
    expect(
      evaluateTopCenterSnapRect({
        x: 680 + 65,
        y: 10 + 48,
        defaultX: 680,
        defaultY: 10,
        currentlySnapped: false
      })
    ).toBe(true)
    expect(
      evaluateTopCenterSnapRect({
        x: 680 + 80,
        y: 10 + 56,
        defaultX: 680,
        defaultY: 10,
        currentlySnapped: false
      })
    ).toBe(true)
    expect(
      evaluateTopCenterSnapRect({
        x: 680 + 81,
        y: 10 + 56,
        defaultX: 680,
        defaultY: 10,
        currentlySnapped: false
      })
    ).toBe(false)
    expect(
      evaluateTopCenterSnapRect({
        x: 680 + 90,
        y: 10 + 60,
        defaultX: 680,
        defaultY: 10,
        currentlySnapped: true
      })
    ).toBe(true)
    expect(
      evaluateTopCenterSnapRect({
        x: 680 + 100,
        y: 10 + 74,
        defaultX: 680,
        defaultY: 10,
        currentlySnapped: true
      })
    ).toBe(true)
    expect(
      evaluateTopCenterSnapRect({
        x: 680 + 105,
        y: 10,
        defaultX: 680,
        defaultY: 10,
        currentlySnapped: true
      })
    ).toBe(false)
    expect(
      evaluateTopCenterSnapRect({
        x: 680,
        y: 10 + 75,
        defaultX: 680,
        defaultY: 10,
        currentlySnapped: true
      })
    ).toBe(false)

    const anchorOrigin = computeDefaultTopCenterOrigin(PRIMARY_DISPLAY, 10, 0, 560)
    let session = createWindowDragSession({
      startCursor: { x: 1080, y: 20 },
      startWindowPos: { x: anchorOrigin.x + 140, y: anchorOrigin.y },
      startDisplay: PRIMARY_DISPLAY,
      topOffsetPx: 10
    })

    // 拖近至 dx=81：未進入吸附
    let step = computeWindowDragStep({
      session,
      currCursor: { x: 1021, y: 20 },
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    session = step.nextSession
    expect(step.snappedToTopCenter).toBe(false)
    expect(step.x).toBe(anchorOrigin.x + 81)

    // 拖近至 dx=65, dy=+48：進入新磁吸帶（舊門檻外）
    step = computeWindowDragStep({
      session,
      currCursor: { x: 1005, y: 68 },
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    session = step.nextSession
    expect(step.snappedToTopCenter).toBe(true)
    expect(step.x).toBe(anchorOrigin.x)

    // 垂直拉開至 dy=+75：解除吸附
    step = computeWindowDragStep({
      session,
      currCursor: { x: 940, y: 95 },
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    session = step.nextSession
    expect(step.snappedToTopCenter).toBe(false)
    expect(step.y).toBe(anchorOrigin.y + 75)

    // 推回至 dy=+65：仍維持未吸附（不會在 56~74px 之間抖動）
    step = computeWindowDragStep({
      session,
      currCursor: { x: 940, y: 85 },
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    session = step.nextSession
    expect(step.snappedToTopCenter).toBe(false)
    expect(step.y).toBe(anchorOrigin.y + 65)

    // 再推進至 dy=+48（<= 56px）：重新吸附
    step = computeWindowDragStep({
      session,
      currCursor: { x: 940, y: 68 },
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    expect(step.snappedToTopCenter).toBe(true)
    expect(step.x).toBe(anchorOrigin.x)
    expect(step.y).toBe(anchorOrigin.y)
  })

  it('從預設頂端正中央起手往外拖時可順暢移離，不會被磁吸帶死鎖', () => {
    const anchorOrigin = computeDefaultTopCenterOrigin(PRIMARY_DISPLAY, 10, 0, 560)
    let session = createWindowDragSession({
      startCursor: { x: 960, y: 28 },
      startWindowPos: anchorOrigin,
      startDisplay: PRIMARY_DISPLAY,
      topOffsetPx: 10
    })
    expect(session.isSnappedToTopCenter).toBe(false)
    expect(session.snapArmed).toBe(false)

    // 向右拖 18px、65px、80px：皆立即跟隨游標，絕不卡在中央
    for (const dx of [18, 65, 80]) {
      const step = computeWindowDragStep({
        session,
        currCursor: { x: 960 + dx, y: 28 },
        hitRect: COLLAPSED_HIT_RECT,
        displays: [PRIMARY_DISPLAY],
        topOffsetPx: 10
      })
      session = step.nextSession
      expect(step.snappedToTopCenter).toBe(false)
      expect(step.x).toBe(anchorOrigin.x + dx)
      expect(step.nextSession.snapArmed).toBe(false)
    }

    // 拉離進入帶（dx = 90 > 80）後自動武裝磁吸
    const exitStep = computeWindowDragStep({
      session,
      currCursor: { x: 960 + 90, y: 28 },
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    session = exitStep.nextSession
    expect(exitStep.snappedToTopCenter).toBe(false)
    expect(exitStep.x).toBe(anchorOrigin.x + 90)
    expect(session.snapArmed).toBe(true)

    // 此後再移回偏左 65px、偏下 48px（新進入帶內）即可正常磁吸歸位
    const returnStep = computeWindowDragStep({
      session,
      currCursor: { x: 960 - 65, y: 28 + 48 },
      hitRect: COLLAPSED_HIT_RECT,
      displays: [PRIMARY_DISPLAY],
      topOffsetPx: 10
    })
    expect(returnStep.snappedToTopCenter).toBe(true)
    expect(returnStep.x).toBe(anchorOrigin.x)
    expect(returnStep.y).toBe(anchorOrigin.y)
  })

  it('吸附狀態放開後正確清除 customPosition 歸位，未吸附則儲存最後座標', () => {
    // 主螢幕吸附歸位
    expect(
      buildCommittedPositionSettingsPatch(
        { displayId: 1, relativeX: 680, relativeY: 10, snappedToTopCenter: true },
        true
      )
    ).toEqual({
      customPosition: null,
      displayId: null,
      horizontalOffsetPx: 0
    })

    // 延伸螢幕吸附歸位（清除 customPosition，但保留延伸螢幕 ID）
    expect(
      buildCommittedPositionSettingsPatch(
        { displayId: 2, relativeX: 680, relativeY: 10, snappedToTopCenter: true },
        false
      )
    ).toEqual({
      customPosition: null,
      displayId: 2,
      horizontalOffsetPx: 0
    })

    // 未吸附自由擺放：持久化 relativeX / relativeY
    expect(
      buildCommittedPositionSettingsPatch(
        { displayId: 2, relativeX: 250, relativeY: 180, snappedToTopCenter: false },
        false
      )
    ).toEqual({
      customPosition: { displayId: 2, relativeX: 250, relativeY: 180 },
      displayId: 2,
      horizontalOffsetPx: 0
    })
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
