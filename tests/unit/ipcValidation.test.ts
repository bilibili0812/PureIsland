import { describe, expect, it } from 'vitest'
import { IPC_CHANNELS } from '@shared/types'
import { IPC_VALIDATION_SCHEMAS, parseIpcPayload } from '../../src/main/ipcHandlers'

describe('IPC 通道 zod 參數驗證器', () => {
  it('應接受所有合法 IPC 參數', () => {
    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.WINDOW_SET_IGNORE_MOUSE],
        { ignore: true },
        IPC_CHANNELS.WINDOW_SET_IGNORE_MOUSE
      )
    ).toEqual({ ignore: true })

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.MEDIA_CONTROL],
        { action: 'seek', positionSec: 95.5 },
        IPC_CHANNELS.MEDIA_CONTROL
      )
    ).toEqual({ action: 'seek', positionSec: 95.5 })

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.MEDIA_SELECT_SESSION],
        { sessionKey: 'spotify.exe' },
        IPC_CHANNELS.MEDIA_SELECT_SESSION
      )
    ).toEqual({ sessionKey: 'spotify.exe' })

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.MEDIA_SELECT_SESSION],
        { sessionKey: null },
        IPC_CHANNELS.MEDIA_SELECT_SESSION
      )
    ).toEqual({ sessionKey: null })

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.WEATHER_SEARCH_CITY],
        { query: '台中' },
        IPC_CHANNELS.WEATHER_SEARCH_CITY
      )
    ).toEqual({ query: '台中' })

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.TIMER_START],
        { durationMs: 5 * 60 * 1000, label: '喝水休息' },
        IPC_CHANNELS.TIMER_START
      )
    ).toEqual({ durationMs: 300_000, label: '喝水休息' })

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.SETTINGS_UPDATE],
        {
          glassOpacity: 0.9,
          glassBlurPx: 28,
          idleTranslucentEnabled: true,
          idleOpacity: 0.48,
          idleDisplayMode: 'clock-weather',
          idleClock24Hour: true,
          idleClockShowDate: true,
          weatherLocationMode: 'custom',
          weatherCustomCity: {
            name: '台中',
            subtitle: '台灣 · 台中市',
            latitude: 24.1477,
            longitude: 120.6736
          },
          youtubeSubtitlesFallbackEnabled: true,
          customPosition: { displayId: 1, relativeX: 200, relativeY: 120 },
          autoCollapseDelayMs: 260,
          clipboardWatcherEnabled: true
        },
        IPC_CHANNELS.SETTINGS_UPDATE
      )
    ).toEqual({
      glassOpacity: 0.9,
      glassBlurPx: 28,
      idleTranslucentEnabled: true,
      idleOpacity: 0.48,
      idleDisplayMode: 'clock-weather',
      idleClock24Hour: true,
      idleClockShowDate: true,
      weatherLocationMode: 'custom',
      weatherCustomCity: {
        name: '台中',
        subtitle: '台灣 · 台中市',
        latitude: 24.1477,
        longitude: 120.6736
      },
      youtubeSubtitlesFallbackEnabled: true,
      customPosition: { displayId: 1, relativeX: 200, relativeY: 120 },
      autoCollapseDelayMs: 260,
      clipboardWatcherEnabled: true
    })

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.WINDOW_DRAG_MOVE],
        undefined,
        IPC_CHANNELS.WINDOW_DRAG_MOVE
      )
    ).toBeUndefined()

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.WINDOW_DRAG_MOVE],
        {},
        IPC_CHANNELS.WINDOW_DRAG_MOVE
      )
    ).toEqual({})

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.VOLUME_ADJUST],
        { delta: -2 },
        IPC_CHANNELS.VOLUME_ADJUST
      )
    ).toEqual({ delta: -2 })

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.CLIPBOARD_ACCEPT_SUGGESTION],
        { id: 'clip-123' },
        IPC_CHANNELS.CLIPBOARD_ACCEPT_SUGGESTION
      )
    ).toEqual({ id: 'clip-123' })

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.LIVE_SIMULATE_POWER],
        { kind: 'low-battery', batteryPercent: 12 },
        IPC_CHANNELS.LIVE_SIMULATE_POWER
      )
    ).toEqual({ kind: 'low-battery', batteryPercent: 12 })

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.LIVE_SIMULATE_BLUETOOTH],
        { deviceName: 'AirPods Pro', batteryPercent: 86 },
        IPC_CHANNELS.LIVE_SIMULATE_BLUETOOTH
      )
    ).toEqual({ deviceName: 'AirPods Pro', batteryPercent: 86 })

    expect(
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.LIVE_SIMULATE_DRAG_APPROACH],
        { phase: 'enter' },
        IPC_CHANNELS.LIVE_SIMULATE_DRAG_APPROACH
      )
    ).toEqual({ phase: 'enter' })
  })

  it('應拒絕非法或越界的 IPC 參數並回傳中文錯誤說明', () => {
    // seek 未附帶 positionSec
    expect(() =>
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.MEDIA_CONTROL],
        { action: 'seek' },
        IPC_CHANNELS.MEDIA_CONTROL
      )
    ).toThrow(/參數驗證失敗/)

    expect(() =>
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.MEDIA_SELECT_SESSION],
        { sessionKey: '   ' },
        IPC_CHANNELS.MEDIA_SELECT_SESSION
      )
    ).toThrow(/參數驗證失敗/)

    // 空陣列與空白字串
    expect(() =>
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.SHELF_ADD_FILES],
        { filePaths: [] },
        IPC_CHANNELS.SHELF_ADD_FILES
      )
    ).toThrow(/參數驗證失敗/)

    expect(() =>
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.SHELF_ADD_TEXT],
        { text: '   ' },
        IPC_CHANNELS.SHELF_ADD_TEXT
      )
    ).toThrow(/參數驗證失敗/)

    // 不合規的網址
    expect(() =>
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.SHELF_OPEN_URL],
        { url: 'not-a-url' },
        IPC_CHANNELS.SHELF_OPEN_URL
      )
    ).toThrow(/參數驗證失敗/)

    // 計時器低於 1 秒
    expect(() =>
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.TIMER_START],
        { durationMs: 200 },
        IPC_CHANNELS.TIMER_START
      )
    ).toThrow(/參數驗證失敗/)

    // 毛玻璃不透明度與待機透明度超出範圍
    expect(() =>
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.SETTINGS_UPDATE],
        { glassOpacity: 1.5 },
        IPC_CHANNELS.SETTINGS_UPDATE
      )
    ).toThrow(/參數驗證失敗/)

    expect(() =>
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.SETTINGS_UPDATE],
        { idleOpacity: 0.1 },
        IPC_CHANNELS.SETTINGS_UPDATE
      )
    ).toThrow(/待機透明度不可低於/)

    // 音量單次調整超出範圍（須為 -20..20 整數）
    expect(() =>
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.VOLUME_ADJUST],
        { delta: 50 },
        IPC_CHANNELS.VOLUME_ADJUST
      )
    ).toThrow(/參數驗證失敗/)

    // 確認所有錯誤訊息皆為繁體中文而非英文預設訊息
    expect(() =>
      parseIpcPayload(
        IPC_VALIDATION_SCHEMAS[IPC_CHANNELS.WINDOW_SET_IGNORE_MOUSE],
        { ignore: 'yes' },
        IPC_CHANNELS.WINDOW_SET_IGNORE_MOUSE
      )
    ).toThrow(/格式或數值不符合規格/)
  })
})
