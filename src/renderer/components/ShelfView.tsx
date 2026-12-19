import React, { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  File as FileIcon,
  FileText,
  Folder,
  FolderOpen,
  GripVertical,
  Image as ImageIcon,
  Inbox,
  Link2,
  Loader2,
  Minimize2,
  QrCode,
  Trash2,
  X
} from 'lucide-react'
import { formatFileSize } from '@shared/formatters'
import type { ShelfItem, ShelfWebpResult } from '@shared/types'

interface ShelfViewProps {
  items: ShelfItem[]
  isDragOver: boolean
  onRemove: (id: string) => void
  onClear: () => void
  onCleanMissing: () => void
  onConvertWebp: (id: string) => Promise<ShelfWebpResult>
  onCopy: (id: string) => Promise<boolean>
  onReveal: (id: string) => void
  onOpenUrl: (url: string) => void
  onStartDrag: (id: string) => void
}

const ItemVisual: React.FC<{ item: ShelfItem }> = ({ item }) => {
  if (item.kind === 'image' && item.thumbnailDataUrl && !item.missing) {
    return (
      <img
        src={item.thumbnailDataUrl}
        alt={item.name}
        className="h-9 w-9 shrink-0 rounded-[10px] border border-[var(--pi-border)] object-cover"
      />
    )
  }

  const iconClass = 'h-4 w-4'
  const wrapBase =
    'flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[var(--pi-border)]'

  if (item.missing) {
    return (
      <div
        style={{ backgroundColor: 'var(--pi-badge-warn-bg)', color: 'var(--pi-badge-warn-text)' }}
        className={wrapBase}
      >
        <AlertTriangle className={iconClass} />
      </div>
    )
  }

  switch (item.kind) {
    case 'image':
      return (
        <div
          style={{ backgroundColor: 'var(--pi-badge-info-bg)', color: 'var(--pi-badge-info-text)' }}
          className={wrapBase}
        >
          <ImageIcon className={iconClass} />
        </div>
      )
    case 'folder':
      return (
        <div
          style={{ backgroundColor: 'var(--pi-badge-warn-bg)', color: 'var(--pi-badge-warn-text)' }}
          className={wrapBase}
        >
          <Folder className={iconClass} />
        </div>
      )
    case 'url':
      return (
        <div
          style={{ backgroundColor: 'var(--pi-badge-info-bg)', color: 'var(--pi-badge-info-text)' }}
          className={wrapBase}
        >
          <Link2 className={iconClass} />
        </div>
      )
    case 'text':
      return (
        <div className={`${wrapBase} bg-[var(--pi-subtle-bg)] text-[var(--pi-text-secondary)]`}>
          <FileText className={iconClass} />
        </div>
      )
    default:
      return (
        <div className={`${wrapBase} bg-[var(--pi-subtle-bg)] text-[var(--pi-text-secondary)]`}>
          <FileIcon className={iconClass} />
        </div>
      )
  }
}

