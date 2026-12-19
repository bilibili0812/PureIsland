import type { MediaPlaybackStatus, MediaTrackInfo } from './types'

/** 渲染層與主程序連續播放時鐘的內插更新間隔（毫秒） */
export const PLAYBACK_CLOCK_TICK_MS = 200

/** 允許自動重新校準錨點的實質進度跳躍門檻（秒）；小於等於此值的舊值／誤差一律忽略不拉回 */
export const SEEK_RECALIBRATION_THRESHOLD_SEC = 1.8

/** 判定 SMTC 原始位置是否完全未變動（凍結舊值）的容差（秒） */
const STALE_POSITION_EPSILON_SEC = 0.05

export interface PlaybackAnchor {
  trackIdentity: string
  status: MediaPlaybackStatus
  anchorPositionSec: number
  anchorTimestampMs: number
  durationSec: number
  lastRawPositionSec: number
  lastRawUpdatedAtMs: number
}

function clampPosition(positionSec: number, durationSec: number): number {
  const safePos = Number.isFinite(positionSec) ? Math.max(0, positionSec) : 0
  const safeDur = Number.isFinite(durationSec) ? Math.max(0, durationSec) : 0
  return safeDur > 0 ? Math.min(safeDur, safePos) : safePos
}

/**
 * 產生穩定的曲目識別鍵（用於跨 30fps 頻譜推播與 SMTC 輪詢辨識是否為同一首曲目）
 */
export function buildTrackIdentity(
  track: Pick<MediaTrackInfo, 'title' | 'artist' | 'album' | 'sourceApp' | 'durationSec'>
): string {
  const title = (track.title || '').trim().toLowerCase()
  const artist = (track.artist || '').trim().toLowerCase()
  const album = (track.album || '').trim().toLowerCase()
  const source = (track.sourceApp || '').trim().toLowerCase()
  const dur = Math.max(0, Math.round(Number.isFinite(track.durationSec) ? track.durationSec : 0))
  return `${source}|${title}|${artist}|${album}|${dur}`
}

/**
 * 依目前錨點與當前時間推算連續顯示秒數：
 * - `playing`：`anchorPositionSec + (nowMs - anchorTimestampMs) / 1000`（上限為曲目總長）
 * - 非播放中：穩定停留在 `anchorPositionSec`
 */
export function computeAnchoredPositionSec(
  anchor: PlaybackAnchor | null,
  nowMs: number = Date.now()
): number {
  if (!anchor) return 0
  if (anchor.status !== 'playing') {
    return clampPosition(anchor.anchorPositionSec, anchor.durationSec)
  }
  const elapsedSec = Math.max(0, (nowMs - anchor.anchorTimestampMs) / 1000)
  return clampPosition(anchor.anchorPositionSec + elapsedSec, anchor.durationSec)
}

/**
 * 將外部推播（SMTC／橋接／30fps 頻譜封包）與本地連續播放時鐘錨點進行安全對帳：
 * 1. 新曲目 -> 立即建立新錨點。
 * 2. 狀態切換（playing ↔ paused）-> 凍結或恢復錨點（若 SMTC 仍夾帶凍結舊值則沿用本地推算值，不倒退）。
 * 3. 同曲播放中收到相同舊封包（例如 30fps 頻譜更新或 Chrome SMTC 持續回報同一停滯秒數）->
 *    完全忽略，絕不重設時鐘或把已往前推進的進度往回拉。
 * 4. 同曲播放中收到實質變動的新秒數：
 *    - 若與目前推算值相差 <= 1.8s -> 視為輪詢誤差／輕微落後，維持本地平順前進不倒退。
 *    - 若與目前推算值相差 > 1.8s -> 視為使用者 Seek／手動跳轉，立即重新校準錨點。
 */
