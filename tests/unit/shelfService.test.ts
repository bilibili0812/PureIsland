import { execFile } from 'child_process'
import { existsSync, promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { promisify } from 'util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  MAX_THUMBNAIL_CACHE_ITEMS,
  ShelfService
} from '../../src/main/shelfService'

const execFileAsync = promisify(execFile)

describe('暫存架持久化、遺失檔案處理與拖出準備（ShelfService）', () => {
  let workDir: string
  let userDataDir: string
  let fixtureDir: string

  beforeEach(async () => {
    workDir = await fs.mkdtemp(join(tmpdir(), 'pureisland-shelf-test-'))
    userDataDir = join(workDir, 'userData')
    fixtureDir = join(workDir, 'fixtures')
    await fs.mkdir(userDataDir, { recursive: true })
    await fs.mkdir(fixtureDir, { recursive: true })
  })

  afterEach(async () => {
    await fs.rm(workDir, { recursive: true, force: true })
  })

  it('應正確加入檔案、資料夾、圖片、純文字與網址，並在重新啟動後完整留存', async () => {
    const docFile = join(fixtureDir, '會議紀錄.txt')
    const imgFile = join(fixtureDir, '預覽圖.png')
    const subFolder = join(fixtureDir, '專案資料夾')
    await fs.writeFile(docFile, '測試內容', 'utf-8')
    await fs.writeFile(imgFile, Buffer.from([137, 80, 78, 71]), 'binary')
    await fs.mkdir(subFolder)

    const service = new ShelfService({
      userDataDir,
      thumbnailGenerator: async (_filePath, cachePath) => {
        await fs.writeFile(cachePath, Buffer.from('mock-thumb'))
        return { dataUrl: 'data:image/png;base64,AAAA', cachedIconPath: cachePath }
      }
    })
    await service.init()

    await service.addFiles([docFile, imgFile, subFolder])
    await service.addText('這是一段跨視窗測試文字片段')
    await service.addText('https://www.google.com/search?q=PureIsland')

    // 模擬重啟應用程式，使用相同 userDataDir 建立全新實例
    const reloaded = new ShelfService({ userDataDir })
    const items = await reloaded.init()

    expect(items).toHaveLength(5)
    expect(items.find((i) => i.name === '會議紀錄.txt')?.kind).toBe('file')
    expect(items.find((i) => i.name === '預覽圖.png')).toMatchObject({
      kind: 'image',
      thumbnailDataUrl: 'data:image/png;base64,AAAA'
    })
    expect(items.find((i) => i.name === '專案資料夾')?.kind).toBe('folder')
    expect(items.find((i) => i.kind === 'text')?.charCount).toBe('這是一段跨視窗測試文字片段'.length)
    expect(items.find((i) => i.kind === 'url')?.textContent).toBe(
      'https://www.google.com/search?q=PureIsland'
    )
  })

  it('當原始檔案在外部被刪除時，應標記 missing 且不崩潰，並支援一鍵清理遺失項目', async () => {
    const tempFile = join(fixtureDir, '將被刪除的檔案.txt')
    await fs.writeFile(tempFile, 'hello', 'utf-8')

    const service = new ShelfService({ userDataDir })
    await service.init()
    await service.addFiles([tempFile])
    await service.addText('保留文字片段')

    // 在外部移除檔案
    await fs.unlink(tempFile)

    const itemsAfterDelete = await service.list()
    const missingItem = itemsAfterDelete.find((i) => i.name === '將被刪除的檔案.txt')
    expect(missingItem?.missing).toBe(true)

    // 嘗試對已遺失檔案準備拖出時應安全回傳 null，嚴禁拋錯
    const dragPayload = await service.prepareDragPayload(missingItem!.id)
    expect(dragPayload).toBeNull()

    // 一鍵清理遺失項目後僅保留有效項目
    const cleaned = await service.cleanMissing()
    expect(cleaned).toHaveLength(1)
    expect(cleaned[0].kind).toBe('text')
  })

  it('拖出文字片段時應即時實體化乾淨的 UTF-8 .txt 暫存檔', async () => {
    const service = new ShelfService({ userDataDir })
    await service.init()
    const [textItem] = await service.addText('第一行標題\n這是要拖出給外部程式的繁體中文內容。')

    const payload = await service.prepareDragPayload(textItem.id)
    expect(payload).not.toBeNull()
    expect(payload!.filePath.endsWith('.txt')).toBe(true)

    const written = await fs.readFile(payload!.filePath, 'utf-8')
    expect(written).toBe('第一行標題\n這是要拖出給外部程式的繁體中文內容。')
  })

  it('當 shelf.json 毀損時應自動備份並恢復為乾淨空清單', async () => {
    const shelfPath = join(userDataDir, 'shelf.json')
    await fs.writeFile(shelfPath, '{ invalid json !!!', 'utf-8')

    const service = new ShelfService({ userDataDir })
    const items = await service.init()
    expect(items).toEqual([])

    const files = await fs.readdir(userDataDir)
    expect(files.some((f) => f.startsWith('shelf.json.corrupt-'))).toBe(true)
  })

  it('應支援含中文、空白與超長檔名的 Windows 路徑原生拖出，並執行圖片縮圖記憶體上限保護', async () => {
    const longChineseName =
      '2026 年度 台灣繁體中文 專案架構審計報告 與 跨視窗檔案暫存拖放測試 長檔名驗證範例檔案 最終定稿版.png'
    const longFilePath = join(fixtureDir, longChineseName)
    await fs.writeFile(longFilePath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))

    const service = new ShelfService({
      userDataDir,
      thumbnailGenerator: async (_filePath, cachePath) => {
        await fs.writeFile(cachePath, Buffer.from('tiny-png'))
        return { dataUrl: 'data:image/jpeg;base64,BBBB', cachedIconPath: cachePath }
      }
    })
    await service.init()

    const added = await service.addFiles([longFilePath])
    expect(added[0].name).toBe(longChineseName)
    const dragPayload = await service.prepareDragPayload(added[0].id)
    expect(dragPayload?.filePath).toBe(longFilePath)
    expect(dragPayload?.iconPath).toBeTruthy()

    // 建立超過 MAX_THUMBNAIL_CACHE_ITEMS 張圖片，驗證記憶體內縮圖數量嚴格受限
    const batchPaths: string[] = []
    for (let i = 0; i < MAX_THUMBNAIL_CACHE_ITEMS + 4; i++) {
      const p = join(fixtureDir, `圖片測試 ${i}.png`)
      await fs.writeFile(p, Buffer.from([137, 80, 78, 71]))
      batchPaths.push(p)
    }
    const afterMany = await service.addFiles(batchPaths)
    const retainedThumbCount = afterMany.filter((item) => Boolean(item.thumbnailDataUrl)).length
    expect(retainedThumbCount).toBeLessThanOrEqual(MAX_THUMBNAIL_CACHE_ITEMS)
  })

  it('圖片轉換 WebP 應真實壓縮並清除所有 EXIF 隱私中繼資料', async () => {
    const venvPython = resolve(__dirname, '../../native-bridge/.venv/Scripts/python.exe')
    const pythonBin = existsSync(venvPython) ? venvPython : 'python'
    const exifJpegPath = join(fixtureDir, '含EXIF範例照片.jpg')

    // 產生一張帶有真實 EXIF 標記（相機型號與拍攝軟體）的測試 JPEG
    const makeExifScript = [
      'import sys',
      'from PIL import Image',
      'im = Image.new("RGB", (240, 180), (140, 190, 230))',
      'exif = im.getexif()',
      'exif[0x010F] = "PureCamera"',
      'exif[0x0131] = "SecretEditor"',
      'im.save(sys.argv[1], format="JPEG", quality=98, exif=exif)'
    ].join('\n')
    await execFileAsync(pythonBin, ['-c', makeExifScript, exifJpegPath])

    const service = new ShelfService({
      userDataDir,
      webpConverter: async (src, dst) => {
        const convertScript = [
          'import sys',
          'from PIL import Image, ImageOps',
          'with Image.open(sys.argv[1]) as im:',
          '    im = ImageOps.exif_transpose(im).convert("RGB")',
          '    im.save(sys.argv[2], format="WEBP", quality=82, method=4)'
        ].join('\n')
        await execFileAsync(pythonBin, ['-c', convertScript, src, dst])
        const stat = await fs.stat(dst)
        return { outputPath: dst, outputSizeBytes: stat.size }
      }
    })
    await service.init()

    const [imgItem] = await service.addFiles([exifJpegPath])
    const webpRes = await service.convertImageToWebp(imgItem.id, false)

    expect(webpRes.error).toBeNull()
    expect(webpRes.convertedItem).not.toBeNull()
    expect(webpRes.convertedItem!.extension).toBe('.webp')
    expect(webpRes.convertedItem!.originalSizeBytes).toBeGreaterThan(0)
    expect(webpRes.convertedItem!.sizeBytes).toBeGreaterThan(0)

    // 驗證輸出確實為 RIFF WEBP 且 EXIF 已被完全剝除
    const outBytes = await fs.readFile(webpRes.convertedItem!.filePath!)
    expect(outBytes.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(outBytes.subarray(8, 12).toString('ascii')).toBe('WEBP')

    const { stdout: exifCountOut } = await execFileAsync(pythonBin, [
      '-c',
      'import sys; from PIL import Image; im = Image.open(sys.argv[1]); print(len(im.getexif()))',
      webpRes.convertedItem!.filePath!
    ])
    expect(exifCountOut.trim()).toBe('0')
  })

  it('暫存項目自動過期清理應僅移除過期紀錄，絕不刪除使用者磁碟上的原始檔案', async () => {
    const oldFile = join(fixtureDir, '三天前的重要簡報.txt')
    const freshFile = join(fixtureDir, '剛加入的檔案.txt')
    await fs.writeFile(oldFile, '不可誤刪原檔', 'utf-8')
    await fs.writeFile(freshFile, '最新資料', 'utf-8')

    const now = Date.now()
    const fiveDaysAgo = now - 5 * 24 * 60 * 60 * 1000
    await fs.writeFile(
      join(userDataDir, 'shelf.json'),
      JSON.stringify({
        version: 1,
        items: [
          {
            id: 'old-1',
            kind: 'file',
            name: '三天前的重要簡報.txt',
            createdAt: fiveDaysAgo,
            filePath: oldFile,
            sizeBytes: 18,
            extension: '.txt'
          },
          {
            id: 'fresh-1',
            kind: 'file',
            name: '剛加入的檔案.txt',
            createdAt: now - 1000,
            filePath: freshFile,
            sizeBytes: 12,
            extension: '.txt'
          }
        ]
      }),
      'utf-8'
    )

    const service = new ShelfService({ userDataDir })
    const items = await service.init(3)
    expect(items).toHaveLength(1)
    expect(items[0].id).toBe('fresh-1')

    // 關鍵斷言：使用者磁碟上的原始檔案必須 100% 完好存在
    expect(existsSync(oldFile)).toBe(true)
    expect(await fs.readFile(oldFile, 'utf-8')).toBe('不可誤刪原檔')
  })
})
