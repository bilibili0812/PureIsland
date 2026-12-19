import { describe, expect, it } from 'vitest'
import {
  detectHotkeyConflict,
  formatAcceleratorForUi,
  formatKeyEventToAccelerator,
  getDefaultGlobalHotkey,
  getDefaultLocalHotkey,
  matchesLocalHotkey,
  normalizeAccelerator
} from '@shared/hotkeys'
import { DEFAULT_GLOBAL_HOTKEYS, DEFAULT_LOCAL_HOTKEYS } from '@shared/types'

describe('全方位快捷鍵格式化、衝突偵測與預設還原（hotkeys）', () => {
  it('能正確將鍵盤組合事件格式化為標準 Electron Accelerator 與中文友善名稱', () => {
    expect(
      formatKeyEventToAccelerator(
        { key: ' ', code: 'Space', ctrlKey: false, altKey: true, shiftKey: true, metaKey: false },
        'global'
      )
    ).toEqual({ accelerator: 'Alt+Shift+Space' })

    expect(
      formatKeyEventToAccelerator(
        { key: 'm', code: 'KeyM', ctrlKey: false, altKey: false, shiftKey: true, metaKey: true },
        'global'
      )
    ).toEqual({ accelerator: 'Shift+Super+M' })

    expect(
      formatKeyEventToAccelerator(
        { key: 'F9', code: 'F9', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
        'global'
      )
    ).toEqual({ accelerator: 'F9' })

    // 全域快捷鍵不允許單獨按一般英文字母
    const invalidGlobal = formatKeyEventToAccelerator(
      { key: 'k', code: 'KeyK', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
      'global'
    )
    expect(invalidGlobal.accelerator).toBeNull()
    expect(invalidGlobal.error).toContain('修飾鍵')

    // 展開內部快捷鍵允許單按 Esc
    expect(
      formatKeyEventToAccelerator(
        {
          key: 'Escape',
          code: 'Escape',
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          metaKey: false
        },
        'local'
      )
    ).toEqual({ accelerator: 'Escape' })

    expect(formatAcceleratorForUi('Super+Shift+M')).toBe('Shift + Win + M')
    expect(formatAcceleratorForUi('Alt+Left')).toBe('Alt + ←')
    expect(formatAcceleratorForUi('')).toBe('未設定')
  })

  it('應跨全域與內部快捷鍵即時偵測重複衝突，並忽略自身項目', () => {
    // 嘗試把「開啟暫存架」改成與「呼出神速指令列」相同的 Alt+Space
    const conflictGlobal = detectHotkeyConflict(
      'alt + space',
      'global',
      'openShelf',
      DEFAULT_GLOBAL_HOTKEYS,
      DEFAULT_LOCAL_HOTKEYS
    )
    expect(conflictGlobal.hasConflict).toBe(true)
    expect(conflictGlobal.conflictLabel).toContain('呼出神速指令列')

    // 嘗試把「全域麥克風靜音」改成與展開內部「切換至媒體分頁」重複的 Ctrl+1
    const conflictCrossScope = detectHotkeyConflict(
      'Ctrl+1',
      'global',
      'toggleMicMute',
      DEFAULT_GLOBAL_HOTKEYS,
      DEFAULT_LOCAL_HOTKEYS
    )
    expect(conflictCrossScope.hasConflict).toBe(true)
    expect(conflictCrossScope.conflictLabel).toContain('媒體')

    // 自身維持原本快捷鍵不應誤判衝突
    const selfOk = detectHotkeyConflict(
      'Alt+Space',
      'global',
      'openCommandBar',
      DEFAULT_GLOBAL_HOTKEYS,
      DEFAULT_LOCAL_HOTKEYS
    )
    expect(selfOk.hasConflict).toBe(false)
  })

  it('正確匹配自訂內部快捷鍵並提供預設還原值', () => {
    expect(
      matchesLocalHotkey(
        { key: '3', code: 'Digit3', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false },
        'Ctrl+3'
      )
    ).toBe(true)

    expect(
      matchesLocalHotkey(
        {
          key: 'ArrowRight',
          code: 'ArrowRight',
          ctrlKey: false,
          altKey: true,
          shiftKey: false,
          metaKey: false
        },
        'Alt+Right'
      )
    ).toBe(true)

    expect(normalizeAccelerator('shift + ctrl + alt + s')).toBe('Ctrl+Alt+Shift+S')
    expect(getDefaultGlobalHotkey('openCommandBar')).toBe('Alt+Space')
    expect(getDefaultLocalHotkey('collapseIsland')).toBe('Escape')
  })
})
