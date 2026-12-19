import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, CheckSquare, Copy, Pencil, Plus, Square, Trash2 } from 'lucide-react'
import { parseChecklistLines, toggleChecklistLine } from '@shared/formatters'
import type { NotesState } from '@shared/types'

interface NotesViewProps {
  notesState: NotesState | null
  autoFocusToken?: number
  onCreateNote: (title?: string) => Promise<void>
  onUpdateNote: (payload: { id: string; title?: string; content?: string }) => Promise<void>
  onDeleteNote: (id: string) => Promise<void>
  onSelectNote: (id: string) => Promise<void>
  onCopyText: (text: string) => Promise<boolean>
  onFocusLockChange: (locked: boolean) => void
}

export const NotesView: React.FC<NotesViewProps> = ({
  notesState,
  autoFocusToken = 0,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onSelectNote,
  onCopyText,
  onFocusLockChange
}) => {
  const activeNote = useMemo(() => {
    if (!notesState) return null
    return notesState.notes.find((n) => n.id === notesState.activeNoteId) ?? notesState.notes[0] ?? null
  }, [notesState])

  const [draftContent, setDraftContent] = useState<string>(activeNote?.content ?? '')
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved')
  const [copied, setCopied] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')

  const debounceRef = useRef<number | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const editorRef = useRef<HTMLTextAreaElement | null>(null)
  const pendingPayloadRef = useRef<{ id: string; content: string } | null>(null)
  const activeNoteIdRef = useRef<string | null>(activeNote?.id ?? null)

  useEffect(() => {
    if (autoFocusToken > 0) {
      editorRef.current?.focus()
    }
  }, [autoFocusToken])

  // 切換便利貼時先立即儲存前一張尚未送出的防抖內容
  useEffect(() => {
    if (pendingPayloadRef.current && pendingPayloadRef.current.id !== activeNote?.id) {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current)
        debounceRef.current = null
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
      const flush = pendingPayloadRef.current
      pendingPayloadRef.current = null
      void onUpdateNote(flush)
    }

    activeNoteIdRef.current = activeNote?.id ?? null
    setDraftContent(activeNote?.content ?? '')
    setSaveState('saved')
  }, [activeNote?.id, activeNote?.content, onUpdateNote])

  // 卸載時確保未寫入的防抖內容確實落地並解除聚焦鎖定
  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current)
        debounceRef.current = null
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
      if (pendingPayloadRef.current) {
        const flush = pendingPayloadRef.current
        pendingPayloadRef.current = null
        void onUpdateNote(flush)
      }
      onFocusLockChange(false)
    }
  }, [onUpdateNote, onFocusLockChange])

  const checklistItems = useMemo(
    () => parseChecklistLines(draftContent).filter((line) => line.isChecklist),
    [draftContent]
  )

  const scheduleSave = (noteId: string, nextContent: string): void => {
    setSaveState('saving')
    pendingPayloadRef.current = { id: noteId, content: nextContent }
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current)
    }
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null
      const payload = pendingPayloadRef.current
      pendingPayloadRef.current = null
      if (!payload) return
      void onUpdateNote(payload).then(() => {
        setSaveState('saved')
      })
    }, 300)
  }

  const handleContentChange = (nextContent: string): void => {
    if (!activeNote) return
    setDraftContent(nextContent)
    scheduleSave(activeNote.id, nextContent)
  }

  const handleToggleChecklist = (lineIndex: number): void => {
    if (!activeNote) return
    const nextContent = toggleChecklistLine(draftContent, lineIndex)
    setDraftContent(nextContent)
    scheduleSave(activeNote.id, nextContent)
  }

  const handleInsertChecklist = (): void => {
    if (!activeNote) return
    const prefix = draftContent.length > 0 && !draftContent.endsWith('\n') ? '\n' : ''
    const nextContent = `${draftContent}${prefix}- [ ] `
    setDraftContent(nextContent)
    scheduleSave(activeNote.id, nextContent)
  }

  const handleCopyFull = async (): Promise<void> => {
    if (!activeNote) return
    const ok = await onCopyText(draftContent)
    if (ok) {
      setCopied(true)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null
        setCopied(false)
      }, 1400)
    }
  }

  const commitRename = async (): Promise<void> => {
    if (!renamingId) return
    const trimmed = renameDraft.trim()
    const targetId = renamingId
    setRenamingId(null)
    onFocusLockChange(false)
    if (trimmed) {
      await onUpdateNote({ id: targetId, title: trimmed })
    }
  }

  if (!notesState || !activeNote) {
    return (
      <div className="flex h-full items-center justify-center text-[12px] text-[var(--pi-text-muted)]">
        正在載入便利貼…
      </div>
    )
  }

  return (
    <div data-testid="notes-view" className="flex h-full flex-col gap-2">
      {/* 頂部多便利貼分頁與操作按鈕 */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="pure-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0.5">
          {notesState.notes.map((note) => {
            const isActive = note.id === activeNote.id
            const isRenaming = renamingId === note.id
            if (isRenaming) {
              return (
                <input
                  key={note.id}
                  data-testid="note-rename-input"
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onFocus={() => onFocusLockChange(true)}
                  onBlur={() => void commitRename()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      void commitRename()
                    } else if (e.key === 'Escape') {
                      setRenamingId(null)
                      onFocusLockChange(false)
                    }
                  }}
                  className="h-6 w-24 shrink-0 rounded-full border border-[var(--pi-border-strong)] bg-[var(--pi-input-bg)] px-2 text-[11.5px] font-medium text-[var(--pi-text-primary)] outline-none"
                />
              )
            }
            return (
              <button
                key={note.id}
                type="button"
                data-testid={`note-tab-${note.id}`}
                onClick={() => void onSelectNote(note.id)}
                onDoubleClick={() => {
                  setRenamingId(note.id)
                  setRenameDraft(note.title)
                }}
                title={`${note.title}（連點兩下可重新命名）`}
                className={`max-w-[104px] shrink-0 truncate rounded-full px-2.5 py-1 text-[11.5px] font-medium transition ${
                  isActive
                    ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)] shadow-sm'
                    : 'bg-[var(--pi-subtle-bg)] text-[var(--pi-text-secondary)] hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]'
                }`}
              >
                {note.title}
              </button>
            )
          })}

          <button
            type="button"
            data-testid="note-create-btn"
            onClick={() => void onCreateNote()}
            title="新增便利貼"
            aria-label="新增便利貼"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--pi-subtle-bg)] text-[var(--pi-text-secondary)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* 右側狀態與操作 */}
        <div className="flex shrink-0 items-center gap-1">
          <span
            data-testid="note-save-status"
            className="mr-0.5 text-[10.5px] font-medium text-[var(--pi-text-faint)]"
          >
            {saveState === 'saving' ? '儲存中…' : '已儲存'}
          </span>

          <button
            type="button"
            data-testid="note-rename-btn"
            onClick={() => {
              setRenamingId(activeNote.id)
              setRenameDraft(activeNote.title)
            }}
            title="重新命名目前便利貼"
            aria-label="重新命名便利貼"
            className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--pi-text-muted)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            data-testid="note-copy-btn"
            onClick={() => void handleCopyFull()}
            title="複製全文"
            aria-label="複製全文"
            style={
              copied
                ? { backgroundColor: 'var(--pi-badge-ok-bg)', color: 'var(--pi-badge-ok-text)' }
                : undefined
            }
            className={`flex h-6 w-6 items-center justify-center rounded-lg transition ${
              copied
                ? ''
                : 'text-[var(--pi-text-muted)] hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]'
            }`}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            data-testid="note-delete-btn"
            onClick={() => void onDeleteNote(activeNote.id)}
            title="刪除目前便利貼"
            aria-label="刪除便利貼"
            className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--pi-text-faint)] transition hover:bg-[var(--pi-badge-err-bg)] hover:text-[var(--pi-badge-err-text)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 互動待辦核取方塊列（有 - [ ] 行時自動出現，點擊直接切換勾選） */}
      {checklistItems.length > 0 && (
        <div
          data-testid="note-checklist-panel"
          className="pure-scroll max-h-[72px] shrink-0 space-y-1 overflow-y-auto rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] px-2.5 py-1.5"
        >
          {checklistItems.map((item) => (
            <button
              key={item.lineIndex}
              type="button"
              role="checkbox"
              aria-checked={item.checked}
              data-testid={`note-checkbox-${item.lineIndex}`}
              onClick={() => handleToggleChecklist(item.lineIndex)}
              className="flex w-full items-center gap-2 rounded-lg px-1 py-0.5 text-left text-[12px] transition hover:bg-[var(--pi-subtle-bg)]"
            >
              {item.checked ? (
                <CheckSquare className="h-3.5 w-3.5 shrink-0 text-[var(--pi-text-strong)]" />
              ) : (
                <Square className="h-3.5 w-3.5 shrink-0 text-[var(--pi-text-faint)]" />
              )}
              <span
                className={`truncate ${
                  item.checked
                    ? 'text-[var(--pi-text-faint)] line-through'
                    : 'text-[var(--pi-text-primary)]'
                }`}
              >
                {item.text || '空白待辦項目'}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* 主要文字輸入區 */}
      <textarea
        ref={editorRef}
        data-testid="note-editor"
        value={draftContent}
        onChange={(e) => handleContentChange(e.target.value)}
        onFocus={() => onFocusLockChange(true)}
        onBlur={() => onFocusLockChange(false)}
        placeholder="立即記下靈感，輸入「- [ ] 待辦事項」可自動產生互動核取方塊…"
        className="pure-scroll min-h-0 flex-1 resize-none rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-input-bg)] px-3 py-2 text-[12.5px] leading-relaxed text-[var(--pi-text-primary)] placeholder:text-[var(--pi-text-faint)] outline-none transition focus:border-[var(--pi-border-strong)] focus:bg-[var(--pi-input-focus-bg)] select-text"
      />

      {/* 底部快速工具列 */}
      <div className="flex shrink-0 items-center justify-between px-0.5 text-[11px] text-[var(--pi-text-faint)]">
        <button
          type="button"
          data-testid="note-insert-todo-btn"
          onClick={handleInsertChecklist}
          className="inline-flex items-center gap-1 rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 font-medium text-[var(--pi-text-secondary)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
        >
          <CheckSquare className="h-3 w-3" />
          插入待辦核取項
        </button>
        <span className="tabular-nums">{draftContent.length} 字</span>
      </div>
    </div>
  )
}
