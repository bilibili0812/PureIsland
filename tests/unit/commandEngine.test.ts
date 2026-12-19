import { describe, expect, it } from 'vitest'
import {
  evaluateColorConversion,
  evaluateSafeMath,
  evaluateUnitConversion,
  parseCommandBarQuery
} from '@shared/commandEngine'

describe('神速指令列：零 eval 安全數學解析器（evaluateSafeMath）', () => {
  it('能精準計算四則運算、括號、次方、百分比與安全函式', () => {
    expect(evaluateSafeMath('(420 + 415) / 2')).toMatchObject({ ok: true, value: 417.5 })
    expect(evaluateSafeMath('2^10')).toMatchObject({ ok: true, value: 1024 })
    expect(evaluateSafeMath('sqrt(144) + 50% * 20')).toMatchObject({ ok: true, value: 22 })
    expect(evaluateSafeMath('max(10, 25, 18) - min(3, 9)')).toMatchObject({ ok: true, value: 22 })
    expect(evaluateSafeMath('-5 + 3 * (2 + 4)')).toMatchObject({ ok: true, value: 13 })
  })

  it('遇除以零、負數開根號或超長／惡意輸入必須安全防禦且不拋出未捕獲例外', () => {
    const divZero = evaluateSafeMath('10 / (5 - 5)')
    expect(divZero.ok).toBe(false)
    expect(divZero.error).toContain('除以零')

    const negSqrt = evaluateSafeMath('sqrt(-9)')
    expect(negSqrt.ok).toBe(false)
    expect(negSqrt.error).toContain('負數')

    // 嚴格防禦程式碼注入字元
    expect(evaluateSafeMath('process.exit(1)').ok).toBe(false)
    expect(evaluateSafeMath('eval("1+1")').ok).toBe(false)
    expect(evaluateSafeMath('constructor.constructor("return 1")()').ok).toBe(false)
    expect(evaluateSafeMath('1+'.repeat(150)).ok).toBe(false)
  })
})

describe('神速指令列：單位換算、色碼互轉與自然指令語法', () => {
  it('正確進行長度、重量、溫度與資料容量換算（支援英文 to 與中文 轉）', () => {
    const height = evaluateUnitConversion('176 cm to ft')
    expect(height?.kind).toBe('unit')
    expect(height?.title).toContain('5.7743 ft')
    expect(height?.title).toContain('呎')

    const weight = evaluateUnitConversion('70 kg to lb')
    expect(weight).toMatchObject({ kind: 'unit', copyValue: '154.3236 lb' })

    const temp = evaluateUnitConversion('32 c 轉 f')
    expect(temp).toMatchObject({ kind: 'unit', copyValue: '89.6 °F' })

    const data = evaluateUnitConversion('1.5 gb to mb')
    expect(data).toMatchObject({ kind: 'unit', copyValue: '1,536 MB' })
  })

  it('正確進行 HEX 與 RGB 色碼互轉並附帶色塊 HEX', () => {
    const fromHex = evaluateColorConversion('#0F172A')
    expect(fromHex).toMatchObject({
      kind: 'color',
      title: 'rgb(15, 23, 42)',
      swatchHex: '#0F172A'
    })

    const fromRgb = evaluateColorConversion('rgb(15, 23, 42)')
    expect(fromRgb).toMatchObject({
      kind: 'color',
      title: '#0F172A',
      swatchHex: '#0F172A'
    })

    // 非法 RGB 超出 255 應安全拒絕
    expect(evaluateColorConversion('rgb(300, 0, 0)')).toBeNull()
  })

  it('正確解析自然指令 t（計時）、n（便利貼）、媒體控制與模糊功能搜尋', () => {
    const timerRes = parseCommandBarQuery('t 25 專注衝刺')
    expect(timerRes[0]).toMatchObject({
      kind: 'timer',
      durationMs: 25 * 60 * 1000,
      label: '專注衝刺'
    })

    const noteRes = parseCommandBarQuery('n 記得寄信給設計師')
    expect(noteRes[0]).toMatchObject({
      kind: 'note',
      content: '記得寄信給設計師'
    })

    const mediaRes = parseCommandBarQuery('next')
    expect(mediaRes[0]).toMatchObject({
      kind: 'media',
      mediaAction: 'next'
    })

    const fuzzyDiag = parseCommandBarQuery('診斷')
    expect(fuzzyDiag.some((r) => r.kind === 'action' && r.actionId === 'open-diagnostics')).toBe(
      true
    )
  })
})
