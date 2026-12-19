import { useCallback, useEffect, useRef } from 'react'

/**
 * 使用 Web Audio API 即時合成溫和悅耳的和弦提示音（無需外部音檔），
 * 並於播放結束或元件卸載時自動釋放資源。
 */
export function useAudioChime() {
  const ctxRef = useRef<AudioContext | null>(null)
  const cleanupTimerRef = useRef<number | null>(null)

  const closeContext = useCallback(() => {
    if (cleanupTimerRef.current !== null) {
      window.clearTimeout(cleanupTimerRef.current)
      cleanupTimerRef.current = null
    }
    const ctx = ctxRef.current
    ctxRef.current = null
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    return () => {
      closeContext()
    }
  }, [closeContext])

  const playChime = useCallback(() => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) return

      closeContext()
      const ctx = new AudioCtx()
      ctxRef.current = ctx
      const now = ctx.currentTime

      // 柔和的 Cmaj9 分解和弦（C5 - E5 - G5 - B5 - D6）
      const notes = [
        { freq: 523.25, offset: 0.0, peak: 0.14, decay: 0.9 },
        { freq: 659.25, offset: 0.11, peak: 0.12, decay: 0.95 },
        { freq: 783.99, offset: 0.22, peak: 0.11, decay: 1.05 },
        { freq: 987.77, offset: 0.34, peak: 0.085, decay: 1.2 },
        { freq: 1174.66, offset: 0.46, peak: 0.065, decay: 1.35 }
      ]

      for (const note of notes) {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(note.freq, now + note.offset)

        gain.gain.setValueAtTime(0.0001, now + note.offset)
        gain.gain.linearRampToValueAtTime(note.peak, now + note.offset + 0.03)
        gain.gain.exponentialRampToValueAtTime(0.0001, now + note.offset + note.decay)

        osc.connect(gain)
        gain.connect(ctx.destination)

        osc.start(now + note.offset)
        osc.stop(now + note.offset + note.decay + 0.05)
      }

      cleanupTimerRef.current = window.setTimeout(() => {
        closeContext()
      }, 2200)
    } catch {
      // 無音訊裝置環境下靜默略過
    }
  }, [closeContext])

  return { playChime }
}
