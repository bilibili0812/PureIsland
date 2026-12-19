import { z } from 'zod'
import {
  DEFAULT_WEATHER_STATE,
  type AppSettings,
  type WeatherCity,
  type WeatherState
} from '@shared/types'
import {
  mapWmoWeatherCode,
  matchPresetTaiwanCities,
  normalizeCityDisplayName
} from '@shared/weatherClock'

const WEATHER_POLL_INTERVAL_MS = 30 * 60 * 1000
const IP_GEO_CACHE_TTL_MS = 6 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 5000

const IpWhoIsSchema = z.object({
  success: z.boolean().optional(),
  city: z.string().optional(),
  region: z.string().optional(),
  latitude: z.number().finite(),
  longitude: z.number().finite()
})

const GeoJsSchema = z.object({
  city: z.string().optional(),
  region: z.string().optional(),
  latitude: z.union([z.number(), z.string()]),
  longitude: z.union([z.number(), z.string()])
})

const OpenMeteoForecastSchema = z.object({
  current: z.object({
    temperature_2m: z.number().finite(),
    weather_code: z.number().finite(),
    is_day: z.number().optional()
  })
})

const OpenMeteoGeocodingSchema = z.object({
  results: z
    .array(
      z.object({
        name: z.string().min(1),
        latitude: z.number().finite(),
        longitude: z.number().finite(),
        country: z.string().optional(),
        admin1: z.string().optional()
      })
    )
    .optional()
})

const MOCK_GLOBAL_CITIES: readonly WeatherCity[] = [
  { name: '東京', subtitle: '日本 · 東京都', latitude: 35.6762, longitude: 139.6503 },
  { name: '大阪', subtitle: '日本 · 大阪府', latitude: 34.6937, longitude: 135.5023 },
  { name: '首爾', subtitle: '南韓 · 首爾特別市', latitude: 37.5665, longitude: 126.978 }
]

interface CachedIpLocation {
  cityName: string
  latitude: number
  longitude: number
  fetchedAt: number
}

export interface WeatherServiceOptions {
  useMockMedia: boolean
  onStateChange: (state: WeatherState) => void
  fetchFn?: typeof fetch
  pollIntervalMs?: number
}

function buildLocationSignature(settings: AppSettings): string {
  if (settings.idleDisplayMode !== 'clock-weather') {
    return 'disabled'
  }
  if (settings.weatherLocationMode === 'custom' && settings.weatherCustomCity) {
    const c = settings.weatherCustomCity
    return `custom:${c.name}:${c.latitude.toFixed(4)}:${c.longitude.toFixed(4)}`
  }
  return 'ip'
}

function mockTemperatureForCity(city: WeatherCity): number {
  // 決定性溫度：依緯度微調（台北約 22°C、台中約 24°C、高雄約 26°C），方便自動化與實測辨識城市切換
  const offset = Math.round((25.033 - city.latitude) * 1.6)
  return Math.max(8, Math.min(35, 22 + offset))
}

export class WeatherService {
  private readonly useMockMedia: boolean
  private readonly onStateChange: (state: WeatherState) => void
  private readonly fetchFn: typeof fetch
  private readonly pollIntervalMs: number

  private state: WeatherState = { ...DEFAULT_WEATHER_STATE }
  private currentSettings: AppSettings | null = null
  private lastLocationSignature = ''
  private cachedIpLocation: CachedIpLocation | null = null
  private pollTimer: NodeJS.Timeout | null = null
  private activeController: AbortController | null = null
  private requestSeq = 0
  private destroyed = false

  constructor(options: WeatherServiceOptions) {
    this.useMockMedia = options.useMockMedia
    this.onStateChange = options.onStateChange
    this.fetchFn = options.fetchFn ?? fetch
    this.pollIntervalMs = options.pollIntervalMs ?? WEATHER_POLL_INTERVAL_MS
  }

  public init(settings: AppSettings): void {
    this.currentSettings = settings
    this.lastLocationSignature = buildLocationSignature(settings)
    this.syncPollingAndRefresh(true)
  }

  public updateSettings(settings: AppSettings): void {
    const nextSig = buildLocationSignature(settings)
    const changed = nextSig !== this.lastLocationSignature
    this.currentSettings = settings
    this.lastLocationSignature = nextSig
    if (changed) {
      this.syncPollingAndRefresh(true)
    }
  }

  public getState(): WeatherState {
    return { ...this.state }
  }

  public async refresh(): Promise<WeatherState> {
    if (this.destroyed || !this.currentSettings) {
      return this.getState()
    }
    if (this.currentSettings.idleDisplayMode !== 'clock-weather') {
      this.emitState({ ...DEFAULT_WEATHER_STATE, status: 'idle' })
      return this.getState()
    }
    if (this.useMockMedia) {
      this.emitMockWeather(this.currentSettings)
      return this.getState()
    }
    await this.fetchLiveWeather(this.currentSettings, true)
    return this.getState()
  }

