import React, { useEffect, useState } from 'react'
import { RotateCcw, X } from 'lucide-react'
import {
  detectHotkeyConflict,
  formatAcceleratorForUi,
  formatKeyEventToAccelerator,
  type HotkeyScope
} from '@shared/hotkeys'
import type {
  GlobalHotkeyAction,
  GlobalHotkeyBindings,
  HotkeyStatusEntry,
  LocalHotkeyAction,
  LocalHotkeyBindings
} from '@shared/types'

interface HotkeyRecorderProps {
  scope: HotkeyScope
  action: GlobalHotkeyAction | LocalHotkeyAction
  label: string
  value: string
  defaultValue: string
  globalHotkeys: GlobalHotkeyBindings
  localHotkeys: LocalHotkeyBindings
  registrationStatus?: HotkeyStatusEntry
  onChange: (nextAccelerator: string) => Promise<void>
  onFocusLockChange: (locked: boolean) => void
  onRecordingChange?: (recording: boolean) => void
}

export const HotkeyRecorder: React.FC<HotkeyRecorderProps> = ({
  scope,
  action,
  label,
  value,
  defaultValue,
  globalHotkeys,
  localHotkeys,
  registrationStatus,
  onChange,
  onFocusLockChange,
  onRecordingChange
}) => {
  const [recording, setRecording] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    onRecordingChange?.(recording)
    if (!recording) return
    onFocusLockChange(true)

    const handleKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()

      // 單按 Esc 取消錄製（除非正在錄製 local 的 collapseIsland 且想取消則直接中止）
      if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
        setRecording(false)
        setErrorMsg(null)
        onFocusLockChange(false)
        return
      }

      const formatted = formatKeyEventToAccelerator(event, scope)
      if (!formatted.accelerator) {
        if (formatted.error) {
          setErrorMsg(formatted.error)
        }
        return
      }

      const conflict = detectHotkeyConflict(
        formatted.accelerator,
        scope,
        action,
        globalHotkeys,
        localHotkeys
      )
      if (conflict.hasConflict) {
        setErrorMsg(`與${conflict.conflictLabel}重複，請改按其他組合鍵`)
        return
      }

      setRecording(false)
      setErrorMsg(null)
      onFocusLockChange(false)
      void onChange(formatted.accelerator)
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      onFocusLockChange(false)
    }
  }, [
    recording,
    scope,
    action,
    globalHotkeys,
    localHotkeys,
    onChange,
    onFocusLockChange,
    onRecordingChange
  ])

  const statusBadge =
    scope === 'global' && registrationStatus
      ? registrationStatus.status === 'active'
        ? {
            text: '已生效',
            style: { backgroundColor: 'var(--pi-badge-ok-bg)', color: 'var(--pi-badge-ok-text)' }
          }
        : registrationStatus.status === 'occupied'
          ? {
              text: '已被佔用',
              style: {
                backgroundColor: 'var(--pi-badge-err-bg)',
                color: 'var(--pi-badge-err-text)'
              }
            }
          : {
              text: '已停用',
              style: { backgroundColor: 'var(--pi-subtle-bg)', color: 'var(--pi-text-muted)' }
            }
      : null

  return (
    <div
      data-testid={`hotkey-row-${scope}-${action}`}
      className="rounded-[10px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] px-2.5 py-1.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[11.5px] font-medium text-[var(--pi-text-primary)]">
            {label}
          </span>
          {statusBadge && (
            <span
              data-testid={`hotkey-status-${action}`}
              title={registrationStatus?.message}
              style={statusBadge.style}
              className="shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold"
            >
              {statusBadge.text}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid={`hotkey-btn-${scope}-${action}`}
            onClick={() => {
              setErrorMsg(null)
              setRecording((prev) => !prev)
            }}
            className={`min-w-[92px] rounded-lg px-2 py-1 text-center text-[11px] font-semibold transition ${
              recording
                ? 'bg-sky-600 text-white shadow-sm'
                : value
                  ? 'bg-[var(--pi-subtle-bg)] text-[var(--pi-text-primary)] hover:bg-[var(--pi-subtle-bg-hover)]'
                  : 'bg-[var(--pi-subtle-bg)] text-[var(--pi-text-faint)] hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-primary)]'
            }`}
          >
            {recording ? '請按下組合鍵…' : formatAcceleratorForUi(value)}
          </button>

          {value && (
            <button
              type="button"
              data-testid={`hotkey-clear-${scope}-${action}`}
              onClick={() => {
                setErrorMsg(null)
                setRecording(false)
                void onChange('')
              }}
              title="清除並停用此快捷鍵"
              aria-label={`清除${label}快捷鍵`}
              className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--pi-text-faint)] transition hover:bg-[var(--pi-badge-err-bg)] hover:text-[var(--pi-badge-err-text)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}

          {value !== defaultValue && (
            <button
              type="button"
              data-testid={`hotkey-reset-${scope}-${action}`}
              onClick={() => {
                setErrorMsg(null)
                setRecording(false)
                const conflict = detectHotkeyConflict(
                  defaultValue,
                  scope,
                  action,
                  globalHotkeys,
                  localHotkeys
                )
                if (conflict.hasConflict) {
                  setErrorMsg(`預設快捷鍵與${conflict.conflictLabel}衝突`)
                  return
                }
                void onChange(defaultValue)
              }}
              title="還原此項預設快捷鍵"
              aria-label={`還原${label}預設快捷鍵`}
              className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--pi-text-faint)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <p
          data-testid={`hotkey-error-${scope}-${action}`}
          style={{ color: 'var(--pi-badge-err-text)' }}
          className="mt-1 text-[10.5px] font-medium"
        >
          {errorMsg}
        </p>
      )}
    </div>
  )
}
