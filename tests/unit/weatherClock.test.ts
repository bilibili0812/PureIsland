import { describe, expect, it } from 'vitest'
import {
  TAIWAN_PRESET_CITIES,
  formatIdleClock,
  mapWmoWeatherCode,
  matchPresetTaiwanCities,
  normalizeCityDisplayName
} from '@shared/weatherClock'

describe('待機微時鐘與天氣工具函式（weatherClock）', () => {
  it('能正確格式化 24 小時制與 12 小時制時間及日期星期', () => {
    const morning = new Date(2026, 11, 20, 2, 7, 0).getTime() // 2026-12-20 週日 02:07
    expect(formatIdleClock(morning, { use24Hour: true, showDate: false })).toEqual({
      timeText: '02:07',
      dateText: ''
    })
    expect(formatIdleClock(morning, { use24Hour: true, showDate: true })).toEqual({
      timeText: '02:07',
      dateText: '12/20 週日'
    })
    expect(formatIdleClock(morning, { use24Hour: false, showDate: false })).toEqual({
      timeText: '上午 2:07',
      dateText: ''
    })

    const midnight = new Date(2026, 11, 20, 0, 5, 0).getTime()
    expect(formatIdleClock(midnight, { use24Hour: false, showDate: false }).timeText).toBe(
      '上午 12:05'
    )

    const afternoon = new Date(2026, 11, 20, 15, 42, 0).getTime()
    expect(formatIdleClock(afternoon, { use24Hour: false, showDate: false }).timeText).toBe(
      '下午 3:42'
    )
  })

  it('能將常見英文／簡體城市名稱正規化為自然台灣繁體中文', () => {
    expect(normalizeCityDisplayName('Taipei City')).toBe('台北')
    expect(normalizeCityDisplayName('New Taipei')).toBe('新北')
    expect(normalizeCityDisplayName('Kaohsiung City')).toBe('高雄')
    expect(normalizeCityDisplayName('Taichung')).toBe('台中')
    expect(normalizeCityDisplayName('Tokyo')).toBe('東京')
    expect(normalizeCityDisplayName('台中市')).toBe('台中市')
    expect(normalizeCityDisplayName('')).toBe('目前位置')
  })

  it('能正確對應 WMO 天氣代碼至精簡圖示分類與繁體標籤', () => {
    expect(mapWmoWeatherCode(0)).toEqual({ condition: 'clear', label: '晴朗' })
    expect(mapWmoWeatherCode(2)).toEqual({ condition: 'partly-cloudy', label: '多雲時晴' })
    expect(mapWmoWeatherCode(3)).toEqual({ condition: 'cloudy', label: '陰天' })
    expect(mapWmoWeatherCode(45)).toEqual({ condition: 'fog', label: '起霧' })
    expect(mapWmoWeatherCode(53)).toEqual({ condition: 'drizzle', label: '毛毛雨' })
    expect(mapWmoWeatherCode(63)).toEqual({ condition: 'rain', label: '陣雨' })
    expect(mapWmoWeatherCode(73)).toEqual({ condition: 'snow', label: '降雪' })
    expect(mapWmoWeatherCode(95)).toEqual({ condition: 'thunderstorm', label: '雷陣雨' })
  })

  it('台灣快速城市清單與模糊搜尋應正確回傳座標', () => {
    expect(TAIWAN_PRESET_CITIES.length).toBeGreaterThanOrEqual(15)
    const taichung = matchPresetTaiwanCities('台中')
    expect(taichung[0]?.name).toBe('台中')
    expect(taichung[0]?.latitude).toBeCloseTo(24.1477, 2)

    const taipeiEn = matchPresetTaiwanCities('Taipei')
    expect(taipeiEn.some((c) => c.name === '台北')).toBe(true)
  })
})
