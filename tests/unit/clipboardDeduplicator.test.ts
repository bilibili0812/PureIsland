import { describe, expect, it } from 'vitest'
import { ClipboardDeduplicator } from '../../src/main/clipboardService'

describe('剪貼簿去重與自我複製過濾（ClipboardDeduplicator）', () => {
  it('相同文字或圖片指紋不得重複通知，新內容才觸發提醒', () => {
    const dedup = new ClipboardDeduplicator()
    const fp1 = ClipboardDeduplicator.hashText('這是一段很長的台灣繁體中文測試剪貼簿內容')
    const fp2 = ClipboardDeduplicator.hashBuffer(Buffer.from([137, 80, 78, 71, 1, 2, 3]))

    expect(dedup.shouldNotify(fp1)).toBe(true)
    expect(dedup.shouldNotify(fp1)).toBe(false)
    expect(dedup.shouldNotify(fp2)).toBe(true)
    expect(dedup.shouldNotify(fp2)).toBe(false)
  })

  it('啟動種子與 PureIsland 自身複製操作應被靜默排除，避免誤彈提醒', () => {
    const dedup = new ClipboardDeduplicator()
    const existingFp = ClipboardDeduplicator.hashText('啟動前原本就留在剪貼簿的舊資料內容')
    dedup.seed(existingFp)
    expect(dedup.shouldNotify(existingFp)).toBe(false)

    const selfCopyFp = ClipboardDeduplicator.hashText('使用者在靈動島內按下複製按鈕的內容字串')
    dedup.suppressNext(selfCopyFp)
    expect(dedup.shouldNotify(selfCopyFp)).toBe(false)

    // 之後外部再複製其他內容仍正常通知
    const externalFp = ClipboardDeduplicator.hashText('從瀏覽器複製的一段外部參考文章與連結')
    expect(dedup.shouldNotify(externalFp)).toBe(true)
  })

  it('正確篩選有意義的文字片段（排除過短雜訊、保留長文／網址／多行）', () => {
    expect(ClipboardDeduplicator.isMeaningfulText('')).toBe(false)
    expect(ClipboardDeduplicator.isMeaningfulText('OK')).toBe(false)
    expect(ClipboardDeduplicator.isMeaningfulText('測試短字')).toBe(false)
    expect(ClipboardDeduplicator.isMeaningfulText('https://example.com')).toBe(true)
    expect(
      ClipboardDeduplicator.isMeaningfulText('這是一段超過二十個字元的剪貼簿長文字測試內容')
    ).toBe(true)
    expect(ClipboardDeduplicator.isMeaningfulText('第一行重點\n第二行待辦事項')).toBe(true)
  })
})
