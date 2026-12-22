import React, { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BookOpen,
  ChevronUp,
  EyeOff,
  FolderDown,
  Monitor,
  Moon,
  Pin,
  PinOff,
  Power,
  Search,
  Sparkles,
  Sun,
  Volume2,
  VolumeX
} from 'lucide-react'
import type { CollapsedOverlayVariant } from '@shared/hudPriority'
import {
  HOVER_SOLID_TRANSITION_MS,
  type CollapsedVisualStageResult
} from '@shared/islandStateMachine'
import { THEME_MODE_LABELS } from '@shared/themeEngine'
import {
  TAB_LABELS,
  TAB_ORDER,
  type AppSettings,
  type IslandMode,
  type IslandTab,
  type ResolvedTheme,
  type ThemeMode
} from '@shared/types'

export const ISLAND_SPRING = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 32,
  mass: 0.85
}

const EXPANDED_HEIGHT_BY_TAB: Record<IslandTab, number> = {
  media: 274,
  shelf: 312,
  notes: 316,
  timer: 308,
  settings: 392
}

export type CollapsedVariant = CollapsedOverlayVariant

interface IslandShellProps {
  shellRef: React.RefObject<HTMLDivElement | null>
  mode: IslandMode
  activeTab: IslandTab
  resolvedTheme: ResolvedTheme
  themeMode: ThemeMode
  collapsedVariant: CollapsedVariant
  visualStage: CollapsedVisualStageResult
  isDraggingWindow: boolean
  isDragSnapPreview?: boolean
  guideOpen: boolean
  mediaFullLyricsOpen: boolean
  mediaMixerOpen: boolean
  timerAmbientOpen: boolean
  commandResultCount: number
  pinned: boolean
  pulsing: boolean
  hasMedia: boolean
  hasSyncedLyric: boolean
  hasActiveDownload: boolean
  isTimerRunning: boolean
  showMicMutedDot: boolean
  hasIdleWeather: boolean
  shelfCount: number
  settings: AppSettings
  expandedVolumeBadge: { level: number; muted: boolean } | null
  onPointerEnter: () => void
  onPointerLeave: () => void
  onCollapsedClick: () => void
  onCollapsedDoubleClick?: () => void
  onCollapsedMouseDown?: (event: React.MouseEvent<HTMLDivElement>) => void
  onCollapsedPointerDown?: (event: React.PointerEvent<HTMLDivElement>) => void
  onExpandedHeaderPointerDown?: (event: React.PointerEvent<HTMLElement>) => void
  onCollapsedContextMenu?: () => void
  onHeaderWheel?: (event: WheelEvent) => void
  onSelectTab: (tab: IslandTab) => void
  onOpenCommandBar: () => void
  onOpenGuide: () => void
  onCycleThemeMode: () => void
  onTogglePin: () => void
  onCollapse: () => void
  onHideTemporarily: () => void
  onQuitApp: () => void
  collapsedContent: React.ReactNode
  commandBarContent: React.ReactNode
  expandedContent: React.ReactNode
  expandedFooter?: React.ReactNode
}

