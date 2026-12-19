import type { WeatherCity, WeatherCondition } from './types'

const WEEKDAY_ZH_TW = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'] as const

/**
 * 台灣常用城市快速清單（零網路依賴、離線亦可秒選）
 */
export const TAIWAN_PRESET_CITIES: readonly WeatherCity[] = [
  { name: '台北', subtitle: '台灣 · 台北市', latitude: 25.033, longitude: 121.5654 },
  { name: '新北', subtitle: '台灣 · 新北市', latitude: 25.012, longitude: 121.4657 },
  { name: '基隆', subtitle: '台灣 · 基隆市', latitude: 25.1276, longitude: 121.7392 },
  { name: '桃園', subtitle: '台灣 · 桃園市', latitude: 24.9936, longitude: 121.301 },
  { name: '新竹', subtitle: '台灣 · 新竹市', latitude: 24.8138, longitude: 120.9675 },
  { name: '苗栗', subtitle: '台灣 · 苗栗縣', latitude: 24.5602, longitude: 120.8214 },
  { name: '台中', subtitle: '台灣 · 台中市', latitude: 24.1477, longitude: 120.6736 },
  { name: '彰化', subtitle: '台灣 · 彰化縣', latitude: 24.0518, longitude: 120.5161 },
  { name: '南投', subtitle: '台灣 · 南投縣', latitude: 23.9609, longitude: 120.9719 },
  { name: '雲林', subtitle: '台灣 · 雲林縣', latitude: 23.7092, longitude: 120.4313 },
  { name: '嘉義', subtitle: '台灣 · 嘉義市', latitude: 23.4801, longitude: 120.4491 },
  { name: '台南', subtitle: '台灣 · 台南市', latitude: 22.9999, longitude: 120.2269 },
  { name: '高雄', subtitle: '台灣 · 高雄市', latitude: 22.6273, longitude: 120.3014 },
  { name: '屏東', subtitle: '台灣 · 屏東縣', latitude: 22.5519, longitude: 120.5488 },
  { name: '宜蘭', subtitle: '台灣 · 宜蘭縣', latitude: 24.757, longitude: 121.753 },
  { name: '花蓮', subtitle: '台灣 · 花蓮縣', latitude: 23.9872, longitude: 121.6015 },
  { name: '台東', subtitle: '台灣 · 台東縣', latitude: 22.7583, longitude: 121.1444 },
  { name: '澎湖', subtitle: '台灣 · 澎湖縣', latitude: 23.5712, longitude: 119.5793 }
]

const ENGLISH_CITY_TO_ZH_TW: Readonly<Record<string, string>> = {
  taipei: '台北',
  'taipei city': '台北',
  'new taipei': '新北',
  'new taipei city': '新北',
  banqiao: '板橋',
  keelung: '基隆',
  taoyuan: '桃園',
  'taoyuan city': '桃園',
  zhongli: '中壢',
  hsinchu: '新竹',
  'hsinchu city': '新竹',
  zhubei: '竹北',
  miaoli: '苗栗',
  taichung: '台中',
  'taichung city': '台中',
  changhua: '彰化',
  nantou: '南投',
  yunlin: '雲林',
  douliu: '斗六',
  chiayi: '嘉義',
  tainan: '台南',
  'tainan city': '台南',
  kaohsiung: '高雄',
  'kaohsiung city': '高雄',
  pingtung: '屏東',
  yilan: '宜蘭',
  hualien: '花蓮',
  taitung: '台東',
  penghu: '澎湖',
  tokyo: '東京',
  osaka: '大阪',
  kyoto: '京都',
  seoul: '首爾',
  'hong kong': '香港',
  singapore: '新加坡',
  london: '倫敦',
  'new york': '紐約',
  'san francisco': '舊金山',
  'los angeles': '洛杉磯'
}

/**
 * 將 IP 地理定位回傳的常見英文城市名稱轉為自然台灣繁體中文
 */
