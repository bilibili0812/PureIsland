import type { AppSettings, CustomWindowPosition, HitRect } from './types'

export const DRAG_START_THRESHOLD_PX = 6
export const TOP_CENTER_SNAP_ENTER_X_PX = 80
export const TOP_CENTER_SNAP_ENTER_Y_OFFSET_PX = 56
export const TOP_CENTER_SNAP_EXIT_X_PX = 100
export const TOP_CENTER_SNAP_EXIT_Y_OFFSET_PX = 74
export const TOP_CENTER_SNAP_ENTER_RADIUS_PX = TOP_CENTER_SNAP_ENTER_X_PX
export const TOP_CENTER_SNAP_EXIT_RADIUS_PX = TOP_CENTER_SNAP_EXIT_X_PX
export const TOP_CENTER_SNAP_RADIUS_PX = TOP_CENTER_SNAP_ENTER_X_PX
export const TOP_CENTER_ORIGIN_TOLERANCE_PX = 2
export const DEFAULT_WINDOW_WIDTH_PX = 560
export const DEFAULT_WINDOW_HEIGHT_PX = 460

export interface Point2D {
  x: number
  y: number
}

export interface DisplayWorkArea {
  id: number
  isPrimary: boolean
  bounds: { x: number; y: number; width: number; height: number }
  workArea: { x: number; y: number; width: number; height: number }
}

export interface ClampedWindowDragResult {
  x: number
  y: number
  displayId: number
  relativeX: number
  relativeY: number
  snappedToTopCenter: boolean
}

export interface WindowDragSessionState {
  startCursor: Point2D
  startWindowPos: Point2D
  startDisplayId: number | null
  isSnappedToTopCenter: boolean
  snapArmed: boolean
}

export interface WindowDragStepInput {
  session: WindowDragSessionState
  currCursor: Point2D
  hitRect: HitRect
  displays: readonly DisplayWorkArea[]
  topOffsetPx: number
  windowWidth?: number
  preferredDisplayId?: number | null
  enterSnapXPx?: number
  enterSnapYOffsetPx?: number
  exitSnapXPx?: number
  exitSnapYOffsetPx?: number
}

export interface WindowDragStepResult extends ClampedWindowDragResult {
  rawX: number
  rawY: number
  distanceToTopCenterPx: number
  nextSession: WindowDragSessionState
}

/**
 * 判斷左鍵按下後的游標位移是否已超過拖動門檻（嚴格 > 6px 才進入拖動，避免誤殺點擊展開）
 */
export function hasExceededDragThreshold(
  deltaX: number,
  deltaY: number,
  thresholdPx: number = DRAG_START_THRESHOLD_PX
): boolean {
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return false
  return Math.hypot(deltaX, deltaY) > thresholdPx
}

/**
 * 以拖動起始時的單一 DIP 基準錨點（startCursor + startWindowPos）計算未經磁吸污染的原始視窗目標座標
 */
export function computeRawDragOrigin(
  anchor: Pick<WindowDragSessionState, 'startCursor' | 'startWindowPos'>,
  currCursor: Point2D
): Point2D {
  return {
    x: Math.round(anchor.startWindowPos.x + (currCursor.x - anchor.startCursor.x)),
    y: Math.round(anchor.startWindowPos.y + (currCursor.y - anchor.startCursor.y))
  }
}

/**
 * 寬鬆矩形頂端置中磁吸帶（含遲滯區間，杜絕邊界抽搐抖動）：
 * - 未吸附時：|x - defaultX| <= 80 且 y <= defaultY + 56（推抵螢幕最頂緣 y <= defaultY 一律視為帶內）
 * - 已吸附時：|x - defaultX| > 100 或 y > defaultY + 74 才解除吸附
 */
export function evaluateTopCenterSnapRect(input: {
  x: number
  y: number
  defaultX: number
  defaultY: number
  currentlySnapped: boolean
  enterXPx?: number
  enterYOffsetPx?: number
  exitXPx?: number
  exitYOffsetPx?: number
}): boolean {
  const enterX = input.enterXPx ?? TOP_CENTER_SNAP_ENTER_X_PX
  const enterYOffset = input.enterYOffsetPx ?? TOP_CENTER_SNAP_ENTER_Y_OFFSET_PX
  const exitX = Math.max(enterX, input.exitXPx ?? TOP_CENTER_SNAP_EXIT_X_PX)
  const exitYOffset = Math.max(enterYOffset, input.exitYOffsetPx ?? TOP_CENTER_SNAP_EXIT_Y_OFFSET_PX)

  if (
    !Number.isFinite(input.x) ||
    !Number.isFinite(input.y) ||
    !Number.isFinite(input.defaultX) ||
    !Number.isFinite(input.defaultY)
  ) {
    return false
  }

  const dx = Math.abs(input.x - input.defaultX)
  if (input.currentlySnapped) {
    return dx <= exitX && input.y <= input.defaultY + exitYOffset
  }
  return dx <= enterX && input.y <= input.defaultY + enterYOffset
}