export const ShelfView: React.FC<ShelfViewProps> = ({
  items,
  isDragOver,
  onRemove,
  onClear,
  onCleanMissing,
  onConvertWebp,
  onCopy,
  onReveal,
  onOpenUrl,
  onStartDrag
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [convertingId, setConvertingId] = useState<string | null>(null)
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [qrModal, setQrModal] = useState<{
    title: string
    content: string
    dataUrl: string
  } | null>(null)

  const copyTimerRef = useRef<number | null>(null)
  const msgTimerRef = useRef<number | null>(null)
  const missingCount = items.filter((item) => item.missing).length

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      if (msgTimerRef.current !== null) window.clearTimeout(msgTimerRef.current)
    }
  }, [])

  const showToastMessage = (msg: string): void => {
    setActionMessage(msg)
    if (msgTimerRef.current !== null) window.clearTimeout(msgTimerRef.current)
    msgTimerRef.current = window.setTimeout(() => {
      msgTimerRef.current = null
      setActionMessage(null)
    }, 2400)
  }

  const handleCopy = async (id: string): Promise<void> => {
    const ok = await onCopy(id)
    if (ok) {
      setCopiedId(id)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null
        setCopiedId((prev) => (prev === id ? null : prev))
      }, 1400)
    }
  }

  const handleOpenQr = async (item: ShelfItem): Promise<void> => {
    const text = item.textContent?.trim()
    if (!text) return
    try {
      const dataUrl = await QRCode.toDataURL(text.slice(0, 1200), {
        width: 156,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: {
          dark: '#0F172A',
          light: '#FFFFFF'
        }
      })
      setQrModal({
        title: item.name,
        content: text,
        dataUrl
      })
    } catch {
      showToastMessage('內容過長，無法產生 QR 碼')
    }
  }

  const handleConvertWebp = async (id: string): Promise<void> => {
    setConvertingId(id)
    try {
      const res = await onConvertWebp(id)
      if (res.error) {
        showToastMessage(res.error)
      } else if (res.convertedItem) {
        const before = formatFileSize(res.convertedItem.originalSizeBytes)
        const after = formatFileSize(res.convertedItem.sizeBytes)
        showToastMessage(`已轉存 WebP 並清除 EXIF（${before} → ${after}）`)
      }
    } finally {
      setConvertingId(null)
    }
  }

  return (
    <div data-testid="shelf-view" className="relative flex h-full flex-col">
      {/* 頂部狀態與批次操作列 */}
      <div className="mb-2 flex shrink-0 items-center justify-between gap-2 px-0.5">
        <div className="min-w-0 flex-1">
          <span className="block truncate text-[11.5px] font-medium text-[var(--pi-text-muted)]">
            {actionMessage
              ? actionMessage
              : items.length > 0
                ? `暫存 ${items.length} 個項目 · 可直接拖出至其他視窗`
                : '拖放檔案或文字至此暫存'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {missingCount > 0 && (
            <button
              type="button"
              data-testid="shelf-clean-missing-btn"
              onClick={onCleanMissing}
              style={{
                backgroundColor: 'var(--pi-badge-warn-bg)',
                color: 'var(--pi-badge-warn-text)'
              }}
              className="rounded-full px-2.5 py-0.5 text-[11px] font-medium transition hover:opacity-85"
            >
              清理遺失項目（{missingCount}）
            </button>
          )}
          {items.length > 0 && (
            <button
              type="button"
              data-testid="shelf-clear-btn"
              onClick={onClear}
              className="rounded-full bg-[var(--pi-subtle-bg)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--pi-text-secondary)] transition hover:bg-[var(--pi-badge-err-bg)] hover:text-[var(--pi-badge-err-text)]"
            >
              全部清空
            </button>
          )}
        </div>
      </div>

      {/* 暫存清單或空狀態拖放區 */}
      {items.length === 0 ? (
        <div
          data-testid="shelf-empty-dropzone"
          className={`flex flex-1 flex-col items-center justify-center rounded-[14px] border border-dashed px-4 text-center transition-colors duration-150 ${
            isDragOver
              ? 'border-sky-400 bg-sky-500/10'
              : 'border-[var(--pi-border-strong)] bg-[var(--pi-card-bg)]'
          }`}
        >
          <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-[12px] border border-[var(--pi-border)] bg-[var(--pi-card-bg-strong)] text-[var(--pi-text-muted)] shadow-sm">
            <Inbox className="h-5 w-5" />
          </div>
          <p className="text-[13px] font-semibold text-[var(--pi-text-strong)]">
            {isDragOver ? '放開滑鼠即可存入暫存架' : '拖放檔案、資料夾或文字至此'}
          </p>
          <p className="mt-1 text-[11.5px] text-[var(--pi-text-muted)]">
            支援圖片壓縮轉 WebP、文字秒生 QR 碼，並可直接拖出至其他視窗
          </p>
        </div>
      ) : (
        <div
          data-testid="shelf-list"
          className={`pure-scroll flex-1 space-y-1.5 overflow-y-auto pr-1 transition-colors ${
            isDragOver ? 'rounded-[14px] ring-2 ring-dashed ring-sky-400/70 ring-offset-2' : ''
          }`}
        >
          {items.map((item) => {
            const isCopied = copiedId === item.id
            const isConverting = convertingId === item.id
            const canDrag = !item.missing
            const hasCompressionDiff =
              typeof item.originalSizeBytes === 'number' && typeof item.sizeBytes === 'number'

            return (
              <div
                key={item.id}
                data-testid="shelf-item"
                data-item-kind={item.kind}
                data-item-missing={String(Boolean(item.missing))}
                draggable={canDrag}
                onDragStart={(event) => {
                  if (!canDrag) {
                    event.preventDefault()
                    return
                  }
                  event.preventDefault()
                  onStartDrag(item.id)
                }}
                title={item.filePath ?? item.textContent ?? item.name}
                style={
                  item.missing
                    ? {
                        backgroundColor: 'var(--pi-badge-warn-bg)',
                        borderColor: 'var(--pi-badge-warn-text)'
                      }
                    : undefined
                }
                className={`group flex items-center gap-2 rounded-[14px] border px-2.5 py-2 transition ${
                  item.missing
                    ? ''
                    : 'border-[var(--pi-border)] bg-[var(--pi-card-bg)] hover:border-[var(--pi-border-strong)] hover:bg-[var(--pi-card-bg-hover)]'
                } ${canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'}`}
              >
                <GripVertical className="h-3.5 w-3.5 shrink-0 text-[var(--pi-text-faint)] transition group-hover:text-[var(--pi-text-muted)]" />
                <ItemVisual item={item} />

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-[12.5px] font-medium text-[var(--pi-text-strong)]">
                      {item.name}
                    </p>
                    {item.missing && (
                      <span
                        style={{
                          backgroundColor: 'var(--pi-badge-warn-bg)',
                          color: 'var(--pi-badge-warn-text)'
                        }}
                        className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                      >
                        原檔案已遺失
                      </span>
                    )}
                    {item.processedLabel && !item.missing && (
                      <span
                        style={{
                          backgroundColor: 'var(--pi-badge-ok-bg)',
                          color: 'var(--pi-badge-ok-text)'
                        }}
                        className="shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold"
                      >
                        WebP
                      </span>
                    )}
                  </div>

                  {item.missing ? (
                    <p className="mt-0.5 truncate text-[11px] text-[var(--pi-text-muted)]">
                      {item.filePath ?? '無法存取原始位置'}
                    </p>
                  ) : item.kind === 'text' || item.kind === 'url' ? (
                    <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--pi-text-muted)]">
                      <span className="min-w-0 truncate">
                        {(item.textContent ?? '').replace(/\s+/g, ' ')}
                      </span>
                      <span className="shrink-0 tabular-nums text-[var(--pi-text-faint)]">
                        · {item.charCount ?? 0} 字
                      </span>
                    </div>
                  ) : hasCompressionDiff ? (
                    <p
                      data-testid="shelf-webp-savings"
                      style={{ color: 'var(--pi-badge-ok-text)' }}
                      className="mt-0.5 truncate text-[11px] font-medium tabular-nums"
                    >
                      {formatFileSize(item.originalSizeBytes)} → {formatFileSize(item.sizeBytes)} · 已清除 EXIF
                    </p>
                  ) : (
                    <p className="mt-0.5 truncate text-[11px] text-[var(--pi-text-muted)]">
                      {item.kind === 'folder'
                        ? `資料夾 · ${item.filePath ?? ''}`
                        : `${formatFileSize(item.sizeBytes)}${item.extension ? ` · ${item.extension}` : ''}`}
                    </p>
                  )}
                </div>

                {/* 卡片快捷操作按鈕 */}
                <div className="flex shrink-0 items-center gap-0.5">
                  {(item.kind === 'text' || item.kind === 'url') && item.textContent && (
                    <button
                      type="button"
                      data-testid="shelf-qr-btn"
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleOpenQr(item)
                      }}
                      title="產生離線 QR 碼供手機掃描"
                      aria-label="顯示 QR 碼"
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--pi-text-muted)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
                    >
                      <QrCode className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {item.kind === 'image' && !item.missing && item.filePath && (
                    <button
                      type="button"
                      data-testid="shelf-webp-btn"
                      disabled={isConverting}
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleConvertWebp(item.id)
                      }}
                      title="壓縮並轉存 WebP（自動清除 EXIF 資訊）"
                      aria-label="轉存 WebP 並清除 EXIF"
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--pi-text-muted)] transition hover:bg-[var(--pi-badge-ok-bg)] hover:text-[var(--pi-badge-ok-text)] disabled:opacity-50"
                    >
                      {isConverting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Minimize2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}

                  {item.kind === 'url' && item.textContent && (
                    <button
                      type="button"
                      data-testid="shelf-open-url-btn"
                      onClick={(e) => {
                        e.stopPropagation()
                        onOpenUrl(item.textContent!)
                      }}
                      title="開啟網址"
                      aria-label="開啟網址"
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--pi-text-muted)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="shelf-copy-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      void handleCopy(item.id)
                    }}
                    title={
                      item.kind === 'text' || item.kind === 'url'
                        ? '複製文字'
                        : item.kind === 'image'
                          ? '複製圖片'
                          : '複製檔案路徑'
                    }
                    aria-label="複製項目"
                    style={
                      isCopied
                        ? {
                            backgroundColor: 'var(--pi-badge-ok-bg)',
                            color: 'var(--pi-badge-ok-text)'
                          }
                        : undefined
                    }
                    className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                      isCopied
                        ? ''
                        : 'text-[var(--pi-text-muted)] hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]'
                    }`}
                  >
                    {isCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>

                  {item.filePath && !item.missing && (
                    <button
                      type="button"
                      data-testid="shelf-reveal-btn"
                      onClick={(e) => {
                        e.stopPropagation()
                        onReveal(item.id)
                      }}
                      title="在檔案總管中顯示"
                      aria-label="在檔案總管中顯示"
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--pi-text-muted)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="shelf-remove-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      onRemove(item.id)
                    }}
                    title="移除項目"
                    aria-label="移除項目"
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--pi-text-faint)] transition hover:bg-[var(--pi-badge-err-bg)] hover:text-[var(--pi-badge-err-text)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* 離線高對比 QR Code 彈層（深色模式下 QR 碼本體強制維持純白底黑碼，確保手機秒掃） */}
      {qrModal && (
        <div
          data-testid="shelf-qr-modal"
          style={{ backgroundColor: 'var(--pi-popover-bg)' }}
          className="absolute inset-0 z-20 flex items-center justify-center rounded-[14px] p-3 backdrop-blur-md"
        >
          <div className="flex w-full items-center gap-4 rounded-[14px] border border-[var(--pi-border-strong)] bg-[var(--pi-card-bg)] p-3 shadow-sm">
            <div
              data-testid="shelf-qr-white-box"
              style={{ backgroundColor: '#ffffff' }}
              className="shrink-0 rounded-[12px] p-1.5 shadow-sm ring-1 ring-black/10"
            >
              <img
                src={qrModal.dataUrl}
                alt="離線 QR 碼"
                data-testid="shelf-qr-image"
                className="h-[132px] w-[132px] rounded-[6px] bg-white"
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-between self-stretch py-0.5">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--pi-text-secondary)]">
                    <QrCode className="h-3 w-3" />
                    離線 QR 碼
                  </span>
                  <button
                    type="button"
                    data-testid="shelf-qr-close-btn"
                    onClick={() => setQrModal(null)}
                    aria-label="關閉 QR 碼彈層"
                    className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--pi-text-muted)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="mt-2 truncate text-[13px] font-semibold text-[var(--pi-text-strong)]">
                  {qrModal.title}
                </p>
                <p className="mt-1 line-clamp-3 break-all text-[11px] leading-relaxed text-[var(--pi-text-muted)]">
                  {qrModal.content}
                </p>
              </div>
              <p className="text-[10.5px] font-medium text-[var(--pi-text-faint)]">
                使用手機相機直接掃描即可接收內容
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
