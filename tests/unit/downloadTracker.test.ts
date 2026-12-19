import { describe, expect, it } from 'vitest'
import {
  DownloadSpeedTracker,
  inferFinalFileName,
  isTempDownloadFileName
} from '@shared/downloadTracker'

describe('瀏覽器下載暫存檔追蹤與速率計算器（downloadTracker）', () => {
  it('可正確辨識常見瀏覽器下載中暫存副檔名並還原正式檔名', () => {
    expect(isTempDownloadFileName('installer.exe.crdownload')).toBe(true)
    expect(isTempDownloadFileName('video.mp4.part')).toBe(true)
    expect(isTempDownloadFileName('archive.zip.opdownload')).toBe(true)
    expect(isTempDownloadFileName('report.pdf')).toBe(false)
    expect(isTempDownloadFileName('.crdownload')).toBe(false)

    expect(inferFinalFileName('installer.exe.crdownload')).toBe('installer.exe')
    expect(inferFinalFileName('設計簡報.pdf.part')).toBe('設計簡報.pdf')
  })

  it('計算平滑下載速度，並在暫存檔轉正後觸發一次去重完成事件', () => {
    const tracker = new DownloadSpeedTracker()
    const baseTime = 1_700_000_000_000

    tracker.seedBaseline([
      {
        fileName: 'old-file.zip',
        filePath: 'C:\\Users\\Test\\Downloads\\old-file.zip',
        sizeBytes: 1024,
        mtimeMs: baseTime - 60_000
      }
    ])

    // T0：偵測到新的 .crdownload
    const u1 = tracker.updateSnapshot(
      [
        {
          fileName: 'old-file.zip',
          filePath: 'C:\\Users\\Test\\Downloads\\old-file.zip',
          sizeBytes: 1024,
          mtimeMs: baseTime - 60_000
        },
        {
          fileName: '專案封包.zip.crdownload',
          filePath: 'C:\\Users\\Test\\Downloads\\專案封包.zip.crdownload',
          sizeBytes: 1_000_000,
          mtimeMs: baseTime
        }
      ],
      baseTime
    )
    expect(u1.hasActiveTempFiles).toBe(true)
    expect(u1.active).toHaveLength(1)
    expect(u1.active[0].fileName).toBe('專案封包.zip')
    expect(u1.completed).toHaveLength(0)

    // T0 + 1000ms：增加 4 MB -> 速率 4 MB/s
    const u2 = tracker.updateSnapshot(
      [
        {
          fileName: '專案封包.zip.crdownload',
          filePath: 'C:\\Users\\Test\\Downloads\\專案封包.zip.crdownload',
          sizeBytes: 5_000_000,
          mtimeMs: baseTime + 1000
        }
      ],
      baseTime + 1000
    )
    expect(u2.active[0].downloadedBytes).toBe(5_000_000)
    expect(u2.active[0].speedBytesPerSec).toBe(4_000_000)

    // T0 + 2000ms：暫存檔重命名為正式檔案 -> 觸發完成事件且無活躍暫存檔
    const finalEntries = [
      {
        fileName: '專案封包.zip',
        filePath: 'C:\\Users\\Test\\Downloads\\專案封包.zip',
        sizeBytes: 8_500_000,
        mtimeMs: baseTime + 2000
      }
    ]
    const u3 = tracker.updateSnapshot(finalEntries, baseTime + 2000)
    expect(u3.hasActiveTempFiles).toBe(false)
    expect(u3.completed).toHaveLength(1)
    expect(u3.completed[0].fileName).toBe('專案封包.zip')
    expect(u3.completed[0].sizeBytes).toBe(8_500_000)

    // 再次掃描相同目錄不可重複觸發完成通知
    const u4 = tracker.updateSnapshot(finalEntries, baseTime + 2700)
    expect(u4.completed).toHaveLength(0)
  })

  it('支援 Chrome Unconfirmed *.crdownload 轉正檔名偵測，且中途取消不誤報完成', () => {
    const tracker = new DownloadSpeedTracker()
    const baseTime = 1_700_000_100_000
    tracker.seedBaseline([])

    tracker.updateSnapshot(
      [
        {
          fileName: 'Unconfirmed 83921.crdownload',
          filePath: 'C:\\Downloads\\Unconfirmed 83921.crdownload',
          sizeBytes: 500_000,
          mtimeMs: baseTime
        }
      ],
      baseTime
    )

    const completed = tracker.updateSnapshot(
      [
        {
          fileName: '螢幕截圖.png',
          filePath: 'C:\\Downloads\\螢幕截圖.png',
          sizeBytes: 920_000,
          mtimeMs: baseTime + 900
        }
      ],
      baseTime + 900
    )
    expect(completed.completed).toHaveLength(1)
    expect(completed.completed[0].fileName).toBe('螢幕截圖.png')

    // 測試取消下載（暫存檔直接消失且無新檔）-> 不產生完成事件
    tracker.updateSnapshot(
      [
        {
          fileName: '螢幕截圖.png',
          filePath: 'C:\\Downloads\\螢幕截圖.png',
          sizeBytes: 920_000,
          mtimeMs: baseTime + 900
        },
        {
          fileName: 'cancelled.iso.part',
          filePath: 'C:\\Downloads\\cancelled.iso.part',
          sizeBytes: 120_000,
          mtimeMs: baseTime + 2000
        }
      ],
      baseTime + 2000
    )

    const cancelled = tracker.updateSnapshot(
      [
        {
          fileName: '螢幕截圖.png',
          filePath: 'C:\\Downloads\\螢幕截圖.png',
          sizeBytes: 920_000,
          mtimeMs: baseTime + 900
        }
      ],
      baseTime + 3000
    )
    expect(cancelled.hasActiveTempFiles).toBe(false)
    expect(cancelled.completed).toHaveLength(0)
  })
})
