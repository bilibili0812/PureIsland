import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { pathToFileURL } from 'url'
import type { PureIslandApi } from '../../src/preload/index'

type PureIslandWindow = Window & { pureIsland: PureIslandApi }

const PROJECT_ROOT = resolve(__dirname, '../..')
const MAIN_ENTRY = join(PROJECT_ROOT, 'out/main/index.js')
const SCREENSHOT_DIR = join(__dirname, 'screenshots')

const FORBIDDEN_ENGLISH_UI =
  /\b(Media|Shelf|Settings|Notes|Timer|Drop files here|No media playing|Copy|Reset|Pause|Play|Volume|Mute|Diagnostics)\b/
const FORBIDDEN_PRC_TERMS = /(鼠标|拖拽|粘贴|音频|屏幕|设置|文件夹|快捷键|剪贴板|默认)/

async function assertTraditionalChineseOnly(page: Page, contextLabel: string): Promise<void> {
  const text = await page.locator('[data-testid="island-shell"]').innerText()
  expect(text, `「${contextLabel}」偵測到殘留英文介面文字：${text}`).not.toMatch(FORBIDDEN_ENGLISH_UI)
  expect(text, `「${contextLabel}」偵測到簡體字或中國慣用語：${text}`).not.toMatch(FORBIDDEN_PRC_TERMS)
}

async function assertShellWithinViewport(page: Page, contextLabel: string): Promise<void> {
  const box = await page.locator('[data-testid="island-shell"]').boundingBox()
  expect(box, `「${contextLabel}」找不到靈動島容器邊界`).not.toBeNull()
  const viewport = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }))
  expect(box!.x, `「${contextLabel}」左邊界遭到裁切`).toBeGreaterThanOrEqual(0)
  expect(box!.y, `「${contextLabel}」上邊界遭到裁切`).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width, `「${contextLabel}」右邊界遭到裁切`).toBeLessThanOrEqual(
    viewport.width
  )
  expect(box!.y + box!.height, `「${contextLabel}」下邊界遭到裁切`).toBeLessThanOrEqual(
    viewport.height
  )
}

async function launchPureIsland(
  userDataDir: string,
  extraArgs: string[] = []
): Promise<{
  app: ElectronApplication
  page: Page
  consoleErrors: string[]
  pageErrors: string[]
}> {
  const app = await electron.launch({
    args: [MAIN_ENTRY, '--mock-media', '--test-mode', `--user-data-dir=${userDataDir}`, ...extraArgs],
    env: {
      ...process.env,
      PUREISLAND_MOCK_MEDIA: '1',
      PUREISLAND_TEST_MODE: '1'
    }
  })

  const page = await app.firstWindow()
  const consoleErrors: string[] = []
  const pageErrors: string[] = []

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text())
    }
  })
  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  await page.waitForSelector('[data-testid="island-shell"]', { state: 'visible' })
  await page.waitForTimeout(450)
  return { app, page, consoleErrors, pageErrors }
}

async function waitForSpringSettle(page: Page, ms = 420): Promise<void> {
  await page.waitForTimeout(ms)
}

