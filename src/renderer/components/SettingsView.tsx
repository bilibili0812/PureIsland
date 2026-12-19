import React, { useEffect, useState } from 'react'
import {
  Activity,
  BookOpen,
  Clock,
  CloudSun,
  EyeOff,
  Keyboard,
  MapPin,
  Monitor,
  Moon,
  MousePointerClick,
  Palette,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Sun,
  X
} from 'lucide-react'
import { formatFileSize } from '@shared/formatters'
import {
  THEME_MODE_LABELS,
  THEME_MODE_ORDER,
  THEME_MODE_SHORT_LABELS
} from '@shared/themeEngine'
import {
  DEFAULT_GLOBAL_HOTKEYS,
  DEFAULT_LOCAL_HOTKEYS,
  DEFAULT_MOUSE_GESTURES,
  GLOBAL_HOTKEY_LABELS,
  GLOBAL_HOTKEY_ORDER,
  LOCAL_HOTKEY_LABELS,
  LOCAL_HOTKEY_ORDER,
  type AppSettings,
  type AppSettingsPatch,
  type DiagnosticsSnapshot,
  type DisplayInfo,
  type DoubleClickGestureAction,
  type HotkeyStatusEntry,
  type MediaState,
  type MiddleClickGestureAction,
  type ShelfExpireDays,
  type ThemeMode,
  type ThemeRuntimeState,
  type WeatherCity,
  type WeatherState,
  type WheelGestureAction
} from '@shared/types'
import { TAIWAN_PRESET_CITIES } from '@shared/weatherClock'
import { HotkeyRecorder } from './HotkeyRecorder'

type SettingsSection = 'general' | 'hotkeys' | 'protection' | 'diagnostics'

const SECTION_TABS: readonly { id: SettingsSection; label: string }[] = [
  { id: 'general', label: '外觀與互動' },
  { id: 'hotkeys', label: '快捷鍵與手勢' },
  { id: 'protection', label: '全螢幕與暫存' },
  { id: 'diagnostics', label: '系統診斷' }
]

const THEME_ICON: Record<ThemeMode, React.ReactNode> = {
  auto: <Sparkles className="h-3 w-3" />,
  light: <Sun className="h-3 w-3" />,
  dark: <Moon className="h-3 w-3" />,
  system: <Monitor className="h-3 w-3" />
}

interface SettingsViewProps {
  settings: AppSettings
  themeState: ThemeRuntimeState
  weather: WeatherState
  displays: DisplayInfo[]
  media: MediaState
  hotkeyStatuses: HotkeyStatusEntry[]
  appVersion: string
  initialSection?: SettingsSection
  onUpdate: (patch: AppSettingsPatch) => Promise<{ shortcutError: string | null }>
  onReset: () => Promise<void>
  onResetPosition: () => Promise<void>
  onRefreshWeather: () => Promise<void>
  onSearchWeatherCity: (query: string) => Promise<WeatherCity[]>
  onReconnectMedia: () => void
  onOpenGuide: () => void
  onHideTemporarily: () => void
  onQuitApp: () => void
  onFocusLockChange: (locked: boolean) => void
  onHotkeyRecordingChange?: (recording: boolean) => void
}