  public async searchCities(query: string): Promise<WeatherCity[]> {
    const trimmed = query.trim()
    const localTaiwan = matchPresetTaiwanCities(trimmed)

    if (!trimmed) {
      return localTaiwan.slice(0, 8)
    }

    if (this.useMockMedia) {
      const lower = trimmed.toLowerCase()
      const globalMatches = MOCK_GLOBAL_CITIES.filter(
        (c) =>
          c.name.toLowerCase().includes(lower) ||
          (c.subtitle ?? '').toLowerCase().includes(lower)
      )
      return this.dedupeCities([...localTaiwan, ...globalMatches]).slice(0, 8)
    }

    const remote = await this.fetchGeocodingCities(trimmed)
    return this.dedupeCities([...localTaiwan, ...remote]).slice(0, 8)
  }

  public destroy(): void {
    this.destroyed = true
    this.clearPollTimer()
    this.abortActiveFetch()
  }

  private emitState(next: WeatherState): void {
    this.state = next
    this.onStateChange({ ...next })
  }

  private clearPollTimer(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  }

  private abortActiveFetch(): void {
    if (this.activeController) {
      this.activeController.abort()
      this.activeController = null
    }
  }

  private syncPollingAndRefresh(immediate: boolean): void {
    this.clearPollTimer()
    this.abortActiveFetch()

    if (this.destroyed || !this.currentSettings) return

    if (this.currentSettings.idleDisplayMode !== 'clock-weather') {
      this.emitState({ ...DEFAULT_WEATHER_STATE, status: 'idle' })
      return
    }

    if (this.useMockMedia) {
      this.emitMockWeather(this.currentSettings)
      return
    }

    if (immediate) {
      void this.fetchLiveWeather(this.currentSettings, false)
    }

    this.pollTimer = setInterval(() => {
      if (this.destroyed || !this.currentSettings) return
      if (this.currentSettings.idleDisplayMode !== 'clock-weather') return
      void this.fetchLiveWeather(this.currentSettings, false)
    }, this.pollIntervalMs)
  }

  private emitMockWeather(settings: AppSettings): void {
    if (settings.weatherLocationMode === 'custom' && settings.weatherCustomCity) {
      const city = settings.weatherCustomCity
      this.emitState({
        status: 'ready',
        cityName: normalizeCityDisplayName(city.name),
        temperatureC: mockTemperatureForCity(city),
        condition: 'partly-cloudy',
        conditionLabel: '多雲時晴',
        isDay: true,
        locationSource: 'custom',
        updatedAt: Date.now()
      })
      return
    }

    this.emitState({
      status: 'ready',
      cityName: '台北',
      temperatureC: 22,
      condition: 'clear',
      conditionLabel: '晴朗',
      isDay: true,
      locationSource: 'mock',
      updatedAt: Date.now()
    })
  }

  private async fetchLiveWeather(settings: AppSettings, forceBypassIpCache: boolean): Promise<void> {
    this.abortActiveFetch()
    const seq = ++this.requestSeq
    const controller = new AbortController()
    this.activeController = controller

    if (this.state.status !== 'ready') {
      this.emitState({
        ...this.state,
        status: 'loading'
      })
    }

    try {
      let targetLat: number
      let targetLon: number
      let cityName: string
      let locationSource: 'ip' | 'custom'

      if (settings.weatherLocationMode === 'custom' && settings.weatherCustomCity) {
        targetLat = settings.weatherCustomCity.latitude
        targetLon = settings.weatherCustomCity.longitude
        cityName = normalizeCityDisplayName(settings.weatherCustomCity.name)
        locationSource = 'custom'
      } else {
        const ipLoc = await this.resolveIpLocation(controller.signal, forceBypassIpCache)
        if (!ipLoc) {
          if (seq === this.requestSeq && !this.destroyed) {
            this.emitState({
              ...DEFAULT_WEATHER_STATE,
              status: 'unavailable',
              updatedAt: Date.now()
            })
          }
          return
        }
        targetLat = ipLoc.latitude
        targetLon = ipLoc.longitude
        cityName = ipLoc.cityName
        locationSource = 'ip'
      }

      const forecastUrl =
        `https://api.open-meteo.com/v1/forecast` +
        `?latitude=${encodeURIComponent(targetLat.toFixed(4))}` +
        `&longitude=${encodeURIComponent(targetLon.toFixed(4))}` +
        `&current=temperature_2m,weather_code,is_day&timezone=auto`

      const rawForecast = await this.fetchJsonWithTimeout(forecastUrl, controller.signal)
      const parsed = OpenMeteoForecastSchema.safeParse(rawForecast)
      if (!parsed.success) {
        throw new Error('Open-Meteo 回傳格式不符合預期')
      }

      if (seq !== this.requestSeq || this.destroyed) {
        return
      }

      const mapped = mapWmoWeatherCode(parsed.data.current.weather_code)
      this.emitState({
        status: 'ready',
        cityName,
        temperatureC: Math.round(parsed.data.current.temperature_2m),
        condition: mapped.condition,
        conditionLabel: mapped.label,
        isDay: parsed.data.current.is_day !== 0,
        locationSource,
        updatedAt: Date.now()
      })
    } catch {
      if (seq === this.requestSeq && !this.destroyed && !controller.signal.aborted) {
        this.emitState({
          ...DEFAULT_WEATHER_STATE,
          status: 'unavailable',
          updatedAt: Date.now()
        })
      }
    } finally {
      if (this.activeController === controller) {
        this.activeController = null
      }
    }
  }

