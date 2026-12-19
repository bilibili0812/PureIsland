import { randomUUID } from 'crypto'
import { promises as fs } from 'fs'
import { basename, extname, join, normalize } from 'path'
import { isValidHttpUrl } from '@shared/formatters'
import {
  ShelfPersistedDataSchema,
  type ShelfExpireDays,
  type ShelfItem,
  type ShelfItemKind,
  type ShelfPersistedData,
  type ShelfWebpResult
} from '@shared/types'
import { atomicWriteJson, readValidatedJson } from './storage'

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
const MAX_SHELF_ITEMS = 100
const MS_PER_DAY = 24 * 60 * 60 * 1000

/** 圖片縮圖記憶體與磁碟上限保護：防止超大圖檔或大量圖片吃爆 RAM */
export const MAX_THUMBNAIL_SOURCE_BYTES = 20 * 1024 * 1024 // 20 MB
export const MAX_THUMBNAIL_CACHE_ITEMS = 36
export const MAX_THUMBNAIL_DATAURL_CHARS = 32 * 1024 // 32 KB Base64 上限
const MAX_TEMP_DRAG_FILENAME_CHARS = 28

export interface ThumbnailResult {
  dataUrl: string | null
  cachedIconPath?: string
}

export type ThumbnailGenerator = (
  filePath: string,
  cachePath: string
) => Promise<ThumbnailResult>

export type WebpConverter = (
  sourcePath: string,
  outputPath: string
) => Promise<{ outputPath: string; outputSizeBytes: number }>

export interface ShelfServiceOptions {
  userDataDir: string
  thumbnailGenerator?: ThumbnailGenerator
  webpConverter?: WebpConverter
  onUpdated?: (items: ShelfItem[]) => void
}

export interface DragPreparationResult {
  filePath: string
  iconPath?: string
}

function sanitizeFileName(input: string): string {
  const withoutControls = Array.from(input)
    .filter((ch) => ch.charCodeAt(0) >= 32)
    .join('')
  const cleaned = withoutControls
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEMP_DRAG_FILENAME_CHARS)
    .replace(/[. ]+$/, '')
  return cleaned || '純文字片段'
}

export class ShelfService {
  private readonly userDataDir: string
  private readonly storePath: string
  private readonly thumbsDir: string
  private readonly dragTempDir: string
  private readonly processedWebpDir: string
  private readonly thumbnailGenerator?: ThumbnailGenerator
  private readonly webpConverter?: WebpConverter
  private readonly onUpdated?: (items: ShelfItem[]) => void
  private items: ShelfItem[] = []

  constructor(options: ShelfServiceOptions) {
    this.userDataDir = options.userDataDir
    this.storePath = join(this.userDataDir, 'shelf.json')
    this.thumbsDir = join(this.userDataDir, 'thumbnails')
    this.dragTempDir = join(this.userDataDir, 'drag-temp')
    this.processedWebpDir = join(this.userDataDir, 'processed-webp')
    this.thumbnailGenerator = options.thumbnailGenerator
    this.webpConverter = options.webpConverter
    this.onUpdated = options.onUpdated
  }

  public async init(expireDays: ShelfExpireDays = 0): Promise<ShelfItem[]> {
    const { data } = await readValidatedJson<ShelfPersistedData>(
      this.storePath,
      ShelfPersistedDataSchema,
      () => ({ version: 1, items: [] })
    )
    this.items = data.items
    if (expireDays > 0) {
      await this.purgeExpiredItems(expireDays)
    }
    await this.enforceThumbnailBudget()
    await this.pruneOrphanThumbnails()
    await this.verifyFilesExistence()
    return this.getItemsSnapshot()
  }

  public async list(): Promise<ShelfItem[]> {
    await this.verifyFilesExistence()
    return this.getItemsSnapshot()
  }

  public getItemById(id: string): ShelfItem | undefined {
    return this.items.find((item) => item.id === id)
  }