/**
 * 判斷是否已離開頂端置中磁吸帶的進入範圍（供從頂端中央起手往外拖時重新武裝磁吸）
 */
export function isOutsideTopCenterEnterZone(input: {
  x: number
  y: number
  defaultX: number
  defaultY: number
  enterXPx?: number
  enterYOffsetPx?: number
}): boolean {
  const enterX = input.enterXPx ?? TOP_CENTER_SNAP_ENTER_X_PX
  const enterYOffset = input.enterYOffsetPx ?? TOP_CENTER_SNAP_ENTER_Y_OFFSET_PX
  return Math.abs(input.x - input.defaultX) > enterX || input.y > input.defaultY + enterYOffset
}

/**
 * 舊版圓形遲滯輔助函式（保留相容匯出）
 */
export function evaluateTopCenterSnap(input: {
  distancePx: number
  currentlySnapped: boolean
  enterRadiusPx?: number
  exitRadiusPx?: number
}): boolean {
  const enterRadius = input.enterRadiusPx ?? TOP_CENTER_SNAP_ENTER_RADIUS_PX
  const exitRadius = Math.max(enterRadius, input.exitRadiusPx ?? TOP_CENTER_SNAP_EXIT_RADIUS_PX)
  if (!Number.isFinite(input.distancePx) || enterRadius <= 0) {
    return false
  }
  return input.currentlySnapped
    ? input.distancePx <= exitRadius
    : input.distancePx <= enterRadius
}

/**
 * 建立拖動起始狀態（主程序 DIP 基準錨點）：
 * 若起手時視窗原本就在該螢幕頂端正中央，初始先設 isSnappedToTopCenter = false 且 snapArmed = false，
 * 避免使用者想把靈動島從中央移走時被磁吸帶死黏住；一旦離開進入磁吸帶即自動重新武裝磁吸。
 */
export function createWindowDragSession(input: {
  startCursor: Point2D
  startWindowPos: Point2D
  startDisplay: DisplayWorkArea | null
  topOffsetPx: number
  windowWidth?: number
}): WindowDragSessionState {
  const windowWidth = input.windowWidth ?? DEFAULT_WINDOW_WIDTH_PX
  let startedAtTopCenter = false
  if (input.startDisplay) {
    const defaultOrigin = computeDefaultTopCenterOrigin(
      input.startDisplay,
      input.topOffsetPx,
      0,
      windowWidth
    )
    startedAtTopCenter =
      Math.hypot(
        input.startWindowPos.x - defaultOrigin.x,
        input.startWindowPos.y - defaultOrigin.y
      ) <= TOP_CENTER_ORIGIN_TOLERANCE_PX
  }

  return {
    startCursor: {
      x: Math.round(input.startCursor.x),
      y: Math.round(input.startCursor.y)
    },
    startWindowPos: {
      x: Math.round(input.startWindowPos.x),
      y: Math.round(input.startWindowPos.y)
    },
    startDisplayId: input.startDisplay?.id ?? null,
    isSnappedToTopCenter: false,
    snapArmed: !startedAtTopCenter
  }
}

/**
 * 依據放開當下的最終位置與吸附狀態產生持久化設定修補物件：
 * - 若已吸附頂端正中央：清除 customPosition（歸位為預設模式），並保留目標螢幕 ID（主螢幕為 null）與 horizontalOffsetPx = 0
 * - 若未吸附：寫入最後確認的 relativeX / relativeY 與目標螢幕 ID
 */
export function buildCommittedPositionSettingsPatch(
  finalState: Pick<ClampedWindowDragResult, 'displayId' | 'relativeX' | 'relativeY' | 'snappedToTopCenter'>,
  isPrimaryDisplay: boolean
): Pick<AppSettings, 'customPosition' | 'displayId' | 'horizontalOffsetPx'> {
  if (finalState.snappedToTopCenter) {
    return {
      customPosition: null,
      displayId: isPrimaryDisplay ? null : finalState.displayId,
      horizontalOffsetPx: 0
    }
  }
  return {
    customPosition: {
      displayId: finalState.displayId,
      relativeX: finalState.relativeX,
      relativeY: finalState.relativeY
    },
    displayId: finalState.displayId,
    horizontalOffsetPx: 0
  }
}

