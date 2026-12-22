import { readFileSync } from 'fs'
import { join } from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MediaService } from '../../src/main/mediaService'
import type { MediaState } from '../../src/shared/types'

const ROOT_DIR = process.cwd()

describe('游標流暢度與長時防漏護欄', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('windowManager 與 useHitRegion 嚴禁使用 { forward: true } 或全域 mousemove 轉發 ping-pong', () => {
    const windowManagerSrc = readFileSync(join(ROOT_DIR, 'src/main/windowManager.ts'), 'utf-8')
    const useHitRegionSrc = readFileSync(join(ROOT_DIR, 'src/renderer/hooks/useHitRegion.ts'), 'utf-8')

    // 只檢查實際程式碼行（忽略註解）
    const wmCodeLines = windowManagerSrc
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*'))
      .join('\n')
    const hrCodeLines = useHitRegionSrc
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*'))
      .join('\n')

    expect(wmCodeLines).not.toMatch(/forward\s*:\s*true/)
    expect(wmCodeLines).toMatch(/win\.setIgnoreMouseEvents\(effectiveIgnore\)/)
    expect(hrCodeLines).not.toMatch(/addEventListener\(\s*['"]mousemove['"]/)
    expect(hrCodeLines).not.toMatch(/setIgnoreMouseEvents/)
  })

  it('MediaService 在頻譜未顯示時徹底停止 30fps 模擬頻譜計時器與非零頻譜推播', () => {
    vi.useFakeTimers()
    const states: MediaState[] = []
    const service = new MediaService({
      useMockMedia: true,
      bridgeDir: join(ROOT_DIR, 'native-bridge'),
      onStateChange: (next) => {
        states.push(next)
      }
    })

    service.start()
    states.length = 0

    // 關閉頻譜可視狀態後，應立即清零一次，且後續 300ms 內不得出現 30fps 頻譜推播
    service.setSpectrumActive(false)
    expect(service.getState().spectrum.every((v) => v === 0)).toBe(true)

    const afterHideCount = states.length
    vi.advanceTimersByTime(300)
    // 僅允許 500ms 進度計時器（此時尚未滿 500ms，因此應為 0 次）
    expect(states.length).toBe(afterHideCount)

    // 重新開啟頻譜可視狀態後，應恢復 30fps 頻譜更新
    service.setSpectrumActive(true)
    vi.advanceTimersByTime(150)
    expect(states.length).toBeGreaterThan(afterHideCount)
    expect(service.getState().spectrum.some((v) => v > 0)).toBe(true)

    service.destroy()
  })

  it('native-bridge/bridge.py 具備 64 位元 GDI 控制代碼簽章、藍牙低頻白名單與防卡高頻門檻', () => {
    const bridgeSrc = readFileSync(join(ROOT_DIR, 'native-bridge/bridge.py'), 'utf-8')
    expect(bridgeSrc).toMatch(/SAMPLE_INTERVAL_SEC\s*=\s*1\.5/)
    expect(bridgeSrc).toMatch(/POLL_INTERVAL_SEC\s*=\s*25\.0/)
    expect(bridgeSrc).toMatch(/IDLE_POLL_SEC\s*=\s*0\.13/)
    expect(bridgeSrc).toMatch(/gdi32\.CreateCompatibleDC\.restype\s*=\s*wintypes\.HDC/)
    expect(bridgeSrc).toMatch(/gdi32\.CreateDIBSection\.restype\s*=\s*wintypes\.HBITMAP/)
    expect(bridgeSrc).toMatch(/gdi32\.SelectObject\.restype\s*=\s*wintypes\.HGDIOBJ/)
    expect(bridgeSrc).toMatch(/user32\.GetDC\.restype\s*=\s*wintypes\.HDC/)
    expect(bridgeSrc).toMatch(/user32\.ReleaseDC\.argtypes\s*=\s*\[wintypes\.HWND,\s*wintypes\.HDC\]/)
    expect(bridgeSrc).toMatch(/for enumerator in \("BTHENUM", "BTHHFENUM"\):/)
    expect(bridgeSrc).toMatch(/if not item\["isAudioHint"\]:/)
    expect(bridgeSrc).toMatch(/GetClipboardSequenceNumber/)
  })

  it('clipboardService 優先以 readBuffer("PNG") 與原生序號閘門略過未變動圖片，避免重複 toPNG() 阻塞主執行緒', () => {
    const clipSrc = readFileSync(join(ROOT_DIR, 'src/main/clipboardService.ts'), 'utf-8')
    expect(clipSrc).toMatch(/clipboard\.readBuffer\('PNG'\)/)
    expect(clipSrc).toMatch(/lastImageFastKey/)
    expect(clipSrc).toMatch(/notifyNativeSequence/)
    expect(clipSrc).toMatch(/this\.latestSequence === this\.lastPolledSequence/)
  })
})
