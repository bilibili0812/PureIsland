import { createHash, randomUUID } from 'crypto'
import { clipboard, nativeImage } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'
import { isValidHttpUrl } from '@shared/formatters'
import type { ClipboardSuggestion, ShelfItem } from '@shared/types'
import type { ShelfService } from './shelfService'

const POLL_INTERVAL_MS = 750
const SUGGESTION_TTL_MS = 10_000
const MAX_CLIPBOARD_IMAGE_BYTES = 15 * 1024 * 1024
const MIN_SUGGEST_TEXT_LENGTH = 20

/**
 * 剪貼簿去重與自我複製排除引擎（純類別，供單元測試直接驗證）
 */
export class ClipboardDeduplicator {
  private lastSeenFingerprint: string | null = null
  private suppressedFingerprint: string | null = null

  public static hashText(text: string): string {
    return createHash('sha256').update('text:').update(text, 'utf-8').digest('hex')
  }

  public static hashBuffer(buf: Buffer): string {
    return createHash('sha256').update('img:').update(buf).digest('hex')
  }

  public static isMeaningfulText(raw: string): boolean {
    const trimmed = raw.trim()
    if (!trimmed) return false
    if (isValidHttpUrl(trimmed)) return true
    if (trimmed.length >= MIN_SUGGEST_TEXT_LENGTH) return true
    const nonEmptyLines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0)
    return nonEmptyLines.length >= 2 && trimmed.length >= 10
  }

  public seed(fingerprint: string | null): void {
    this.lastSeenFingerprint = fingerprint
  }

  public suppressNext(fingerprint: string): void {
    this.suppressedFingerprint = fingerprint
  }

  public shouldNotify(fingerprint: string): boolean {
    if (!fingerprint) return false
    if (fingerprint === this.lastSeenFingerprint) {
      return false
    }
    this.lastSeenFingerprint = fingerprint
    if (fingerprint === this.suppressedFingerprint) {
      this.suppressedFingerprint = null
      return false
    }
    return true
  }
}

interface PendingCapture {
  suggestion: ClipboardSuggestion
  textContent?: string
  imagePng?: Buffer
  expiresAt: number
}

export interface ClipboardServiceOptions {
  userDataDir: string
  shelfService: ShelfService
  enabled: boolean
  onSuggestion: (suggestion: ClipboardSuggestion) => void
}

