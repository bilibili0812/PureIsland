import { describe, expect, it, vi } from 'vitest'
import {
  AmbientSoundEngine,
  type MinimalAudioContext,
  type MinimalAudioParam,
  type MinimalBiquadFilterNode,
  type MinimalBufferSourceNode,
  type MinimalGainNode,
  type MinimalOscillatorNode
} from '@shared/ambientEngine'

function createFakeAudioContextFactory() {
  const stats = {
    createdContexts: 0,
    closedContexts: 0,
    activeNodes: 0,
    disconnectedNodes: 0,
    startedSources: 0,
    stoppedSources: 0,
    linearRamps: [] as Array<{ value: number; endTime: number }>
  }

  const makeParam = (initial = 0): MinimalAudioParam => ({
    value: initial,
    setValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn((value: number, endTime: number) => {
      stats.linearRamps.push({ value, endTime })
    }),
    cancelScheduledValues: vi.fn()
  })

  const makeNode = () => {
    stats.activeNodes += 1
    return {
      connect: vi.fn(),
      disconnect: vi.fn(() => {
        stats.disconnectedNodes += 1
      })
    }
  }

  const factory = (): MinimalAudioContext => {
    stats.createdContexts += 1
    let state: AudioContextState = 'running'

    return {
      sampleRate: 24000,
      currentTime: 1.0,
      get state() {
        return state
      },
      destination: { connect: vi.fn(), disconnect: vi.fn() },
      createBuffer: (channels: number, length: number) => {
        const channelArrays = Array.from({ length: channels }, () => new Float32Array(length))
        return {
          getChannelData: (ch: number) => channelArrays[ch]
        } as unknown as AudioBuffer
      },
      createBufferSource: (): MinimalBufferSourceNode => {
        const base = makeNode()
        return {
          ...base,
          buffer: null,
          loop: false,
          start: vi.fn(() => {
            stats.startedSources += 1
          }),
          stop: vi.fn(() => {
            stats.stoppedSources += 1
          })
        }
      },
      createBiquadFilter: (): MinimalBiquadFilterNode => ({
        ...makeNode(),
        type: 'lowpass',
        frequency: makeParam(1000),
        Q: makeParam(1),
        gain: makeParam(0)
      }),
      createGain: (): MinimalGainNode => ({
        ...makeNode(),
        gain: makeParam(0.85)
      }),
      createOscillator: (): MinimalOscillatorNode => {
        const base = makeNode()
        return {
          ...base,
          type: 'sine',
          frequency: makeParam(0.2),
          start: vi.fn(() => {
            stats.startedSources += 1
          }),
          stop: vi.fn(() => {
            stats.stoppedSources += 1
          })
        }
      },
      resume: vi.fn(async () => {
        state = 'running'
      }),
      close: vi.fn(async () => {
        state = 'closed'
        stats.closedContexts += 1
      })
    }
  }

  return { factory, stats }
}

describe('Web Audio 極簡環境音混音引擎生命週期與資源釋放（AmbientSoundEngine）', () => {
  it('惰性建立 AudioContext，全部音軌歸零後應立即停止並釋放所有節點與 Context', () => {
    const { factory, stats } = createFakeAudioContextFactory()
    const engine = new AmbientSoundEngine({ createContext: factory })

    // 初始待機狀態不建立任何 AudioContext
    expect(engine.hasActiveContext()).toBe(false)
    expect(stats.createdContexts).toBe(0)

    // 開啟四種獨立環境音軌
    engine.setChannelVolume('rain', 50)
    engine.setChannelVolume('pink', 30)
    engine.setChannelVolume('wind', 40)
    engine.setChannelVolume('cafe', 25)

    expect(engine.hasActiveContext()).toBe(true)
    expect(engine.getActiveChannelCount()).toBe(4)
    expect(stats.createdContexts).toBe(1)
    expect(stats.startedSources).toBe(6) // 4 個 buffer source + wind/cafe 2 個 LFO

    // 全部調回 0% -> 必須完整停止來源、斷開全部節點並關閉 AudioContext
    engine.setChannelVolume('rain', 0)
    engine.setChannelVolume('pink', 0)
    engine.setChannelVolume('wind', 0)
    engine.setChannelVolume('cafe', 0)

    expect(engine.hasActiveContext()).toBe(false)
    expect(engine.getActiveChannelCount()).toBe(0)
    expect(stats.stoppedSources).toBe(stats.startedSources)
    expect(stats.disconnectedNodes).toBe(stats.activeNodes)
    expect(stats.closedContexts).toBe(1)
  })

  it('計時結束自動淡出應平滑線性降低主增益，完成後自動釋放音訊資源並進入靜音', () => {
    vi.useFakeTimers()
    const { factory, stats } = createFakeAudioContextFactory()
    const engine = new AmbientSoundEngine({ createContext: factory })

    engine.setChannelVolume('rain', 60)
    engine.setChannelVolume('cafe', 45)
    expect(engine.hasActiveContext()).toBe(true)

    const onDone = vi.fn()
    engine.fadeOutAndStop(1500, onDone)

    // 驗證確實排程線性淡出至極低增益
    expect(stats.linearRamps.length).toBeGreaterThanOrEqual(1)
    expect(stats.linearRamps[0].value).toBeLessThan(0.001)
    expect(onDone).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1600)
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(engine.isMuted()).toBe(true)
    expect(engine.hasActiveContext()).toBe(false)
    expect(stats.closedContexts).toBe(1)
    expect(stats.stoppedSources).toBe(stats.startedSources)

    vi.useRealTimers()
  })

  it('靜音與恢復播放、以及 dispose 卸載釋放皆不得洩漏資源', () => {
    const { factory, stats } = createFakeAudioContextFactory()
    const engine = new AmbientSoundEngine({ createContext: factory })

    engine.setChannelVolume('wind', 70)
    expect(stats.createdContexts).toBe(1)

    engine.setMuted(true)
    expect(engine.hasActiveContext()).toBe(false)
    expect(stats.closedContexts).toBe(1)

    engine.setMuted(false)
    expect(engine.hasActiveContext()).toBe(true)
    expect(stats.createdContexts).toBe(2)

    engine.dispose()
    expect(engine.hasActiveContext()).toBe(false)
    expect(stats.closedContexts).toBe(2)
    expect(stats.disconnectedNodes).toBe(stats.activeNodes)
  })
})