/**
 * 計算指定螢幕的預設頂端置中視窗原點座標（DIP）
 */
export function computeDefaultTopCenterOrigin(
  display: Pick<DisplayWorkArea, 'bounds' | 'workArea'>,
  topOffsetPx: number,
  horizontalOffsetPx: number = 0,
  windowWidth: number = DEFAULT_WINDOW_WIDTH_PX
): Point2D {
  const area = display.workArea
  const centeredX = area.x + Math.round((area.width - windowWidth) / 2)
  const desiredX = centeredX + Math.round(horizontalOffsetPx)
  const minX = area.x
  const maxX = Math.max(area.x, area.x + area.width - windowWidth)
  const clampedX = Math.max(minX, Math.min(maxX, desiredX))
  const clampedY = area.y + Math.max(0, Math.min(64, Math.round(topOffsetPx)))
  return { x: clampedX, y: clampedY }
}

function distanceToRect(
  px: number,
  py: number,
  rect: { x: number; y: number; width: number; height: number }
): number {
  const dx = Math.max(rect.x - px, 0, px - (rect.x + rect.width))
  const dy = Math.max(rect.y - py, 0, py - (rect.y + rect.height))
  return Math.hypot(dx, dy)
}

/**
 * 依據螢幕座標找出所屬或最接近的螢幕（完整支援多螢幕跨螢幕拖移）
 */
export function selectDisplayForPoint(
  displays: readonly DisplayWorkArea[],
  pointX: number,
  pointY: number,
  fallbackDisplayId?: number | null
): DisplayWorkArea | null {
  if (displays.length === 0) return null

  const directMatch = displays.find(
    (d) =>
      pointX >= d.bounds.x &&
      pointX <= d.bounds.x + d.bounds.width &&
      pointY >= d.bounds.y &&
      pointY <= d.bounds.y + d.bounds.height
  )
  if (directMatch) return directMatch

  let nearest = displays[0]
  let bestDist = distanceToRect(pointX, pointY, nearest.workArea)
  for (let i = 1; i < displays.length; i++) {
    const candidate = displays[i]
    const dist = distanceToRect(pointX, pointY, candidate.workArea)
    if (dist < bestDist) {
      bestDist = dist
      nearest = candidate
    }
  }

  if (Number.isFinite(bestDist)) return nearest
  if (fallbackDisplayId !== null && fallbackDisplayId !== undefined) {
    const matched = displays.find((d) => d.id === fallbackDisplayId)
    if (matched) return matched
  }
  return displays.find((d) => d.isPrimary) ?? displays[0]
}

export interface ClampWindowDragInput {
  desiredX: number
  desiredY: number
  hitRect: HitRect
  displays: readonly DisplayWorkArea[]
  topOffsetPx: number
  snapRadiusPx?: number
  enableSnap?: boolean
  windowWidth?: number
  fallbackDisplayId?: number | null
  preferredDisplayId?: number | null
}

/**
 * 夾緊靈動島座標至所屬螢幕可視工作區，並於接近螢幕頂端正中央寬鬆矩形磁吸帶（|dx|<=80 且 y<=defaultY+56）時磁吸對齊。
 * 以實際可見膠囊外框（hitRect）為邊界基準，確保膠囊可自由停放於螢幕任一角落且絕不被拖出可視範圍。
 */
