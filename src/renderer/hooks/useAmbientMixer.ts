import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AmbientSoundEngine,
  DEFAULT_AMBIENT_VOLUMES,
  type AmbientChannelId,
  type AmbientVolumes
} from '@shared/ambientEngine'

export function useAmbientMixer() {
  const engineRef = useRef<AmbientSoundEngine | null>(null)
  if (!engineRef.current) {
    engineRef.current = new AmbientSoundEngine()
  }

  const [volumes, setVolumes] = useState<AmbientVolumes>({ ...DEFAULT_AMBIENT_VOLUMES })
  const [muted, setMuted] = useState(false)
  const [fadeOutOnTimerComplete, setFadeOutOnTimerComplete] = useState(true)

  useEffect(() => {
    const engine = engineRef.current
    return () => {
      engine?.dispose()
    }
  }, [])

  const setChannelVolume = useCallback((channel: AmbientChannelId, value: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(value)))
    engineRef.current?.setChannelVolume(channel, clamped)
    setVolumes((prev) => ({ ...prev, [channel]: clamped }))
    if (clamped > 0) {
      setMuted(false)
    }
  }, [])

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev
      engineRef.current?.setMuted(next)
      return next
    })
  }, [])

  const triggerTimerCompleteFadeOut = useCallback(() => {
    if (!fadeOutOnTimerComplete) return
    engineRef.current?.fadeOutAndStop(1800, () => {
      setMuted(true)
    })
  }, [fadeOutOnTimerComplete])

  const activeCount = muted
    ? 0
    : (Object.values(volumes).filter((v) => v > 0).length)

  return {
    volumes,
    muted,
    activeCount,
    fadeOutOnTimerComplete,
    setFadeOutOnTimerComplete,
    setChannelVolume,
    toggleMute,
    triggerTimerCompleteFadeOut
  }
}
