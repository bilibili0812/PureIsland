import {
  DEFAULT_GLOBAL_HOTKEYS,
  DEFAULT_LOCAL_HOTKEYS,
  GLOBAL_HOTKEY_LABELS,
  GLOBAL_HOTKEY_ORDER,
  LOCAL_HOTKEY_LABELS,
  LOCAL_HOTKEY_ORDER,
  type GlobalHotkeyAction,
  type GlobalHotkeyBindings,
  type LocalHotkeyAction,
  type LocalHotkeyBindings
} from './types'

export type HotkeyScope = 'global' | 'local'

export interface HotkeyConflictResult {
  hasConflict: boolean
  conflictScope?: HotkeyScope
  conflictAction?: GlobalHotkeyAction | LocalHotkeyAction
  conflictLabel?: string
}

export interface KeyEventLike {
  key: string
  code?: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}

const MODIFIER_ONLY_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'OS'])

const SPECIAL_KEY_MAP: Record<string, string> = {
  ' ': 'Space',
  Spacebar: 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Escape: 'Escape',
  Esc: 'Escape',
  Enter: 'Return',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Tab: 'Tab',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert'
}

function normalizeMainKey(key: string, code?: string): string | null {
  if (!key || MODIFIER_ONLY_KEYS.has(key)) {
    return null
  }
  if (SPECIAL_KEY_MAP[key]) {
    return SPECIAL_KEY_MAP[key]
  }
  if (/^F([1-9]|1[0-2])$/i.test(key)) {
    return key.toUpperCase()
  }
  if (code && /^Key([A-Z])$/.test(code)) {
    return code.slice(3)
  }
  if (code && /^Digit([0-9])$/.test(code)) {
    return code.slice(5)
  }
  if (key.length === 1) {
    const upper = key.toUpperCase()
    if (/^[A-Z0-9\-=[\];',./`\\]$/.test(upper)) {
      return upper
    }
  }
  return null
}

/**
 * 將按鍵事件格式化為標準 Electron Accelerator 字串（例如 Alt+Shift+Space、Ctrl+1、Escape）。
 * 全域快捷鍵強制要求至少一個修飾鍵（或 F1–F12）；展開內部快捷鍵允許單鍵 Escape 或 F1–F12。
 */
export function formatKeyEventToAccelerator(
  event: KeyEventLike,
  scope: HotkeyScope
): { accelerator: string | null; error?: string } {
  if (MODIFIER_ONLY_KEYS.has(event.key)) {
    return { accelerator: null }
  }

  const mainKey = normalizeMainKey(event.key, event.code)
  if (!mainKey) {
    return { accelerator: null, error: '不支援此按鍵，請改按英數字、功能鍵或方向鍵' }
  }

  const modifiers: string[] = []
  if (event.ctrlKey) modifiers.push('Ctrl')
  if (event.altKey) modifiers.push('Alt')
  if (event.shiftKey) modifiers.push('Shift')
  if (event.metaKey) modifiers.push('Super')

  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(mainKey)
  const isSingleAllowedLocal = scope === 'local' && (mainKey === 'Escape' || isFunctionKey)

  if (modifiers.length === 0) {
    if (scope === 'global' && !isFunctionKey) {
      return {
        accelerator: null,
        error: '全域快捷鍵需搭配 Ctrl、Alt、Shift 或 Win 修飾鍵（或使用 F1–F12）'
      }
    }
    if (scope === 'local' && !isSingleAllowedLocal) {
      return {
        accelerator: null,
        error: '請搭配 Ctrl、Alt、Shift 等修飾鍵（或使用 Esc / F1–F12）'
      }
    }
  }

  return {
    accelerator: [...modifiers, mainKey].join('+')
  }
}

/**
 * 標準化快捷鍵字串以便可靠比對衝突（大小寫與修飾鍵順序一致化）
 */
export function normalizeAccelerator(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''

  const parts = trimmed
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean)

  const mods = new Set<string>()
  let mainKey = ''

  for (const part of parts) {
    const lower = part.toLowerCase()
    if (lower === 'ctrl' || lower === 'control' || lower === 'commandorcontrol') {
      mods.add('Ctrl')
    } else if (lower === 'alt' || lower === 'option') {
      mods.add('Alt')
    } else if (lower === 'shift') {
      mods.add('Shift')
    } else if (lower === 'super' || lower === 'win' || lower === 'meta' || lower === 'cmd') {
      mods.add('Super')
    } else if (lower === 'esc' || lower === 'escape') {
      mainKey = 'Escape'
    } else if (lower === 'space' || lower === 'spacebar') {
      mainKey = 'Space'
    } else if (/^f([1-9]|1[0-2])$/.test(lower)) {
      mainKey = lower.toUpperCase()
    } else if (part.length === 1) {
      mainKey = part.toUpperCase()
    } else {
      mainKey = part.charAt(0).toUpperCase() + part.slice(1)
    }
  }

  if (!mainKey) return ''
  const orderedMods = ['Ctrl', 'Alt', 'Shift', 'Super'].filter((m) => mods.has(m))
  return [...orderedMods, mainKey].join('+')
}

