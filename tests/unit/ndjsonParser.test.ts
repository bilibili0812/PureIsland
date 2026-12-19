import { describe, expect, it } from 'vitest'
import { NdjsonLineParser } from '../../src/main/mediaService'

describe('NDJSON 串流解析器（NdjsonLineParser）', () => {
  it('能正確組合任意斷包與多位元組 UTF-8 中文切分的 JSON 訊息', () => {
    const parser = new NdjsonLineParser()
    const payload = JSON.stringify({
      type: 'media',
      hasMedia: true,
      track: {
        title: '清晨白霧與微風',
        artist: '林深',
        album: '靜謐日光',
        sourceApp: 'Spotify',
        thumbnailDataUrl: null,
        status: 'playing',
        positionSec: 42.5,
        durationSec: 210,
        canPlay: true,
        canPause: true,
        canNext: true,
        canPrevious: true,
        canSeek: true,
        updatedAt: 1700000000000
      }
    })
    const fullBuffer = Buffer.from(`${payload}\n`, 'utf-8')

    // 刻意以 5 位元組為單位切碎，必定切在 UTF-8 中文字元中間
    const collectedMessages = []
    const collectedErrors = []
    for (let offset = 0; offset < fullBuffer.length; offset += 5) {
      const slice = fullBuffer.subarray(offset, offset + 5)
      const res = parser.push(slice)
      collectedMessages.push(...res.messages)
      collectedErrors.push(...res.errors)
    }

    expect(collectedErrors).toHaveLength(0)
    expect(collectedMessages).toHaveLength(1)
    expect(collectedMessages[0]).toMatchObject({
      type: 'media',
      hasMedia: true,
      track: {
        title: '清晨白霧與微風',
        artist: '林深',
        sourceApp: 'Spotify'
      }
    })
  })

  it('遇到毀損 JSON 與不符 Schema 的行應記錄錯誤且不中斷後續有效訊息', () => {
    const parser = new NdjsonLineParser()
    const stream = [
      '',
      '{not-valid-json',
      JSON.stringify({ type: 'unknown-type', foo: 'bar' }),
      JSON.stringify({ type: 'spectrum', bands: [0.1, 0.4, 0.7, 0.5, 0.3, 0.2, 0.15, 0.1] }),
      JSON.stringify({ type: 'fullscreen', isFullscreen: true })
    ].join('\r\n') + '\r\n'

    const res = parser.push(stream)
    expect(res.errors).toHaveLength(2)
    expect(res.messages).toHaveLength(2)
    expect(res.messages[0]).toEqual({
      type: 'spectrum',
      bands: [0.1, 0.4, 0.7, 0.5, 0.3, 0.2, 0.15, 0.1]
    })
    expect(res.messages[1]).toEqual({
      type: 'fullscreen',
      isFullscreen: true
    })
  })

  it('flush 應正確解析串流結尾缺少換行符的最後一筆訊息', () => {
    const parser = new NdjsonLineParser()
    const first = parser.push(JSON.stringify({ type: 'status', ready: true, message: '就緒' }))
    expect(first.messages).toHaveLength(0)

    const flushed = parser.flush()
    expect(flushed.errors).toHaveLength(0)
    expect(flushed.messages).toEqual([{ type: 'status', ready: true, message: '就緒' }])
  })

  it('應正確解析分程式混音、輸出裝置、麥克風靜音、全螢幕行程名與硬體微遙測訊息', () => {
    const parser = new NdjsonLineParser()
    const stream =
      [
        JSON.stringify({
          type: 'audio-sessions',
          sessions: [
            { pid: 1001, sessionId: '1001:0', name: 'Google Chrome', volume: 85, muted: false },
            { pid: 2002, sessionId: '2002:1', name: 'Discord', volume: 55, muted: true }
          ]
        }),
        JSON.stringify({
          type: 'audio-devices',
          devices: [{ id: 'dev-1', name: '純白耳機', isDefault: true }],
          canSwitch: true,
          message: null
        }),
        JSON.stringify({
          type: 'mic',
          muted: true,
          available: true,
          deviceName: '電容麥克風'
        }),
        JSON.stringify({
          type: 'fullscreen',
          isFullscreen: true,
          processName: 'VALORANT.exe',
          windowTitle: 'VALORANT'
        }),
        JSON.stringify({
          type: 'telemetry',
          cpuPercent: 14.5,
          memoryPercent: 52.1,
          memoryUsedGb: 16.7,
          memoryTotalGb: 32.0,
          netDownBytesPerSec: 120000,
          netUpBytesPerSec: 25000,
          gpuTempC: 48,
          gpuLoadPercent: 19
        })
      ].join('\n') + '\n'

    const res = parser.push(stream)
    expect(res.errors).toEqual([])
    expect(res.messages).toHaveLength(5)
    expect(res.messages[0]).toMatchObject({ type: 'audio-sessions' })
    expect(res.messages[2]).toMatchObject({ type: 'mic', muted: true, deviceName: '電容麥克風' })
    expect(res.messages[3]).toMatchObject({
      type: 'fullscreen',
      isFullscreen: true,
      processName: 'VALORANT.exe'
    })
    expect(res.messages[4]).toMatchObject({ type: 'telemetry', cpuPercent: 14.5, gpuTempC: 48 })
  })

  it('應正確解析頂端拖放感應、電源狀態與藍牙音訊裝置事件', () => {
    const parser = new NdjsonLineParser()
    const stream =
      [
        JSON.stringify({ type: 'drag-approach', phase: 'enter', cursorX: 960, cursorY: 12 }),
        JSON.stringify({
          type: 'power-status',
          hasBattery: true,
          onAc: false,
          batteryPercent: 14,
          isCharging: false
        }),
        JSON.stringify({
          type: 'bluetooth-event',
          event: 'connected',
          deviceName: 'AirPods Pro',
          batteryPercent: 88
        })
      ].join('\n') + '\n'

    const res = parser.push(stream)
    expect(res.errors).toEqual([])
    expect(res.messages).toHaveLength(3)
    expect(res.messages[0]).toMatchObject({ type: 'drag-approach', phase: 'enter' })
    expect(res.messages[1]).toMatchObject({
      type: 'power-status',
      hasBattery: true,
      batteryPercent: 14
    })
    expect(res.messages[2]).toMatchObject({
      type: 'bluetooth-event',
      event: 'connected',
      deviceName: 'AirPods Pro',
      batteryPercent: 88
    })
  })

  it('應正確解析包含多媒體來源工作階段清單（sessions）的 media 訊息', () => {
    const parser = new NdjsonLineParser()
    const payload =
      JSON.stringify({
        type: 'media',
        hasMedia: true,
        activeSessionKey: 'chrome.exe',
        selectedSessionKey: 'chrome.exe',
        sessions: [
          {
            sessionKey: 'chrome.exe',
            sourceApp: 'Google Chrome',
            title: '不該',
            artist: '周杰倫',
            status: 'playing',
            isActive: true
          },
          {
            sessionKey: 'spotify.exe',
            sourceApp: 'Spotify',
            title: '晴天',
            artist: '周杰倫',
            status: 'paused',
            isActive: false
          }
        ],
        track: {
          title: '不該',
          artist: '周杰倫',
          album: '',
          sourceApp: 'Google Chrome',
          thumbnailDataUrl: null,
          status: 'playing',
          positionSec: 96,
          durationSec: 290,
          canPlay: true,
          canPause: true,
          canNext: true,
          canPrevious: true,
          canSeek: true,
          updatedAt: 1700000001000
        }
      }) + '\n'

    const res = parser.push(payload)
    expect(res.errors).toEqual([])
    expect(res.messages).toHaveLength(1)
    expect(res.messages[0]).toMatchObject({
      type: 'media',
      activeSessionKey: 'chrome.exe',
      selectedSessionKey: 'chrome.exe',
      sessions: [
        expect.objectContaining({ sessionKey: 'chrome.exe', isActive: true }),
        expect.objectContaining({ sessionKey: 'spotify.exe', isActive: false })
      ]
    })
  })
})
