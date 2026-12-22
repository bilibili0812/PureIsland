import React, { useState } from 'react'
import {
  BookOpen,
  Command,
  HelpCircle,
  Keyboard,
  MousePointerClick,
  Sparkles,
  X
} from 'lucide-react'
import { formatAcceleratorForUi } from '@shared/hotkeys'
import { THEME_MODE_LABELS } from '@shared/themeEngine'
import {
  GLOBAL_HOTKEY_LABELS,
  GLOBAL_HOTKEY_ORDER,
  LOCAL_HOTKEY_LABELS,
  LOCAL_HOTKEY_ORDER,
  type AppSettings,
  type HotkeyStatusEntry
} from '@shared/types'

type GuideSection = 'quickstart' | 'hotkeys' | 'commands' | 'faq'

const GUIDE_TABS: readonly { id: GuideSection; label: string }[] = [
  { id: 'quickstart', label: '快速上手' },
  { id: 'hotkeys', label: '目前快捷鍵' },
  { id: 'commands', label: '指令速查' },
  { id: 'faq', label: '常見問題' }
]

const WHEEL_LABELS: Record<AppSettings['gestures']['wheelAction'], string> = {
  volume: '調整系統主音量（每次 ±2%）',
  track: '切換上一首或下一首',
  disabled: '已停用'
}

const MIDDLE_CLICK_LABELS: Record<AppSettings['gestures']['middleClickAction'], string> = {
  'system-mute': '切換系統靜音／解除靜音',
  'mic-mute': '切換麥克風靜音／開啟',
  'pin-expand': '釘選展開靈動島',
  disabled: '已停用'
}

const DOUBLE_CLICK_LABELS: Record<AppSettings['gestures']['doubleClickAction'], string> = {
  'pin-expand': '釘選展開靈動島',
  'command-bar': '開啟神速指令列',
  'media-toggle': '切換播放或暫停',
  disabled: '已停用'
}

const COMMAND_EXAMPLES: readonly { category: string; example: string; desc: string }[] = [
  { category: '即時速算', example: '(420 + 415) / 2', desc: '支援四則、括號、次方 2^10 與百分比 250*15%' },
  { category: '安全函式', example: 'sqrt(144) / min(8, 3)', desc: '支援 sqrt、pow、abs、round、min、max、pi' },
  { category: '單位換算', example: '176 cm to ft / 32 c 轉 f', desc: '支援長度、重量、溫度與 GB/MB 資料容量換算' },
  { category: '色碼互轉', example: '#0F172A / rgb(15,23,42)', desc: '即時顯示色塊並轉換 HEX / RGB / HSL' },
  { category: '秒開倒數', example: 't 25 專注衝刺', desc: '立即建立並啟動指定分鐘數的倒數計時器' },
  { category: '秒記筆記', example: 'n 記得寄出週報', desc: '直接追加內容至目前便利貼並自動儲存' },
  { category: '媒體控制', example: 'm / pause / next / prev', desc: '快速切換播放暫停、上一首或下一首曲目' }
]

const FAQ_ITEMS: readonly { q: string; a: string }[] = [
  {
    q: '如何暫時隱藏或完全結束 PureIsland？',
    a: '可從「收合膠囊右鍵選單」、「展開態右上角電源按鈕」、「設定頁底部固定操作列」或「右下角 Windows 系統匣」一鍵選擇暫時隱藏或結束程式；暫時隱藏後按下全域展開快捷鍵即可立即喚回。'
  },
  {
    q: '為什麼沒有顯示 YouTube 或 Spotify 歌曲資訊？',
    a: '開始播放音訊後約 1 秒內會自動同步。若仍未顯示，請至「設定 → 系統診斷」確認顯示「SMTC 與 WASAPI 已連線」，或點擊「重連橋接」並檢視診斷錯誤詳情。'
  },
  {
    q: '全螢幕看影片或玩遊戲時想自訂顯示行為？',
    a: '預設會在全螢幕時自動隱藏並完全穿透；若希望特定軟體（如 chrome.exe、vlc.exe）在全螢幕時仍保留顯示，請到「設定 → 全螢幕與暫存」加入排除程式白名單。'
  },
  {
    q: '如何自由拖動靈動島或一鍵重設回頂端置中？',
    a: '按住收合態膠囊或展開態頂部空白列左鍵位移超過 6px 即可自由拖移至任意螢幕角落（放開不誤觸展開並自動記憶位置）；拖近頂端正中央寬鬆矩形磁吸帶（水平 ±80px、垂直 +56px）內會自動磁吸對齊，亦可從收合右鍵選單、系統匣或「設定 → 外觀與互動」點擊「重設靈動島位置（置頂置中）」一鍵歸位。'
  },
  {
    q: '首次安裝時出現 Windows Defender SmartScreen 提醒？',
    a: '因本專案為未掛載商用簽章憑證的個人建置版本，首次執行可能出現「Windows 已保護您的電腦」提示，點擊「其他資訊」→「仍要執行」即可安心使用。'
  }
]