export function clampWindowPositionToDisplays(
  input: ClampWindowDragInput
): ClampedWindowDragResult {
  const windowWidth = input.windowWidth ?? DEFAULT_WINDOW_WIDTH_PX
  const snapRadius = input.snapRadiusPx ?? TOP_CENTER_SNAP_ENTER_RADIUS_PX
  const enableSnap = input.enableSnap ?? true

  const safeHitX = Math.max(0, Math.round(input.hitRect.x))
  const safeHitY = Math.max(0, Math.round(input.hitRect.y))
  const safeHitW = Math.max(80, Math.min(windowWidth, Math.round(input.hitRect.width)))
  const safeHitH = Math.max(24, Math.round(input.hitRect.height))

  const preferredDisplay =
    input.preferredDisplayId !== null && input.preferredDisplayId !== undefined
      ? (input.displays.find((d) => d.id === input.preferredDisplayId) ?? null)
      : null

  const capsuleCenterX = input.desiredX + safeHitX + safeHitW / 2
  const capsuleCenterY = input.desiredY + safeHitY + safeHitH / 2

  const targetDisplay =
    preferredDisplay ??
    selectDisplayForPoint(
      input.displays,
      capsuleCenterX,
      capsuleCenterY,
      input.fallbackDisplayId
    )

  if (!targetDisplay) {
    const rx = Math.round(input.desiredX)
    const ry = Math.round(input.desiredY)
    return {
      x: rx,
      y: ry,
      displayId: input.fallbackDisplayId ?? 0,
      relativeX: rx,
      relativeY: ry,
      snappedToTopCenter: false
    }
  }

  const area = targetDisplay.workArea
  const minWinX = area.x - safeHitX
  const maxWinX = Math.max(minWinX, area.x + area.width - (safeHitX + safeHitW))
  const minWinY = area.y - safeHitY
  const maxWinY = Math.max(minWinY, area.y + area.height - (safeHitY + safeHitH))

  let clampedX = Math.max(minWinX, Math.min(maxWinX, Math.round(input.desiredX)))
  let clampedY = Math.max(minWinY, Math.min(maxWinY, Math.round(input.desiredY)))

  const topCenterOrigin = computeDefaultTopCenterOrigin(
    targetDisplay,
    input.topOffsetPx,
    0,
    windowWidth
  )

  let snappedToTopCenter = false
  if (enableSnap && snapRadius > 0) {
    const enterX = input.snapRadiusPx ?? TOP_CENTER_SNAP_ENTER_X_PX
    const enterYOffset = input.snapRadiusPx ?? TOP_CENTER_SNAP_ENTER_Y_OFFSET_PX
    if (
      evaluateTopCenterSnapRect({
        x: clampedX,
        y: clampedY,
        defaultX: topCenterOrigin.x,
        defaultY: topCenterOrigin.y,
        currentlySnapped: false,
        enterXPx: enterX,
        enterYOffsetPx: enterYOffset
      })
    ) {
      clampedX = topCenterOrigin.x
      clampedY = topCenterOrigin.y
      snappedToTopCenter = true
    }
  }

  return {
    x: clampedX,
    y: clampedY,
    displayId: targetDisplay.id,
    relativeX: clampedX - area.x,
    relativeY: clampedY - area.y,
    snappedToTopCenter
  }
}

/**
 * 單步拖動演算法（純函式）：
 * 1. 永遠從不可變的 startCursor / startWindowPos 算出未污染的 rawX / rawY。
 * 2. 依目標螢幕 workArea 夾緊後，再計算與該螢幕預設頂端置中基準點（defaultX, defaultY）的距離。
 * 3. 套用水平 80/100px、垂直 +56/+74px 的矩形遲滯磁吸邏輯，徹底根治邊界抽搐、瞬移與漂移。
 */