  /**
   * 依使用者設定之過期天數清除過期暫存架紀錄（絕不刪除使用者原始檔案！）
   */
  public async purgeExpiredItems(
    expireDays: ShelfExpireDays,
    nowMs: number = Date.now()
  ): Promise<number> {
    if (expireDays <= 0) return 0
    const cutoff = nowMs - expireDays * MS_PER_DAY
    const expiredIds = this.items.filter((i) => i.createdAt < cutoff).map((i) => i.id)
    if (expiredIds.length === 0) return 0

    this.items = this.items.filter((i) => i.createdAt >= cutoff)
    await Promise.all(expiredIds.map((id) => this.removeThumbnailCache(id)))
    await this.persist()
    this.notify()
    return expiredIds.length
  }

  public async addFiles(filePaths: string[]): Promise<ShelfItem[]> {
    const addedOrUpdated: ShelfItem[] = []
    const existingByPath = new Map<string, ShelfItem>()
    for (const item of this.items) {
      if (item.filePath) {
        existingByPath.set(normalize(item.filePath).toLowerCase(), item)
      }
    }

    for (const rawPath of filePaths) {
      const normalizedPath = normalize(rawPath.trim())
      if (!normalizedPath) continue

      let stat
      try {
        stat = await fs.stat(normalizedPath)
      } catch {
        continue
      }

      const key = normalizedPath.toLowerCase()
      const existing = existingByPath.get(key)
      const id = existing?.id ?? randomUUID()
      const isDir = stat.isDirectory()
      const ext = isDir ? '' : extname(normalizedPath).toLowerCase()
      const kind: ShelfItemKind = isDir
        ? 'folder'
        : IMAGE_EXTENSIONS.has(ext)
          ? 'image'
          : 'file'
      const name = basename(normalizedPath) || normalizedPath

      let thumbnailDataUrl: string | null = existing?.thumbnailDataUrl ?? null
      if (
        kind === 'image' &&
        this.thumbnailGenerator &&
        stat.size > 0 &&
        stat.size <= MAX_THUMBNAIL_SOURCE_BYTES
      ) {
        try {
          await fs.mkdir(this.thumbsDir, { recursive: true })
          const cachePath = join(this.thumbsDir, `${id}.png`)
          const thumb = await this.thumbnailGenerator(normalizedPath, cachePath)
          thumbnailDataUrl =
            thumb.dataUrl && thumb.dataUrl.length <= MAX_THUMBNAIL_DATAURL_CHARS
              ? thumb.dataUrl
              : null
        } catch {
          thumbnailDataUrl = null
        }
      } else if (kind === 'image' && stat.size > MAX_THUMBNAIL_SOURCE_BYTES) {
        thumbnailDataUrl = null
      }

      const nextItem: ShelfItem = {
        id,
        kind,
        name,
        createdAt: Date.now(),
        filePath: normalizedPath,
        sizeBytes: isDir ? undefined : stat.size,
        extension: ext || undefined,
        thumbnailDataUrl,
        missing: false
      }

      this.items = this.items.filter((i) => i.id !== id)
      addedOrUpdated.push(nextItem)
    }

    if (addedOrUpdated.length > 0) {
      this.items = [...addedOrUpdated.reverse(), ...this.items].slice(0, MAX_SHELF_ITEMS)
      await this.enforceThumbnailBudget()
      await this.persist()
      this.notify()
    }

    return this.getItemsSnapshot()
  }

  public async addText(rawText: string): Promise<ShelfItem[]> {
    const text = rawText.trim()
    if (!text) {
      return this.getItemsSnapshot()
    }

    const isUrl = isValidHttpUrl(text)
    const firstLine =
      text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0) ?? text

    let name = firstLine.slice(0, 42)
    if (isUrl) {
      try {
        const parsed = new URL(text)
        name = parsed.hostname + (parsed.pathname !== '/' ? parsed.pathname.slice(0, 24) : '')
      } catch {
        name = firstLine.slice(0, 42)
      }
    }

    const item: ShelfItem = {
      id: randomUUID(),
      kind: isUrl ? 'url' : 'text',
      name,
      createdAt: Date.now(),
      textContent: text,
      charCount: text.length,
      missing: false
    }

