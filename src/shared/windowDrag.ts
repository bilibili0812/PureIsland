import type { AppSettings, CustomWindowPosition, HitRect } from './types'

export const DRAG_START_THRESHOLD_PX = 6
export const TOP_CENTER_SNAP_RADIUS_PX = 24
export const DEFAULT_WINDOW_WIDTH_PX = 560
export const DEFAULT_WINDOW_HEIGHT_PX = 460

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
 * 計算指定螢幕的預設頂端置中視窗原點座標（DIP）
 */
export function computeDefaultTopCenterOrigin(
  display: Pick<DisplayWorkArea, 'bounds' | 'workArea'>,
  topOffsetPx: number,
  horizontalOffsetPx: number = 0,
  windowWidth: number = DEFAULT_WINDOW_WIDTH_PX
): { x: number; y: number } {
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
 * 依據膠囊中心螢幕座標找出所屬或最接近的螢幕（完整支援多螢幕跨螢幕拖移）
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
}

/**
 * 夾緊拖動中的靈動島座標至所屬螢幕可視工作區，並於接近螢幕頂端正中央（< 24px）時磁吸對齊。
 * 以實際可見膠囊外框（hitRect）為邊界基準，確保膠囊可自由停放於螢幕任一角落且絕不被拖出可視範圍。
 */
export function clampWindowPositionToDisplays(
  input: ClampWindowDragInput
): ClampedWindowDragResult {
  const windowWidth = input.windowWidth ?? DEFAULT_WINDOW_WIDTH_PX
  const snapRadius = input.snapRadiusPx ?? TOP_CENTER_SNAP_RADIUS_PX
  const enableSnap = input.enableSnap ?? true

  const safeHitX = Math.max(0, Math.round(input.hitRect.x))
  const safeHitY = Math.max(0, Math.round(input.hitRect.y))
  const safeHitW = Math.max(80, Math.min(windowWidth, Math.round(input.hitRect.width)))
  const safeHitH = Math.max(24, Math.round(input.hitRect.height))

  const capsuleCenterX = input.desiredX + safeHitX + safeHitW / 2
  const capsuleCenterY = input.desiredY + safeHitY + safeHitH / 2

  const targetDisplay = selectDisplayForPoint(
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
    const dist = Math.hypot(clampedX - topCenterOrigin.x, clampedY - topCenterOrigin.y)
    if (dist < snapRadius) {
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
