import React, { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioLines,
  ChevronDown,
  ChevronUp,
  CloudRain,
  Coffee,
  Flame,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Timer as TimerIcon,
  Volume2,
  VolumeX,
  Wind
} from 'lucide-react'
import {
  AMBIENT_CHANNEL_LABELS,
  AMBIENT_CHANNEL_ORDER,
  type AmbientChannelId,
  type AmbientVolumes
} from '@shared/ambientEngine'
import { formatCountdownMs } from '@shared/formatters'
import type { TimerState } from '@shared/types'

const PRESET_MINUTES = [5, 15, 25, 45] as const

const CHANNEL_ICON: Record<AmbientChannelId, React.ReactNode> = {
  rain: <CloudRain className="h-3.5 w-3.5 text-sky-500" />,
  pink: <Radio className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />,
  wind: <Wind className="h-3.5 w-3.5 text-teal-500" />,
  cafe: <Coffee className="h-3.5 w-3.5 text-amber-500" />
}

/**
 * 收合態倒數計時膠囊元件（含細微底部進度條）
 */
export const CollapsedTimerChip: React.FC<{ timer: TimerState }> = ({ timer }) => {
  const [liveRemainingMs, setLiveRemainingMs] = useState(timer.remainingMs)

  useEffect(() => {
    setLiveRemainingMs(timer.remainingMs)
    if (timer.status !== 'running' || timer.targetEndMs === null) {
      return
    }
    const targetEnd = timer.targetEndMs
    const id = window.setInterval(() => {
      setLiveRemainingMs(Math.max(0, targetEnd - Date.now()))
    }, 200)
    return () => window.clearInterval(id)
  }, [timer.status, timer.remainingMs, timer.targetEndMs])

  const ratio =
    timer.totalDurationMs > 0
      ? Math.max(0, Math.min(1, liveRemainingMs / timer.totalDurationMs))
      : 0

  return (
    <div
      data-testid="collapsed-timer-chip"
      className="relative flex shrink-0 items-center gap-1.5 overflow-hidden rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5"
    >
      <TimerIcon className="h-3 w-3 shrink-0 text-sky-500" />
      <span
        data-testid="collapsed-timer-value"
        className="text-[11.5px] font-semibold tabular-nums leading-none text-[var(--pi-text-primary)]"
      >
        {formatCountdownMs(liveRemainingMs)}
      </span>
      <span
        style={{ width: `${(ratio * 100).toFixed(1)}%` }}
        className="pointer-events-none absolute bottom-0 left-0 h-[2px] bg-sky-500/80 transition-[width] duration-200"
      />
    </div>
  )
}

export interface AmbientMixerProps {
  volumes: AmbientVolumes
  muted: boolean
  activeCount: number
  fadeOutOnTimerComplete: boolean
  panelOpen: boolean
  onTogglePanel: () => void
  onChangeVolume: (channel: AmbientChannelId, volume: number) => void
  onToggleMute: () => void
  onChangeFadeOut: (enabled: boolean) => void
}

interface TimerViewProps {
  timer: TimerState
  ambient: AmbientMixerProps
  onStart: (durationMs: number, label?: string) => Promise<void>
  onPause: () => Promise<void>
  onResume: () => Promise<void>
  onReset: () => Promise<void>
  onFocusLockChange: (locked: boolean) => void
}

