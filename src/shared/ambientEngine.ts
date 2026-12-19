/**
 * Web Audio API 程序化極簡環境音混音引擎（零外部音檔依賴）：
 * - 支援 4 種獨立音軌即時合成與獨立音量調整：細雨、粉紅噪音、微風、輕柔咖啡館底噪
 * - 惰性建立 AudioContext：當所有音軌為 0 或靜音時立即斷開節點並關閉 AudioContext，確保待機零耗能
 * - 支援計時結束平順淡出靜音與完整資源釋放，並以最小抽象介面方便 Vitest 進行生命週期單元測試
 */

export type AmbientChannelId = 'rain' | 'pink' | 'wind' | 'cafe'

export const AMBIENT_CHANNEL_ORDER: readonly AmbientChannelId[] = [
  'rain',
  'pink',
  'wind',
  'cafe'
]

export const AMBIENT_CHANNEL_LABELS: Record<AmbientChannelId, string> = {
  rain: '細雨',
  pink: '粉紅噪音',
  wind: '微風',
  cafe: '輕柔咖啡館底噪'
}

export type AmbientVolumes = Record<AmbientChannelId, number>

export const DEFAULT_AMBIENT_VOLUMES: AmbientVolumes = {
  rain: 0,
  pink: 0,
  wind: 0,
  cafe: 0
}

export interface MinimalAudioParam {
  value: number
  setValueAtTime: (value: number, startTime: number) => unknown
  setTargetAtTime: (target: number, startTime: number, timeConstant: number) => unknown
  linearRampToValueAtTime: (value: number, endTime: number) => unknown
  cancelScheduledValues?: (cancelTime: number) => unknown
}

export interface MinimalAudioNode {
  connect: (destination: MinimalAudioNode | MinimalAudioParam) => unknown
  disconnect: () => void
}

export interface MinimalGainNode extends MinimalAudioNode {
  gain: MinimalAudioParam
}

export interface MinimalBiquadFilterNode extends MinimalAudioNode {
  type: BiquadFilterType
  frequency: MinimalAudioParam
  Q: MinimalAudioParam
  gain: MinimalAudioParam
}

export interface MinimalBufferSourceNode extends MinimalAudioNode {
  buffer: AudioBuffer | null
  loop: boolean
  start: (when?: number) => void
  stop: (when?: number) => void
}

export interface MinimalOscillatorNode extends MinimalAudioNode {
  type: OscillatorType
  frequency: MinimalAudioParam
  start: (when?: number) => void
  stop: (when?: number) => void
}

export interface MinimalAudioContext {
  readonly sampleRate: number
  readonly currentTime: number
  readonly state: AudioContextState
  readonly destination: MinimalAudioNode
  createBuffer: (channels: number, length: number, sampleRate: number) => AudioBuffer
  createBufferSource: () => MinimalBufferSourceNode
  createBiquadFilter: () => MinimalBiquadFilterNode
  createGain: () => MinimalGainNode
  createOscillator: () => MinimalOscillatorNode
  resume?: () => Promise<void>
  close: () => Promise<void>
}

interface ChannelGraph {
  channel: AmbientChannelId
  gainNode: MinimalGainNode
  sources: Array<{ stop: () => void }>
  nodes: MinimalAudioNode[]
}

/** 決定性偽亂數，確保合成噪聲緩衝區穩定無突波 */
function createSeededRandom(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
}

