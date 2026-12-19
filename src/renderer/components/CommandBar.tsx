import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Calculator,
  Check,
  Command,
  CornerDownLeft,
  FileEdit,
  Music,
  Palette,
  Scale,
  Search,
  Sparkles,
  Timer
} from 'lucide-react'
import { parseCommandBarQuery, type CommandResultItem } from '@shared/commandEngine'

interface CommandBarProps {
  onExecute: (item: CommandResultItem) => Promise<{ copied?: boolean; feedback?: string }>
  onClose: () => void
  onResultCountChange?: (count: number) => void
}

const ResultIcon: React.FC<{ item: CommandResultItem }> = ({ item }) => {
  if (item.kind === 'color') {
    return (
      <span
        data-testid="command-color-swatch"
        style={{ backgroundColor: item.swatchHex }}
        className="h-6 w-6 shrink-0 rounded-lg border border-[var(--pi-border-strong)] shadow-inner"
      />
    )
  }

  const cls = 'h-4 w-4'
  const wrap =
    'flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-[var(--pi-subtle-bg)] text-[var(--pi-text-secondary)]'

  switch (item.kind) {
    case 'calc':
      return (
        <div className={wrap}>
          <Calculator className={cls} />
        </div>
      )
    case 'unit':
      return (
        <div className={wrap}>
          <Scale className={cls} />
        </div>
      )
    case 'timer':
      return (
        <div
          style={{ backgroundColor: 'var(--pi-badge-info-bg)', color: 'var(--pi-badge-info-text)' }}
          className={wrap}
        >
          <Timer className={cls} />
        </div>
      )
    case 'note':
      return (
        <div
          style={{ backgroundColor: 'var(--pi-badge-warn-bg)', color: 'var(--pi-badge-warn-text)' }}
          className={wrap}
        >
          <FileEdit className={cls} />
        </div>
      )
    case 'media':
      return (
        <div className={wrap}>
          <Music className={cls} />
        </div>
      )
    default:
      return (
        <div className={wrap}>
          <Sparkles className={cls} />
        </div>
      )
  }
}

export const CommandBar: React.FC<CommandBarProps> = ({
  onExecute,
  onClose,
  onResultCountChange
}) => {
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [feedback, setFeedback] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const closeTimerRef = useRef<number | null>(null)

  const results = useMemo(() => parseCommandBarQuery(query), [query])

  useEffect(() => {
    onResultCountChange?.(results.length)
  }, [results.length, onResultCountChange])

  useEffect(() => {
    setSelectedIndex(0)
  }, [query])

  useEffect(() => {
    inputRef.current?.focus()
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current)
      }
    }
  }, [])

  const runItem = async (item: CommandResultItem): Promise<void> => {
    const res = await onExecute(item)
    if (res.copied || res.feedback) {
      setFeedback(res.feedback ?? '已複製結果')
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current)
      }
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null
        setFeedback(null)
        onClose()
      }, 620)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSelectedIndex((prev) => (results.length > 0 ? (prev + 1) % results.length : 0))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setSelectedIndex((prev) =>
        results.length > 0 ? (prev - 1 + results.length) % results.length : 0
      )
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const current = results[selectedIndex]
      if (current) {
        void runItem(current)
      }
    }
  }

  return (
    <div data-testid="command-bar" className="flex h-full w-full flex-col p-2.5">
      {/* 單行極簡指令輸入框 */}
      <div className="flex shrink-0 items-center gap-2.5 rounded-[14px] border border-[var(--pi-border-strong)] bg-[var(--pi-input-bg)] px-3 py-2 shadow-sm">
        <Search className="h-4 w-4 shrink-0 text-[var(--pi-text-muted)]" />
        <input
          ref={inputRef}
          type="text"
          data-testid="command-bar-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="輸入算式、單位換算、#色碼，或 t 25 / n 筆記…"
          aria-label="神速指令列輸入框"
          className="min-w-0 flex-1 bg-transparent text-[13.5px] font-medium text-[var(--pi-text-strong)] placeholder:text-[var(--pi-text-faint)] outline-none select-text"
        />

        {feedback ? (
          <span
            data-testid="command-bar-feedback"
            style={{ backgroundColor: 'var(--pi-badge-ok-bg)', color: 'var(--pi-badge-ok-text)' }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
          >
            <Check className="h-3 w-3" />
            {feedback}
          </span>
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--pi-subtle-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--pi-text-muted)]">
            <Command className="h-2.5 w-2.5" />
            Esc 關閉
          </span>
        )}
      </div>

      {/* 即時運算與指令預覽列表 */}
      {results.length > 0 && (
        <div
          data-testid="command-bar-results"
          className="pure-scroll mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5"
        >
          {results.map((item, idx) => {
            const active = idx === selectedIndex
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`command-result-${idx}`}
                data-result-kind={item.kind}
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => void runItem(item)}
                className={`flex w-full items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-left transition ${
                  active
                    ? 'bg-[var(--pi-subtle-bg-hover)] text-[var(--pi-text-strong)]'
                    : 'bg-[var(--pi-card-bg)] text-[var(--pi-text-primary)] hover:bg-[var(--pi-subtle-bg)]'
                }`}
              >
                <ResultIcon item={item} />

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold leading-tight text-[var(--pi-text-strong)]">
                    {item.title}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-[var(--pi-text-muted)]">
                    {item.subtitle}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="rounded-full border border-[var(--pi-border)] bg-[var(--pi-card-bg-strong)] px-2 py-0.5 text-[10px] font-semibold text-[var(--pi-text-secondary)]">
                    {item.badge}
                  </span>
                  {active && <CornerDownLeft className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />}
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* 底部極簡提示語 */}
      <div className="mt-1.5 flex shrink-0 items-center justify-between px-1 text-[10.5px] text-[var(--pi-text-faint)]">
        <span className="flex items-center gap-1">
          <Palette className="h-3 w-3" />
          範例：(420+415)/2 · 176 cm to ft · #0F172A · t 25 專注
        </span>
        <span>↑↓ 選擇 · Enter 執行</span>
      </div>
    </div>
  )
}