export function computeWindowDragStep(input: WindowDragStepInput): WindowDragStepResult {
  const windowWidth = input.windowWidth ?? DEFAULT_WINDOW_WIDTH_PX
  const enterX = input.enterSnapXPx ?? TOP_CENTER_SNAP_ENTER_X_PX
  const enterYOffset = input.enterSnapYOffsetPx ?? TOP_CENTER_SNAP_ENTER_Y_OFFSET_PX
  const exitX = Math.max(enterX, input.exitSnapXPx ?? TOP_CENTER_SNAP_EXIT_X_PX)
  const exitYOffset = Math.max(enterYOffset, input.exitSnapYOffsetPx ?? TOP_CENTER_SNAP_EXIT_Y_OFFSET_PX)

  const rawOrigin = computeRawDragOrigin(input.session, input.currCursor)

  const preferredDisplay =
    input.preferredDisplayId !== null && input.preferredDisplayId !== undefined
      ? (input.displays.find((d) => d.id === input.preferredDisplayId) ?? null)
      : null
  const targetDisplay =
    preferredDisplay ??
    selectDisplayForPoint(
      input.displays,
      input.currCursor.x,
      input.currCursor.y,
      input.session.startDisplayId
    )

  if (!targetDisplay) {
    return {
      x: rawOrigin.x,
      y: rawOrigin.y,
      rawX: rawOrigin.x,
      rawY: rawOrigin.y,
      displayId: input.session.startDisplayId ?? 0,
      relativeX: rawOrigin.x,
      relativeY: rawOrigin.y,
      snappedToTopCenter: false,
      distanceToTopCenterPx: Number.POSITIVE_INFINITY,
      nextSession: {
        ...input.session,
        isSnappedToTopCenter: false
      }
    }
  }

  const clamped = clampWindowPositionToDisplays({
    desiredX: rawOrigin.x,
    desiredY: rawOrigin.y,
    hitRect: input.hitRect,
    displays: [targetDisplay],
    topOffsetPx: input.topOffsetPx,
    enableSnap: false,
    windowWidth,
    preferredDisplayId: targetDisplay.id,
    fallbackDisplayId: targetDisplay.id
  })

  const defaultOrigin = computeDefaultTopCenterOrigin(
    targetDisplay,
    input.topOffsetPx,
    0,
    windowWidth
  )
  const dist = Math.hypot(clamped.x - defaultOrigin.x, clamped.y - defaultOrigin.y)

  // 跨螢幕時自動重新武裝磁吸；若從本螢幕頂端中央起手，需先離開進入磁吸帶才啟用磁吸，避免起手黏死
  let snapArmed =
    input.session.snapArmed ||
    (input.session.startDisplayId !== null && targetDisplay.id !== input.session.startDisplayId)
  if (
    !snapArmed &&
    isOutsideTopCenterEnterZone({
      x: clamped.x,
      y: clamped.y,
      defaultX: defaultOrigin.x,
      defaultY: defaultOrigin.y,
      enterXPx: enterX,
      enterYOffsetPx: enterYOffset
    })
  ) {
    snapArmed = true
  }

  const snappedToTopCenter = snapArmed
    ? evaluateTopCenterSnapRect({
        x: clamped.x,
        y: clamped.y,
        defaultX: defaultOrigin.x,
        defaultY: defaultOrigin.y,
        currentlySnapped: input.session.isSnappedToTopCenter,
        enterXPx: enterX,
        enterYOffsetPx: enterYOffset,
        exitXPx: exitX,
        exitYOffsetPx: exitYOffset
      })
    : false

  const finalX = snappedToTopCenter ? defaultOrigin.x : clamped.x
  const finalY = snappedToTopCenter ? defaultOrigin.y : clamped.y

  return {
    x: finalX,
    y: finalY,
    rawX: rawOrigin.x,
    rawY: rawOrigin.y,
    displayId: targetDisplay.id,
    relativeX: finalX - targetDisplay.workArea.x,
    relativeY: finalY - targetDisplay.workArea.y,
    snappedToTopCenter,
    distanceToTopCenterPx: dist,
    nextSession: {
      startCursor: input.session.startCursor,
      startWindowPos: input.session.startWindowPos,
      startDisplayId: input.session.startDisplayId,
      isSnappedToTopCenter: snappedToTopCenter,
      snapArmed
    }
  }
}

/**
 * 依據持久化設定解析靈動島視窗原點：
 * - 若設定存有自訂拖動座標（customPosition），則定位至對應螢幕並安全夾緊至目前工作區。
 * - 若無自訂座標，則回傳頂端置中（含 topOffsetPx 與 horizontalOffsetPx）原點。
 */
export function resolveWindowOriginFromSettings(
  displays: readonly DisplayWorkArea[],
  settings: Pick<AppSettings, 'displayId' | 'topOffsetPx' | 'horizontalOffsetPx' | 'customPosition'>,
  hitRect: HitRect,
  windowWidth: number = DEFAULT_WINDOW_WIDTH_PX
): { x: number; y: number; display: DisplayWorkArea | null; isCustom: boolean } {
  const primary = displays.find((d) => d.isPrimary) ?? displays[0] ?? null
  if (!primary) {
    return { x: 0, y: Math.max(0, settings.topOffsetPx), display: null, isCustom: false }
  }

  const custom: CustomWindowPosition | null = settings.customPosition ?? null
  if (custom) {
    const matched = displays.find((d) => d.id === custom.displayId) ?? primary
    const desiredX = matched.workArea.x + custom.relativeX
    const desiredY = matched.workArea.y + custom.relativeY
    const clamped = clampWindowPositionToDisplays({
      desiredX,
      desiredY,
      hitRect,
      displays: [matched],
      topOffsetPx: settings.topOffsetPx,
      enableSnap: false,
      windowWidth,
      fallbackDisplayId: matched.id
    })
    return {
      x: clamped.x,
      y: clamped.y,
      display: matched,
      isCustom: true
    }
  }

  const target =
    settings.displayId !== null
      ? (displays.find((d) => d.id === settings.displayId) ?? primary)
      : primary
  const origin = computeDefaultTopCenterOrigin(
    target,
    settings.topOffsetPx,
    settings.horizontalOffsetPx,
    windowWidth
  )
  return {
    x: origin.x,
    y: origin.y,
    display: target,
    isCustom: false
  }
}