function fillPinkNoiseBuffer(ctx: MinimalAudioContext, durationSec: number, seed: number): AudioBuffer {
  const length = Math.max(256, Math.floor(ctx.sampleRate * durationSec))
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
  const rand = createSeededRandom(seed)
  const fadeSamples = Math.min(2048, Math.floor(length / 8))

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    let b0 = 0
    let b1 = 0
    let b2 = 0
    let b3 = 0
    let b4 = 0
    let b5 = 0
    let b6 = 0
    for (let i = 0; i < length; i++) {
      const white = rand() * 2 - 1
      b0 = 0.99886 * b0 + white * 0.0555179
      b1 = 0.99332 * b1 + white * 0.0750759
      b2 = 0.969 * b2 + white * 0.153852
      b3 = 0.8665 * b3 + white * 0.3104856
      b4 = 0.55 * b4 + white * 0.5329522
      b5 = -0.7616 * b5 - white * 0.016898
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11
      b6 = white * 0.115926
      data[i] = Math.max(-0.95, Math.min(0.95, pink))
    }
    // 頭尾平滑交叉淡化，確保循環接縫零爆音
    for (let i = 0; i < fadeSamples; i++) {
      const t = i / fadeSamples
      const head = data[i]
      const tail = data[length - fadeSamples + i]
      data[i] = head * t + tail * (1 - t)
    }
  }
  return buffer
}

function fillRainBuffer(ctx: MinimalAudioContext, durationSec: number): AudioBuffer {
  const length = Math.max(256, Math.floor(ctx.sampleRate * durationSec))
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
  const rand = createSeededRandom(20261219)
  const fadeSamples = Math.min(2048, Math.floor(length / 8))

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    let prev = 0
    for (let i = 0; i < length; i++) {
      const white = rand() * 2 - 1
      // 柔和雨絲底噪 + 偶發細微雨滴質感
      const droplet = rand() > 0.9982 ? (rand() * 2 - 1) * 0.42 : 0
      prev = prev * 0.62 + white * 0.38
      data[i] = Math.max(-0.95, Math.min(0.95, (prev * 0.48 + droplet) * 0.6))
    }
    for (let i = 0; i < fadeSamples; i++) {
      const t = i / fadeSamples
      data[i] = data[i] * t + data[length - fadeSamples + i] * (1 - t)
    }
  }
  return buffer
}

export class AmbientSoundEngine {
  private readonly createContext: () => MinimalAudioContext | null
  private readonly scheduleFn: (cb: () => void, ms: number) => unknown
  private readonly cancelFn: (handle: unknown) => void

  private ctx: MinimalAudioContext | null = null
  private masterGain: MinimalGainNode | null = null
  private readonly graphs = new Map<AmbientChannelId, ChannelGraph>()
  private volumes: AmbientVolumes = { ...DEFAULT_AMBIENT_VOLUMES }
  private muted = false
  private fadeTimer: unknown = null

