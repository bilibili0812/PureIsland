import type { ResolvedTheme, ThemeMode } from './types'

export const LUMINANCE_DARK_THRESHOLD = 115
export const LUMINANCE_LIGHT_THRESHOLD = 145

export const THEME_MODE_ORDER: readonly ThemeMode[] = ['auto', 'light', 'dark', 'system']

export const THEME_MODE_LABELS: Record<ThemeMode, string> = {
  auto: '自動感應畫面',
  light: '淺色純白',
  dark: '深色曜石',
  system: '跟隨 Windows 系統主題'
}

export const THEME_MODE_SHORT_LABELS: Record<ThemeMode, string> = {
  auto: '自動感應',
  light: '淺色純白',
  dark: '深色曜石',
  system: '跟隨系統'
}

function clampByte(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(255, value))
}

/**
 * 計算 ITU-R BT.601 感知亮度 L = 0.299R + 0.587G + 0.114B（範圍 0–255）
 */
export function computePerceivedLuminance(r: number, g: number, b: number): number {
  const cr = clampByte(r)
  const cg = clampByte(g)
  const cb = clampByte(b)
  return Math.round((0.299 * cr + 0.587 * cg + 0.114 * cb) * 100) / 100
}

/**
 * 亮度遲滯防閃爍判定（Hysteresis）：
 * - L < 115 -> 切換為深色曜石（dark）
 * - L > 145 -> 切換為淺色純白（light）
 * - 115 <= L <= 145 -> 維持原本主題不跳動，避免中灰背景反覆閃爍
 */
export function evaluateLuminanceHysteresis(
  luminance: number,
  previousTheme: ResolvedTheme
): ResolvedTheme {
  const safeLum = Number.isFinite(luminance) ? Math.max(0, Math.min(255, luminance)) : 255
  if (safeLum < LUMINANCE_DARK_THRESHOLD) {
    return 'dark'
  }
  if (safeLum > LUMINANCE_LIGHT_THRESHOLD) {
    return 'light'
  }
  return previousTheme
}

export interface ResolveThemeInput {
  mode: ThemeMode
  sampledTheme: ResolvedTheme
  systemTheme: ResolvedTheme
}

/**
 * 依使用者選擇的四種外觀模式解析最終生效的介面主題（light / dark）
 */
export function resolveEffectiveTheme(input: ResolveThemeInput): ResolvedTheme {
  switch (input.mode) {
    case 'light':
      return 'light'
    case 'dark':
      return 'dark'
    case 'system':
      return input.systemTheme
    case 'auto':
    default:
      return input.sampledTheme
  }
}

export function getNextThemeMode(current: ThemeMode): ThemeMode {
  const idx = THEME_MODE_ORDER.indexOf(current)
  if (idx === -1) return 'auto'
  return THEME_MODE_ORDER[(idx + 1) % THEME_MODE_ORDER.length]
}