export const IslandShell: React.FC<IslandShellProps> = ({
  shellRef,
  mode,
  activeTab,
  resolvedTheme,
  themeMode,
  collapsedVariant,
  visualStage,
  isDraggingWindow,
  isDragSnapPreview = false,
  guideOpen,
  mediaFullLyricsOpen,
  mediaMixerOpen,
  timerAmbientOpen,
  commandResultCount,
  pinned,
  pulsing,
  hasMedia,
  hasSyncedLyric,
  hasActiveDownload,
  isTimerRunning,
  showMicMutedDot,
  hasIdleWeather,
  shelfCount,
  settings,
  expandedVolumeBadge,
  onPointerEnter,
  onPointerLeave,
  onCollapsedClick,
  onCollapsedDoubleClick,
  onCollapsedMouseDown,
  onCollapsedPointerDown,
  onExpandedHeaderPointerDown,
  onCollapsedContextMenu,
  onHeaderWheel,
  onSelectTab,
  onOpenCommandBar,
  onOpenGuide,
  onCycleThemeMode,
  onTogglePin,
  onCollapse,
  onHideTemporarily,
  onQuitApp,
  collapsedContent,
  commandBarContent,
  expandedContent,
  expandedFooter
}) => {
  const [headerEl, setHeaderEl] = useState<HTMLElement | null>(null)
  const powerMenuRef = useRef<HTMLDivElement | null>(null)
  const [powerMenuOpen, setPowerMenuOpen] = useState(false)

  // 切換模式時自動關閉右上角電源選單
  useEffect(() => {
    if (mode !== 'expanded') {
      setPowerMenuOpen(false)
    }
  }, [mode])

  // 點擊選單外部時自動收起電源彈層
  useEffect(() => {
    if (!powerMenuOpen) return
    const handleOutside = (event: MouseEvent): void => {
      if (powerMenuRef.current && !powerMenuRef.current.contains(event.target as Node)) {
        setPowerMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', handleOutside)
    return () => window.removeEventListener('mousedown', handleOutside)
  }, [powerMenuOpen])

  // 展開態頂部標籤列空白處亦支援滑鼠滾輪微調系統音量（使用 callback ref 相容 AnimatePresence mode="wait"）
  useEffect(() => {
    if (!headerEl || mode !== 'expanded' || !onHeaderWheel) return
    headerEl.addEventListener('wheel', onHeaderWheel, { passive: false })
    return () => {
      headerEl.removeEventListener('wheel', onHeaderWheel)
    }
  }, [headerEl, mode, onHeaderWheel])

  const micWidthBonus = showMicMutedDot ? 22 : 0
  const idleClockWidth = (() => {
    if (settings.idleDisplayMode === 'minimal') {
      return shelfCount > 0 ? 194 : 180
    }
    const hour12Bonus = settings.idleClock24Hour ? 0 : 28
    const shelfDotBonus = shelfCount > 0 ? 14 : 0
    if (settings.idleDisplayMode === 'clock-weather' && hasIdleWeather) {
      return (settings.idleClockShowDate ? 236 : 176) + hour12Bonus + shelfDotBonus
    }
    return (settings.idleClockShowDate ? 176 : 122) + hour12Bonus + shelfDotBonus
  })()

  const defaultCollapsedWidth =
    (hasActiveDownload && hasMedia
      ? 294
      : hasActiveDownload
        ? 258
        : hasMedia && isTimerRunning
          ? hasSyncedLyric
            ? 284
            : 268
          : hasMedia
            ? hasSyncedLyric
              ? 268
              : 236
            : isTimerRunning
              ? 206
              : idleClockWidth) + micWidthBonus

  const collapsedDimensions =
    collapsedVariant === 'download-complete-hud'
      ? { width: 404, height: 44, borderRadius: 22 }
      : collapsedVariant === 'clipboard-toast'
        ? { width: 326, height: 42, borderRadius: 21 }
        : collapsedVariant === 'bluetooth-hud'
          ? { width: 292, height: 42, borderRadius: 21 }
          : collapsedVariant === 'power-hud'
            ? { width: 292, height: 40, borderRadius: 20 }
            : collapsedVariant === 'volume-hud'
              ? { width: 236, height: 36, borderRadius: 18 }
              : collapsedVariant === 'mic-hud'
                ? { width: 214, height: 36, borderRadius: 18 }
                : {
                    width: defaultCollapsedWidth,
                    height: hasMedia || isTimerRunning || hasActiveDownload ? 36 : 34,
                    borderRadius: hasMedia || isTimerRunning || hasActiveDownload ? 18 : 17
                  }

  const expandedHeight = guideOpen
    ? 426
    : activeTab === 'media' && mediaFullLyricsOpen
      ? 420
      : activeTab === 'media' && mediaMixerOpen
        ? 418
        : activeTab === 'timer' && timerAmbientOpen
          ? 426
          : EXPANDED_HEIGHT_BY_TAB[activeTab]

  const commandBarHeight = Math.min(372, 92 + Math.min(commandResultCount, 5) * 52)

  const targetDimensions =
    mode === 'collapsed'
      ? collapsedDimensions
      : mode === 'drag-target'
        ? { width: 300, height: 68, borderRadius: 22 }
        : mode === 'command-bar'
          ? { width: 472, height: commandBarHeight, borderRadius: 24 }
          : {
              width: 492,
              height: expandedHeight,
              borderRadius: 26
            }

  const isDark = resolvedTheme === 'dark'
  const lightTopAlpha = Math.min(0.98, settings.glassOpacity + 0.05)
  const darkBaseAlpha = Math.max(0.62, Math.min(0.96, settings.glassOpacity - 0.04))
  const darkTopAlpha = Math.min(0.98, darkBaseAlpha + 0.05)

  const isSnapGlow = isDraggingWindow && isDragSnapPreview
  const glassStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: `rgba(18, 22, 30, ${darkBaseAlpha})`,
        backgroundImage: `linear-gradient(180deg, rgba(26, 32, 44, ${darkTopAlpha}) 0%, rgba(18, 22, 30, ${darkBaseAlpha}) 100%)`,
        backdropFilter: `blur(${settings.glassBlurPx}px) saturate(185%)`,
        WebkitBackdropFilter: `blur(${settings.glassBlurPx}px) saturate(185%)`,
        border: isSnapGlow
          ? '1px solid rgba(56, 189, 248, 0.72)'
          : '1px solid rgba(255, 255, 255, 0.14)',
        boxShadow: isSnapGlow
          ? '0 0 0 3px rgba(56, 189, 248, 0.34), 0 22px 48px -10px rgba(14, 165, 233, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
          : pulsing
            ? '0 0 0 3px rgba(56, 189, 248, 0.36), 0 22px 48px -10px rgba(14, 165, 233, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
            : '0 22px 48px -12px rgba(0, 0, 0, 0.54), 0 8px 20px -6px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.15)'
      }
    : {
        backgroundColor: `rgba(255, 255, 255, ${settings.glassOpacity})`,
        backgroundImage: `linear-gradient(180deg, rgba(255, 255, 255, ${lightTopAlpha}) 0%, rgba(248, 250, 252, ${settings.glassOpacity}) 100%)`,
        backdropFilter: `blur(${settings.glassBlurPx}px) saturate(185%)`,
        WebkitBackdropFilter: `blur(${settings.glassBlurPx}px) saturate(185%)`,
        border: isSnapGlow
          ? '1px solid rgba(14, 165, 233, 0.65)'
          : '1px solid rgba(15, 23, 42, 0.085)',
        boxShadow: isSnapGlow
          ? '0 0 0 3px rgba(14, 165, 233, 0.28), 0 20px 44px -10px rgba(14, 165, 233, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.98)'
          : pulsing
            ? '0 0 0 3px rgba(14, 165, 233, 0.28), 0 20px 44px -10px rgba(14, 165, 233, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.98)'
            : '0 20px 44px -12px rgba(15, 23, 42, 0.14), 0 6px 16px -4px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.96)'
      }

  const ThemeIcon =
    themeMode === 'auto'
      ? Sparkles
      : themeMode === 'light'
        ? Sun
        : themeMode === 'dark'
          ? Moon
          : Monitor

  return (
    <motion.div
      ref={shellRef}
      data-testid="island-shell"
      data-mode={mode}
      data-tab={activeTab}
      data-theme={resolvedTheme}
      data-theme-mode={themeMode}
      data-collapsed-variant={collapsedVariant}
      data-visual-stage={visualStage.stage}
      data-dragging-window={String(isDraggingWindow)}
      data-drag-snap-preview={String(isSnapGlow)}
      data-pinned={String(pinned)}
      data-pulsing={String(pulsing)}
      initial={false}
      animate={{
        width: targetDimensions.width,
        height: targetDimensions.height,
        borderRadius: targetDimensions.borderRadius,
        opacity: visualStage.opacity,
        scale: isDraggingWindow ? 1 : pulsing ? [1, 1.016, 1] : visualStage.scale
      }}
      transition={{
        width: isDraggingWindow ? { duration: 0 } : ISLAND_SPRING,
        height: isDraggingWindow ? { duration: 0 } : ISLAND_SPRING,
        borderRadius: isDraggingWindow ? { duration: 0 } : ISLAND_SPRING,
        opacity: { duration: HOVER_SOLID_TRANSITION_MS / 1000, ease: 'easeOut' },
        scale: isDraggingWindow
          ? { duration: 0 }
          : pulsing
            ? { repeat: Infinity, duration: 1.15, ease: 'easeInOut' }
            : { duration: HOVER_SOLID_TRANSITION_MS / 1000, ease: 'easeOut' }
      }}
      style={glassStyle}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerDown={mode === 'collapsed' ? onCollapsedPointerDown : undefined}
      onMouseDown={mode === 'collapsed' ? onCollapsedMouseDown : undefined}
      onContextMenu={
        mode === 'collapsed' && onCollapsedContextMenu
          ? (event) => {
              event.preventDefault()
              event.stopPropagation()
              onCollapsedContextMenu()
            }
          : undefined
      }
      onDoubleClick={
        mode === 'collapsed' && collapsedVariant === 'default' ? onCollapsedDoubleClick : undefined
      }
      onClick={
        mode === 'collapsed' && collapsedVariant === 'default' ? onCollapsedClick : undefined
      }
      className={`pi-theme-transition relative overflow-hidden text-[var(--pi-text-primary)] ${
        mode === 'collapsed'
          ? isDraggingWindow
            ? 'cursor-grabbing'
            : 'cursor-pointer'
          : 'cursor-default'
      }`}
    >
      <AnimatePresence mode="wait" initial={false}>
        {mode === 'collapsed' && (
          <motion.div
            key={`collapsed-${collapsedVariant}`}
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.14 }}
            className="flex h-full w-full items-center justify-between px-3"
          >
            {collapsedContent}
          </motion.div>
        )}

        {mode === 'drag-target' && (
          <motion.div
            key="drag-target"
            data-testid="drag-target-overlay"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.14 }}
            className="flex h-full w-full items-center justify-center p-2"
          >
            <div className="flex h-full w-full items-center justify-center gap-2.5 rounded-[14px] border border-dashed border-[var(--pi-border-strong)] bg-[var(--pi-card-bg)] px-4">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[var(--pi-border)] bg-[var(--pi-card-bg-strong)] text-[var(--pi-text-primary)] shadow-sm">
                <FolderDown className="h-4 w-4" />
              </div>
              <div className="min-w-0 text-left">
                <p className="text-[13px] font-semibold leading-tight text-[var(--pi-text-strong)]">
                  放開即可收進暫存架
                </p>
                <p className="mt-0.5 text-[11px] leading-tight text-[var(--pi-text-muted)]">
                  支援檔案、圖片、資料夾與純文字
                </p>
              </div>
            </div>
          </motion.div>
        )}

        {mode === 'command-bar' && (
          <motion.div
            key="command-bar"
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.14 }}
            className="h-full w-full"
          >
            {commandBarContent}
          </motion.div>
        )}

        {mode === 'expanded' && (
          <motion.div
            key="expanded"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="flex h-full w-full flex-col p-3"
          >
            {/* 頂部分段膠囊導覽列（空白處支援左鍵拖動靈動島與滾輪調音量）與右側快速操作區 */}
            <header
              ref={setHeaderEl}
              data-testid="expanded-header"
              onPointerDown={onExpandedHeaderPointerDown}
              className="relative mb-2 flex shrink-0 items-center justify-between gap-2 select-none"
            >
              <nav
                aria-label="靈動島功能分頁"
                className="flex items-center gap-0.5 rounded-full border border-[var(--pi-border)] bg-[var(--pi-subtle-bg)] p-0.5"
              >
                {TAB_ORDER.map((tab) => {
                  const isActive = activeTab === tab
                  return (
                    <button
                      key={tab}
                      type="button"
                      data-testid={`tab-${tab}`}
                      aria-selected={isActive}
                      onClick={() => onSelectTab(tab)}
                      className={`relative flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] tracking-tight transition-colors duration-150 ${
                        isActive
                          ? 'font-semibold text-[var(--pi-pill-active-text)]'
                          : 'font-medium text-[var(--pi-text-muted)] hover:text-[var(--pi-text-primary)]'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="island-tab-indicator"
                          transition={ISLAND_SPRING}
                          className="absolute inset-0 rounded-full border border-[var(--pi-border)] bg-[var(--pi-pill-active-bg)] shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                        />
                      )}
                      <span className="relative z-10">{TAB_LABELS[tab]}</span>
                      {tab === 'shelf' && shelfCount > 0 && (
                        <span
                          className={`relative z-10 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-1 text-[9.5px] font-semibold leading-none tabular-nums ${
                            isActive
                              ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)]'
                              : 'bg-[var(--pi-subtle-bg-hover)] text-[var(--pi-text-secondary)]'
                          }`}
                        >
                          {shelfCount > 99 ? '99+' : shelfCount}
                        </span>
                      )}
                      {tab === 'timer' && isTimerRunning && (
                        <span className="relative z-10 h-1.5 w-1.5 rounded-full bg-sky-500" />
                      )}
                    </button>
                  )
                })}
              </nav>

              {/* 頂部空白列拖動把手（按住左鍵位移超過 6px 即可自由拖動靈動島） */}
              <div
                data-testid="expanded-drag-handle"
                title="按住左鍵拖動靈動島位置"
                className={`flex h-7 min-w-[20px] flex-1 items-center justify-center rounded-full ${
                  isDraggingWindow ? 'cursor-grabbing' : 'cursor-grab'
                }`}
              >
                <span className="h-1 w-6 rounded-full bg-[var(--pi-divider)] transition-colors hover:bg-[var(--pi-border-strong)]" />
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {expandedVolumeBadge && (
                  <span
                    data-testid="expanded-volume-badge"
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--pi-border)] bg-[var(--pi-card-bg-strong)] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[var(--pi-text-primary)] shadow-sm"
                  >
                    {expandedVolumeBadge.muted ? (
                      <VolumeX className="h-3 w-3 text-rose-500" />
                    ) : (
                      <Volume2 className="h-3 w-3 text-sky-500" />
                    )}
                    {expandedVolumeBadge.muted ? '靜音' : `${expandedVolumeBadge.level}%`}
                  </span>
                )}

                <button
                  type="button"
                  data-testid="open-command-bar-btn"
                  onClick={onOpenCommandBar}
                  title="開啟神速指令與速算列"
                  aria-label="開啟神速指令列"
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--pi-subtle-bg)] text-[var(--pi-text-muted)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
                >
                  <Search className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  data-testid="theme-quick-toggle-btn"
                  onClick={onCycleThemeMode}
                  title={`外觀模式：${THEME_MODE_LABELS[themeMode]}（點擊切換）`}
                  aria-label={`切換外觀模式，目前為${THEME_MODE_LABELS[themeMode]}`}
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--pi-subtle-bg)] text-[var(--pi-text-muted)] transition hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]"
                >
                  <ThemeIcon className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  data-testid="pin-button"
                  onClick={onTogglePin}
                  title={pinned ? '取消釘選（滑鼠移開時自動收合）' : '釘選展開（滑鼠移開不自動收合）'}
                  aria-label={pinned ? '取消釘選' : '釘選展開'}
                  className={`flex h-7 w-7 items-center justify-center rounded-full transition-all duration-150 ${
                    pinned
                      ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)] shadow-sm'
                      : 'bg-[var(--pi-subtle-bg)] text-[var(--pi-text-muted)] hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]'
                  }`}
                >
                  {pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                </button>

                {/* 右上角隱藏／結束快速選單 */}
                <div ref={powerMenuRef} className="relative">
                  <button
                    type="button"
                    data-testid="island-power-menu-btn"
                    onClick={() => setPowerMenuOpen((prev) => !prev)}
                    title="隱藏或結束 PureIsland"
                    aria-label="隱藏或結束 PureIsland"
                    aria-expanded={powerMenuOpen}
                    className={`flex h-7 w-7 items-center justify-center rounded-full transition ${
                      powerMenuOpen
                        ? 'bg-[var(--pi-btn-primary-bg)] text-[var(--pi-btn-primary-text)]'
                        : 'bg-[var(--pi-subtle-bg)] text-[var(--pi-text-muted)] hover:bg-[var(--pi-subtle-bg-hover)] hover:text-[var(--pi-text-strong)]'
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" />
                  </button>

                  {powerMenuOpen && (
                    <div
                      data-testid="header-power-popover"
                      style={{ backgroundColor: 'var(--pi-popover-bg)' }}
                      className="absolute right-0 top-8 z-30 w-44 rounded-[14px] border border-[var(--pi-border-strong)] p-1 shadow-xl backdrop-blur-xl"
                    >
                      <button
                        type="button"
                        data-testid="header-guide-btn"
                        onClick={() => {
                          setPowerMenuOpen(false)
                          onOpenGuide()
                        }}
                        className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[11.5px] font-medium text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)]"
                      >
                        <BookOpen className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                        使用說明與速查
                      </button>
                      <button
                        type="button"
                        data-testid="header-collapse-btn"
                        onClick={() => {
                          setPowerMenuOpen(false)
                          onCollapse()
                        }}
                        className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[11.5px] font-medium text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)]"
                      >
                        <ChevronUp className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                        收合靈動島
                      </button>
                      <button
                        type="button"
                        data-testid="header-hide-btn"
                        onClick={() => {
                          setPowerMenuOpen(false)
                          onHideTemporarily()
                        }}
                        className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[11.5px] font-medium text-[var(--pi-text-primary)] transition hover:bg-[var(--pi-subtle-bg-hover)]"
                      >
                        <EyeOff className="h-3.5 w-3.5 text-[var(--pi-text-muted)]" />
                        暫時隱藏靈動島
                      </button>
                      <div className="my-1 h-[1px] bg-[var(--pi-divider)]" />
                      <button
                        type="button"
                        data-testid="header-quit-btn"
                        onClick={() => {
                          setPowerMenuOpen(false)
                          onQuitApp()
                        }}
                        style={{ color: 'var(--pi-badge-err-text)' }}
                        className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[11.5px] font-semibold transition hover:bg-[var(--pi-badge-err-bg)]"
                      >
                        <Power className="h-3.5 w-3.5" />
                        結束 PureIsland
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </header>

            {/* 分頁主內容區 */}
            <div className="relative min-h-0 flex-1 overflow-hidden">{expandedContent}</div>

            {/* 底部極簡硬體／網速微資訊列（可於設定關閉） */}
            {expandedFooter && <div className="mt-1.5 shrink-0">{expandedFooter}</div>}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