  constructor(options?: {
    createContext?: () => MinimalAudioContext | null
    scheduleFn?: (cb: () => void, ms: number) => unknown
    cancelFn?: (handle: unknown) => void
  }) {
    this.createContext =
      options?.createContext ??
      (() => {
        if (typeof window === 'undefined') return null
        const Ctor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Ctor) return null
        return new Ctor() as unknown as MinimalAudioContext
      })
    this.scheduleFn = options?.scheduleFn ?? ((cb, ms) => setTimeout(cb, ms))
    this.cancelFn =
      options?.cancelFn ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  }

  public getVolumes(): AmbientVolumes {
    return { ...this.volumes }
  }

  public isMuted(): boolean {
    return this.muted
  }

  public hasActiveContext(): boolean {
    return this.ctx !== null
  }

  public getActiveChannelCount(): number {
    if (this.muted) return 0
    return AMBIENT_CHANNEL_ORDER.filter((id) => this.volumes[id] > 0).length
  }

  public setChannelVolume(channel: AmbientChannelId, volumePercent: number): void {
    const clamped = Math.max(0, Math.min(100, Math.round(volumePercent)))
    this.volumes[channel] = clamped
    this.cancelFadeTimer()

    if (clamped > 0 && this.muted) {
      this.muted = false
    }

    if (this.getActiveChannelCount() === 0) {
      this.teardownAudioGraph()
      return
    }

    const ctx = this.ensureContext()
    if (!ctx) return

    if (clamped === 0) {
      this.teardownChannel(channel)
      return
    }

    const graph = this.ensureChannelGraph(ctx, channel)
    const targetGain = this.volumePercentToGain(channel, clamped)
    graph.gainNode.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.06)
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(0.85, ctx.currentTime, 0.05)
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted
    this.cancelFadeTimer()
    if (muted || this.getActiveChannelCount() === 0) {
      this.teardownAudioGraph()
      return
    }
    const ctx = this.ensureContext()
    if (!ctx) return
    for (const ch of AMBIENT_CHANNEL_ORDER) {
      if (this.volumes[ch] > 0) {
        const graph = this.ensureChannelGraph(ctx, ch)
        graph.gainNode.gain.setTargetAtTime(
          this.volumePercentToGain(ch, this.volumes[ch]),
          ctx.currentTime,
          0.06
        )
      }
    }
  }

  /**
   * 計時結束平順淡出靜音，淡出完畢自動釋放所有音訊節點與 AudioContext
   */
  public fadeOutAndStop(durationMs = 2000, onComplete?: () => void): void {
    this.cancelFadeTimer()
    if (!this.ctx || !this.masterGain) {
      this.muted = true
      onComplete?.()
      return
    }

    const durationSec = Math.max(0.1, durationMs / 1000)
    const now = this.ctx.currentTime
    this.masterGain.gain.cancelScheduledValues?.(now)
    this.masterGain.gain.setValueAtTime(Math.max(0.001, this.masterGain.gain.value), now)
    this.masterGain.gain.linearRampToValueAtTime(0.0001, now + durationSec)

    this.fadeTimer = this.scheduleFn(() => {
      this.fadeTimer = null
      this.muted = true
      this.teardownAudioGraph()
      onComplete?.()
    }, durationMs + 60)
  }

  public dispose(): void {
    this.cancelFadeTimer()
    this.teardownAudioGraph()
  }

  private volumePercentToGain(channel: AmbientChannelId, percent: number): number {
    const normalized = percent / 100
    // 對數聽覺曲線，讓低音量區間微調更細膩
    const curved = normalized * normalized
    const channelScale: Record<AmbientChannelId, number> = {
      rain: 0.38,
      pink: 0.32,
      wind: 0.42,
      cafe: 0.46
    }
    return curved * channelScale[channel]
  }

  private ensureContext(): MinimalAudioContext | null {
    if (this.ctx && this.ctx.state !== 'closed') {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume?.().catch(() => undefined)
      }
      return this.ctx
    }

    const created = this.createContext()
    if (!created) return null

    const master = created.createGain()
    master.gain.setValueAtTime(0.85, created.currentTime)
    master.connect(created.destination)

    this.ctx = created
    this.masterGain = master
    return created
  }

  private ensureChannelGraph(ctx: MinimalAudioContext, channel: AmbientChannelId): ChannelGraph {
    const existing = this.graphs.get(channel)
    if (existing) return existing

    const gainNode = ctx.createGain()
    gainNode.gain.setValueAtTime(0.0001, ctx.currentTime)
    if (this.masterGain) {
      gainNode.connect(this.masterGain)
    }

    const nodes: MinimalAudioNode[] = [gainNode]
    const sources: Array<{ stop: () => void }> = []

    if (channel === 'rain') {
      const src = ctx.createBufferSource()
      src.buffer = fillRainBuffer(ctx, 3.5)
      src.loop = true

      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.setValueAtTime(1450, ctx.currentTime)
      bp.Q.setValueAtTime(0.55, ctx.currentTime)

      const shelf = ctx.createBiquadFilter()
      shelf.type = 'highshelf'
      shelf.frequency.setValueAtTime(4200, ctx.currentTime)
      shelf.gain.setValueAtTime(2.5, ctx.currentTime)

      src.connect(bp)
      bp.connect(shelf)
      shelf.connect(gainNode)
      src.start()

      nodes.push(src, bp, shelf)
      sources.push(src)
    } else if (channel === 'pink') {
      const src = ctx.createBufferSource()
      src.buffer = fillPinkNoiseBuffer(ctx, 3.5, 1001)
      src.loop = true

      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.setValueAtTime(2800, ctx.currentTime)
      lp.Q.setValueAtTime(0.7, ctx.currentTime)

      src.connect(lp)
      lp.connect(gainNode)
      src.start()

      nodes.push(src, lp)
      sources.push(src)
    } else if (channel === 'wind') {
      const src = ctx.createBufferSource()
      src.buffer = fillPinkNoiseBuffer(ctx, 4.0, 2002)
      src.loop = true

      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.setValueAtTime(460, ctx.currentTime)
      bp.Q.setValueAtTime(2.1, ctx.currentTime)

      const lfo = ctx.createOscillator()
      lfo.type = 'sine'
      lfo.frequency.setValueAtTime(0.12, ctx.currentTime)

      const lfoDepth = ctx.createGain()
      lfoDepth.gain.setValueAtTime(190, ctx.currentTime)

      lfo.connect(lfoDepth)
      lfoDepth.connect(bp.frequency)

      src.connect(bp)
      bp.connect(gainNode)
      src.start()
      lfo.start()

      nodes.push(src, bp, lfo, lfoDepth)
      sources.push(src, lfo)
    } else {
      // 輕柔咖啡館底噪：溫暖室內中低頻底噪 + 緩慢呼吸起伏
      const src = ctx.createBufferSource()
      src.buffer = fillPinkNoiseBuffer(ctx, 4.0, 3003)
      src.loop = true

      const warmLp = ctx.createBiquadFilter()
      warmLp.type = 'lowpass'
      warmLp.frequency.setValueAtTime(980, ctx.currentTime)
      warmLp.Q.setValueAtTime(0.8, ctx.currentTime)

      const bodyPeak = ctx.createBiquadFilter()
      bodyPeak.type = 'peaking'
      bodyPeak.frequency.setValueAtTime(340, ctx.currentTime)
      bodyPeak.Q.setValueAtTime(1.1, ctx.currentTime)
      bodyPeak.gain.setValueAtTime(4.0, ctx.currentTime)

      const modGain = ctx.createGain()
      modGain.gain.setValueAtTime(0.85, ctx.currentTime)

      const lfo = ctx.createOscillator()
      lfo.type = 'sine'
      lfo.frequency.setValueAtTime(0.22, ctx.currentTime)

      const lfoDepth = ctx.createGain()
      lfoDepth.gain.setValueAtTime(0.14, ctx.currentTime)

      lfo.connect(lfoDepth)
      lfoDepth.connect(modGain.gain)

      src.connect(warmLp)
      warmLp.connect(bodyPeak)
      bodyPeak.connect(modGain)
      modGain.connect(gainNode)
      src.start()
      lfo.start()

      nodes.push(src, warmLp, bodyPeak, modGain, lfo, lfoDepth)
      sources.push(src, lfo)
    }

    const graph: ChannelGraph = { channel, gainNode, sources, nodes }
    this.graphs.set(channel, graph)
    return graph
  }

  private teardownChannel(channel: AmbientChannelId): void {
    const graph = this.graphs.get(channel)
    if (!graph) return
    this.graphs.delete(channel)

    for (const src of graph.sources) {
      try {
        src.stop()
      } catch {
        // 忽略已停止來源
      }
    }
    for (const node of graph.nodes) {
      try {
        node.disconnect()
      } catch {
        // 忽略已斷線節點
      }
    }
  }

  private teardownAudioGraph(): void {
    for (const ch of Array.from(this.graphs.keys())) {
      this.teardownChannel(ch)
    }
    if (this.masterGain) {
      try {
        this.masterGain.disconnect()
      } catch {
        // 忽略
      }
      this.masterGain = null
    }
    if (this.ctx) {
      const closing = this.ctx
      this.ctx = null
      if (closing.state !== 'closed') {
        void closing.close().catch(() => undefined)
      }
    }
  }

  private cancelFadeTimer(): void {
    if (this.fadeTimer !== null) {
      this.cancelFn(this.fadeTimer)
      this.fadeTimer = null
    }
  }
}
