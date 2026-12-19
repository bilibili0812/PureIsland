import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type AppSettings, type WeatherState } from '@shared/types'
import { WeatherService } from '../../src/main/weatherService'

function makeJsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body
  } as unknown as Response
}

describe('主程序極簡天氣服務（WeatherService）', () => {
  const activeServices: WeatherService[] = []

  afterEach(() => {
    while (activeServices.length > 0) {
      activeServices.pop()?.destroy()
    }
  })

  it('IP 自動偵測模式應先取得位置再向 Open-Meteo 查詢並轉為台灣繁體城市名', async () => {
    const calledUrls: string[] = []
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      calledUrls.push(url)
      if (url.includes('ipwho.is')) {
        return makeJsonResponse({
          success: true,
          city: 'Taipei City',
          latitude: 25.033,
          longitude: 121.5654
        })
      }
      if (url.includes('api.open-meteo.com')) {
        return makeJsonResponse({
          current: {
            temperature_2m: 23.6,
            weather_code: 2,
            is_day: 1
          }
        })
      }
      throw new Error(`未預期網址：${url}`)
    }) as unknown as typeof fetch

    const updates: WeatherState[] = []
    const service = new WeatherService({
      useMockMedia: false,
      fetchFn: fetchMock,
      pollIntervalMs: 60 * 60 * 1000,
      onStateChange: (s) => updates.push(s)
    })
    activeServices.push(service)

    const settings: AppSettings = {
      ...DEFAULT_SETTINGS,
      idleDisplayMode: 'clock-weather',
      weatherLocationMode: 'ip',
      weatherCustomCity: null
    }
    service.init(settings)
    await vi.waitFor(() => {
      expect(service.getState().status).toBe('ready')
    })

    expect(service.getState()).toMatchObject({
      status: 'ready',
      cityName: '台北',
      temperatureC: 24,
      condition: 'partly-cloudy',
      conditionLabel: '多雲時晴',
      isDay: true,
      locationSource: 'ip'
    })
    expect(calledUrls.some((u) => u.includes('ipwho.is'))).toBe(true)
    expect(calledUrls.some((u) => u.includes('api.open-meteo.com'))).toBe(true)
    expect(updates.length).toBeGreaterThanOrEqual(1)
  })

  it('ipwho.is 失敗時應自動切換至 geojs.io 備援定位', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('ipwho.is')) {
        return makeJsonResponse({ success: false }, false, 503)
      }
      if (url.includes('get.geojs.io')) {
        return makeJsonResponse({
          city: 'Kaohsiung',
          latitude: '22.6273',
          longitude: '120.3014'
        })
      }
      if (url.includes('api.open-meteo.com')) {
        return makeJsonResponse({
          current: { temperature_2m: 27.2, weather_code: 0, is_day: 1 }
        })
      }
      throw new Error(`未預期網址：${url}`)
    }) as unknown as typeof fetch

    const service = new WeatherService({
      useMockMedia: false,
      fetchFn: fetchMock,
      pollIntervalMs: 60 * 60 * 1000,
      onStateChange: () => undefined
    })
    activeServices.push(service)

    service.init({
      ...DEFAULT_SETTINGS,
      idleDisplayMode: 'clock-weather',
      weatherLocationMode: 'ip'
    })

    await vi.waitFor(() => {
      expect(service.getState().status).toBe('ready')
    })
    expect(service.getState()).toMatchObject({
      cityName: '高雄',
      temperatureC: 27,
      condition: 'clear',
      locationSource: 'ip'
    })
  })

  it('自訂城市模式應略過 IP 定位直接查詢指定座標，且離線時靜默退回 unavailable', async () => {
    const calledUrls: string[] = []
    let shouldFail = false
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      calledUrls.push(url)
      if (shouldFail) {
        throw new Error('網路中斷')
      }
      return makeJsonResponse({
        current: { temperature_2m: 19.4, weather_code: 61, is_day: 0 }
      })
    }) as unknown as typeof fetch

    const service = new WeatherService({
      useMockMedia: false,
      fetchFn: fetchMock,
      pollIntervalMs: 60 * 60 * 1000,
      onStateChange: () => undefined
    })
    activeServices.push(service)

    service.init({
      ...DEFAULT_SETTINGS,
      idleDisplayMode: 'clock-weather',
      weatherLocationMode: 'custom',
      weatherCustomCity: {
        name: '台中',
        subtitle: '台灣 · 台中市',
        latitude: 24.1477,
        longitude: 120.6736
      }
    })

    await vi.waitFor(() => {
      expect(service.getState().status).toBe('ready')
    })
    expect(calledUrls.some((u) => u.includes('ipwho.is') || u.includes('geojs'))).toBe(false)
    expect(service.getState()).toMatchObject({
      cityName: '台中',
      temperatureC: 19,
      condition: 'rain',
      isDay: false,
      locationSource: 'custom'
    })

    shouldFail = true
    const afterOffline = await service.refresh()
    expect(afterOffline.status).toBe('unavailable')
    expect(afterOffline.temperatureC).toBeNull()
  })

  it('城市搜尋應合併本機台灣快選與 Open-Meteo Geocoding 並去重', async () => {
    const fetchMock = vi.fn(async () =>
      makeJsonResponse({
        results: [
          {
            name: 'Tokyo',
            country: 'Japan',
            admin1: 'Tokyo',
            latitude: 35.6895,
            longitude: 139.6917
          }
        ]
      })
    ) as unknown as typeof fetch

    const service = new WeatherService({
      useMockMedia: false,
      fetchFn: fetchMock,
      onStateChange: () => undefined
    })
    activeServices.push(service)

    const results = await service.searchCities('Tokyo')
    expect(results.some((c) => c.name === '東京')).toBe(true)

    // 停用天氣模式（僅顯示微時鐘或極簡橫條）時不發出任何天氣查詢
    const fetchMockIdle = vi.fn() as unknown as typeof fetch
    const idleService = new WeatherService({
      useMockMedia: false,
      fetchFn: fetchMockIdle,
      onStateChange: () => undefined
    })
    activeServices.push(idleService)
    idleService.init({ ...DEFAULT_SETTINGS, idleDisplayMode: 'clock' })
    expect(fetchMockIdle).not.toHaveBeenCalled()
    expect(idleService.getState().status).toBe('idle')
  })
})
