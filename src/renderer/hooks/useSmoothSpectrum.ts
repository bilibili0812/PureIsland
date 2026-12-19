import { useEffect, useRef, useState } from 'react'

const REST_THRESHOLD = 0.012
const ATTACK_RATE = 24
const RELEASE_RATE = 11

/**
 * 60fps 平滑阻尼插值頻譜 Hook：
 * - 接收後端 ~30fps 的 8 頻段目標值，透過 requestAnimationFrame 以指數彈簧阻尼平滑追隨
 * - 一旦暫停且所有頻段自然歸零後立即停止 rAF 迴圈，確保待機 CPU 佔用為 0%
 */
export function useSmoothSpectrum(targetBands: number[], playing: boolean): number[] {
  const [smoothed, setSmoothed] = useState<number[]>(() => targetBands.slice(0, 8))
  const currentRef = useRef<number[]>(targetBands.slice(0, 8))
  const targetRef = useRef<number[]>(targetBands.slice(0, 8))
  const playingRef = useRef<boolean>(playing)

  targetRef.current = playing ? targetBands.slice(0, 8) : [0, 0, 0, 0, 0, 0, 0, 0]
  playingRef.current = playing

  useEffect(() => {
    let rafId: number | null = null
    let lastTime = performance.now()

    const step = (now: number): void => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000))
      lastTime = now

      const cur = currentRef.current
      const tgt = targetRef.current
      const next = new Array<number>(8)
      let maxDiff = 0
      let maxLevel = 0

      for (let i = 0; i < 8; i++) {
        const c = cur[i] ?? 0
        const t = tgt[i] ?? 0
        const rate = t > c ? ATTACK_RATE : RELEASE_RATE
        const alpha = 1 - Math.exp(-rate * dt)
        const v = c + (t - c) * alpha
        const clamped = v < 0.002 && !playingRef.current ? 0 : v
        next[i] = clamped
        maxDiff = Math.max(maxDiff, Math.abs(t - clamped))
        maxLevel = Math.max(maxLevel, clamped)
      }

      currentRef.current = next
      setSmoothed(next)

      if (playingRef.current || maxDiff > REST_THRESHOLD || maxLevel > REST_THRESHOLD) {
        rafId = window.requestAnimationFrame(step)
      } else {
        rafId = null
      }
    }

    const needsAnimation =
      playing || currentRef.current.some((v) => v > REST_THRESHOLD)

    if (needsAnimation) {
      rafId = window.requestAnimationFrame(step)
    }

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
      }
    }
  }, [playing, targetBands])

  return smoothed
}