export const TimerView: React.FC<TimerViewProps> = ({
  timer,
  ambient,
  onStart,
  onPause,
  onResume,
  onReset,
  onFocusLockChange
}) => {
  const [liveRemainingMs, setLiveRemainingMs] = useState<number>(timer.remainingMs)
  const [customMinutes, setCustomMinutes] = useState<string>('25')
  const [customSeconds, setCustomSeconds] = useState<string>('00')
  const [label, setLabel] = useState<string>(timer.label)

  useEffect(() => {
    setLiveRemainingMs(timer.remainingMs)
    if (timer.status !== 'running' || timer.targetEndMs === null) {
      return
    }
    const targetEnd = timer.targetEndMs
    const id = window.setInterval(() => {
      setLiveRemainingMs(Math.max(0, targetEnd - Date.now()))
    }, 150)
    return () => window.clearInterval(id)
  }, [timer.status, timer.remainingMs, timer.targetEndMs])

  useEffect(() => {
    if (timer.label && timer.status !== 'idle') {
      setLabel(timer.label)
    }
  }, [timer.label, timer.status])

  useEffect(() => {
    return () => {
      onFocusLockChange(false)
    }
  }, [onFocusLockChange])

  const parsedCustomDurationMs = (): number => {
    const mins = Math.max(0, Math.min(1440, Number.parseInt(customMinutes || '0', 10) || 0))
    const secs = Math.max(0, Math.min(59, Number.parseInt(customSeconds || '0', 10) || 0))
    const totalMs = (mins * 60 + secs) * 1000
    return totalMs >= 1000 ? totalMs : 60_000
  }

  const isRunning = timer.status === 'running'
  const isPaused = timer.status === 'paused'
  const isCompleted = timer.status === 'completed'
  const isIdle = timer.status === 'idle'

  const shownMs = isIdle ? parsedCustomDurationMs() : liveRemainingMs
  const totalForRing = isIdle ? parsedCustomDurationMs() : Math.max(1000, timer.totalDurationMs)
  const progress = Math.max(0, Math.min(1, shownMs / totalForRing))

  const radius = 48
  const circumference = 2 * Math.PI * radius
  const strokeDashoffset = circumference * (1 - progress)

  const statusText = isRunning
    ? timer.label || '專注倒數中'
    : isPaused
      ? '已暫停'
      : isCompleted
        ? '倒數時間已到'
        : '選擇時長開始'

  const handlePresetClick = (minutes: number): void => {
    setCustomMinutes(String(minutes))
    setCustomSeconds('00')
    if (isIdle || isCompleted) {
      void onStart(minutes * 60 * 1000, label)
    }
  }

  const handlePrimaryAction = (): void => {
    if (isRunning) {
      void onPause()
    } else if (isPaused) {
      void onResume()
    } else {
      void onStart(parsedCustomDurationMs(), label)
    }
  }

  const stats = timer.focusStats

  return (
    <div data-testid="timer-view" className="flex h-full flex-col justify-between gap-2">
      {/* 主倒數操作區 */}
      <div className="flex items-center gap-4 px-0.5 pt-0.5">
        {/* 左側圓環進度指示器 */}
        <div className="relative flex h-[124px] w-[124px] shrink-0 items-center justify-center">
          <svg viewBox="0 0 116 116" className="h-full w-full -rotate-90" aria-hidden="true">
            <circle
              cx="58"
              cy="58"
              r={radius}
              fill="none"
              stroke="var(--pi-ring-track)"
              strokeWidth="5.5"
            />
            <circle
              cx="58"
              cy="58"
              r={radius}
              fill="none"
              stroke={isCompleted ? '#0EA5E9' : 'var(--pi-ring-active)'}
              strokeWidth="5.5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              className="transition-[stroke-dashoffset,stroke] duration-300 ease-out"
            />
          </svg>

          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span
              data-testid="timer-display"
              className="text-[23px] font-bold tracking-tight tabular-nums text-[var(--pi-text-strong)]"
            >
              {formatCountdownMs(shownMs)}
            </span>
            <span
              data-testid="timer-status-text"
              className="mt-0.5 max-w-[86px] truncate text-[10.5px] font-medium text-[var(--pi-text-muted)]"
            >
              {statusText}
            </span>
          </div>
        </div>

        {/* 右側快速預設、自訂時間與控制按鈕 */}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div>
            <p className="mb-1 text-[11px] font-medium text-[var(--pi-text-muted)]">快速預設</p>
            <div className="grid grid-cols-4 gap-1.5">
              {PRESET_MINUTES.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  data-testid={`timer-preset-${mins}`}
                  disabled={isRunning || isPaused}
                  onClick={() => handlePresetClick(mins)}
                  className="rounded-[10px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] py-1.5 text-[11.5px] font-semibold text-[var(--pi-text-primary)] shadow-sm transition hover:bg-[var(--pi-btn-primary-bg)] hover:text-[var(--pi-btn-primary-text)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {mins} 分鐘
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex shrink-0 items-center gap-1 rounded-[10px] border border-[var(--pi-border-strong)] bg-[var(--pi-input-bg)] px-2 py-1">
              <input
                type="number"
                min={0}
                max={1440}
                data-testid="timer-custom-min"
                aria-label="自訂分鐘"
                disabled={isRunning || isPaused}
                value={customMinutes}
                onChange={(e) => setCustomMinutes(e.target.value)}
                onFocus={() => onFocusLockChange(true)}
                onBlur={() => onFocusLockChange(false)}
                className="w-7 bg-transparent text-center text-[12px] font-semibold tabular-nums text-[var(--pi-text-primary)] outline-none disabled:opacity-50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
              <span className="text-[11px] font-semibold text-[var(--pi-text-faint)]">分</span>
              <input
                type="number"
                min={0}
                max={59}
                data-testid="timer-custom-sec"
                aria-label="自訂秒數"
                disabled={isRunning || isPaused}
                value={customSeconds}
                onChange={(e) => setCustomSeconds(e.target.value)}
                onFocus={() => onFocusLockChange(true)}
                onBlur={() => onFocusLockChange(false)}
                className="w-7 bg-transparent text-center text-[12px] font-semibold tabular-nums text-[var(--pi-text-primary)] outline-none disabled:opacity-50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
              <span className="text-[11px] font-semibold text-[var(--pi-text-faint)]">秒</span>
            </div>

            <input
              type="text"
              maxLength={40}
              data-testid="timer-label-input"
              aria-label="計時器標籤"
              placeholder="提醒標籤（如：休息一下）"
              disabled={isRunning || isPaused}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onFocus={() => onFocusLockChange(true)}
              onBlur={() => onFocusLockChange(false)}
              className="min-w-0 flex-1 rounded-[10px] border border-[var(--pi-border-strong)] bg-[var(--pi-input-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--pi-text-primary)] placeholder:text-[var(--pi-text-faint)] outline-none disabled:opacity-50 select-text"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="timer-primary-btn"
              onClick={handlePrimaryAction}
              style={{
                backgroundColor: 'var(--pi-btn-primary-bg)',
                color: 'var(--pi-btn-primary-text)'
              }}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[11px] py-1.5 text-[12.5px] font-semibold shadow-sm transition hover:opacity-90 active:scale-[0.98]"
            >
              {isRunning ? (
                <>
                  <Pause className="h-3.5 w-3.5 fill-current" />
                  暫停倒數
                </>
              ) : isPaused ? (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  繼續倒數
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  開始計時
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="timer-reset-btn"
              onClick={() => void onReset()}
              title="重設計時器"
              aria-label="重設計時器"
              className="inline-flex items-center justify-center gap-1 rounded-[11px] bg-[var(--pi-subtle-bg)] px-3 py-1.5 text-[12px] font-medium text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重設
            </button>
          </div>
        </div>
      </div>

      {/* 專注統計條 + 可摺疊「極簡環境音」入口 */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] px-3 py-1.5">
          <div
            data-testid="focus-stats-bar"
            className="flex min-w-0 items-center gap-2 text-[11px] text-[var(--pi-text-secondary)]"
          >
            <Flame
              className={`h-3.5 w-3.5 shrink-0 ${
                stats.todaySessions > 0 ? 'text-amber-500' : 'text-[var(--pi-text-faint)]'
              }`}
            />
            <span className="truncate font-medium tabular-nums">
              今日專注 <strong className="font-semibold text-[var(--pi-text-strong)]">{stats.todaySessions}</strong> 次 ·{' '}
              <strong className="font-semibold text-[var(--pi-text-strong)]">{stats.todayFocusMinutes}</strong> 分鐘
            </span>
            {stats.streakDays > 0 && (
              <span
                style={{
                  backgroundColor: 'var(--pi-badge-warn-bg)',
                  color: 'var(--pi-badge-warn-text)'
                }}
                className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
              >
                連續 {stats.streakDays} 天
              </span>
            )}
          </div>

          <button
            type="button"
            data-testid="ambient-toggle-btn"
            onClick={ambient.onTogglePanel}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
              ambient.activeCount > 0
                ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)] shadow-sm'
                : 'bg-[var(--pi-subtle-bg)] text-[var(--pi-text-primary)] hover:bg-[var(--pi-subtle-bg-hover)]'
            }`}
          >
            <AudioLines className="h-3 w-3" />
            <span>
              極簡環境音{ambient.activeCount > 0 ? `（${ambient.activeCount}）` : ''}
            </span>
            {ambient.panelOpen ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>
        </div>

        {/* 可摺疊 Web Audio 程序化環境音混音器 */}
        <AnimatePresence initial={false}>
          {ambient.panelOpen && (
            <motion.div
              key="ambient-panel"
              data-testid="ambient-mixer-panel"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg-strong)] px-3 py-2"
            >
              <div className="grid grid-cols-2 gap-x-3.5 gap-y-2">
                {AMBIENT_CHANNEL_ORDER.map((channel) => {
                  const val = ambient.volumes[channel]
                  return (
                    <div key={channel} className="min-w-0">
                      <div className="mb-0.5 flex items-center justify-between gap-1 text-[11px]">
                        <span className="flex min-w-0 items-center gap-1 font-medium text-[var(--pi-text-primary)]">
                          {CHANNEL_ICON[channel]}
                          <span className="truncate">{AMBIENT_CHANNEL_LABELS[channel]}</span>
                        </span>
                        <span className="shrink-0 text-[10.5px] font-semibold tabular-nums text-[var(--pi-text-muted)]">
                          {val}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        data-testid={`ambient-slider-${channel}`}
                        aria-label={`${AMBIENT_CHANNEL_LABELS[channel]}音量`}
                        value={val}
                        onChange={(e) => ambient.onChangeVolume(channel, Number(e.target.value))}
                        className="pure-slider w-full"
                      />
                    </div>
                  )
                })}
              </div>

              <div className="mt-2 flex items-center justify-between border-t border-[var(--pi-divider)] pt-1.5 text-[11px]">
                <label className="flex cursor-pointer items-center gap-1.5 text-[var(--pi-text-secondary)]">
                  <input
                    type="checkbox"
                    data-testid="ambient-fadeout-checkbox"
                    checked={ambient.fadeOutOnTimerComplete}
                    onChange={(e) => ambient.onChangeFadeOut(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-sky-500"
                  />
                  <span>計時結束自動淡出靜音</span>
                </label>

                <button
                  type="button"
                  data-testid="ambient-mute-btn"
                  onClick={ambient.onToggleMute}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 font-medium text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)]"
                >
                  {ambient.muted ? (
                    <>
                      <VolumeX className="h-3 w-3 text-rose-500" />
                      已靜音
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3 w-3" />
                      靜音全部
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