export function reconcilePlaybackAnchor(
  prev: PlaybackAnchor | null,
  incoming: Pick<
    MediaTrackInfo,
    'title' | 'artist' | 'album' | 'sourceApp' | 'status' | 'positionSec' | 'durationSec' | 'updatedAt'
  > | null,
  nowMs: number = Date.now()
): PlaybackAnchor | null {
  if (!incoming) {
    return null
  }

  const identity = buildTrackIdentity(incoming)
  const safeDur = Math.max(0, Number.isFinite(incoming.durationSec) ? incoming.durationSec : 0)
  const safeRawPos = clampPosition(incoming.positionSec, safeDur)
  const rawUpdatedAt =
    Number.isFinite(incoming.updatedAt) && incoming.updatedAt > 0 ? incoming.updatedAt : nowMs

  // 1. 新曲目或首次初始化
  if (!prev || prev.trackIdentity !== identity) {
    return {
      trackIdentity: identity,
      status: incoming.status,
      anchorPositionSec: safeRawPos,
      anchorTimestampMs: nowMs,
      durationSec: safeDur,
      lastRawPositionSec: safeRawPos,
      lastRawUpdatedAtMs: rawUpdatedAt
    }
  }

  // 2. 同一封包重複抵達（例如 30fps 頻譜更新附帶未變更的 track）-> 直接保留原錨點物件避免重啟計時器
  if (
    prev.status === incoming.status &&
    prev.durationSec === safeDur &&
    Math.abs(safeRawPos - prev.lastRawPositionSec) <= STALE_POSITION_EPSILON_SEC &&
    rawUpdatedAt === prev.lastRawUpdatedAtMs
  ) {
    return prev
  }

  const currentEstimated = computeAnchoredPositionSec(prev, nowMs)
  const rawPosChanged = Math.abs(safeRawPos - prev.lastRawPositionSec) > STALE_POSITION_EPSILON_SEC

  // 3. 播放狀態切換（playing <-> paused / stopped / idle）
  if (prev.status !== incoming.status) {
    let nextPos = safeRawPos
    if (prev.status === 'playing' && incoming.status !== 'playing') {
      // 由播放切為暫停：若 SMTC 仍回傳停滯舊秒數（未隨播放更新），凍結於本地推算進度避免倒退
      nextPos = rawPosChanged ? safeRawPos : currentEstimated
    } else if (prev.status !== 'playing' && incoming.status === 'playing') {
      // 由暫停切回播放：若 SMTC 無新跳轉則從原暫停位置平滑續播
      nextPos = rawPosChanged ? safeRawPos : currentEstimated
    }

    return {
      trackIdentity: identity,
      status: incoming.status,
      anchorPositionSec: clampPosition(nextPos, safeDur),
      anchorTimestampMs: nowMs,
      durationSec: safeDur,
      lastRawPositionSec: safeRawPos,
      lastRawUpdatedAtMs: rawUpdatedAt
    }
  }

  // 4. 同曲持續播放中
  if (incoming.status === 'playing') {
    // 4a. Chrome／Edge SMTC 停滯舊值防護：回傳與先前相同的舊秒數且落後於本地時鐘 -> 嚴格忽略不拉回
    if (!rawPosChanged && safeRawPos <= currentEstimated + STALE_POSITION_EPSILON_SEC) {
      if (prev.durationSec === safeDur) {
        return prev
      }
      return {
        ...prev,
        durationSec: safeDur
      }
    }

    // 4b. SMTC 位置有實質變動，檢核與目前推算值差距
    const driftSec = Math.abs(safeRawPos - currentEstimated)
    if (driftSec > SEEK_RECALIBRATION_THRESHOLD_SEC) {
      // 實質進度跳躍（> 1.8s，例如在瀏覽器內點擊進度條 Seek）-> 重新校準錨點
      return {
        trackIdentity: identity,
        status: incoming.status,
        anchorPositionSec: safeRawPos,
        anchorTimestampMs: nowMs,
        durationSec: safeDur,
        lastRawPositionSec: safeRawPos,
        lastRawUpdatedAtMs: rawUpdatedAt
      }
    }

    // 4c. 差異 <= 1.8s（正常輪詢誤差或微幅倒退舊值）-> 保持平滑推進，不以舊值倒退覆寫
    if (prev.durationSec === safeDur && prev.lastRawPositionSec === safeRawPos && prev.lastRawUpdatedAtMs === rawUpdatedAt) {
      return prev
    }
    return {
      ...prev,
      durationSec: safeDur,
      lastRawPositionSec: safeRawPos,
      lastRawUpdatedAtMs: rawUpdatedAt
    }
  }

  // 5. 同曲非播放中（例如暫停狀態下拖曳進度條）
  if (rawPosChanged) {
    return {
      trackIdentity: identity,
      status: incoming.status,
      anchorPositionSec: safeRawPos,
      anchorTimestampMs: nowMs,
      durationSec: safeDur,
      lastRawPositionSec: safeRawPos,
      lastRawUpdatedAtMs: rawUpdatedAt
    }
  }

  return prev.durationSec === safeDur ? prev : { ...prev, durationSec: safeDur }
}

/**
 * 使用者在 PureIsland 內主動點擊歌詞句或拖曳進度條執行 Seek 時，立即校準本地錨點
 */
export function applyExplicitSeekToAnchor(
  prev: PlaybackAnchor | null,
  targetPositionSec: number,
  nowMs: number = Date.now()
): PlaybackAnchor | null {
  if (!prev) return null
  const clamped = clampPosition(targetPositionSec, prev.durationSec)
  return {
    ...prev,
    anchorPositionSec: clamped,
    anchorTimestampMs: nowMs,
    lastRawPositionSec: clamped,
    lastRawUpdatedAtMs: nowMs
  }
}