/**
 * 介面友善顯示名稱（將 Super 顯示為 Windows 使用者熟悉的 Win，Escape 顯示為 Esc）
 */
export function formatAcceleratorForUi(accelerator: string): string {
  const normalized = normalizeAccelerator(accelerator)
  if (!normalized) return '未設定'
  return normalized
    .split('+')
    .map((part) => {
      if (part === 'Super') return 'Win'
      if (part === 'Escape') return 'Esc'
      if (part === 'Left') return '←'
      if (part === 'Right') return '→'
      if (part === 'Up') return '↑'
      if (part === 'Down') return '↓'
      return part
    })
    .join(' + ')
}

/**
 * 內部快捷鍵衝突檢查：同時檢查全部全域快捷鍵與全部展開內部快捷鍵
 */
export function detectHotkeyConflict(
  candidateAccelerator: string,
  targetScope: HotkeyScope,
  targetAction: GlobalHotkeyAction | LocalHotkeyAction,
  globalHotkeys: GlobalHotkeyBindings,
  localHotkeys: LocalHotkeyBindings
): HotkeyConflictResult {
  const normalized = normalizeAccelerator(candidateAccelerator)
  if (!normalized) {
    return { hasConflict: false }
  }

  for (const action of GLOBAL_HOTKEY_ORDER) {
    if (targetScope === 'global' && targetAction === action) continue
    if (normalizeAccelerator(globalHotkeys[action]) === normalized) {
      return {
        hasConflict: true,
        conflictScope: 'global',
        conflictAction: action,
        conflictLabel: `全域「${GLOBAL_HOTKEY_LABELS[action]}」`
      }
    }
  }

  for (const action of LOCAL_HOTKEY_ORDER) {
    if (targetScope === 'local' && targetAction === action) continue
    if (normalizeAccelerator(localHotkeys[action]) === normalized) {
      return {
        hasConflict: true,
        conflictScope: 'local',
        conflictAction: action,
        conflictLabel: `內部「${LOCAL_HOTKEY_LABELS[action]}」`
      }
    }
  }

  return { hasConflict: false }
}

/**
 * 檢查鍵盤事件是否符合指定的自訂展開內部快捷鍵
 */
export function matchesLocalHotkey(event: KeyEventLike, accelerator: string): boolean {
  const target = normalizeAccelerator(accelerator)
  if (!target) return false
  const formatted = formatKeyEventToAccelerator(event, 'local')
  if (!formatted.accelerator) return false
  return normalizeAccelerator(formatted.accelerator) === target
}

export function getDefaultGlobalHotkey(action: GlobalHotkeyAction): string {
  return DEFAULT_GLOBAL_HOTKEYS[action]
}

export function getDefaultLocalHotkey(action: LocalHotkeyAction): string {
  return DEFAULT_LOCAL_HOTKEYS[action]
}