interface UserGuideViewProps {
  settings: AppSettings
  hotkeyStatuses: HotkeyStatusEntry[]
  appVersion: string
  onClose: () => void
  onOpenSettingsHotkeys: () => void
}

export const UserGuideView: React.FC<UserGuideViewProps> = ({
  settings,
  hotkeyStatuses,
  appVersion,
  onClose,
  onOpenSettingsHotkeys
}) => {
  const [section, setSection] = useState<GuideSection>('quickstart')
  const statusMap = new Map(hotkeyStatuses.map((s) => [s.action, s]))

  return (
    <div data-testid="user-guide-view" className="flex h-full flex-col gap-2 text-[12px]">
      {/* 標題與關閉列 */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-1.5">
          <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--pi-subtle-bg)] text-[var(--pi-text-strong)]">
            <BookOpen className="h-3.5 w-3.5" />
          </div>
          <div>
            <h2 className="text-[13px] font-semibold leading-tight text-[var(--pi-text-strong)]">
              PureIsland 使用說明與速查
            </h2>
            <p className="text-[10px] leading-tight text-[var(--pi-text-muted)]">
              版本 {appVersion} · 快捷鍵表已與你的個人設定即時同步
            </p>
          </div>
        </div>

        <button
          type="button"
          data-testid="guide-close-btn"
          onClick={onClose}
          title="關閉使用說明"
          aria-label="關閉使用說明"
          className="inline-flex items-center gap-1 rounded-full bg-[var(--pi-subtle-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)]"
        >
          <X className="h-3 w-3" />
          返回
        </button>
      </div>

      {/* 四大分區切換 */}
      <div className="flex shrink-0 items-center gap-1 rounded-[12px] border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] p-0.5">
        {GUIDE_TABS.map((tab) => {
          const active = section === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`guide-tab-${tab.id}`}
              onClick={() => setSection(tab.id)}
              className={`flex-1 rounded-[9px] py-1 text-[11px] font-semibold transition ${
                active
                  ? 'border border-[var(--pi-border)] bg-[var(--pi-pill-active-bg)] text-[var(--pi-pill-active-text)] shadow-sm'
                  : 'text-[var(--pi-text-muted)] hover:text-[var(--pi-text-primary)]'
              }`}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {/* 可捲動說明內容 */}
      <div className="pure-scroll min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {section === 'quickstart' && (
          <>
            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                <MousePointerClick className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                <span>目前生效的互動手感</span>
              </div>
              <div className="space-y-1 text-[11px] text-[var(--pi-text-secondary)]">
                <p>
                  • 三段式懸浮（{settings.idleTranslucentEnabled ? `待機透明度 ${Math.round(settings.idleOpacity * 100)}%` : '已關閉待機半透明'}
                  ）：收合待機無動態歌詞與提醒時自動柔化（有詞強制不透明），滑鼠移上 180ms 恢復清晰並微浮起，左鍵單擊再展開。
                </p>
                <p>
                  • 展開方式：
                  <strong className="font-semibold text-[var(--pi-text-strong)]">
                    {settings.expandTriggerMode === 'click'
                      ? '點擊膠囊展開（懸停不亂彈，方便滾輪與拖動操作）'
                      : `懸停 ${settings.hoverExpandDelayMs} 毫秒自動展開（滾輪時自動鎖定）`}
                  </strong>
                </p>
                <p>
                  • 靈動島自由拖動：按住收合膠囊或展開態頂部空白列左鍵移動超過 6px 即可拖至螢幕任意位置（接近頂端正中央水平 ±80px、垂直 +56px 矩形磁吸帶自動對齊），放開自動記憶並同步背景亮度採樣。
                </p>
                <p>
                  • 目前外觀模式：
                  <strong className="font-semibold text-[var(--pi-text-strong)]">
                    {THEME_MODE_LABELS[settings.themeMode]}
                  </strong>
                  （可從展開右上角圖示或收合右鍵選單秒切）
                </p>
                <p>
                  • 頂端一甩拖放感應（{settings.topEdgeDragDropEnabled ? '已開啟' : '已停用'}
                  ）：從視窗下方按住滑鼠左鍵將檔案往螢幕頂端中央一甩，靈動島會自動撐開接住並暫時關閉穿透；若中途取消，300ms 內自動復原穿透。
                </p>
                <p>• 收合膠囊按滑鼠右鍵：快速展開、切換黑白主題、重設頂端置中位置、暫時隱藏或結束程式。</p>
              </div>
            </section>

            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                <span>五大模組重點速覽</span>
              </div>
              <div className="space-y-1.5 text-[11px] leading-relaxed text-[var(--pi-text-secondary)]">
                <p>
                  <strong className="text-[var(--pi-text-strong)]">媒體、來源切換與完整歌詞</strong>：自動同步
                  YouTube／Spotify、60fps 微頻譜，偵測到 2 個以上活躍播放器時於媒體頂部顯示極簡來源切換膠囊；智慧清洗 YouTube 雜訊查詢 LRCLIB 並支援公開字幕備援，展開可點「完整歌詞」捲動閱讀與點擊任一句直接跳轉進度，下方「應用程式混音」可分程式調音量與一鍵靜音麥克風。
                </p>
                <p>
                  <strong className="text-[var(--pi-text-strong)]">待機微時鐘與極簡天氣</strong>：收合待機預設呈現極簡時鐘與目前天氣（支援 IP 自動定位、台灣主要城市快選與全球城市搜尋，離線靜默退回純微時鐘，並可切換僅顯示時鐘或極簡橫條）。
                </p>
                <p>
                  <strong className="text-[var(--pi-text-strong)]">系統即時動態 HUD</strong>：自動附身瀏覽器下載進度（完成後提供 4 秒「開啟／收進暫存架／顯示位置」提醒）、筆電插拔電源與低於 15% 低電量提示，以及藍牙耳機連線與電量圓環彈出。
                </p>
                <p>
                  <strong className="text-[var(--pi-text-strong)]">暫存架</strong>：跨視窗拖入與原生拖出、剪貼簿
                  3 秒彈出收納、圖片一鍵壓縮轉 WebP 清除 EXIF、文字與網址秒生高對比離線 QR 碼。
                </p>
                <p>
                  <strong className="text-[var(--pi-text-strong)]">便利貼</strong>：支援多筆記頁籤、
                  <code className="rounded bg-[var(--pi-subtle-bg)] px-1">- [ ]</code>{' '}
                  互動核取方塊與 300ms 自動儲存。
                </p>
                <p>
                  <strong className="text-[var(--pi-text-strong)]">計時器</strong>：無漂移番茄鐘倒數、跨日專注統計，以及零音檔依賴的四軌程序化極簡環境音。
                </p>
                <p>
                  <strong className="text-[var(--pi-text-strong)]">設定</strong>：自適應深淺主題、全鍵自訂錄製、多螢幕偏移、全螢幕遊戲白名單與系統診斷。
                </p>
              </div>
            </section>
          </>
        )}

        {section === 'hotkeys' && (
          <div data-testid="guide-hotkeys-list" className="space-y-2">
            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                  <Keyboard className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                  <span>全域系統快捷鍵（即時同步目前設定）</span>
                </div>
                <button
                  type="button"
                  onClick={onOpenSettingsHotkeys}
                  className="rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)]"
                >
                  前往自訂
                </button>
              </div>
              <div className="space-y-1 text-[11px]">
                {GLOBAL_HOTKEY_ORDER.map((action) => {
                  const status = statusMap.get(action)
                  return (
                    <div
                      key={action}
                      data-testid={`guide-global-hotkey-${action}`}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[var(--pi-subtle-bg)] px-2 py-1"
                    >
                      <span className="truncate text-[var(--pi-text-primary)]">
                        {GLOBAL_HOTKEY_LABELS[action]}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono text-[10.5px] font-semibold text-[var(--pi-text-strong)]">
                          {formatAcceleratorForUi(settings.hotkeys[action])}
                        </span>
                        {status && (
                          <span
                            style={
                              status.status === 'active'
                                ? {
                                    backgroundColor: 'var(--pi-badge-ok-bg)',
                                    color: 'var(--pi-badge-ok-text)'
                                  }
                                : status.status === 'occupied'
                                  ? {
                                      backgroundColor: 'var(--pi-badge-err-bg)',
                                      color: 'var(--pi-badge-err-text)'
                                    }
                                  : {
                                      backgroundColor: 'var(--pi-card-bg)',
                                      color: 'var(--pi-text-muted)'
                                    }
                            }
                            className="rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold"
                          >
                            {status.status === 'active'
                              ? '已生效'
                              : status.status === 'occupied'
                                ? '被佔用'
                                : '停用'}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>

            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <p className="mb-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                收合態滑鼠手勢（目前設定）
              </p>
              <div className="space-y-1 text-[11px]">
                <div className="flex items-center justify-between rounded-lg bg-[var(--pi-subtle-bg)] px-2 py-1">
                  <span className="text-[var(--pi-text-secondary)]">滾輪上下捲動</span>
                  <span className="font-medium text-[var(--pi-text-strong)]">
                    {WHEEL_LABELS[settings.gestures.wheelAction]}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-[var(--pi-subtle-bg)] px-2 py-1">
                  <span className="text-[var(--pi-text-secondary)]">點擊滑鼠中鍵</span>
                  <span className="font-medium text-[var(--pi-text-strong)]">
                    {MIDDLE_CLICK_LABELS[settings.gestures.middleClickAction]}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-[var(--pi-subtle-bg)] px-2 py-1">
                  <span className="text-[var(--pi-text-secondary)]">雙擊收合膠囊</span>
                  <span className="font-medium text-[var(--pi-text-strong)]">
                    {DOUBLE_CLICK_LABELS[settings.gestures.doubleClickAction]}
                  </span>
                </div>
              </div>
            </section>

            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <p className="mb-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                展開態內部快捷鍵
              </p>
              <div className="grid grid-cols-2 gap-1 text-[10.5px]">
                {LOCAL_HOTKEY_ORDER.map((action) => (
                  <div
                    key={action}
                    className="flex items-center justify-between gap-1 rounded-lg bg-[var(--pi-subtle-bg)] px-2 py-1"
                  >
                    <span className="truncate text-[var(--pi-text-secondary)]">
                      {LOCAL_HOTKEY_LABELS[action]}
                    </span>
                    <span className="shrink-0 font-mono font-semibold text-[var(--pi-text-strong)]">
                      {formatAcceleratorForUi(settings.localHotkeys[action])}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {section === 'commands' && (
          <section
            data-testid="guide-commands-list"
            className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                <Command className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                <span>神速指令列語法速查</span>
              </div>
              <span className="font-mono text-[10px] text-[var(--pi-text-muted)]">
                快捷鍵：{formatAcceleratorForUi(settings.hotkeys.openCommandBar)}
              </span>
            </div>

            <div className="space-y-1.5">
              {COMMAND_EXAMPLES.map((item) => (
                <div
                  key={item.category}
                  className="rounded-lg bg-[var(--pi-subtle-bg)] px-2.5 py-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[var(--pi-text-strong)]">
                      {item.category}
                    </span>
                    <code className="rounded bg-[var(--pi-card-bg-strong)] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--pi-text-primary)]">
                      {item.example}
                    </code>
                  </div>
                  <p className="mt-0.5 text-[10.5px] text-[var(--pi-text-muted)]">{item.desc}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {section === 'faq' && (
          <div data-testid="guide-faq-list" className="space-y-2">
            {FAQ_ITEMS.map((item) => (
              <section
                key={item.q}
                className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5"
              >
                <div className="flex items-start gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                  <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-500" />
                  <span>{item.q}</span>
                </div>
                <p className="mt-1 pl-5 text-[11px] leading-relaxed text-[var(--pi-text-secondary)]">
                  {item.a}
                </p>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