function formatCaptureTimestamp(nowMs: number): string {
  const d = new Date(nowMs)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

export class ClipboardService {
  private readonly capturesDir: string
  private readonly shelfService: ShelfService
  private readonly onSuggestion: (suggestion: ClipboardSuggestion) => void
  private readonly deduplicator = new ClipboardDeduplicator()

  private enabled: boolean
  private pollTimer: NodeJS.Timeout | null = null
  private pending: PendingCapture | null = null

  constructor(options: ClipboardServiceOptions) {
    this.capturesDir = join(options.userDataDir, 'clipboard-captures')
    this.shelfService = options.shelfService
    this.enabled = options.enabled
    this.onSuggestion = options.onSuggestion
  }

  public start(): void {
    this.seedInitialClipboard()
    if (this.enabled) {
      this.startPolling()
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (enabled) {
      this.seedInitialClipboard()
      this.startPolling()
    } else {
      this.stopPolling()
      this.pending = null
    }
  }

  public suppressOwnTextCopy(text: string): void {
    const trimmed = text.trim()
    if (!trimmed) return
    this.deduplicator.suppressNext(ClipboardDeduplicator.hashText(trimmed))
  }

  public suppressOwnImageCopy(pngBuffer: Buffer): void {
    if (pngBuffer.length === 0) return
    this.deduplicator.suppressNext(ClipboardDeduplicator.hashBuffer(pngBuffer))
  }

  public async acceptSuggestion(id: string): Promise<ShelfItem[]> {
    const current = this.pending
    if (!current || current.suggestion.id !== id) {
      return this.shelfService.list()
    }
    this.pending = null

    if (current.imagePng && current.imagePng.length > 0) {
      await fs.mkdir(this.capturesDir, { recursive: true })
      const fileName = `截圖-${formatCaptureTimestamp(Date.now())}-${id.slice(0, 4)}.png`
      const filePath = join(this.capturesDir, fileName)
      await fs.writeFile(filePath, current.imagePng)
      return this.shelfService.addFiles([filePath])
    }

    if (current.textContent) {
      return this.shelfService.addText(current.textContent)
    }

    return this.shelfService.list()
  }

  public dismissSuggestion(id: string): void {
    if (this.pending?.suggestion.id === id) {
      this.pending = null
    }
  }

  public destroy(): void {
    this.stopPolling()
    this.pending = null
  }

  private seedInitialClipboard(): void {
    try {
      const formats = clipboard.availableFormats()
      const hasImage = formats.some((f) => f.startsWith('image/'))
      if (hasImage) {
        const img = clipboard.readImage()
        if (!img.isEmpty()) {
          const png = img.toPNG()
          if (png.length > 0 && png.length <= MAX_CLIPBOARD_IMAGE_BYTES) {
            this.deduplicator.seed(ClipboardDeduplicator.hashBuffer(png))
            return
          }
        }
      }
      const text = clipboard.readText().trim()
      if (text) {
        this.deduplicator.seed(ClipboardDeduplicator.hashText(text))
      }
    } catch {
      // 忽略剪貼簿暫時鎖定
    }
  }

  private startPolling(): void {
    if (this.pollTimer) return
    this.pollTimer = setInterval(() => {
      this.pollOnce()
    }, POLL_INTERVAL_MS)
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  }

  private pollOnce(): void {
    if (!this.enabled) return

    if (this.pending && Date.now() > this.pending.expiresAt) {
      this.pending = null
    }

    let formats: string[]
    try {
      formats = clipboard.availableFormats()
    } catch {
      return
    }
    if (formats.length === 0) return

    // 1. 優先檢查新截圖／圖片
    if (formats.some((f) => f.startsWith('image/'))) {
      try {
        const img = clipboard.readImage()
        if (!img.isEmpty()) {
          const png = img.toPNG()
          if (png.length > 0 && png.length <= MAX_CLIPBOARD_IMAGE_BYTES) {
            const fp = ClipboardDeduplicator.hashBuffer(png)
            if (this.deduplicator.shouldNotify(fp)) {
              const size = img.getSize()
              const previewThumb = nativeImage
                .createFromBuffer(png)
                .resize({ width: 72, quality: 'good' })
                .toDataURL()
              const suggestion: ClipboardSuggestion = {
                id: randomUUID(),
                kind: 'image',
                title: '偵測到新截圖 · 點擊固定至暫存架',
                previewText: `${size.width}×${size.height} 圖片`,
                thumbnailDataUrl: previewThumb,
                createdAt: Date.now()
              }
              this.pending = {
                suggestion,
                imagePng: png,
                expiresAt: Date.now() + SUGGESTION_TTL_MS
              }
              this.onSuggestion(suggestion)
            }
            return
          }
        }
      } catch {
        return
      }
    }

    // 2. 檢查文字或網址片段
    if (formats.some((f) => f.startsWith('text/'))) {
      try {
        const rawText = clipboard.readText()
        if (!ClipboardDeduplicator.isMeaningfulText(rawText)) {
          return
        }
        const trimmed = rawText.trim()
        const fp = ClipboardDeduplicator.hashText(trimmed)
        if (!this.deduplicator.shouldNotify(fp)) {
          return
        }

        const isUrl = isValidHttpUrl(trimmed)
        const suggestion: ClipboardSuggestion = {
          id: randomUUID(),
          kind: isUrl ? 'url' : 'text',
          title: isUrl ? '偵測到新網址 · 點擊固定至暫存架' : '偵測到新複製文字 · 點擊固定至暫存架',
          previewText: trimmed.replace(/\s+/g, ' ').slice(0, 48),
          charCount: trimmed.length,
          thumbnailDataUrl: null,
          createdAt: Date.now()
        }
        this.pending = {
          suggestion,
          textContent: trimmed,
          expiresAt: Date.now() + SUGGESTION_TTL_MS
        }
        this.onSuggestion(suggestion)
      } catch {
        // 忽略剪貼簿暫時鎖定
      }
    }
  }
}
