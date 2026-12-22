import { createHash, randomUUID } from 'crypto'
import { clipboard, nativeImage } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'
import { isValidHttpUrl } from '@shared/formatters'
import type { ClipboardSuggestion, ShelfItem } from '@shared/types'
import type { ShelfService } from './shelfService'

const POLL_INTERVAL_MS = 1000
const SUGGESTION_TTL_MS = 10_000
const MAX_CLIPBOARD_IMAGE_BYTES = 15 * 1024 * 1024
const MIN_SUGGEST_TEXT_LENGTH = 20
const FAST_SAMPLE_SLICE_BYTES = 64 * 1024
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function computeFastBufferSignature(prefix: string, buf: Buffer): string {
  const hash = createHash('sha256')
  hash.update(prefix)
  hash.update(':')
  hash.update(String(buf.length))
  hash.update(':')
  if (buf.length <= FAST_SAMPLE_SLICE_BYTES * 3) {
    hash.update(buf)
  } else {
    hash.update(buf.subarray(0, FAST_SAMPLE_SLICE_BYTES))
    const mid = Math.floor(buf.length / 2) - Math.floor(FAST_SAMPLE_SLICE_BYTES / 2)
    hash.update(buf.subarray(mid, mid + FAST_SAMPLE_SLICE_BYTES))
    hash.update(buf.subarray(buf.length - FAST_SAMPLE_SLICE_BYTES))
  }
  return hash.digest('hex')
}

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
  private paused = false
  private pollTimer: NodeJS.Timeout | null = null
  private pending: PendingCapture | null = null
  private lastImageFastKey: string | null = null
  private hasNativeSequence = false
  private latestSequence = -1
  private lastPolledSequence = -1

  constructor(options: ClipboardServiceOptions) {
    this.capturesDir = join(options.userDataDir, 'clipboard-captures')
    this.shelfService = options.shelfService
    this.enabled = options.enabled
    this.onSuggestion = options.onSuggestion
  }

  public start(): void {
    this.seedInitialClipboard()
    if (this.enabled && !this.paused) {
      this.startPolling()
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (enabled) {
      this.seedInitialClipboard()
      if (!this.paused) {
        this.startPolling()
      }
    } else {
      this.stopPolling()
      this.pending = null
      this.lastImageFastKey = null
    }
  }

  public setPaused(paused: boolean): void {
    if (this.paused === paused) return
    this.paused = paused
    if (paused) {
      this.stopPolling()
    } else if (this.enabled) {
      this.startPolling()
    }
  }

  /**
   * 接收原生橋接回報的 Win32 GetClipboardSequenceNumber：
   * 序號未變動時完全跳過剪貼簿讀取，避免與其他軟體爭搶剪貼簿或重複編碼大型圖片。
   */
  public notifyNativeSequence(seq: number): void {
    if (!Number.isFinite(seq) || seq < 0) return
    if (!this.hasNativeSequence) {
      this.hasNativeSequence = true
      this.latestSequence = seq
      this.lastPolledSequence = seq
      return
    }
    this.latestSequence = seq
    if (this.enabled && !this.paused && seq !== this.lastPolledSequence) {
      this.pollOnce()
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
    this.lastImageFastKey = null
  }

  private readRawImageSnapshot(): { fastKey: string; rawPng: Buffer | null; size: { width: number; height: number } | null } | null {
    // 優先讀取原始 PNG 位元組（無解碼／無重壓縮，7.7MB 僅需約 4ms，遠快於 readImage()+toPNG() 的 1.2 秒）
    const rawPng = clipboard.readBuffer('PNG')
    if (rawPng.length > 0 && rawPng.length <= MAX_CLIPBOARD_IMAGE_BYTES) {
      if (rawPng.length >= 8 && rawPng.subarray(0, 8).equals(PNG_SIGNATURE)) {
        return {
          fastKey: computeFastBufferSignature('png-raw', rawPng),
          rawPng,
          size: null
        }
      }
    }
    if (rawPng.length > MAX_CLIPBOARD_IMAGE_BYTES) {
      return {
        fastKey: computeFastBufferSignature('png-oversized', rawPng),
        rawPng: null,
        size: null
      }
    }

    // 退回點陣圖快速特徵（僅雜湊尺寸＋頭中尾區段，絕不在未變更圖片上呼叫耗時的 toPNG()）
    const img = clipboard.readImage()
    if (img.isEmpty()) return null
    const size = img.getSize()
    const bitmap = img.getBitmap()
    return {
      fastKey: computeFastBufferSignature(`bmp:${size.width}x${size.height}`, bitmap),
      rawPng: null,
      size
    }
  }

  private seedInitialClipboard(): void {
    try {
      const formats = clipboard.availableFormats()
      const hasImage = formats.some((f) => f.startsWith('image/'))
      if (hasImage) {
        const snap = this.readRawImageSnapshot()
        if (snap) {
          this.lastImageFastKey = snap.fastKey
          if (snap.rawPng) {
            this.deduplicator.seed(ClipboardDeduplicator.hashBuffer(snap.rawPng))
          }
          return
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
    if (!this.enabled || this.paused) return

    if (this.pending && Date.now() > this.pending.expiresAt) {
      this.pending = null
    }

    // 若原生橋接已提供 Win32 GetClipboardSequenceNumber 且序號未變，零成本直接返回
    if (this.hasNativeSequence && this.latestSequence === this.lastPolledSequence) {
      return
    }
    if (this.hasNativeSequence) {
      this.lastPolledSequence = this.latestSequence
    }

    let formats: string[]
    try {
      formats = clipboard.availableFormats()
    } catch {
      return
    }
    if (formats.length === 0) {
      this.lastImageFastKey = null
      return
    }

    // 1. 優先檢查新截圖／圖片（嚴禁對未變動圖片重複呼叫 toPNG() 阻塞主執行緒）
    if (formats.some((f) => f.startsWith('image/'))) {
      try {
        const snap = this.readRawImageSnapshot()
        if (!snap) {
          this.lastImageFastKey = null
          return
        }
        if (snap.fastKey === this.lastImageFastKey) {
          return
        }
        this.lastImageFastKey = snap.fastKey

        let png: Buffer
        let size: { width: number; height: number }
        if (snap.rawPng) {
          png = snap.rawPng
          const parsedImg = nativeImage.createFromBuffer(png)
          if (parsedImg.isEmpty()) return
          size = parsedImg.getSize()
          const fp = ClipboardDeduplicator.hashBuffer(png)
          if (!this.deduplicator.shouldNotify(fp)) return
          const previewThumb = parsedImg.resize({ width: 72, quality: 'good' }).toDataURL()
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
          return
        }

        if (!snap.size) {
          // 超過大小上限之圖片已記錄快速特徵，直接跳過
          return
        }
        const img = clipboard.readImage()
        if (img.isEmpty()) return
        png = img.toPNG()
        if (png.length === 0 || png.length > MAX_CLIPBOARD_IMAGE_BYTES) return
        const fp = ClipboardDeduplicator.hashBuffer(png)
        if (!this.deduplicator.shouldNotify(fp)) return
        size = img.getSize()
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
        return
      } catch {
        return
      }
    }

    this.lastImageFastKey = null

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