  private async resolveIpLocation(
    parentSignal: AbortSignal,
    forceRefresh: boolean
  ): Promise<CachedIpLocation | null> {
    const now = Date.now()
    if (
      !forceRefresh &&
      this.cachedIpLocation &&
      now - this.cachedIpLocation.fetchedAt < IP_GEO_CACHE_TTL_MS
    ) {
      return this.cachedIpLocation
    }

    // 主來源：ipwho.is（免費 HTTPS、免金鑰）
    try {
      const data = await this.fetchJsonWithTimeout('https://ipwho.is/', parentSignal)
      const parsed = IpWhoIsSchema.safeParse(data)
      if (parsed.success && parsed.data.success !== false) {
        const resolved: CachedIpLocation = {
          cityName: normalizeCityDisplayName(
            parsed.data.city || parsed.data.region || '目前位置'
          ),
          latitude: parsed.data.latitude,
          longitude: parsed.data.longitude,
          fetchedAt: now
        }
        this.cachedIpLocation = resolved
        return resolved
      }
    } catch {
      if (parentSignal.aborted) return null
    }

    // 備援來源：geojs.io（免費 HTTPS、免金鑰）
    try {
      const data = await this.fetchJsonWithTimeout('https://get.geojs.io/v1/ip/geo.json', parentSignal)
      const parsed = GeoJsSchema.safeParse(data)
      if (parsed.success) {
        const lat = Number(parsed.data.latitude)
        const lon = Number(parsed.data.longitude)
        if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
          const resolved: CachedIpLocation = {
            cityName: normalizeCityDisplayName(
              parsed.data.city || parsed.data.region || '目前位置'
            ),
            latitude: lat,
            longitude: lon,
            fetchedAt: now
          }
          this.cachedIpLocation = resolved
          return resolved
        }
      }
    } catch {
      return this.cachedIpLocation
    }

    return this.cachedIpLocation
  }

  private async fetchGeocodingCities(query: string): Promise<WeatherCity[]> {
    const controller = new AbortController()
    try {
      const url =
        `https://geocoding-api.open-meteo.com/v1/search` +
        `?name=${encodeURIComponent(query)}&count=6&language=zh&format=json`
      const data = await this.fetchJsonWithTimeout(url, controller.signal)
      const parsed = OpenMeteoGeocodingSchema.safeParse(data)
      if (!parsed.success || !parsed.data.results) {
        return []
      }
      return parsed.data.results.map((item) => {
        const displayName = normalizeCityDisplayName(item.name)
        const parts = [item.country, item.admin1]
          .map((p) => (p ? normalizeCityDisplayName(p) : ''))
          .filter((p) => p.length > 0 && p !== displayName)
        return {
          name: displayName,
          subtitle: parts.join(' · '),
          latitude: Math.round(item.latitude * 10000) / 10000,
          longitude: Math.round(item.longitude * 10000) / 10000
        }
      })
    } catch {
      return []
    }
  }

  private async fetchJsonWithTimeout(url: string, parentSignal?: AbortSignal): Promise<unknown> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    const onParentAbort = (): void => controller.abort()
    if (parentSignal) {
      if (parentSignal.aborted) {
        clearTimeout(timer)
        throw new Error('請求已取消')
      }
      parentSignal.addEventListener('abort', onParentAbort, { once: true })
    }

    try {
      const response = await this.fetchFn(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'PureIsland/1.0.0'
        },
        signal: controller.signal
      })
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      return await response.json()
    } finally {
      clearTimeout(timer)
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort)
      }
    }
  }

  private dedupeCities(cities: WeatherCity[]): WeatherCity[] {
    const seen = new Set<string>()
    const result: WeatherCity[] = []
    for (const city of cities) {
      const key = `${city.name.toLowerCase()}|${city.latitude.toFixed(1)}|${city.longitude.toFixed(1)}`
      if (seen.has(key)) continue
      seen.add(key)
      result.push(city)
    }
    return result
  }
}