const ToggleSwitch: React.FC<{
  checked: boolean
  label: string
  testId: string
  onChange: (next: boolean) => void
}> = ({ checked, label, testId, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    data-testid={testId}
    onClick={() => onChange(!checked)}
    style={{
      backgroundColor: checked ? 'var(--pi-btn-primary-bg)' : 'var(--pi-toggle-off)'
    }}
    className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200"
  >
    <span
      style={{
        backgroundColor: checked ? 'var(--pi-btn-primary-text)' : '#ffffff'
      }}
      className={`inline-block h-3.5 w-3.5 rounded-full shadow-sm transition-transform ${
        checked ? 'translate-x-[18px]' : 'translate-x-[3px]'
      }`}
    />
  </button>
)

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  themeState,
  weather,
  displays,
  media,
  hotkeyStatuses,
  appVersion,
  initialSection = 'general',
  onUpdate,
  onReset,
  onResetPosition,
  onRefreshWeather,
  onSearchWeatherCity,
  onReconnectMedia,
  onOpenGuide,
  onHideTemporarily,
  onQuitApp,
  onFocusLockChange,
  onHotkeyRecordingChange
}) => {
  const [section, setSection] = useState<SettingsSection>(initialSection)
  const [shortcutBannerError, setShortcutBannerError] = useState<string | null>(null)
  const [whitelistDraft, setWhitelistDraft] = useState('')
  const [diagnostics, setDiagnostics] = useState<DiagnosticsSnapshot | null>(null)
  const [citySearchQuery, setCitySearchQuery] = useState('')
  const [citySearchResults, setCitySearchResults] = useState<WeatherCity[]>([])
  const [citySearching, setCitySearching] = useState(false)
  const [citySearchTouched, setCitySearchTouched] = useState(false)
  const [weatherRefreshing, setWeatherRefreshing] = useState(false)

  useEffect(() => {
    setSection(initialSection)
  }, [initialSection])

  const loadDiagnostics = async (): Promise<void> => {
    if (!window.pureIsland) return
    const snap = await window.pureIsland.telemetry.getDiagnostics()
    setDiagnostics(snap)
  }

  useEffect(() => {
    if (section !== 'diagnostics') return
    void loadDiagnostics()
    const id = window.setInterval(() => {
      void loadDiagnostics()
    }, 2000)
    return () => window.clearInterval(id)
  }, [section])

  const statusByAction = new Map<string, HotkeyStatusEntry>(
    hotkeyStatuses.map((s) => [s.action, s])
  )

  const handleAddWhitelist = (): void => {
    const cleaned = whitelistDraft.trim()
    if (!cleaned) return
    if (settings.fullscreenWhitelist.some((w) => w.toLowerCase() === cleaned.toLowerCase())) {
      setWhitelistDraft('')
      return
    }
    setWhitelistDraft('')
    void onUpdate({
      fullscreenWhitelist: [...settings.fullscreenWhitelist, cleaned]
    })
  }

  const handleRemoveWhitelist = (target: string): void => {
    void onUpdate({
      fullscreenWhitelist: settings.fullscreenWhitelist.filter((w) => w !== target)
    })
  }

  const handleWeatherRefreshClick = async (): Promise<void> => {
    setWeatherRefreshing(true)
    try {
      await onRefreshWeather()
    } finally {
      setWeatherRefreshing(false)
    }
  }

  const handleSearchCitySubmit = async (): Promise<void> => {
    const trimmed = citySearchQuery.trim()
    setCitySearchTouched(true)
    setCitySearching(true)
    try {
      const results = await onSearchWeatherCity(trimmed)
      setCitySearchResults(results)
    } finally {
      setCitySearching(false)
    }
  }

  const handleSelectCustomCity = (city: WeatherCity): void => {
    setCitySearchResults([])
    setCitySearchTouched(false)
    setCitySearchQuery('')
    void onUpdate({
      weatherLocationMode: 'custom',
      weatherCustomCity: city
    })
  }

  const weatherStatusText =
    weather.status === 'ready' && weather.temperatureC !== null
      ? `${weather.cityName} · ${weather.conditionLabel} ${weather.temperatureC}°C`
      : weather.status === 'loading'
        ? '正在取得天氣…'
        : '暫無天氣（自動顯示微時鐘）'

  const handleResetAllHotkeys = async (): Promise<void> => {
    const res = await onUpdate({
      hotkeys: { ...DEFAULT_GLOBAL_HOTKEYS },
      localHotkeys: { ...DEFAULT_LOCAL_HOTKEYS },
      gestures: { ...DEFAULT_MOUSE_GESTURES }
    })
    setShortcutBannerError(res.shortcutError)
  }

  const bridgeBadgeText =
    media.bridgeStatus === 'connected'
      ? media.wasapiReady
        ? 'SMTC 與 WASAPI 已連線'
        : 'SMTC 已連線'
      : media.bridgeStatus === 'mock'
        ? '模擬媒體模式'
        : media.bridgeStatus === 'reconnecting'
          ? '媒體橋接重連中…'
          : '媒體橋接未連線'

  const resolvedThemeLabel = themeState.resolvedTheme === 'dark' ? '深色曜石' : '淺色純白'

  const effectiveBridgeMode = diagnostics?.bridgeMode ?? media.bridgeMode
  const bridgeRuntimeLabel =
    effectiveBridgeMode === 'standalone'
      ? '獨立原生橋接執行檔（免安裝 Python）'
      : effectiveBridgeMode === 'python'
        ? '開發模式 Python'
        : effectiveBridgeMode === 'mock'
          ? '決定性模擬模式'
          : '未啟動'

  return (
    <div data-testid="settings-view" className="flex h-full flex-col gap-2 text-[12px]">
      {/* 設定子頁籤與使用說明快速入口 */}
      <div className="flex shrink-0 items-center gap-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1 rounded-[12px] border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] p-0.5">
          {SECTION_TABS.map((tab) => {
            const active = section === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`settings-subtab-${tab.id}`}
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

        <button
          type="button"
          data-testid="settings-open-guide-btn"
          onClick={onOpenGuide}
          title="開啟 PureIsland 使用說明與速查"
          className="inline-flex shrink-0 items-center gap-1 rounded-[11px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)]"
        >
          <BookOpen className="h-3.5 w-3.5 text-sky-500" />
          使用說明
        </button>
      </div>

      {/* 子頁內容區 */}
      <div className="pure-scroll min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {/* ======================== 1. 外觀與互動 ======================== */}
        {section === 'general' && (
          <>
            {/* 外觀主題四段式切換與亮度感應狀態 */}
            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                  <Palette className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                  <span>外觀主題模式</span>
                </div>
                <span
                  data-testid="settings-active-theme-badge"
                  className="rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 text-[10px] font-medium tabular-nums text-[var(--pi-text-secondary)]"
                >
                  目前套用：{resolvedThemeLabel}
                  {settings.themeMode === 'auto' && themeState.luminance.sampleCount > 0
                    ? `（亮度 ${Math.round(themeState.luminance.luminance)}）`
                    : ''}
                </span>
              </div>

              <div className="grid grid-cols-4 gap-1 rounded-[11px] border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] p-0.5">
                {THEME_MODE_ORDER.map((mode) => {
                  const active = settings.themeMode === mode
                  return (
                    <button
                      key={mode}
                      type="button"
                      data-testid={`theme-mode-${mode}`}
                      title={THEME_MODE_LABELS[mode]}
                      onClick={() => void onUpdate({ themeMode: mode })}
                      className={`inline-flex items-center justify-center gap-1 rounded-[8px] px-1.5 py-1.5 text-[10.5px] font-semibold transition ${
                        active
                          ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)] shadow-sm'
                          : 'text-[var(--pi-text-secondary)] hover:text-[var(--pi-text-strong)]'
                      }`}
                    >
                      {THEME_ICON[mode]}
                      <span className="truncate">{THEME_MODE_SHORT_LABELS[mode]}</span>
                    </button>
                  )
                })}
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-3">
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="text-[var(--pi-text-secondary)]">毛玻璃不透明度</span>
                    <span className="font-semibold tabular-nums text-[var(--pi-text-primary)]">
                      {Math.round(settings.glassOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={55}
                    max={98}
                    step={1}
                    data-testid="settings-glass-opacity"
                    value={Math.round(settings.glassOpacity * 100)}
                    onChange={(e) => void onUpdate({ glassOpacity: Number(e.target.value) / 100 })}
                    className="pure-slider w-full"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="text-[var(--pi-text-secondary)]">毛玻璃模糊強度</span>
                    <span className="font-semibold tabular-nums text-[var(--pi-text-primary)]">
                      {settings.glassBlurPx} 像素
                    </span>
                  </div>
                  <input
                    type="range"
                    min={8}
                    max={40}
                    step={1}
                    data-testid="settings-glass-blur"
                    value={settings.glassBlurPx}
                    onChange={(e) => void onUpdate({ glassBlurPx: Number(e.target.value) })}
                    className="pure-slider w-full"
                  />
                </div>
              </div>

              {/* 三段式懸浮：待機自動半透明開關與待機透明度滑桿 */}
              <div className="mt-2.5 space-y-2 border-t border-[var(--pi-divider)] pt-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[var(--pi-text-primary)]">待機時自動半透明</p>
                    <p className="text-[10px] text-[var(--pi-text-muted)]">
                      收合且未顯示動態歌詞或即時提醒時自動淡化，滑鼠移上即恢復清晰
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.idleTranslucentEnabled}
                    label="待機時自動半透明"
                    testId="settings-idle-translucent"
                    onChange={(next) => void onUpdate({ idleTranslucentEnabled: next })}
                  />
                </div>

                {settings.idleTranslucentEnabled && (
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="text-[var(--pi-text-secondary)]">待機透明度</span>
                      <span
                        data-testid="settings-idle-opacity-value"
                        className="font-semibold tabular-nums text-[var(--pi-text-primary)]"
                      >
                        {Math.round(settings.idleOpacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={25}
                      max={95}
                      step={1}
                      data-testid="settings-idle-opacity"
                      value={Math.round(settings.idleOpacity * 100)}
                      onChange={(e) =>
                        void onUpdate({ idleOpacity: Number(e.target.value) / 100 })
                      }
                      className="pure-slider w-full"
                    />
                  </div>
                )}
              </div>
            </section>

            {/* 待機顯示樣式：微時鐘與極簡天氣（IP 自動偵測 ＋ 自訂城市） */}
            <section
              data-testid="settings-idle-weather-section"
              className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                  <Clock className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                  <span>待機顯示與極簡天氣</span>
                </div>
                {settings.idleDisplayMode === 'clock-weather' && (
                  <div className="flex items-center gap-1">
                    <span
                      data-testid="settings-weather-status"
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 text-[10px] font-medium tabular-nums text-[var(--pi-text-secondary)]"
                    >
                      <CloudSun className="h-3 w-3 text-amber-500" />
                      {weatherStatusText}
                    </span>
                    <button
                      type="button"
                      data-testid="settings-weather-refresh"
                      onClick={() => void handleWeatherRefreshClick()}
                      title="立即更新天氣"
                      className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] text-[var(--pi-text-muted)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
                    >
                      <RefreshCw
                        className={`h-2.5 w-2.5 ${weatherRefreshing ? 'animate-spin' : ''}`}
                      />
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-1 rounded-[11px] border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] p-0.5">
                <button
                  type="button"
                  data-testid="idle-mode-clock-weather"
                  onClick={() => void onUpdate({ idleDisplayMode: 'clock-weather' })}
                  className={`rounded-[8px] px-1.5 py-1.5 text-[10.5px] font-semibold transition ${
                    settings.idleDisplayMode === 'clock-weather'
                      ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)] shadow-sm'
                      : 'text-[var(--pi-text-secondary)] hover:text-[var(--pi-text-strong)]'
                  }`}
                >
                  時鐘與天氣（預設）
                </button>
                <button
                  type="button"
                  data-testid="idle-mode-clock"
                  onClick={() => void onUpdate({ idleDisplayMode: 'clock' })}
                  className={`rounded-[8px] px-1.5 py-1.5 text-[10.5px] font-semibold transition ${
                    settings.idleDisplayMode === 'clock'
                      ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)] shadow-sm'
                      : 'text-[var(--pi-text-secondary)] hover:text-[var(--pi-text-strong)]'
                  }`}
                >
                  僅顯示微時鐘
                </button>
                <button
                  type="button"
                  data-testid="idle-mode-minimal"
                  onClick={() => void onUpdate({ idleDisplayMode: 'minimal' })}
                  className={`rounded-[8px] px-1.5 py-1.5 text-[10.5px] font-semibold transition ${
                    settings.idleDisplayMode === 'minimal'
                      ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)] shadow-sm'
                      : 'text-[var(--pi-text-secondary)] hover:text-[var(--pi-text-strong)]'
                  }`}
                >
                  極簡橫條
                </button>
              </div>

              {settings.idleDisplayMode !== 'minimal' && (
                <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-[var(--pi-divider)] pt-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--pi-text-primary)]">24 小時制</span>
                    <ToggleSwitch
                      checked={settings.idleClock24Hour}
                      label="24 小時制"
                      testId="settings-clock-24h"
                      onChange={(next) => void onUpdate({ idleClock24Hour: next })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--pi-text-primary)]">顯示日期與星期</span>
                    <ToggleSwitch
                      checked={settings.idleClockShowDate}
                      label="顯示日期與星期"
                      testId="settings-clock-date"
                      onChange={(next) => void onUpdate({ idleClockShowDate: next })}
                    />
                  </div>
                </div>
              )}

              {settings.idleDisplayMode === 'clock-weather' && (
                <div className="mt-2.5 space-y-2 border-t border-[var(--pi-divider)] pt-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--pi-text-secondary)]">
                      <MapPin className="h-3 w-3 text-[var(--pi-text-muted)]" />
                      天氣定位方式
                    </span>
                    <div className="grid grid-cols-2 gap-1 rounded-[9px] border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] p-0.5">
                      <button
                        type="button"
                        data-testid="weather-loc-ip"
                        onClick={() => void onUpdate({ weatherLocationMode: 'ip' })}
                        className={`rounded-[6px] px-2 py-0.5 text-[10px] font-semibold transition ${
                          settings.weatherLocationMode === 'ip'
                            ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)] shadow-sm'
                            : 'text-[var(--pi-text-secondary)] hover:text-[var(--pi-text-strong)]'
                        }`}
                      >
                        IP 自動偵測
                      </button>
                      <button
                        type="button"
                        data-testid="weather-loc-custom"
                        onClick={() =>
                          void onUpdate({
                            weatherLocationMode: 'custom',
                            weatherCustomCity:
                              settings.weatherCustomCity ?? TAIWAN_PRESET_CITIES[0]
                          })
                        }
                        className={`rounded-[6px] px-2 py-0.5 text-[10px] font-semibold transition ${
                          settings.weatherLocationMode === 'custom'
                            ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)] shadow-sm'
                            : 'text-[var(--pi-text-secondary)] hover:text-[var(--pi-text-strong)]'
                        }`}
                      >
                        自訂城市
                      </button>
                    </div>
                  </div>

                  {settings.weatherLocationMode === 'custom' && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="台灣常用城市快速選擇"
                          data-testid="weather-preset-select"
                          value={
                            TAIWAN_PRESET_CITIES.some(
                              (c) => c.name === settings.weatherCustomCity?.name
                            )
                              ? (settings.weatherCustomCity?.name ?? '')
                              : ''
                          }
                          onFocus={() => onFocusLockChange(true)}
                          onBlur={() => onFocusLockChange(false)}
                          onChange={(e) => {
                            const found = TAIWAN_PRESET_CITIES.find(
                              (c) => c.name === e.target.value
                            )
                            if (found) handleSelectCustomCity(found)
                          }}
                          className="h-7 min-w-0 flex-1 rounded-[9px] border border-[var(--pi-border)] bg-[var(--pi-input-bg)] px-2 text-[11px] text-[var(--pi-text-primary)] outline-none focus:border-sky-400"
                        >
                          <option value="">台灣主要城市快速選單…</option>
                          {TAIWAN_PRESET_CITIES.map((city) => (
                            <option key={city.name} value={city.name}>
                              {city.name}（{city.subtitle}）
                            </option>
                          ))}
                        </select>
                        {settings.weatherCustomCity && (
                          <span
                            data-testid="weather-selected-city-badge"
                            className="shrink-0 rounded-full bg-[var(--pi-subtle-bg)] px-2 py-1 text-[10px] font-semibold text-[var(--pi-text-primary)]"
                          >
                            目前：{settings.weatherCustomCity.name}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={citySearchQuery}
                          data-testid="weather-city-search-input"
                          placeholder="搜尋任意城市（例如：台中、高雄、東京）"
                          onFocus={() => onFocusLockChange(true)}
                          onBlur={() => onFocusLockChange(false)}
                          onChange={(e) => setCitySearchQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              void handleSearchCitySubmit()
                            }
                          }}
                          className="h-7 min-w-0 flex-1 rounded-[9px] border border-[var(--pi-border)] bg-[var(--pi-input-bg)] px-2 text-[11px] text-[var(--pi-text-primary)] outline-none placeholder:text-[var(--pi-text-faint)] focus:border-sky-400"
                        />
                        <button
                          type="button"
                          data-testid="weather-city-search-btn"
                          onClick={() => void handleSearchCitySubmit()}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[9px] border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] px-2.5 text-[11px] font-semibold text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)]"
                        >
                          <Search className="h-3 w-3" />
                          {citySearching ? '搜尋中' : '搜尋'}
                        </button>
                      </div>

                      {citySearchResults.length > 0 && (
                        <div
                          data-testid="weather-city-results"
                          className="pure-scroll max-h-28 space-y-1 overflow-y-auto rounded-[10px] border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] p-1"
                        >
                          {citySearchResults.map((city, idx) => (
                            <button
                              key={`${city.name}-${city.latitude}-${city.longitude}`}
                              type="button"
                              data-testid={`weather-city-result-${idx}`}
                              onClick={() => handleSelectCustomCity(city)}
                              className="flex w-full items-center justify-between gap-2 rounded-[7px] px-2 py-1 text-left text-[11px] text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-card-bg)]"
                            >
                              <span className="font-semibold">{city.name}</span>
                              <span className="truncate text-[10px] text-[var(--pi-text-muted)]">
                                {city.subtitle}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      {citySearchTouched && !citySearching && citySearchResults.length === 0 && (
                        <p className="text-[10px] text-[var(--pi-text-muted)]">
                          查無符合的城市，請改以中文或英文城市名稱搜尋
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* 展開觸發方式與收合延遲 */}
            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                  <MousePointerClick className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                  <span>展開觸發方式</span>
                </div>
                <span className="text-[10px] text-[var(--pi-text-muted)]">
                  滾輪調音量時自動鎖定不誤展
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5 rounded-[11px] border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] p-0.5">
                <button
                  type="button"
                  data-testid="expand-trigger-click"
                  onClick={() => void onUpdate({ expandTriggerMode: 'click' })}
                  className={`rounded-[8px] py-1.5 text-[11px] font-semibold transition ${
                    settings.expandTriggerMode === 'click'
                      ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)] shadow-sm'
                      : 'text-[var(--pi-text-secondary)] hover:text-[var(--pi-text-strong)]'
                  }`}
                >
                  點擊膠囊展開（預設）
                </button>
                <button
                  type="button"
                  data-testid="expand-trigger-hover"
                  onClick={() => void onUpdate({ expandTriggerMode: 'hover' })}
                  className={`rounded-[8px] py-1.5 text-[11px] font-semibold transition ${
                    settings.expandTriggerMode === 'hover'
                      ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)] shadow-sm'
                      : 'text-[var(--pi-text-secondary)] hover:text-[var(--pi-text-strong)]'
                  }`}
                >
                  懸停自動展開
                </button>
              </div>

              {settings.expandTriggerMode === 'hover' && (
                <div className="mt-2">
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="text-[var(--pi-text-secondary)]">懸停自動展開延遲</span>
                    <span className="font-semibold tabular-nums text-[var(--pi-text-primary)]">
                      {settings.hoverExpandDelayMs} 毫秒
                    </span>
                  </div>
                  <input
                    type="range"
                    min={200}
                    max={1000}
                    step={25}
                    data-testid="settings-hover-expand-delay"
                    value={settings.hoverExpandDelayMs}
                    onChange={(e) => void onUpdate({ hoverExpandDelayMs: Number(e.target.value) })}
                    className="pure-slider w-full"
                  />
                </div>
              )}

              <div className="mt-2">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="text-[var(--pi-text-secondary)]">滑鼠離開後自動收合延遲</span>
                  <span className="font-semibold tabular-nums text-[var(--pi-text-primary)]">
                    {settings.autoCollapseDelayMs} 毫秒
                  </span>
                </div>
                <input
                  type="range"
                  min={150}
                  max={3000}
                  step={10}
                  data-testid="settings-collapse-delay"
                  value={settings.autoCollapseDelayMs}
                  onChange={(e) => void onUpdate({ autoCollapseDelayMs: Number(e.target.value) })}
                  className="pure-slider w-full"
                />
              </div>
            </section>

            {/* 螢幕位置與一般開關 */}
            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                  <Monitor className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                  <span>螢幕與顯示位置</span>
                </div>
                <span
                  data-testid="settings-bridge-badge"
                  style={
                    media.bridgeStatus === 'connected'
                      ? {
                          backgroundColor: 'var(--pi-badge-ok-bg)',
                          color: 'var(--pi-badge-ok-text)'
                        }
                      : media.bridgeStatus === 'disconnected'
                        ? {
                            backgroundColor: 'var(--pi-badge-err-bg)',
                            color: 'var(--pi-badge-err-text)'
                          }
                        : {
                            backgroundColor: 'var(--pi-subtle-bg)',
                            color: 'var(--pi-text-muted)'
                          }
                  }
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      media.bridgeStatus === 'connected'
                        ? 'bg-emerald-500'
                        : media.bridgeStatus === 'disconnected'
                          ? 'bg-rose-500'
                          : 'bg-slate-400'
                    }`}
                  />
                  {bridgeBadgeText}
                </span>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="display-select" className="shrink-0 text-[var(--pi-text-secondary)]">
                    顯示螢幕
                  </label>
                  <select
                    id="display-select"
                    data-testid="settings-display-select"
                    value={settings.displayId === null ? 'primary' : String(settings.displayId)}
                    onChange={(e) => {
                      const raw = e.target.value
                      void onUpdate({
                        displayId: raw === 'primary' ? null : Number.parseInt(raw, 10),
                        customPosition: null
                      })
                    }}
                    onFocus={() => onFocusLockChange(true)}
                    onBlur={() => onFocusLockChange(false)}
                    className="max-w-[260px] truncate rounded-[10px] border border-[var(--pi-border-strong)] bg-[var(--pi-input-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--pi-text-primary)] outline-none"
                  >
                    <option value="primary">自動跟隨主螢幕</option>
                    {displays.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.label}（{d.width}×{d.height}）
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="text-[var(--pi-text-secondary)]">頂部間距</span>
                      <span className="font-semibold tabular-nums text-[var(--pi-text-primary)]">
                        {settings.topOffsetPx} 像素
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={64}
                      step={2}
                      data-testid="settings-top-offset"
                      value={settings.topOffsetPx}
                      onChange={(e) =>
                        void onUpdate({ topOffsetPx: Number(e.target.value), customPosition: null })
                      }
                      className="pure-slider w-full"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="text-[var(--pi-text-secondary)]">水平偏移</span>
                      <span className="font-semibold tabular-nums text-[var(--pi-text-primary)]">
                        {settings.horizontalOffsetPx > 0
                          ? `+${settings.horizontalOffsetPx}`
                          : settings.horizontalOffsetPx}{' '}
                        像素
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-400}
                      max={400}
                      step={10}
                      data-testid="settings-horizontal-offset"
                      value={settings.horizontalOffsetPx}
                      onChange={(e) =>
                        void onUpdate({
                          horizontalOffsetPx: Number(e.target.value),
                          customPosition: null
                        })
                      }
                      className="pure-slider w-full"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span
                    data-testid="settings-position-status"
                    className="text-[10.5px] text-[var(--pi-text-muted)]"
                  >
                    {settings.customPosition
                      ? '目前位置：自訂拖動位置（可隨時按住膠囊或展開頂列自由調整）'
                      : '目前位置：頂端置中（可按住收合膠囊或展開頂列自由拖動）'}
                  </span>
                  <button
                    type="button"
                    data-testid="settings-reset-position-btn"
                    onClick={() => void onResetPosition()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    重設靈動島位置（置頂置中）
                  </button>
                </div>
              </div>

              <div className="mt-2.5 space-y-2 border-t border-[var(--pi-divider)] pt-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[var(--pi-text-primary)]">拖曳靠近螢幕頂端自動接住</p>
                    <p className="text-[10px] text-[var(--pi-text-muted)]">
                      從下方拖曳檔案往螢幕頂端中央一甩即自動撐開暫存區
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.topEdgeDragDropEnabled}
                    label="拖曳靠近螢幕頂端自動接住"
                    testId="settings-top-edge-drag"
                    onChange={(next) => void onUpdate({ topEdgeDragDropEnabled: next })}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[var(--pi-text-primary)]">收合態同步動態歌詞</p>
                    <p className="text-[10px] text-[var(--pi-text-muted)]">
                      會將目前播放曲目名稱傳送至公開歌詞服務 LRCLIB 查詢
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.syncedLyricsEnabled}
                    label="收合態同步動態歌詞"
                    testId="settings-synced-lyrics"
                    onChange={(next) => void onUpdate({ syncedLyricsEnabled: next })}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[var(--pi-text-primary)]">
                      YouTube 查無歌詞時嘗試抓取影片字幕
                    </p>
                    <p className="text-[10px] text-[var(--pi-text-muted)]">
                      瀏覽器播放 YouTube 音樂且 LRCLIB 無時間軸歌詞時，背景安全抓取公開字幕作為備援
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.youtubeSubtitlesFallbackEnabled}
                    label="YouTube 查無歌詞時嘗試抓取影片字幕"
                    testId="settings-youtube-subtitles"
                    onChange={(next) => void onUpdate({ youtubeSubtitlesFallbackEnabled: next })}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[var(--pi-text-primary)]">下載進度即時動態</p>
                    <p className="text-[10px] text-[var(--pi-text-muted)]">
                      監看下載資料夾進度，完成後提供一鍵開啟或收進暫存架
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.downloadWatcherEnabled}
                    label="下載進度即時動態"
                    testId="settings-download-watcher"
                    onChange={(next) => void onUpdate({ downloadWatcherEnabled: next })}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[var(--pi-text-primary)]">電源與低電量提醒</p>
                    <p className="text-[10px] text-[var(--pi-text-muted)]">
                      插拔電源與筆電電量低於 15% 時彈出極簡提示膠囊
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.powerHudEnabled}
                    label="電源與低電量提醒"
                    testId="settings-power-hud"
                    onChange={(next) => void onUpdate({ powerHudEnabled: next })}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[var(--pi-text-primary)]">藍牙裝置連線與電量提示</p>
                    <p className="text-[10px] text-[var(--pi-text-muted)]">
                      藍牙耳機或喇叭連線時自動滑出裝置名稱與電量圓環
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.bluetoothHudEnabled}
                    label="藍牙裝置連線與電量提示"
                    testId="settings-bluetooth-hud"
                    onChange={(next) => void onUpdate({ bluetoothHudEnabled: next })}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--pi-text-primary)]">剪貼簿截圖與複製內容自動提醒</span>
                  <ToggleSwitch
                    checked={settings.clipboardWatcherEnabled}
                    label="剪貼簿智慧收納提醒"
                    testId="settings-clipboard-watcher"
                    onChange={(next) => void onUpdate({ clipboardWatcherEnabled: next })}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--pi-text-primary)]">展開底部顯示硬體與網速微資訊列</span>
                  <ToggleSwitch
                    checked={settings.showTelemetryBar}
                    label="顯示硬體微資訊列"
                    testId="settings-show-telemetry-bar"
                    onChange={(next) => void onUpdate({ showTelemetryBar: next })}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--pi-text-primary)]">開機自動啟動</span>
                  <ToggleSwitch
                    checked={settings.launchAtStartup}
                    label="開機自動啟動"
                    testId="settings-launch-startup"
                    onChange={(next) => void onUpdate({ launchAtStartup: next })}
                  />
                </div>
              </div>
            </section>

            <div className="flex items-center justify-between px-1 pb-0.5">
              <span className="text-[11px] text-[var(--pi-text-faint)]">
                PureIsland 版本 {appVersion}
              </span>
              <button
                type="button"
                data-testid="settings-reset-btn"
                onClick={() => {
                  setShortcutBannerError(null)
                  void onReset()
                }}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--pi-subtle-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--pi-text-secondary)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
              >
                <RotateCcw className="h-3 w-3" />
                恢復全部預設值
              </button>
            </div>
          </>
        )}

        {/* ======================== 2. 快捷鍵與滑鼠手勢 ======================== */}
        {section === 'hotkeys' && (
          <div data-testid="settings-hotkeys-panel" className="space-y-2.5">
            {shortcutBannerError && (
              <div
                style={{
                  backgroundColor: 'var(--pi-badge-err-bg)',
                  color: 'var(--pi-badge-err-text)',
                  borderColor: 'var(--pi-badge-err-border)'
                }}
                className="rounded-[10px] border px-2.5 py-1.5 text-[11px] font-medium"
              >
                {shortcutBannerError}
              </div>
            )}

            {/* 全域系統快捷鍵（7 項） */}
            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                  <Keyboard className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                  <span>全域系統快捷鍵（任何視窗皆可使用）</span>
                </div>
                <button
                  type="button"
                  data-testid="hotkeys-reset-all-btn"
                  onClick={() => void handleResetAllHotkeys()}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--pi-text-secondary)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  全部還原預設
                </button>
              </div>

              <div className="space-y-1.5">
                {GLOBAL_HOTKEY_ORDER.map((action) => (
                  <HotkeyRecorder
                    key={action}
                    scope="global"
                    action={action}
                    label={GLOBAL_HOTKEY_LABELS[action]}
                    value={settings.hotkeys[action]}
                    defaultValue={DEFAULT_GLOBAL_HOTKEYS[action]}
                    globalHotkeys={settings.hotkeys}
                    localHotkeys={settings.localHotkeys}
                    registrationStatus={statusByAction.get(action)}
                    onChange={async (nextAccel) => {
                      const res = await onUpdate({
                        hotkeys: { [action]: nextAccel }
                      })
                      setShortcutBannerError(res.shortcutError)
                    }}
                    onFocusLockChange={onFocusLockChange}
                    onRecordingChange={onHotkeyRecordingChange}
                  />
                ))}
              </div>
            </section>

            {/* 收合態膠囊滑鼠手勢自訂 */}
            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <div className="mb-2 flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                <MousePointerClick className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                <span>收合態膠囊滑鼠手勢</span>
              </div>

              <div className="space-y-2 text-[11.5px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--pi-text-primary)]">滾輪上下捲動</span>
                  <select
                    data-testid="gesture-wheel-select"
                    aria-label="收合態滾輪動作"
                    value={settings.gestures.wheelAction}
                    onChange={(e) =>
                      void onUpdate({
                        gestures: { wheelAction: e.target.value as WheelGestureAction }
                      })
                    }
                    onFocus={() => onFocusLockChange(true)}
                    onBlur={() => onFocusLockChange(false)}
                    className="rounded-lg border border-[var(--pi-border-strong)] bg-[var(--pi-input-bg)] px-2 py-1 text-[11px] font-medium text-[var(--pi-text-primary)] outline-none"
                  >
                    <option value="volume">調整系統主音量（預設）</option>
                    <option value="track">切換上一首或下一首</option>
                    <option value="disabled">停用滾輪操作</option>
                  </select>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--pi-text-primary)]">點擊滑鼠中鍵</span>
                  <select
                    data-testid="gesture-middle-select"
                    aria-label="收合態滑鼠中鍵動作"
                    value={settings.gestures.middleClickAction}
                    onChange={(e) =>
                      void onUpdate({
                        gestures: { middleClickAction: e.target.value as MiddleClickGestureAction }
                      })
                    }
                    onFocus={() => onFocusLockChange(true)}
                    onBlur={() => onFocusLockChange(false)}
                    className="rounded-lg border border-[var(--pi-border-strong)] bg-[var(--pi-input-bg)] px-2 py-1 text-[11px] font-medium text-[var(--pi-text-primary)] outline-none"
                  >
                    <option value="system-mute">切換系統靜音（預設）</option>
                    <option value="mic-mute">切換麥克風靜音</option>
                    <option value="pin-expand">釘選展開靈動島</option>
                    <option value="disabled">停用中鍵</option>
                  </select>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--pi-text-primary)]">雙擊收合膠囊</span>
                  <select
                    data-testid="gesture-dblclick-select"
                    aria-label="收合態雙擊膠囊動作"
                    value={settings.gestures.doubleClickAction}
                    onChange={(e) =>
                      void onUpdate({
                        gestures: { doubleClickAction: e.target.value as DoubleClickGestureAction }
                      })
                    }
                    onFocus={() => onFocusLockChange(true)}
                    onBlur={() => onFocusLockChange(false)}
                    className="rounded-lg border border-[var(--pi-border-strong)] bg-[var(--pi-input-bg)] px-2 py-1 text-[11px] font-medium text-[var(--pi-text-primary)] outline-none"
                  >
                    <option value="pin-expand">釘選展開（預設）</option>
                    <option value="command-bar">開啟神速指令列</option>
                    <option value="media-toggle">切換播放或暫停</option>
                    <option value="disabled">停用雙擊</option>
                  </select>
                </div>
              </div>
            </section>

            {/* 展開態內部快捷鍵（9 項） */}
            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <div className="mb-2 flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                <Sliders className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                <span>靈動島展開態內部快捷鍵</span>
              </div>

              <div className="space-y-1.5">
                {LOCAL_HOTKEY_ORDER.map((action) => (
                  <HotkeyRecorder
                    key={action}
                    scope="local"
                    action={action}
                    label={LOCAL_HOTKEY_LABELS[action]}
                    value={settings.localHotkeys[action]}
                    defaultValue={DEFAULT_LOCAL_HOTKEYS[action]}
                    globalHotkeys={settings.hotkeys}
                    localHotkeys={settings.localHotkeys}
                    onChange={async (nextAccel) => {
                      const res = await onUpdate({
                        localHotkeys: { [action]: nextAccel }
                      })
                      setShortcutBannerError(res.shortcutError)
                    }}
                    onFocusLockChange={onFocusLockChange}
                    onRecordingChange={onHotkeyRecordingChange}
                  />
                ))}
              </div>
            </section>
          </div>
        )}

        {/* ======================== 3. 全螢幕避讓與暫存管理 ======================== */}
        {section === 'protection' && (
          <div className="space-y-2.5">
            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <div className="mb-2 flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                <Shield className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                <span>全螢幕防打擾與排除白名單</span>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-medium text-[var(--pi-text-primary)]">
                      全螢幕遊戲或影片時自動隱藏
                    </p>
                    <p className="text-[10.5px] text-[var(--pi-text-muted)]">
                      自動淡出並恢復全區穿透，仍可按快捷鍵臨時喚出
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.hideInFullscreen}
                    label="全螢幕自動隱藏"
                    testId="settings-hide-fullscreen"
                    onChange={(next) => void onUpdate({ hideInFullscreen: next })}
                  />
                </div>

                <div>
                  <p className="mb-1 text-[11px] font-medium text-[var(--pi-text-secondary)]">
                    排除程式白名單（在此清單中即使全螢幕也不隱藏）
                  </p>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      data-testid="whitelist-input"
                      value={whitelistDraft}
                      onChange={(e) => setWhitelistDraft(e.target.value)}
                      onFocus={() => onFocusLockChange(true)}
                      onBlur={() => onFocusLockChange(false)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          handleAddWhitelist()
                        }
                      }}
                      placeholder="輸入執行檔名稱（例如 chrome.exe、vlc.exe）"
                      className="min-w-0 flex-1 rounded-lg border border-[var(--pi-border-strong)] bg-[var(--pi-input-bg)] px-2.5 py-1 text-[11px] text-[var(--pi-text-primary)] placeholder:text-[var(--pi-text-faint)] outline-none select-text"
                    />
                    <button
                      type="button"
                      data-testid="whitelist-add-btn"
                      onClick={handleAddWhitelist}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--pi-btn-primary-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--pi-btn-primary-text)] transition hover:opacity-90"
                    >
                      <Plus className="h-3 w-3" />
                      加入
                    </button>
                  </div>

                  {settings.fullscreenWhitelist.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {settings.fullscreenWhitelist.map((proc) => (
                        <span
                          key={proc}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--pi-text-primary)]"
                        >
                          {proc}
                          <button
                            type="button"
                            onClick={() => handleRemoveWhitelist(proc)}
                            aria-label={`移除白名單 ${proc}`}
                            className="text-[var(--pi-text-muted)] hover:text-rose-500"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>

            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-medium text-[var(--pi-text-primary)]">
                      收合態顯示麥克風靜音微警示
                    </p>
                    <p className="text-[10.5px] text-[var(--pi-text-muted)]">
                      麥克風處於靜音狀態時在膠囊旁顯示柔和警示圖示
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.showMicMutedIndicator}
                    label="顯示麥克風靜音警示"
                    testId="settings-mic-indicator"
                    onChange={(next) => void onUpdate({ showMicMutedIndicator: next })}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-[var(--pi-divider)] pt-2">
                  <div>
                    <p className="font-medium text-[var(--pi-text-primary)]">
                      暫存架項目自動過期天數
                    </p>
                    <p className="text-[10.5px] text-[var(--pi-text-muted)]">
                      到期僅清除暫存架紀錄，絕不刪除你的原始檔案
                    </p>
                  </div>
                  <select
                    data-testid="settings-shelf-expire"
                    aria-label="暫存架自動過期天數"
                    value={String(settings.shelfAutoExpireDays)}
                    onChange={(e) =>
                      void onUpdate({
                        shelfAutoExpireDays: Number(e.target.value) as ShelfExpireDays
                      })
                    }
                    onFocus={() => onFocusLockChange(true)}
                    onBlur={() => onFocusLockChange(false)}
                    className="rounded-lg border border-[var(--pi-border-strong)] bg-[var(--pi-input-bg)] px-2 py-1 text-[11px] font-medium text-[var(--pi-text-primary)] outline-none"
                  >
                    <option value="0">永不自動清除</option>
                    <option value="1">1 天後清理紀錄</option>
                    <option value="3">3 天後清理紀錄</option>
                    <option value="7">7 天後清理紀錄</option>
                  </select>
                </div>

                <div className="flex items-center justify-between border-t border-[var(--pi-divider)] pt-2">
                  <div>
                    <p className="font-medium text-[var(--pi-text-primary)]">
                      啟用硬體與網速微遙測
                    </p>
                    <p className="text-[10.5px] text-[var(--pi-text-muted)]">
                      僅於展開檢視時每 2 秒低頻率採樣，收合待機零負載
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.telemetryEnabled}
                    label="啟用硬體遙測"
                    testId="settings-telemetry-enabled"
                    onChange={(next) => void onUpdate({ telemetryEnabled: next })}
                  />
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ======================== 4. 系統診斷面板 ======================== */}
        {section === 'diagnostics' && (
          <div data-testid="diagnostics-panel" className="space-y-2.5">
            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                  <Activity className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                  <span>原生橋接與硬體診斷</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void loadDiagnostics()}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--pi-subtle-bg)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--pi-text-secondary)] transition hover:bg-[var(--pi-subtle-bg-hover)]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    重新整理
                  </button>
                  <button
                    type="button"
                    onClick={onReconnectMedia}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--pi-btn-primary-bg)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--pi-btn-primary-text)] transition hover:opacity-90"
                  >
                    重連橋接
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <div className="rounded-lg bg-[var(--pi-subtle-bg)] px-2 py-1.5">
                  <p className="text-[10px] text-[var(--pi-text-muted)]">橋接模式</p>
                  <p className="font-semibold text-[var(--pi-text-primary)]">{bridgeBadgeText}</p>
                </div>
                <div className="rounded-lg bg-[var(--pi-subtle-bg)] px-2 py-1.5">
                  <p className="text-[10px] text-[var(--pi-text-muted)]">WASAPI 音訊裝置</p>
                  <p className="truncate font-semibold text-[var(--pi-text-primary)]">
                    {diagnostics?.wasapiDevice || media.wasapiDevice || '預設音訊輸出'}
                  </p>
                </div>
                <div className="rounded-lg bg-[var(--pi-subtle-bg)] px-2 py-1.5">
                  <p className="text-[10px] text-[var(--pi-text-muted)]">全螢幕偵測狀態</p>
                  <p className="truncate font-semibold text-[var(--pi-text-primary)]">
                    {diagnostics?.fullscreen.isFullscreen
                      ? diagnostics.fullscreen.suppressedByWhitelist
                        ? `白名單豁免（${diagnostics.fullscreen.processName}）`
                        : `全螢幕中（${diagnostics.fullscreen.processName || '偵測到全螢幕'}）`
                      : '一般桌面模式'}
                  </p>
                </div>
                <div className="rounded-lg bg-[var(--pi-subtle-bg)] px-2 py-1.5">
                  <p className="text-[10px] text-[var(--pi-text-muted)]">即時硬體與網速</p>
                  <p className="truncate font-semibold tabular-nums text-[var(--pi-text-primary)]">
                    {diagnostics
                      ? `CPU ${Math.round(diagnostics.telemetry.cpuPercent)}% · 記憶體 ${Math.round(diagnostics.telemetry.memoryPercent)}%${diagnostics.telemetry.gpuTempC !== null ? ` · GPU ${Math.round(diagnostics.telemetry.gpuTempC)}°C` : ''}`
                      : '載入中…'}
                  </p>
                </div>
              </div>

              {diagnostics && (
                <p className="mt-1.5 text-[10.5px] tabular-nums text-[var(--pi-text-muted)]">
                  網路即時流速：下載 {formatFileSize(Math.round(diagnostics.telemetry.netDownBytesPerSec))}/秒 · 上傳{' '}
                  {formatFileSize(Math.round(diagnostics.telemetry.netUpBytesPerSec))}/秒
                </p>
              )}

              {/* 原生橋接執行模式、啟動路徑、退出碼與錯誤輸出 */}
              <div
                data-testid="diagnostics-bridge-details"
                className="mt-2 space-y-1 rounded-lg border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] p-2 text-[10.5px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-[var(--pi-text-muted)]">橋接執行模式</span>
                  <span
                    data-testid="diag-bridge-mode"
                    className="font-semibold text-[var(--pi-text-strong)]"
                  >
                    {bridgeRuntimeLabel}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 text-[var(--pi-text-muted)]">
                    {effectiveBridgeMode === 'standalone' ? '橋接執行檔路徑' : '啟動腳本路徑'}
                  </span>
                  <span
                    data-testid="diag-script-path"
                    title={diagnostics?.bridgeScriptPath || media.bridgeScriptPath || '尚未啟動'}
                    className="min-w-0 truncate text-right font-mono text-[10px] text-[var(--pi-text-primary)] select-text"
                  >
                    {diagnostics?.bridgeScriptPath || media.bridgeScriptPath || '尚未啟動'}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 text-[var(--pi-text-muted)]">
                    {effectiveBridgeMode === 'standalone' ? '執行環境' : 'Python 執行檔'}
                  </span>
                  <span
                    data-testid="diag-python-exe"
                    title={diagnostics?.pythonExecutable || media.pythonExecutable || '未偵測'}
                    className="min-w-0 truncate text-right font-mono text-[10px] text-[var(--pi-text-primary)] select-text"
                  >
                    {diagnostics?.pythonExecutable || media.pythonExecutable || '未偵測'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-[var(--pi-text-muted)]">最後退出碼</span>
                  <span
                    data-testid="diag-exit-code"
                    className="font-mono text-[10px] font-semibold text-[var(--pi-text-primary)]"
                  >
                    {(diagnostics?.lastExitCode ?? media.lastExitCode) !== null
                      ? String(diagnostics?.lastExitCode ?? media.lastExitCode)
                      : '正常運行／無'}
                  </span>
                </div>

                {(diagnostics?.errorMessage || media.errorMessage) && (
                  <div
                    data-testid="diag-error-message"
                    style={{
                      backgroundColor: 'var(--pi-badge-err-bg)',
                      color: 'var(--pi-badge-err-text)',
                      borderColor: 'var(--pi-badge-err-border)'
                    }}
                    className="mt-1 rounded-md border px-2 py-1 text-[10.5px] font-medium select-text"
                  >
                    錯誤摘要：{diagnostics?.errorMessage || media.errorMessage}
                  </div>
                )}

                {(diagnostics?.lastStderr || media.lastStderr) && (
                  <div className="mt-1">
                    <p className="mb-0.5 text-[10px] font-medium text-[var(--pi-text-muted)]">
                      stderr 原始輸出
                    </p>
                    <pre
                      data-testid="diag-stderr-log"
                      className="pure-scroll max-h-20 overflow-auto whitespace-pre-wrap break-all rounded-md bg-[var(--pi-input-bg)] p-1.5 font-mono text-[9.5px] leading-relaxed text-[var(--pi-text-secondary)] select-text"
                    >
                      {diagnostics?.lastStderr || media.lastStderr}
                    </pre>
                  </div>
                )}
              </div>
            </section>

            {/* 全部全域快捷鍵註冊結果表 */}
            <section className="rounded-[14px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] p-2.5">
              <p className="mb-1.5 text-[11.5px] font-semibold text-[var(--pi-text-strong)]">
                全域快捷鍵註冊結果總表
              </p>
              <div className="space-y-1 text-[11px]">
                {(diagnostics?.hotkeyStatuses ?? hotkeyStatuses).map((entry) => (
                  <div
                    key={entry.action}
                    data-testid={`diag-hotkey-${entry.action}`}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[var(--pi-subtle-bg)] px-2 py-1"
                  >
                    <span className="truncate font-medium text-[var(--pi-text-primary)]">
                      {GLOBAL_HOTKEY_LABELS[entry.action]}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="font-mono text-[10.5px] text-[var(--pi-text-muted)]">
                        {entry.accelerator || '未設定'}
                      </span>
                      <span
                        style={
                          entry.status === 'active'
                            ? {
                                backgroundColor: 'var(--pi-badge-ok-bg)',
                                color: 'var(--pi-badge-ok-text)'
                              }
                            : entry.status === 'occupied'
                              ? {
                                  backgroundColor: 'var(--pi-badge-err-bg)',
                                  color: 'var(--pi-badge-err-text)'
                                }
                              : {
                                  backgroundColor: 'var(--pi-subtle-bg)',
                                  color: 'var(--pi-text-muted)'
                                }
                        }
                        className="rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold"
                      >
                        {entry.message}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>

      {/* 設定頁底部固定雙按鈕操作列：暫時隱藏 / 結束 PureIsland */}
      <div
        data-testid="settings-power-footer"
        className="flex shrink-0 items-center gap-2 border-t border-[var(--pi-divider)] pt-2"
      >
        <button
          type="button"
          data-testid="settings-hide-btn"
          onClick={onHideTemporarily}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[11px] border border-[var(--pi-border)] bg-[var(--pi-card-bg)] py-1.5 text-[11.5px] font-semibold text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)]"
        >
          <EyeOff className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
          暫時隱藏靈動島
        </button>

        <button
          type="button"
          data-testid="settings-quit-btn"
          onClick={onQuitApp}
          style={{
            borderColor: 'var(--pi-badge-err-border)',
            color: 'var(--pi-badge-err-text)',
            backgroundColor: 'var(--pi-badge-err-bg)'
          }}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[11px] border py-1.5 text-[11.5px] font-semibold transition hover:opacity-85"
        >
          <Power className="h-3.5 w-3.5" />
          結束 PureIsland
        </button>
      </div>
    </div>
  )
}