test.describe('PureIsland 第六輪進階體驗端對端與雙主題視覺截圖驗收', () => {
  let tempRoot: string
  let userDataDir: string

  test.beforeAll(async () => {
    await fs.rm(SCREENSHOT_DIR, { recursive: true, force: true }).catch(() => undefined)
    await fs.mkdir(SCREENSHOT_DIR, { recursive: true })
    tempRoot = await fs.mkdtemp(join(tmpdir(), 'pureisland-e2e-r6-'))
    userDataDir = join(tempRoot, 'userData')
    await fs.mkdir(userDataDir, { recursive: true })
  })

  test.afterAll(async () => {
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  test('全功能閉環：三段式半透明懸浮、完整同步歌詞與跳轉、自由拖動歸位、第五輪 HUD 與雙主題', async () => {
    test.setTimeout(150_000)
    const first = await launchPureIsland(userDataDir)
    const { page } = first
    let savedDraggedPos = { x: 0, y: 0 }
    let initialTopCenterPos = { x: 0, y: 0 }

    try {
      const shell = page.locator('[data-testid="island-shell"]')

      // 0. 驗證視窗本身無選單列且根元素全透明（避免頂部出現白色標題列殘影）
      const windowChromeCheck = await first.app.evaluate(({ BrowserWindow, Menu }) => {
        const win = BrowserWindow.getAllWindows()[0]
        return {
          hasAppMenu: Menu.getApplicationMenu() !== null,
          menuBarVisible: win?.isMenuBarVisible() ?? false,
          resizable: win?.isResizable() ?? true,
          minimizable: win?.isMinimizable() ?? true,
          maximizable: win?.isMaximizable() ?? true,
          fullScreenable: win?.isFullScreenable() ?? true
        }
      })
      expect(windowChromeCheck.hasAppMenu).toBe(false)
      expect(windowChromeCheck.menuBarVisible).toBe(false)
      expect(windowChromeCheck.resizable).toBe(false)
      expect(windowChromeCheck.minimizable).toBe(false)
      expect(windowChromeCheck.maximizable).toBe(false)
      expect(windowChromeCheck.fullScreenable).toBe(false)

      const rootBackgrounds = await page.evaluate(() => {
        const htmlBg = getComputedStyle(document.documentElement).backgroundColor
        const bodyBg = getComputedStyle(document.body).backgroundColor
        const rootBg = getComputedStyle(document.getElementById('root')!).backgroundColor
        return { htmlBg, bodyBg, rootBg }
      })
      expect(rootBackgrounds.htmlBg).toBe('rgba(0, 0, 0, 0)')
      expect(rootBackgrounds.bodyBg).toBe('rgba(0, 0, 0, 0)')
      expect(rootBackgrounds.rootBg).toBe('rgba(0, 0, 0, 0)')

      // 1. 收合態驗證預設「點擊展開」、有詞豁免不半透明與同步動態歌詞即時切換
      await expect(shell).toHaveAttribute('data-mode', 'collapsed')
      await expect(shell).toHaveAttribute('data-theme', 'light')
      const lyricLocator = page.locator('[data-testid="collapsed-lyric-line"]')
      await expect(lyricLocator).toBeVisible({ timeout: 5000 })
      const firstLyricText = (await lyricLocator.innerText()).trim()
      expect(firstLyricText.length).toBeGreaterThan(0)

      // 有詞豁免規則：游標移開膠囊，正在顯示動態歌詞時必須維持清晰不透明（opacity = 1）
      await page.mouse.move(10, 420)
      await page.waitForTimeout(260)
      await expect(shell).toHaveAttribute('data-visual-stage', 'solid')
      const lyricsOpacity = await shell.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity))
      expect(lyricsOpacity).toBeGreaterThanOrEqual(0.98)

      await shell.hover()
      await page.waitForTimeout(600)
      await expect(shell).toHaveAttribute('data-mode', 'collapsed')
      await expect(shell).toHaveAttribute('data-visual-stage', 'hover-solid')
      await assertShellWithinViewport(page, '收合態動態歌詞-淺色純白')
      await assertTraditionalChineseOnly(page, '收合態動態歌詞-淺色純白')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '01-collapsed-lyrics-light.png') })

      // 等待時間軸前進，驗證動態歌詞自動切換至下一句
      await expect
        .poll(async () => (await lyricLocator.innerText()).trim(), {
          timeout: 6000,
          intervals: [250, 350, 500]
        })
        .not.toBe(firstLyricText)

      // 驗證展開媒體頁「詞」快捷按鈕停用後：
      // (a) 收合態退回顯示原曲名「清晨白霧」
      // (b) 游標移開 -> 第一段待機半透明（idle-translucent, opacity ≈ 0.48）
      // (c) 游標懸停 -> 第二段不透明不展開（hover-solid, opacity = 1, mode = collapsed）
      // (d) 左鍵單擊 -> 第三段平滑展開（expanded）
      await shell.click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="media-lyrics-toggle-btn"]').click()
      await first.app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        win?.webContents.send('island:command', { type: 'collapse' })
      })
      await waitForSpringSettle(page)
      await expect(page.locator('[data-testid="collapsed-media-title"]')).toContainText('清晨白霧')

      await page.mouse.move(10, 420)
      await page.waitForTimeout(300)
      await expect(shell).toHaveAttribute('data-visual-stage', 'idle-translucent')
      const idleOpacity = await shell.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity))
      expect(idleOpacity).toBeGreaterThanOrEqual(0.42)
      expect(idleOpacity).toBeLessThanOrEqual(0.54)
      await assertShellWithinViewport(page, '三段式-待機半透明-淺色純白')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '30-idle-translucent-light.png') })

      await shell.hover()
      await page.waitForTimeout(280)
      await expect(shell).toHaveAttribute('data-mode', 'collapsed')
      await expect(shell).toHaveAttribute('data-visual-stage', 'hover-solid')
      const hoverOpacity = await shell.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity))
      expect(hoverOpacity).toBeGreaterThanOrEqual(0.98)
      await page.screenshot({ path: join(SCREENSHOT_DIR, '31-hover-solid-light.png') })

      await shell.click()
      await waitForSpringSettle(page)
      await expect(shell).toHaveAttribute('data-mode', 'expanded')
      await expect(shell).toHaveAttribute('data-visual-stage', 'expanded')

      // 重新開啟同步動態歌詞並收合，驗證立即恢復「有詞不半透明」
      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.settings.update({ syncedLyricsEnabled: true })
      })
      await first.app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        win?.webContents.send('island:command', { type: 'collapse' })
      })
      await waitForSpringSettle(page, 300)
      await page.mouse.move(10, 420)
      await page.waitForTimeout(260)
      await expect(lyricLocator).toBeVisible()
      await expect(shell).toHaveAttribute('data-visual-stage', 'solid')

      // 1.5 驗證「頂端一甩拖放感應」進入 drag-target 與中途取消 300ms 自動復原收合
      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.liveActivities.simulateDragApproach('enter')
      })
      await waitForSpringSettle(page, 300)
      await expect(shell).toHaveAttribute('data-mode', 'drag-target')
      await expect(page.locator('[data-testid="drag-target-overlay"]')).toContainText(
        '放開即可收進暫存架'
      )
      await assertShellWithinViewport(page, '頂端一甩拖放預覽-淺色純白')
      await assertTraditionalChineseOnly(page, '頂端一甩拖放預覽-淺色純白')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '20-drag-approach-light.png') })

      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.liveActivities.simulateDragApproach('leave')
      })
      await page.waitForTimeout(480)
      await expect(shell).toHaveAttribute('data-mode', 'collapsed')

      // 1.6 驗證系統即時活動 HUD：下載進行中附身、電源充電／低電量、藍牙耳機連線電量（淺色純白）
      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.downloads.simulate({
          kind: 'progress',
          fileName: 'PureIsland-更新封包.zip',
          downloadedBytes: 44_564_480,
          speedBytesPerSec: 8_598_323
        })
      })
      await waitForSpringSettle(page, 280)
      await expect(page.locator('[data-testid="collapsed-download-progress"]')).toBeVisible()
      await assertShellWithinViewport(page, '收合態下載進行中-淺色純白')
      await assertTraditionalChineseOnly(page, '收合態下載進行中-淺色純白')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '21-download-progress-light.png') })

      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.downloads.simulate({ kind: 'clear' })
        await api.liveActivities.simulatePower({ kind: 'plugged-in', batteryPercent: 84 })
      })
      await waitForSpringSettle(page, 280)
      await expect(page.locator('[data-testid="collapsed-power-hud"]')).toContainText(
        '已接上電源 · 充電中 84%'
      )
      await assertShellWithinViewport(page, '電源充電HUD-淺色純白')
      await assertTraditionalChineseOnly(page, '電源充電HUD-淺色純白')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '22-power-charging-light.png') })

      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.liveActivities.simulatePower({ kind: 'low-battery', batteryPercent: 12 })
      })
      await waitForSpringSettle(page, 280)
      await expect(page.locator('[data-testid="collapsed-power-hud"]')).toContainText(
        '電量偏低 · 剩餘 12%'
      )
      await assertShellWithinViewport(page, '低電量HUD-淺色純白')
      await assertTraditionalChineseOnly(page, '低電量HUD-淺色純白')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '23-power-low-light.png') })

      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.liveActivities.simulateBluetooth({
          deviceName: 'AirPods Pro',
          batteryPercent: 92
        })
      })
      await waitForSpringSettle(page, 280)
      await expect(page.locator('[data-testid="collapsed-bluetooth-hud"]')).toContainText(
        'AirPods Pro'
      )
      await expect(page.locator('[data-testid="collapsed-bluetooth-battery"]')).toHaveText('92%')
      await assertShellWithinViewport(page, '藍牙連線電量HUD-淺色純白')
      await assertTraditionalChineseOnly(page, '藍牙連線電量HUD-淺色純白')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '24-bluetooth-hud-light.png') })

      // 等待藍牙與電源 HUD 自動收回，接著測試下載完成 4 秒 HUD 並點擊「收進暫存架」
      await page.waitForTimeout(4200)
      await expect(page.locator('[data-testid="collapsed-bluetooth-hud"]')).toHaveCount(0)
      await expect(page.locator('[data-testid="collapsed-power-hud"]')).toHaveCount(0)

      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.downloads.simulate({
          kind: 'completed',
          fileName: 'PureIsland-設計系統.pdf',
          sizeBytes: 4_820_000
        })
      })
      await waitForSpringSettle(page, 280)
      await expect(page.locator('[data-testid="collapsed-download-complete-hud"]')).toContainText(
        '下載完成 · PureIsland-設計系統.pdf'
      )
      await assertShellWithinViewport(page, '下載完成HUD-淺色純白')
      await assertTraditionalChineseOnly(page, '下載完成HUD-淺色純白')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '25-download-complete-light.png') })

      // 點擊「收進暫存架」直接把下載完成檔案收進暫存架
      await page.locator('[data-testid="dl-hud-shelf-btn"]').click()
      await waitForSpringSettle(page)
      await expect(shell).toHaveAttribute('data-mode', 'expanded')
      await expect(shell).toHaveAttribute('data-tab', 'shelf')
      await expect(page.locator('[data-testid="shelf-item"]')).toHaveCount(1)
      await expect(page.locator('[data-testid="shelf-item"]').first()).toContainText(
        'PureIsland-設計系統.pdf'
      )

      // 清理該模擬項目並收合，繼續既有的滾輪、剪貼簿與全模組驗證
      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.shelf.clear()
      })
      await first.app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        win?.webContents.send('island:command', { type: 'collapse' })
      })
      await waitForSpringSettle(page)

      // 2. 收合態滾輪直調系統音量 HUD（且滾輪期間鎖定不自動展開）
      await shell.dispatchEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
      await shell.dispatchEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
      await waitForSpringSettle(page, 260)
      await expect(shell).toHaveAttribute('data-mode', 'collapsed')
      await expect(page.locator('[data-testid="collapsed-volume-label"]')).toHaveText('68%')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '02-collapsed-volume-hud.png') })
      await page.waitForTimeout(1350)
      await expect(page.locator('[data-testid="collapsed-volume-hud"]')).toHaveCount(0)

      // 3. 剪貼簿自動彈出提醒並點擊固定至暫存架
      const uniqueClipboardText = `https://pureisland.tw/release-v3?ref=${Date.now()}`
      await first.app.evaluate(({ clipboard }, text) => {
        clipboard.writeText(text)
      }, uniqueClipboardText)

      const toast = page.locator('[data-testid="clipboard-toast"]')
      await expect(toast).toBeVisible({ timeout: 5000 })
      await waitForSpringSettle(page, 260)
      await assertTraditionalChineseOnly(page, '剪貼簿彈出提醒')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '03-clipboard-toast.png') })
      await toast.click()
      await waitForSpringSettle(page)
      await expect(shell).toHaveAttribute('data-mode', 'expanded')
      await expect(shell).toHaveAttribute('data-tab', 'shelf')
      await page.locator('[data-testid="pin-button"]').click()

      // 4. 神速指令列：即時數學速算、單位換算、色碼預覽與自然指令（t / n）
      await page.locator('[data-testid="open-command-bar-btn"]').click()
      await waitForSpringSettle(page)
      await expect(shell).toHaveAttribute('data-mode', 'command-bar')
      const cmdInput = page.locator('[data-testid="command-bar-input"]')

      // 測試安全速算 (420 + 415) / 2
      await cmdInput.fill('(420 + 415) / 2')
      await expect(page.locator('[data-testid="command-result-0"]')).toContainText('= 417.5')
      await waitForSpringSettle(page, 260)
      await assertShellWithinViewport(page, '神速指令列-即時速算')
      await assertTraditionalChineseOnly(page, '神速指令列-即時速算')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '04-command-bar-calc.png') })

      // 測試單位換算與色碼色塊預覽
      await cmdInput.fill('176 cm to ft')
      await expect(page.locator('[data-testid="command-result-0"]')).toContainText('5.7743 ft')
      await cmdInput.fill('#0F172A')
      await expect(page.locator('[data-testid="command-color-swatch"]')).toBeVisible()
      await expect(page.locator('[data-testid="command-result-0"]')).toContainText('rgb(15, 23, 42)')

      // 測試自然指令「n 神速指令新增待辦」直接追加至便利貼
      await cmdInput.fill('n 神速指令新增待辦')
      await cmdInput.press('Enter')
      await expect(page.locator('[data-testid="command-bar-feedback"]')).toContainText('已寫入便利貼')
      await page.waitForTimeout(750)
      await expect(shell).toHaveAttribute('data-mode', 'collapsed')

      // 5. 媒體分頁：驗證展開態完整同步歌詞（來源標籤、手動捲動暫停跟隨、點擊跳轉 Seek）、頂部滾輪調音量、應用程式混音與麥克風靜音
      await shell.click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="pin-button"]').click()
      await page.locator('[data-testid="tab-media"]').click()
      await waitForSpringSettle(page)

      // 5.1 驗證展開態「完整歌詞」檢視、來源微標籤、手動捲動「回到目前進度」與點擊任一句直接 Seek 跳轉
      await expect(page.locator('[data-testid="media-full-lyrics-btn"]')).toBeVisible()
      await page.locator('[data-testid="media-full-lyrics-btn"]').click()
      await waitForSpringSettle(page, 420)
      await expect(page.locator('[data-testid="full-lyrics-panel"]')).toBeVisible()
      await expect(page.locator('[data-testid="full-lyrics-source-badge"]')).toContainText(
        '歌詞來源：LRCLIB'
      )
      await assertShellWithinViewport(page, '展開態-完整同步歌詞-淺色純白')
      await assertTraditionalChineseOnly(page, '展開態-完整同步歌詞-淺色純白')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '32-expanded-full-lyrics-light.png') })

      // 驗證單純將滑鼠 hover 在歌詞句上不會誤觸鎖定自動跟隨，且等待 3 秒後目前播放時間文字確實持續往前跳動
      const parseMmSs = (text: string): number => {
        const [m, s] = text.trim().split(':').map((v) => Number.parseInt(v, 10))
        return (Number.isFinite(m) ? m : 0) * 60 + (Number.isFinite(s) ? s : 0)
      }
      const timeLabelLocator = page.locator('[data-testid="full-lyrics-current-time"]')
      const initialLyricsTimeSec = parseMmSs(await timeLabelLocator.innerText())
      await page.locator('[data-testid="lyric-line-4"]').hover()
      await page.waitForTimeout(3200)
      await expect(page.locator('[data-testid="full-lyrics-resume-follow-btn"]')).toHaveCount(0)
      const afterWaitLyricsTimeSec = parseMmSs(await timeLabelLocator.innerText())
      expect(
        afterWaitLyricsTimeSec,
        `展開態完整歌詞經過 3 秒後時間應持續推進（初值=${initialLyricsTimeSec}s，後值=${afterWaitLyricsTimeSec}s）`
      ).toBeGreaterThanOrEqual(initialLyricsTimeSec + 2)

      // 測試手動捲動暫停跟隨 -> 顯示「回到目前進度」微按鈕 -> 點擊恢復跟隨
      await page
        .locator('[data-testid="full-lyrics-scroll-container"]')
        .dispatchEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true })
      await expect(page.locator('[data-testid="full-lyrics-resume-follow-btn"]')).toBeVisible()
      await page.locator('[data-testid="full-lyrics-resume-follow-btn"]').click()
      await expect(page.locator('[data-testid="full-lyrics-resume-follow-btn"]')).toHaveCount(0)

      // 測試點擊任一句歌詞直接透過 SMTC seek 跳轉播放進度（點選第 3 句 00:18.50）
      await page.locator('[data-testid="lyric-line-2"]').click()
      await expect(page.locator('[data-testid="lyric-line-2"]')).toHaveAttribute('data-active', 'true')
      await expect
        .poll(
          async () =>
            page.evaluate(async () => {
              const st = await (window as unknown as PureIslandWindow).pureIsland.media.getState()
              return st.track?.positionSec ?? -1
            }),
          { timeout: 3000, intervals: [150, 250] }
        )
        .toBeGreaterThanOrEqual(17)

      const seekedPosSec = await page.evaluate(async () => {
        const st = await (window as unknown as PureIslandWindow).pureIsland.media.getState()
        return st.track?.positionSec ?? -1
      })
      expect(seekedPosSec).toBeLessThanOrEqual(25)

      await page.locator('[data-testid="full-lyrics-back-btn"]').click()
      await waitForSpringSettle(page, 320)

      // 測試展開態頂部標籤列滾輪調音量
      await page
        .locator('[data-testid="expanded-header"]')
        .dispatchEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
      await expect(page.locator('[data-testid="expanded-volume-badge"]')).toBeVisible()
      await page.waitForTimeout(1300)

      await page.locator('[data-testid="audio-mixer-toggle-btn"]').click()
      await waitForSpringSettle(page, 420)
      await expect(page.locator('[data-testid="audio-mixer-panel"]')).toBeVisible()
      await expect(page.locator('[data-testid="audio-session-row"]')).toHaveCount(3)
      await page.locator('[data-testid="audio-output-select"]').selectOption('mock-speakers')
      await assertShellWithinViewport(page, '展開態-媒體與應用程式混音抽屜')
      await assertTraditionalChineseOnly(page, '展開態-媒體與應用程式混音抽屜')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '05-expanded-media-mixer.png') })

      // 點擊麥克風靜音 -> 收合驗證收合態柔和靜音紅點提示
      await page.locator('[data-testid="media-mic-btn"]').click()
      await expect(page.locator('[data-testid="media-mic-btn"]')).toContainText('麥克風靜音')
      await page.locator('[data-testid="audio-mixer-toggle-btn"]').click()

      await first.app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        win?.webContents.send('island:command', { type: 'collapse' })
      })
      await waitForSpringSettle(page)
      await expect(shell).toHaveAttribute('data-mode', 'collapsed')
      await expect(page.locator('[data-testid="collapsed-mic-muted-dot"]')).toBeVisible()
      await assertShellWithinViewport(page, '收合態-麥克風靜音紅點')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '06-collapsed-mic-muted.png') })

      // 6. 暫存架：離線 QR 碼彈層 + 圖片一鍵壓縮轉存 WebP（清除 EXIF）
      await shell.click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="pin-button"]').click()
      await page.locator('[data-testid="tab-shelf"]').click()
      await waitForSpringSettle(page)

      // 拖入一張真實測試圖片（直接沿用專案 resources/icon.png 複製到暫存目錄）
      const testImgPath = join(tempRoot, '純白測試圖.png')
      await fs.copyFile(join(PROJECT_ROOT, 'resources/icon.png'), testImgPath)
      const testImgUri = pathToFileURL(testImgPath).href

      await page.evaluate((uri) => {
        const dt = new DataTransfer()
        dt.setData('text/uri-list', uri)
        window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
      }, testImgUri)
      await waitForSpringSettle(page)
      await expect(page.locator('[data-testid="shelf-item"]')).toHaveCount(2)

      // 測試一鍵壓縮轉存 WebP 並清除 EXIF
      await page.locator('[data-testid="shelf-webp-btn"]').first().click()
      await expect(page.locator('[data-testid="shelf-webp-savings"]')).toBeVisible({ timeout: 8000 })
      await expect(page.locator('[data-testid="shelf-item"]')).toHaveCount(3)

      // 開啟網址卡片的離線 QR Code 彈層並截圖
      await page.locator('[data-testid="shelf-qr-btn"]').first().click()
      await waitForSpringSettle(page, 260)
      await expect(page.locator('[data-testid="shelf-qr-modal"]')).toBeVisible()
      await expect(page.locator('[data-testid="shelf-qr-image"]')).toBeVisible()
      await assertShellWithinViewport(page, '暫存架-離線QR碼彈層')
      await assertTraditionalChineseOnly(page, '暫存架-離線QR碼彈層')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '07-expanded-shelf-qr.png') })
      await page.locator('[data-testid="shelf-qr-close-btn"]').click()

      // 7. 便利貼：驗證神速指令追加的內容存在，並測試核取方塊
      await page.locator('[data-testid="tab-notes"]').click()
      await waitForSpringSettle(page)
      await expect(page.locator('[data-testid="note-editor"]')).toContainText('神速指令新增待辦')
      await assertShellWithinViewport(page, '展開態-便利貼')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '08-expanded-notes.png') })

      // 8. 計時器與極簡環境音混音
      await page.locator('[data-testid="tab-timer"]').click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="ambient-toggle-btn"]').click()
      await waitForSpringSettle(page, 400)
      await page.locator('[data-testid="ambient-slider-rain"]').fill('40')
      await page.locator('[data-testid="ambient-slider-cafe"]').fill('35')
      await assertShellWithinViewport(page, '展開態-計時器與環境音')
      await assertTraditionalChineseOnly(page, '展開態-計時器與環境音')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '09-expanded-timer-ambient.png') })
      await page.locator('[data-testid="ambient-mute-btn"]').click()
      await page.locator('[data-testid="ambient-toggle-btn"]').click()

      // 9. 設定 -> 快捷鍵與滑鼠手勢自訂中心（測試錄製與衝突偵測）
      await page.locator('[data-testid="tab-settings"]').click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="settings-subtab-hotkeys"]').click()
      await waitForSpringSettle(page, 260)
      await expect(page.locator('[data-testid="settings-hotkeys-panel"]')).toBeVisible()
      await expect(page.locator('[data-testid="hotkey-status-toggleIsland"]')).toHaveText('已生效')

      // 測試衝突保護：點擊「展開並跳至暫存架」開始錄製並按下已存在的 Alt+Space -> 顯示中文衝突紅字
      await page.locator('[data-testid="hotkey-btn-global-openShelf"]').click()
      await page.keyboard.press('Alt+Space')
      await expect(page.locator('[data-testid="hotkey-error-global-openShelf"]')).toContainText('重複')
      // 按下全新不衝突組合鍵 Alt+Shift+K -> 成功儲存
      await page.keyboard.press('Alt+Shift+K')
      await expect(page.locator('[data-testid="hotkey-btn-global-openShelf"]')).toHaveText(
        'Alt + Shift + K'
      )

      await assertShellWithinViewport(page, '設定-快捷鍵與手勢中心')
      await assertTraditionalChineseOnly(page, '設定-快捷鍵與手勢中心')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '10-settings-hotkeys.png') })

      // 10. 設定 -> 系統診斷面板（驗證橋接狀態、啟動腳本、Python 執行檔、WASAPI、遙測與 7 項快捷鍵生效表）
      await page.locator('[data-testid="settings-subtab-diagnostics"]').click()
      await waitForSpringSettle(page, 350)
      await expect(page.locator('[data-testid="diagnostics-panel"]')).toBeVisible()
      await expect(page.locator('[data-testid="diagnostics-bridge-details"]')).toBeVisible()
      await expect(page.locator('[data-testid="diag-script-path"]')).toContainText('模擬模式')
      await expect(page.locator('[data-testid="diag-hotkey-openCommandBar"]')).toContainText('已生效')
      await expect(page.locator('[data-testid="telemetry-bar"]')).toBeVisible()
      await assertShellWithinViewport(page, '設定-系統診斷面板')
      await assertTraditionalChineseOnly(page, '設定-系統診斷面板')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '11-settings-diagnostics.png') })

      // 11. 驗證展開態右上角電源彈層與設定頁底部「暫時隱藏／結束 PureIsland」入口
      await expect(page.locator('[data-testid="settings-hide-btn"]')).toBeVisible()
      await expect(page.locator('[data-testid="settings-quit-btn"]')).toBeVisible()

      await page.locator('[data-testid="island-power-menu-btn"]').click()
      await expect(page.locator('[data-testid="header-power-popover"]')).toBeVisible()
      await expect(page.locator('[data-testid="header-hide-btn"]')).toBeVisible()
      await expect(page.locator('[data-testid="header-quit-btn"]')).toBeVisible()

      // 點擊暫時隱藏 -> 驗證視窗實際隱藏，再模擬全域快捷鍵喚回
      await page.locator('[data-testid="header-hide-btn"]').click()
      await page.waitForTimeout(250)
      const hiddenVisible = await first.app.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? true
      )
      expect(hiddenVisible).toBe(false)

      await first.app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        win?.show()
        win?.webContents.send('island:command', { type: 'open-tab', tab: 'settings' })
      })
      await waitForSpringSettle(page)
      await page.locator('[data-testid="pin-button"]').click()

      // 12. 自適應畫面亮度引擎與深色曜石主題雙向切換（含 115–145 遲滯防閃爍測試與深色截圖）
      await page.locator('[data-testid="settings-subtab-general"]').click()
      await waitForSpringSettle(page, 260)
      await expect(page.locator('[data-testid="expand-trigger-click"]')).toBeVisible()
      await expect(page.locator('[data-testid="theme-mode-auto"]')).toBeVisible()

      // 模擬暗色背景 RGB(22, 26, 34) -> L≈25.8 < 115 -> 自動切換為深色曜石（dark）
      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.theme.simulateLuminance({ r: 22, g: 26, b: 34 })
      })
      await waitForSpringSettle(page, 380)
      await expect(shell).toHaveAttribute('data-theme', 'dark')
      await expect(page.locator('[data-testid="settings-active-theme-badge"]')).toContainText(
        '深色曜石'
      )

      // 模擬灰色遲滯區間亮度 L=130（115–145 之間）-> 嚴格維持深色不閃爍
      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.theme.simulateLuminance({ luminance: 130 })
      })
      await waitForSpringSettle(page, 200)
      await expect(shell).toHaveAttribute('data-theme', 'dark')

      // 擷取深色曜石主題關鍵畫面截圖（外觀設定、媒體混音、暫存架純白 QR 碼、計時器環境音、神速指令列、收合膠囊）
      await assertShellWithinViewport(page, '深色曜石-外觀與互動設定')
      await assertTraditionalChineseOnly(page, '深色曜石-外觀與互動設定')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '13-dark-settings-appearance.png') })

      await page.locator('[data-testid="tab-media"]').click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="media-full-lyrics-btn"]').click()
      await waitForSpringSettle(page, 400)
      await assertShellWithinViewport(page, '深色曜石-完整同步歌詞')
      await assertTraditionalChineseOnly(page, '深色曜石-完整同步歌詞')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '33-dark-full-lyrics.png') })
      await page.locator('[data-testid="full-lyrics-back-btn"]').click()
      await waitForSpringSettle(page, 320)

      await page.locator('[data-testid="audio-mixer-toggle-btn"]').click()
      await waitForSpringSettle(page, 360)
      await assertShellWithinViewport(page, '深色曜石-媒體混音')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '14-dark-media-mixer.png') })
      await page.locator('[data-testid="audio-mixer-toggle-btn"]').click()

      await page.locator('[data-testid="tab-shelf"]').click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="shelf-qr-btn"]').first().click()
      await waitForSpringSettle(page, 280)
      // 確認深色模式下 QR 碼維持純白底高對比
      const qrBoxBg = await page
        .locator('[data-testid="shelf-qr-white-box"]')
        .evaluate((el) => getComputedStyle(el).backgroundColor)
      expect(qrBoxBg).toBe('rgb(255, 255, 255)')
      await assertShellWithinViewport(page, '深色曜石-暫存架高對比QR碼')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '15-dark-shelf-qr.png') })
      await page.locator('[data-testid="shelf-qr-close-btn"]').click()

      await page.locator('[data-testid="tab-timer"]').click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="ambient-toggle-btn"]').click()
      await waitForSpringSettle(page, 360)
      await assertShellWithinViewport(page, '深色曜石-計時器與環境音')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '16-dark-timer-ambient.png') })
      await page.locator('[data-testid="ambient-toggle-btn"]').click()

      await page.locator('[data-testid="open-command-bar-btn"]').click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="command-bar-input"]').fill('(420 + 415) / 2')
      await waitForSpringSettle(page, 260)
      await assertShellWithinViewport(page, '深色曜石-神速指令列')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '17-dark-command-bar.png') })
      await page.keyboard.press('Escape')
      await waitForSpringSettle(page)
      await expect(shell).toHaveAttribute('data-mode', 'collapsed')
      await assertShellWithinViewport(page, '深色曜石-收合態動態歌詞')
      await assertTraditionalChineseOnly(page, '深色曜石-收合態動態歌詞')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '18-dark-collapsed-lyrics.png') })

      // 深色曜石主題下亦複驗待機半透明截圖（暫關動態歌詞並移開游標）
      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.settings.update({ syncedLyricsEnabled: false })
      })
      await page.mouse.move(10, 420)
      await page.waitForTimeout(300)
      await expect(shell).toHaveAttribute('data-visual-stage', 'idle-translucent')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '34-dark-idle-translucent.png') })
      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.settings.update({ syncedLyricsEnabled: true })
      })
      await waitForSpringSettle(page, 260)

      // 深色曜石主題下擷取第五輪全部新 HUD 截圖（頂端拖放、下載完成、低電量、藍牙耳機電量）
      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.liveActivities.simulateDragApproach('enter')
      })
      await waitForSpringSettle(page, 280)
      await expect(shell).toHaveAttribute('data-mode', 'drag-target')
      await expect(page.locator('[data-testid="drag-target-overlay"]')).toContainText(
        '放開即可收進暫存架'
      )
      await assertShellWithinViewport(page, '深色曜石-頂端一甩拖放')
      await assertTraditionalChineseOnly(page, '深色曜石-頂端一甩拖放')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '26-dark-drag-approach.png') })
      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.liveActivities.simulateDragApproach('leave')
      })
      await page.waitForTimeout(450)
      await expect(shell).toHaveAttribute('data-mode', 'collapsed')

      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.downloads.simulate({
          kind: 'completed',
          fileName: 'PureIsland-深色展示.zip',
          sizeBytes: 12_450_000
        })
      })
      await waitForSpringSettle(page, 280)
      await assertShellWithinViewport(page, '深色曜石-下載完成HUD')
      await assertTraditionalChineseOnly(page, '深色曜石-下載完成HUD')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '27-dark-download-complete.png') })

      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.liveActivities.simulatePower({ kind: 'low-battery', batteryPercent: 11 })
      })
      await waitForSpringSettle(page, 280)
      await assertShellWithinViewport(page, '深色曜石-低電量HUD')
      await assertTraditionalChineseOnly(page, '深色曜石-低電量HUD')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '28-dark-power-low.png') })

      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.liveActivities.simulateBluetooth({
          deviceName: 'WH-1000XM5',
          batteryPercent: 78
        })
      })
      await waitForSpringSettle(page, 280)
      await assertShellWithinViewport(page, '深色曜石-藍牙電量HUD')
      await assertTraditionalChineseOnly(page, '深色曜石-藍牙電量HUD')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '29-dark-bluetooth-hud.png') })

      await page.waitForTimeout(4200)

      // 驗證亮色背景（L > 145）切回淺色純白，以及右上角快速切換按鈕循環手動覆寫
      await page.evaluate(async () => {
        const api = (window as unknown as PureIslandWindow).pureIsland
        await api.theme.simulateLuminance({ r: 242, g: 245, b: 248 })
      })
      await waitForSpringSettle(page, 350)
      await expect(shell).toHaveAttribute('data-theme', 'light')

      await shell.click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="pin-button"]').click()
      // 點擊右上角外觀切換：auto -> light -> dark
      await page.locator('[data-testid="theme-quick-toggle-btn"]').click()
      await expect(shell).toHaveAttribute('data-theme-mode', 'light')
      await page.locator('[data-testid="theme-quick-toggle-btn"]').click()
      await expect(shell).toHaveAttribute('data-theme-mode', 'dark')
      await expect(shell).toHaveAttribute('data-theme', 'dark')
      // 還原回自動感應模式
      await page.locator('[data-testid="tab-settings"]').click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="settings-subtab-general"]').click()
      await page.locator('[data-testid="theme-mode-auto"]').click()
      await expect(shell).toHaveAttribute('data-theme-mode', 'auto')

      // 13. 驗證軟體內建「使用說明與速查」面板，並確認動態同步稍早自訂的 Alt + Shift + K 快捷鍵
      await page.locator('[data-testid="settings-open-guide-btn"]').click()
      await waitForSpringSettle(page, 320)
      await expect(page.locator('[data-testid="user-guide-view"]')).toBeVisible()
      await page.locator('[data-testid="guide-tab-hotkeys"]').click()
      await waitForSpringSettle(page, 200)
      await expect(page.locator('[data-testid="guide-global-hotkey-openShelf"]')).toContainText(
        'Alt + Shift + K'
      )
      await assertShellWithinViewport(page, '內建使用說明-目前快捷鍵')
      await assertTraditionalChineseOnly(page, '內建使用說明-目前快捷鍵')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '19-user-guide-hotkeys.png') })

      await page.locator('[data-testid="guide-tab-commands"]').click()
      await expect(page.locator('[data-testid="guide-commands-list"]')).toContainText('(420 + 415) / 2')
      await page.locator('[data-testid="guide-tab-faq"]').click()
      await expect(page.locator('[data-testid="guide-faq-list"]')).toContainText('SmartScreen')
      await page.locator('[data-testid="guide-close-btn"]').click()
      await expect(page.locator('[data-testid="user-guide-view"]')).toHaveCount(0)

      // 13.5 驗證「多媒體來源切換器」（同時存在 2 個活躍 SMTC 工作階段：模擬媒體與 Spotify）
      await page.locator('[data-testid="tab-media"]').click()
      await waitForSpringSettle(page)
      await expect(page.locator('[data-testid="media-source-switcher"]')).toBeVisible()
      await expect(page.locator('[data-testid="media-source-pill-mock-primary"]')).toHaveAttribute(
        'data-active',
        'true'
      )
      await expect(page.locator('[data-testid="media-source-pill-mock-spotify"]')).toHaveAttribute(
        'data-active',
        'false'
      )
      await assertTraditionalChineseOnly(page, '多媒體來源切換器-淺色')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '35-media-source-switcher-light.png') })

      // 切換至 Spotify 工作階段並驗證曲目與控制目標同步更新
      await page.locator('[data-testid="media-source-pill-mock-spotify"]').click()
      await waitForSpringSettle(page, 260)
      await expect(page.locator('[data-testid="media-source-pill-mock-spotify"]')).toHaveAttribute(
        'data-active',
        'true'
      )
      await expect(page.locator('[data-testid="media-track-title"]')).toContainText(
        '夜色星塵（鋼琴獨奏）'
      )
      await expect(page.locator('[data-testid="media-source-auto-btn"]')).toBeVisible()

      // 切換深色主題檢視多媒體來源切換器雙主題一致
      await page.evaluate(async () => {
        await (window as unknown as PureIslandWindow).pureIsland.theme.simulateLuminance({
          r: 18,
          g: 22,
          b: 30
        })
      })
      await waitForSpringSettle(page, 480)
      await expect(shell).toHaveAttribute('data-theme', 'dark')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '36-media-source-switcher-dark.png') })

      // 點擊「自動」切回自動跟隨來源並恢復淺色背景
      await page.locator('[data-testid="media-source-auto-btn"]').click()
      await waitForSpringSettle(page, 240)
      await expect(page.locator('[data-testid="media-source-pill-mock-primary"]')).toHaveAttribute(
        'data-active',
        'true'
      )
      await expect(page.locator('[data-testid="media-source-auto-btn"]')).toHaveCount(0)
      await page.evaluate(async () => {
        await (window as unknown as PureIslandWindow).pureIsland.theme.simulateLuminance({
          r: 240,
          g: 244,
          b: 250
        })
      })
      await waitForSpringSettle(page, 260)
      await expect(shell).toHaveAttribute('data-theme', 'light')

      // 14. 驗證設定新項目（待機半透明開關與滑桿、YouTube 字幕備援開關、重設靈動島位置按鈕）與自由拖動／防誤觸展開／座標持久化
      await page.locator('[data-testid="tab-settings"]').click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="settings-subtab-general"]').click()
      await waitForSpringSettle(page, 260)
      await expect(page.locator('[data-testid="settings-idle-translucent"]')).toBeVisible()
      await expect(page.locator('[data-testid="settings-idle-opacity"]')).toBeVisible()
      await expect(page.locator('[data-testid="settings-youtube-subtitles"]')).toBeVisible()
      await expect(page.locator('[data-testid="settings-reset-position-btn"]')).toBeVisible()
      await assertTraditionalChineseOnly(page, '外觀與互動-第六輪新設定項')

      // 收合並記錄初始頂端置中座標
      await first.app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        win?.webContents.send('island:command', { type: 'collapse' })
      })
      await waitForSpringSettle(page)
      await expect(shell).toHaveAttribute('data-mode', 'collapsed')

      initialTopCenterPos = await page.evaluate(async () => {
        const pos = await (window as unknown as PureIslandWindow).pureIsland.window.getPosition()
        return { x: pos.x, y: pos.y }
      })

      // 暫時以合成 OS 游標座標驅動主程序 screen.getCursorScreenPoint()，驗證單一 DIP 基準錨點拖動與磁吸遲滯
      const setFakeCursor = async (x: number, y: number): Promise<void> => {
        await first.app.evaluate(
          ({ screen }, pt) => {
            const g = globalThis as unknown as {
              __piOrigGetCursor?: () => { x: number; y: number }
              __piFakeCursor?: { x: number; y: number }
            }
            if (!g.__piOrigGetCursor) {
              g.__piOrigGetCursor = screen.getCursorScreenPoint.bind(screen)
            }
            g.__piFakeCursor = { x: Math.round(pt.x), y: Math.round(pt.y) }
            screen.getCursorScreenPoint = () => ({ ...(g.__piFakeCursor ?? { x: 0, y: 0 }) })
          },
          { x, y }
        )
      }

      try {
        // 1) 在收合態膠囊上按住左鍵拖動（位移 > 6px）：確認視窗實際移動且放開後嚴禁誤觸點擊展開
        const collapsedBox = await shell.boundingBox()
        expect(collapsedBox).not.toBeNull()
        const startX = collapsedBox!.x + collapsedBox!.width / 2
        const startY = collapsedBox!.y + collapsedBox!.height / 2
        await setFakeCursor(initialTopCenterPos.x + 280, initialTopCenterPos.y + 28)
        await page.mouse.move(startX, startY)
        await page.mouse.down()
        await page.mouse.move(startX + 10, startY + 10)
        await page.waitForTimeout(50)
        // 先測起手從頂端正中央往外拉 18px，確認不會被前 36px 死黏在原點
        await setFakeCursor(initialTopCenterPos.x + 280 + 18, initialTopCenterPos.y + 28)
        await page.mouse.move(startX + 18, startY)
        await page.waitForTimeout(60)
        const pullAwayPos = await page.evaluate(async () =>
          (window as unknown as PureIslandWindow).pureIsland.window.getPosition()
        )
        expect(Math.abs(pullAwayPos.x - (initialTopCenterPos.x + 18))).toBeLessThanOrEqual(2)

        await setFakeCursor(initialTopCenterPos.x + 280 + 95, initialTopCenterPos.y + 28 + 85)
        await page.mouse.move(startX + 95, startY + 85, { steps: 3 })
        await page.waitForTimeout(80)
        await page.mouse.up()
        await page.waitForTimeout(420)

        // 防誤觸驗證：拖動放開後必須維持 collapsed，不可意外展開
        await expect(shell).toHaveAttribute('data-mode', 'collapsed')
        const afterCollapsedDrag = await page.evaluate(async () =>
          (window as unknown as PureIslandWindow).pureIsland.window.getPosition()
        )
        expect(afterCollapsedDrag.isCustom).toBe(true)
        expect(
          Math.hypot(
            afterCollapsedDrag.x - initialTopCenterPos.x,
            afterCollapsedDrag.y - initialTopCenterPos.y
          )
        ).toBeGreaterThan(40)

        // 2) 再驗證「展開態頂部空白列」拖動把手亦可流暢拖移視窗
        await shell.click()
        await waitForSpringSettle(page)
        await expect(shell).toHaveAttribute('data-mode', 'expanded')
        await page.locator('[data-testid="pin-button"]').click()

        const dragHandleBox = await page.locator('[data-testid="expanded-drag-handle"]').boundingBox()
        expect(dragHandleBox).not.toBeNull()
        const hx = dragHandleBox!.x + dragHandleBox!.width / 2
        const hy = dragHandleBox!.y + dragHandleBox!.height / 2
        await setFakeCursor(afterCollapsedDrag.x + 280, afterCollapsedDrag.y + 18)
        await page.mouse.move(hx, hy)
        await page.mouse.down()
        await page.mouse.move(hx + 10, hy + 8)
        await page.waitForTimeout(50)
        await setFakeCursor(afterCollapsedDrag.x + 280 + 36, afterCollapsedDrag.y + 18 + 28)
        await page.mouse.move(hx + 36, hy + 28, { steps: 2 })
        await page.waitForTimeout(80)
        await page.mouse.up()
        await page.waitForTimeout(320)

        const afterExpandedDrag = await page.evaluate(async () =>
          (window as unknown as PureIslandWindow).pureIsland.window.getPosition()
        )
        expect(afterExpandedDrag.isCustom).toBe(true)
        expect(
          afterExpandedDrag.x !== afterCollapsedDrag.x || afterExpandedDrag.y !== afterCollapsedDrag.y
        ).toBe(true)
        savedDraggedPos = { x: afterExpandedDrag.x, y: afterExpandedDrag.y }

        // 3) 驗證磁吸歸位：拖回頂端正中央寬鬆矩形磁吸帶內（偏左 65px、偏下 40px）放開，確認提示與自動歸位
        await setFakeCursor(afterExpandedDrag.x + 280, afterExpandedDrag.y + 18)
        await page.mouse.move(hx, hy)
        await page.mouse.down()
        await page.mouse.move(hx - 10, hy - 10)
        await page.waitForTimeout(50)
        await setFakeCursor(initialTopCenterPos.x + 280 - 65, initialTopCenterPos.y + 18 + 40)
        await page.mouse.move(hx - 20, hy - 20, { steps: 2 })
        await page.waitForTimeout(80)
        await expect(shell).toHaveAttribute('data-drag-snap-preview', 'true')
        await page.mouse.up()
        await page.waitForTimeout(260)

        const snappedBack = await page.evaluate(async () =>
          (window as unknown as PureIslandWindow).pureIsland.window.getPosition()
        )
        expect(snappedBack.snappedToTopCenter).toBe(true)
        expect(snappedBack.isCustom).toBe(false)
        expect(Math.abs(snappedBack.x - initialTopCenterPos.x)).toBeLessThanOrEqual(2)
        expect(Math.abs(snappedBack.y - initialTopCenterPos.y)).toBeLessThanOrEqual(2)

        // 再次從頂端正中央往外拖至 savedDraggedPos 留待階段 B 重啟持久化驗證
        await setFakeCursor(snappedBack.x + 280, snappedBack.y + 18)
        await page.mouse.move(hx, hy)
        await page.mouse.down()
        await page.mouse.move(hx + 10, hy + 10)
        await page.waitForTimeout(50)
        await setFakeCursor(savedDraggedPos.x + 280, savedDraggedPos.y + 18)
        await page.mouse.move(hx + 40, hy + 40, { steps: 2 })
        await page.waitForTimeout(80)
        await page.mouse.up()
        await page.waitForTimeout(260)

        const reDragged = await page.evaluate(async () =>
          (window as unknown as PureIslandWindow).pureIsland.window.getPosition()
        )
        expect(reDragged.isCustom).toBe(true)
        savedDraggedPos = { x: reDragged.x, y: reDragged.y }
      } finally {
        await first.app.evaluate(({ screen }) => {
          const g = globalThis as unknown as {
            __piOrigGetCursor?: () => { x: number; y: number }
            __piFakeCursor?: { x: number; y: number }
          }
          if (g.__piOrigGetCursor) {
            screen.getCursorScreenPoint = g.__piOrigGetCursor
            delete g.__piOrigGetCursor
          }
          delete g.__piFakeCursor
        })
      }

      expect(first.consoleErrors, '渲染層不應出現 console.error').toEqual([])
      expect(first.pageErrors, '不應出現未捕獲 pageerror').toEqual([])
    } finally {
      await first.app.close()
    }

    // 階段 B：重啟 Electron 驗證自訂拖動座標、快捷鍵與便利貼全數持久化留存，並驗證一鍵重設回頂端置中
    const second = await launchPureIsland(userDataDir)
    try {
      const shell2 = second.page.locator('[data-testid="island-shell"]')

      // 驗證重開後視窗維持上次拖動的自訂位置
      const restoredPos = await second.page.evaluate(async () =>
        (window as unknown as PureIslandWindow).pureIsland.window.getPosition()
      )
      expect(restoredPos.isCustom).toBe(true)
      expect(Math.abs(restoredPos.x - savedDraggedPos.x)).toBeLessThanOrEqual(2)
      expect(Math.abs(restoredPos.y - savedDraggedPos.y)).toBeLessThanOrEqual(2)

      await shell2.click()
      await waitForSpringSettle(second.page)
      await second.page.locator('[data-testid="pin-button"]').click()

      // 點擊「重設靈動島位置（置頂置中）」驗證立即歸位回頂端正中央
      await second.page.locator('[data-testid="tab-settings"]').click()
      await waitForSpringSettle(second.page)
      await second.page.locator('[data-testid="settings-subtab-general"]').click()
      await waitForSpringSettle(second.page, 220)
      await second.page.locator('[data-testid="settings-reset-position-btn"]').click()
      await second.page.waitForTimeout(300)

      const resetPos = await second.page.evaluate(async () =>
        (window as unknown as PureIslandWindow).pureIsland.window.getPosition()
      )
      expect(resetPos.isCustom).toBe(false)
      expect(Math.abs(resetPos.x - initialTopCenterPos.x)).toBeLessThanOrEqual(2)
      expect(Math.abs(resetPos.y - initialTopCenterPos.y)).toBeLessThanOrEqual(2)

      await second.page.locator('[data-testid="settings-subtab-hotkeys"]').click()
      await expect(second.page.locator('[data-testid="hotkey-btn-global-openShelf"]')).toHaveText(
        'Alt + Shift + K'
      )

      await second.page.locator('[data-testid="tab-notes"]').click()
      await expect(second.page.locator('[data-testid="note-editor"]')).toContainText(
        '神速指令新增待辦'
      )

      expect(second.consoleErrors, '重載階段不應出現 console.error').toEqual([])
      expect(second.pageErrors, '重載階段不應出現未捕獲 pageerror').toEqual([])
    } finally {
      await second.app.close()
    }
  })

  test('非模擬實機模式：啟動真實 Windows SMTC 原生橋接且絕不降級顯示假歌「清晨白霧」', async () => {
    const realUserDataDir = join(tempRoot, 'userData-real-bridge')
    await fs.mkdir(realUserDataDir, { recursive: true })

    const cleanEnv = { ...process.env }
    delete cleanEnv['PUREISLAND_MOCK_MEDIA']

    const app = await electron.launch({
      args: [MAIN_ENTRY, '--test-mode', `--user-data-dir=${realUserDataDir}`],
      env: {
        ...cleanEnv,
        PUREISLAND_TEST_MODE: '1'
      }
    })

    const page = await app.firstWindow()
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => pageErrors.push(err.message))

    try {
      await page.waitForSelector('[data-testid="island-shell"]', { state: 'visible' })
      // 等待原生 Python bridge.py 完成 SMTC + WASAPI 初始化並回報 connected
      await expect
        .poll(
          async () =>
            page.evaluate(async () => {
              const api = (window as unknown as PureIslandWindow).pureIsland
              const st = await api.media.getState()
              return st.bridgeStatus
            }),
          { timeout: 10_000, intervals: [200, 400, 600] }
        )
        .toBe('connected')

      const diagnostics = await page.evaluate(async () =>
        (window as unknown as PureIslandWindow).pureIsland.telemetry.getDiagnostics()
      )
      const mediaState = await page.evaluate(async () =>
        (window as unknown as PureIslandWindow).pureIsland.media.getState()
      )

      expect(diagnostics.bridgeStatus).toBe('connected')
      expect(diagnostics.smtcConnected).toBe(true)
      expect(diagnostics.bridgeScriptPath).toContain('bridge.py')
      expect(diagnostics.pythonExecutable.toLowerCase()).toContain('python')
      expect(mediaState.track?.title).not.toBe('清晨白霧')

      // 展開至系統診斷頁確認實機診斷資訊正確呈現（透過指令直接展開並釘選，避免實機滑鼠位置干擾）
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        win?.webContents.send('island:command', { type: 'open-tab', tab: 'settings' })
        win?.webContents.send('island:command', { type: 'toggle-pin' })
      })
      await waitForSpringSettle(page)
      await page.locator('[data-testid="settings-subtab-diagnostics"]').click()
      await waitForSpringSettle(page, 350)
      await expect(page.locator('[data-testid="diag-script-path"]')).toContainText('bridge.py')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '12-real-bridge-diagnostics.png') })

      expect(consoleErrors, '實機模式不應出現 console.error').toEqual([])
      expect(pageErrors, '實機模式不應出現 pageerror').toEqual([])
    } finally {
      await app.close()
    }
  })

  test('第七輪升級：待機微時鐘與極簡天氣（新預設、IP＋自訂城市）與雙主題呈現', async () => {
    const idleUserDataDir = join(tempRoot, 'userData-idle-clock-weather')
    await fs.mkdir(idleUserDataDir, { recursive: true })

    const inst = await launchPureIsland(idleUserDataDir, ['--mock-idle'])
    try {
      const { page } = inst
      const shell = page.locator('[data-testid="island-shell"]')

      // 1. 驗證新預設為「時鐘與天氣」：收合待機應顯示微時鐘與天氣氣溫（22°），且套用半透明待機
      await expect(shell).toHaveAttribute('data-mode', 'collapsed')
      await expect(page.locator('[data-testid="collapsed-idle-clock"]')).toBeVisible()
      await expect(page.locator('[data-testid="collapsed-clock-time"]')).toHaveText(/^\d{2}:\d{2}$/)
      await expect(page.locator('[data-testid="collapsed-weather-chip"]')).toContainText('22°')
      await expect(shell).toHaveAttribute('data-visual-stage', 'idle-translucent')
      await assertTraditionalChineseOnly(page, '待機微時鐘天氣-淺色半透明')

      // 滑鼠懸停恢復不透明並拍攝淺色微時鐘＋極簡天氣實拍
      await shell.hover()
      await waitForSpringSettle(page, 260)
      await expect(shell).toHaveAttribute('data-visual-stage', 'hover-solid')
      await assertShellWithinViewport(page, '待機微時鐘天氣-淺色懸停')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '37-idle-clock-weather-light.png') })

      // 模擬深色背景，拍攝深色曜石待機微時鐘＋極簡天氣實拍
      await page.evaluate(async () => {
        await (window as unknown as PureIslandWindow).pureIsland.theme.simulateLuminance({
          r: 18,
          g: 22,
          b: 30
        })
      })
      await waitForSpringSettle(page, 280)
      await expect(shell).toHaveAttribute('data-theme', 'dark')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '38-idle-clock-weather-dark.png') })

      // 切回淺色並點擊展開至「設定 → 外觀與互動」
      await page.evaluate(async () => {
        await (window as unknown as PureIslandWindow).pureIsland.theme.simulateLuminance({
          r: 242,
          g: 246,
          b: 252
        })
      })
      await waitForSpringSettle(page, 240)
      await shell.click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="pin-button"]').click()
      await page.locator('[data-testid="tab-settings"]').click()
      await waitForSpringSettle(page)
      await page.locator('[data-testid="settings-subtab-general"]').click()
      await waitForSpringSettle(page, 240)

      // 2. 驗證設定頁天氣狀態與 IP / 自訂城市（台灣快選 + 搜尋城市）切換
      const weatherSection = page.locator('[data-testid="settings-idle-weather-section"]')
      await weatherSection.scrollIntoViewIfNeeded()
      await expect(page.locator('[data-testid="settings-weather-status"]')).toContainText(
        '台北 · 晴朗 22°C'
      )

      await page.locator('[data-testid="weather-loc-custom"]').click()
      await waitForSpringSettle(page, 200)
      await page.locator('[data-testid="weather-preset-select"]').selectOption('高雄')
      await waitForSpringSettle(page, 260)
      await expect(page.locator('[data-testid="settings-weather-status"]')).toContainText('高雄')
      await expect(page.locator('[data-testid="weather-selected-city-badge"]')).toContainText('高雄')

      // 測試城市搜尋（東京）並點擊結果切換
      await page.locator('[data-testid="weather-city-search-input"]').fill('東京')
      await page.locator('[data-testid="weather-city-search-btn"]').click()
      await expect(page.locator('[data-testid="weather-city-result-0"]')).toContainText('東京')
      await page.locator('[data-testid="weather-city-result-0"]').click()
      await waitForSpringSettle(page, 240)
      await expect(page.locator('[data-testid="settings-weather-status"]')).toContainText('東京')

      // 測試開啟日期與星期並完整捲入搜尋欄，拍攝淺色與深色設定截圖
      await page.locator('[data-testid="settings-clock-date"]').click()
      await page.locator('[data-testid="weather-city-search-input"]').scrollIntoViewIfNeeded()
      await waitForSpringSettle(page, 240)
      await assertTraditionalChineseOnly(page, '設定-待機微時鐘與極簡天氣-淺色')
      await page.screenshot({ path: join(SCREENSHOT_DIR, '39-settings-idle-weather-light.png') })

      // 切深色拍攝設定頁截圖（等待 300ms 主題轉場完整落定）
      await page.evaluate(async () => {
        await (window as unknown as PureIslandWindow).pureIsland.theme.simulateLuminance({
          r: 18,
          g: 22,
          b: 30
        })
      })
      await waitForSpringSettle(page, 480)
      await page.screenshot({ path: join(SCREENSHOT_DIR, '40-settings-idle-weather-dark.png') })

      // 3. 驗證收合態三種待機模式切換：時鐘與天氣（附日期）→ 僅顯示微時鐘 → 極簡橫條
      await page.locator('[data-testid="pin-button"]').click()
      await inst.app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        win?.webContents.send('island:command', { type: 'collapse' })
      })
      await waitForSpringSettle(page)
      await expect(page.locator('[data-testid="collapsed-clock-date"]')).toBeVisible()
      await expect(page.locator('[data-testid="collapsed-weather-chip"]')).toBeVisible()

      await page.evaluate(async () => {
        await (window as unknown as PureIslandWindow).pureIsland.settings.update({
          idleDisplayMode: 'clock'
        })
      })
      await waitForSpringSettle(page, 240)
      await expect(page.locator('[data-testid="collapsed-idle-clock"]')).toBeVisible()
      await expect(page.locator('[data-testid="collapsed-weather-chip"]')).toHaveCount(0)

      await page.evaluate(async () => {
        await (window as unknown as PureIslandWindow).pureIsland.settings.update({
          idleDisplayMode: 'minimal'
        })
      })
      await waitForSpringSettle(page, 240)
      await expect(page.locator('[data-testid="collapsed-idle-pill"]')).toBeVisible()

      expect(inst.consoleErrors, '待機微時鐘測試不應出現 console.error').toEqual([])
      expect(inst.pageErrors, '待機微時鐘測試不應出現 pageerror').toEqual([])
    } finally {
      await inst.app.close()
    }
  })
})