export function normalizeCityDisplayName(rawName: string): string {
  const cleaned = (rawName || '').trim()
  if (!cleaned) return '目前位置'
  const lower = cleaned.toLowerCase()
  const direct = ENGLISH_CITY_TO_ZH_TW[lower]
  if (direct) return direct
  const withoutDistrict = lower.replace(/\s+(city|district|county|municipality)$/i, '').trim()
  if (ENGLISH_CITY_TO_ZH_TW[withoutDistrict]) {
    return ENGLISH_CITY_TO_ZH_TW[withoutDistrict]
  }
  return cleaned
}

/**
 * 將 WMO 國際氣象代碼（Open-Meteo weather_code）轉為語意條件與道地台灣繁體中文描述
 */
export function mapWmoWeatherCode(code: number): { condition: WeatherCondition; label: string } {
  const safeCode = Number.isFinite(code) ? Math.trunc(code) : -1
  if (safeCode === 0) {
    return { condition: 'clear', label: '晴朗' }
  }
  if (safeCode === 1 || safeCode === 2) {
    return { condition: 'partly-cloudy', label: '多雲時晴' }
  }
  if (safeCode === 3) {
    return { condition: 'cloudy', label: '陰天' }
  }
  if (safeCode === 45 || safeCode === 48) {
    return { condition: 'fog', label: '起霧' }
  }
  if (safeCode === 51 || safeCode === 53 || safeCode === 55 || safeCode === 56 || safeCode === 57) {
    return { condition: 'drizzle', label: '毛毛雨' }
  }
  if (
    safeCode === 61 ||
    safeCode === 63 ||
    safeCode === 65 ||
    safeCode === 66 ||
    safeCode === 67 ||
    safeCode === 80 ||
    safeCode === 81 ||
    safeCode === 82
  ) {
    return { condition: 'rain', label: '陣雨' }
  }
  if (
    safeCode === 71 ||
    safeCode === 73 ||
    safeCode === 75 ||
    safeCode === 77 ||
    safeCode === 85 ||
    safeCode === 86
  ) {
    return { condition: 'snow', label: '降雪' }
  }
  if (safeCode === 95 || safeCode === 96 || safeCode === 99) {
    return { condition: 'thunderstorm', label: '雷陣雨' }
  }
  return { condition: 'partly-cloudy', label: '多雲' }
}

/**
 * 依設定格式化收合待機微時鐘文字（支援 24/12 小時制與可選日期星期）
 */
export function formatIdleClock(
  nowMs: number,
  options: { use24Hour: boolean; showDate: boolean }
): { timeText: string; dateText: string } {
  const d = new Date(nowMs)
  const hours24 = d.getHours()
  const minutes = String(d.getMinutes()).padStart(2, '0')

  let timeText: string
  if (options.use24Hour) {
    timeText = `${String(hours24).padStart(2, '0')}:${minutes}`
  } else {
    const period = hours24 < 12 ? '上午' : '下午'
    const hours12 = hours24 % 12 || 12
    timeText = `${period} ${hours12}:${minutes}`
  }

  const dateText = options.showDate
    ? `${d.getMonth() + 1}/${d.getDate()} ${WEEKDAY_ZH_TW[d.getDay()]}`
    : ''

  return { timeText, dateText }
}

/**
 * 離線即時比對台灣內建常用城市（支援簡繁「台／臺」與英文拼音）
 */
export function matchPresetTaiwanCities(query: string): WeatherCity[] {
  const normalized = (query || '').trim().replace(/臺/g, '台').toLowerCase()
  if (!normalized) return []

  const results: WeatherCity[] = []
  for (const city of TAIWAN_PRESET_CITIES) {
    const zhMatch =
      city.name.toLowerCase().includes(normalized) ||
      (city.subtitle ?? '').toLowerCase().includes(normalized)
    const engMatch = Object.entries(ENGLISH_CITY_TO_ZH_TW).some(
      ([eng, zh]) => zh === city.name && eng.includes(normalized)
    )
    if (zhMatch || engMatch) {
      results.push({ ...city })
    }
  }
  return results
}
