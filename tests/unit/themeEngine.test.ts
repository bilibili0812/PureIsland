import { describe, expect, it } from 'vitest'
import {
  LUMINANCE_DARK_THRESHOLD,
  LUMINANCE_LIGHT_THRESHOLD,
  computePerceivedLuminance,
  evaluateLuminanceHysteresis,
  getNextThemeMode,
  resolveEffectiveTheme
} from '@shared/themeEngine'
import {
  BridgeInboundMessageSchema,
  ThemeSimulateLuminanceInputSchema
} from '@shared/types'

describe('感知亮度公式與遲滯防閃爍引擎（themeEngine）', () => {
  it('正確依 L = 0.299R + 0.587G + 0.114B 計算感知亮度並夾限 0–255', () => {
    expect(computePerceivedLuminance(0, 0, 0)).toBe(0)
    expect(computePerceivedLuminance(255, 255, 255)).toBe(255)
    expect(computePerceivedLuminance(100, 150, 200)).toBeCloseTo(140.75, 2)
    // 超過範圍數值應安全夾限
    expect(computePerceivedLuminance(-20, 300, 0)).toBeCloseTo(0.587 * 255, 1)
  })

  it('115 / 145 遲滯區間可杜絕中灰背景下黑白反覆閃爍', () => {
    expect(LUMINANCE_DARK_THRESHOLD).toBe(115)
    expect(LUMINANCE_LIGHT_THRESHOLD).toBe(145)

    // 低於 115 -> 切換為深色曜石
    expect(evaluateLuminanceHysteresis(114.9, 'light')).toBe('dark')
    expect(evaluateLuminanceHysteresis(20, 'dark')).toBe('dark')

    // 高於 145 -> 切換為淺色純白
    expect(evaluateLuminanceHysteresis(145.1, 'dark')).toBe('light')
    expect(evaluateLuminanceHysteresis(240, 'light')).toBe('light')

    // 介於 115–145（含邊界值）-> 嚴格維持原本主題不跳動
    for (const mid of [115, 120, 130, 140, 145]) {
      expect(evaluateLuminanceHysteresis(mid, 'light')).toBe('light')
      expect(evaluateLuminanceHysteresis(mid, 'dark')).toBe('dark')
    }
  })

  it('四種外觀模式解析優先順序正確（auto / light / dark / system）', () => {
    // 強制淺色純白：無視系統與畫面採樣
    expect(
      resolveEffectiveTheme({ mode: 'light', sampledTheme: 'dark', systemTheme: 'dark' })
    ).toBe('light')

    // 強制深色曜石：無視系統與畫面採樣
    expect(
      resolveEffectiveTheme({ mode: 'dark', sampledTheme: 'light', systemTheme: 'light' })
    ).toBe('dark')

    // 跟隨 Windows 系統主題：只依 systemTheme
    expect(
      resolveEffectiveTheme({ mode: 'system', sampledTheme: 'light', systemTheme: 'dark' })
    ).toBe('dark')
    expect(
      resolveEffectiveTheme({ mode: 'system', sampledTheme: 'dark', systemTheme: 'light' })
    ).toBe('light')

    // 自動感應畫面：只依 sampledTheme
    expect(
      resolveEffectiveTheme({ mode: 'auto', sampledTheme: 'dark', systemTheme: 'light' })
    ).toBe('dark')
    expect(
      resolveEffectiveTheme({ mode: 'auto', sampledTheme: 'light', systemTheme: 'dark' })
    ).toBe('light')
  })

  it('快捷按鈕主題循環順序依序為 auto → light → dark → system → auto', () => {
    expect(getNextThemeMode('auto')).toBe('light')
    expect(getNextThemeMode('light')).toBe('dark')
    expect(getNextThemeMode('dark')).toBe('system')
    expect(getNextThemeMode('system')).toBe('auto')
  })

  it('原生橋接 luminance NDJSON 與模擬亮度 IPC Schema 驗證正確', () => {
    const validBridge = BridgeInboundMessageSchema.safeParse({
      type: 'luminance',
      luminance: 42.5,
      avgR: 40,
      avgG: 43,
      avgB: 45,
      sampleCount: 10,
      suggestedTheme: 'dark',
      timestamp: Date.now()
    })
    expect(validBridge.success).toBe(true)

    expect(ThemeSimulateLuminanceInputSchema.safeParse({ luminance: 30 }).success).toBe(true)
    expect(ThemeSimulateLuminanceInputSchema.safeParse({ r: 20, g: 24, b: 30 }).success).toBe(true)
    expect(ThemeSimulateLuminanceInputSchema.safeParse({}).success).toBe(false)
    expect(ThemeSimulateLuminanceInputSchema.safeParse({ luminance: 300 }).success).toBe(false)
  })
})