    this.items = [item, ...this.items].slice(0, MAX_SHELF_ITEMS)
    await this.persist()
    this.notify()
    return this.getItemsSnapshot()
  }

  /**
   * 圖片就地魔法處理：離線壓縮轉存 WebP 並自動清除 EXIF 資訊，
   * 產生可拖出新檔並記錄瘦身前後容量對比。
   */
  public async convertImageToWebp(
    id: string,
    replaceOriginalCard = false
  ): Promise<ShelfWebpResult> {
    const target = this.items.find((i) => i.id === id)
    if (!target || target.kind !== 'image' || !target.filePath) {
      return {
        items: this.getItemsSnapshot(),
        convertedItem: null,
        error: '找不到可壓縮的圖片項目'
      }
    }

    if (!this.webpConverter) {
      return {
        items: this.getItemsSnapshot(),
        convertedItem: null,
        error: '目前環境未載入離線 WebP 轉檔引擎'
      }
    }

    let sourceStat
    try {
      sourceStat = await fs.stat(target.filePath)
    } catch {
      await this.verifyFilesExistence()
      return {
        items: this.getItemsSnapshot(),
        convertedItem: null,
        error: '原始圖片已遺失，無法進行壓縮轉換'
      }
    }

    await fs.mkdir(this.processedWebpDir, { recursive: true })
    const rawBase = basename(target.name, extname(target.name))
    const newId = randomUUID()
    const outFileName = `${sanitizeFileName(rawBase)}-${newId.slice(0, 6)}.webp`
    const outputPath = join(this.processedWebpDir, outFileName)

    try {
      const result = await this.webpConverter(target.filePath, outputPath)
      let thumbnailDataUrl: string | null = target.thumbnailDataUrl ?? null
      if (this.thumbnailGenerator) {
        try {
          await fs.mkdir(this.thumbsDir, { recursive: true })
          const thumb = await this.thumbnailGenerator(
            result.outputPath,
            join(this.thumbsDir, `${newId}.png`)
          )
          thumbnailDataUrl =
            thumb.dataUrl && thumb.dataUrl.length <= MAX_THUMBNAIL_DATAURL_CHARS
              ? thumb.dataUrl
              : thumbnailDataUrl
        } catch {
          // 沿用原圖縮圖預覽
        }
      }

      const convertedItem: ShelfItem = {
        id: newId,
        kind: 'image',
        name: outFileName,
        createdAt: Date.now(),
        filePath: result.outputPath,
        sizeBytes: result.outputSizeBytes,
        originalSizeBytes: sourceStat.size,
        processedLabel: '已轉 WebP 並清除 EXIF',
        extension: '.webp',
        thumbnailDataUrl,
        missing: false
      }

      if (replaceOriginalCard) {
        this.items = this.items.map((item) => (item.id === id ? convertedItem : item))
        await this.removeThumbnailCache(id)
      } else {
        this.items = [convertedItem, ...this.items].slice(0, MAX_SHELF_ITEMS)
      }

      await this.enforceThumbnailBudget()
      await this.persist()
      this.notify()

      return {
        items: this.getItemsSnapshot(),
        convertedItem,
        error: null
      }
    } catch (err) {
      return {
        items: this.getItemsSnapshot(),
        convertedItem: null,
        error: err instanceof Error ? err.message : '圖片轉換 WebP 時發生錯誤'
      }
    }
  }

  public async remove(id: string): Promise<ShelfItem[]> {
    const target = this.items.find((i) => i.id === id)
    if (!target) {
      return this.getItemsSnapshot()
    }
    this.items = this.items.filter((i) => i.id !== id)
    await this.removeThumbnailCache(id)
    await this.persist()
    this.notify()
    return this.getItemsSnapshot()
  }

  public async clear(): Promise<ShelfItem[]> {
    const prevIds = this.items.map((i) => i.id)
    this.items = []
    await Promise.all(prevIds.map((id) => this.removeThumbnailCache(id)))
    await this.persist()
    this.notify()
    return []
  }

  public async cleanMissing(): Promise<ShelfItem[]> {
    await this.verifyFilesExistence()
    const missingIds = this.items.filter((i) => i.missing).map((i) => i.id)
    if (missingIds.length === 0) {
      return this.getItemsSnapshot()
    }
    this.items = this.items.filter((i) => !i.missing)
    await Promise.all(missingIds.map((id) => this.removeThumbnailCache(id)))
    await this.persist()
    this.notify()
    return this.getItemsSnapshot()
  }

  public async verifyFilesExistence(): Promise<boolean> {
    let changed = false
    const updated = await Promise.all(
      this.items.map(async (item) => {
        if (!item.filePath) {
          return item
        }
        let exists = false
        try {
          await fs.access(item.filePath)
          exists = true
        } catch {
          exists = false
        }
        const nextMissing = !exists
        if (Boolean(item.missing) !== nextMissing) {
          changed = true
          return { ...item, missing: nextMissing }
        }
        return item
      })
    )

    if (changed) {
      this.items = updated
      await this.persist()
      this.notify()
    }
    return changed
  }

  public async prepareDragPayload(id: string): Promise<DragPreparationResult | null> {
    const item = this.items.find((i) => i.id === id)
    if (!item) return null

    if (item.filePath) {
      try {
        await fs.access(item.filePath)
      } catch {
        await this.verifyFilesExistence()
        return null
      }

      const cachedThumb = join(this.thumbsDir, `${item.id}.png`)
      let iconPath: string | undefined
      if (item.kind === 'image') {
        try {
          await fs.access(cachedThumb)
          iconPath = cachedThumb
        } catch {
          if (this.thumbnailGenerator) {
            try {
              const stat = await fs.stat(item.filePath)
              if (stat.size > 0 && stat.size <= MAX_THUMBNAIL_SOURCE_BYTES) {
                await fs.mkdir(this.thumbsDir, { recursive: true })
                const res = await this.thumbnailGenerator(item.filePath, cachedThumb)
                iconPath = res.cachedIconPath
              }
            } catch {
              iconPath = undefined
            }
          }
        }
      }
      return { filePath: item.filePath, iconPath }
    }

    if (typeof item.textContent === 'string') {
      await fs.mkdir(this.dragTempDir, { recursive: true })
      const safeName = sanitizeFileName(item.name)
      const txtPath = join(this.dragTempDir, `${safeName}-${item.id.slice(0, 6)}.txt`)
      await fs.writeFile(txtPath, item.textContent, 'utf-8')
      return { filePath: txtPath }
    }

    return null
  }

  private async enforceThumbnailBudget(): Promise<void> {
    let retainedThumbs = 0
    const evictedIds: string[] = []
    this.items = this.items.map((item) => {
      if (!item.thumbnailDataUrl) return item
      if (
        item.thumbnailDataUrl.length > MAX_THUMBNAIL_DATAURL_CHARS ||
        retainedThumbs >= MAX_THUMBNAIL_CACHE_ITEMS
      ) {
        evictedIds.push(item.id)
        return { ...item, thumbnailDataUrl: null }
      }
      retainedThumbs += 1
      return item
    })
    if (evictedIds.length > 0) {
      await Promise.all(evictedIds.map((id) => this.removeThumbnailCache(id)))
    }
  }

  private async pruneOrphanThumbnails(): Promise<void> {
    try {
      const files = await fs.readdir(this.thumbsDir)
      const activeFiles = new Set(
        this.items.filter((i) => Boolean(i.thumbnailDataUrl)).map((i) => `${i.id}.png`)
      )
      await Promise.all(
        files
          .filter((name) => !activeFiles.has(name))
          .map((name) => fs.unlink(join(this.thumbsDir, name)).catch(() => undefined))
      )
    } catch {
      // 目錄尚未建立時略過
    }
  }

  private async removeThumbnailCache(id: string): Promise<void> {
    const cachePath = join(this.thumbsDir, `${id}.png`)
    await fs.unlink(cachePath).catch(() => undefined)
  }

  private async persist(): Promise<void> {
    const payload: ShelfPersistedData = {
      version: 1,
      items: this.items
    }
    await atomicWriteJson(this.storePath, payload)
  }

  private notify(): void {
    this.onUpdated?.(this.getItemsSnapshot())
  }

  private getItemsSnapshot(): ShelfItem[] {
    return this.items.map((item) => ({ ...item }))
  }
}
