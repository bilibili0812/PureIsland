import type { IslandTab } from './types'

/**
 * PureIsland 神速指令＆即時速算引擎（純 TypeScript 實作，嚴禁使用 eval / Function）：
 * 1. 安全遞迴下降數學運算器（四則、括號、次方、百分比與常用函式）
 * 2. 長度／重量／溫度／資料容量即時單位換算
 * 3. HEX <-> RGB / HSL 色碼即時互轉與色塊預覽
 * 4. 自然指令秒執行（t 倒數計時、n 快速便利貼、媒體控制與模糊功能搜尋）
 */

export type CommandResultItem =
  | {
      id: string
      kind: 'calc'
      title: string
      subtitle: string
      copyValue: string
      badge: string
    }
  | {
      id: string
      kind: 'unit'
      title: string
      subtitle: string
      copyValue: string
      badge: string
    }
  | {
      id: string
      kind: 'color'
      title: string
      subtitle: string
      copyValue: string
      swatchHex: string
      badge: string
    }
  | {
      id: string
      kind: 'timer'
      title: string
      subtitle: string
      durationMs: number
      label: string
      badge: string
    }
  | {
      id: string
      kind: 'note'
      title: string
      subtitle: string
      content: string
      badge: string
    }
  | {
      id: string
      kind: 'media'
      title: string
      subtitle: string
      mediaAction: 'play' | 'pause' | 'toggle' | 'next' | 'previous'
      badge: string
    }
  | {
      id: string
      kind: 'action'
      title: string
      subtitle: string
      actionId:
        | 'open-tab'
        | 'toggle-ambient-rain'
        | 'mute-ambient'
        | 'toggle-mic'
        | 'reconnect-media'
        | 'open-diagnostics'
      tab?: IslandTab
      badge: string
    }

// ========================
// 1. 安全遞迴下降數學運算器（零 eval）
// ========================

type Token =
  | { type: 'num'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '^' | '%' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' }

const MAX_EXPR_LENGTH = 200

const MATH_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E
}

const MATH_FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sqrt: (x) => {
    if (x < 0) throw new Error('負數無法開平方根')
    return Math.sqrt(x)
  },
  abs: (x) => Math.abs(x),
  round: (x) => Math.round(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  ln: (x) => {
    if (x <= 0) throw new Error('對數輸入必須大於零')
    return Math.log(x)
  },
  log: (x) => {
    if (x <= 0) throw new Error('對數輸入必須大於零')
    return Math.log10(x)
  },
  min: (...args) => {
    if (args.length === 0) throw new Error('min 至少需要一個參數')
    return Math.min(...args)
  },
  max: (...args) => {
    if (args.length === 0) throw new Error('max 至少需要一個參數')
    return Math.max(...args)
  },
  pow: (a, b) => Math.pow(a, b)
}

function tokenizeMath(input: string): Token[] | null {
  if (input.length === 0 || input.length > MAX_EXPR_LENGTH) return null
  const tokens: Token[] = []
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (ch === '(' || ch === '（') {
      tokens.push({ type: 'lparen' })
      i += 1
      continue
    }
    if (ch === ')' || ch === '）') {
      tokens.push({ type: 'rparen' })
      i += 1
      continue
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' })
      i += 1
      continue
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^' || ch === '%') {
      tokens.push({ type: 'op', value: ch })
      i += 1
      continue
    }
    if (ch === '×') {
      tokens.push({ type: 'op', value: '*' })
      i += 1
      continue
    }
    if (ch === '÷') {
      tokens.push({ type: 'op', value: '/' })
      i += 1
      continue
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = ''
      let dots = 0
      while (i < input.length && /[0-9._]/.test(input[i])) {
        if (input[i] === '.') dots += 1
        if (input[i] !== '_') numStr += input[i]
        i += 1
      }
      if (dots > 1 || numStr === '.' || numStr === '') return null
      const parsed = Number(numStr)
      if (!Number.isFinite(parsed)) return null
      tokens.push({ type: 'num', value: parsed })
      continue
    }
    if (/[a-zA-Z]/.test(ch)) {
      let ident = ''
      while (i < input.length && /[a-zA-Z0-9]/.test(input[i])) {
        ident += input[i].toLowerCase()
        i += 1
      }
      tokens.push({ type: 'ident', value: ident })
      continue
    }
    return null
  }
  return tokens
}

export interface MathEvaluationResult {
  ok: boolean
  value?: number
  formatted?: string
  error?: string
}

export function evaluateSafeMath(rawInput: string): MathEvaluationResult {
  const trimmed = rawInput.trim()
  if (!trimmed) return { ok: false }

  const tokens = tokenizeMath(trimmed)
  if (!tokens || tokens.length === 0) {
    return { ok: false }
  }

  // 純單一數字或未知單字不當作數學算式（必須含運算子、括號、百分比或函式）
  const hasMathStructure = tokens.some(
    (t) =>
      t.type === 'op' ||
      t.type === 'lparen' ||
      (t.type === 'ident' && (t.value in MATH_FUNCTIONS || t.value in MATH_CONSTANTS))
  )
  if (!hasMathStructure) {
    return { ok: false }
  }

  let pos = 0
  const peek = (): Token | undefined => tokens[pos]
  const consume = (): Token => tokens[pos++]

  function parseExpression(): number {
    let left = parseTerm()
    while (true) {
      const next = peek()
      if (next?.type === 'op' && (next.value === '+' || next.value === '-')) {
        consume()
        const right = parseTerm()
        left = next.value === '+' ? left + right : left - right
      } else {
        break
      }
    }
    return left
  }

  function parseTerm(): number {
    let left = parsePower()
    while (true) {
      const next = peek()
      if (next?.type === 'op' && (next.value === '*' || next.value === '/')) {
        consume()
        const right = parsePower()
        if (next.value === '/') {
          if (Math.abs(right) < 1e-15) {
            throw new Error('算式不可除以零')
          }
          left = left / right
        } else {
          left = left * right
        }
      } else {
        break
      }
    }
    return left
  }

  function parsePower(): number {
    const base = parseUnary()
    const next = peek()
    if (next?.type === 'op' && next.value === '^') {
      consume()
      const exponent = parsePower()
      if (Math.abs(exponent) > 1000) {
        throw new Error('次方數值過大')
      }
      return Math.pow(base, exponent)
    }
    return base
  }

  function parseUnary(): number {
    const next = peek()
    if (next?.type === 'op' && (next.value === '+' || next.value === '-')) {
      consume()
      const val = parseUnary()
      return next.value === '-' ? -val : val
    }
    return parsePostfix()
  }

  function parsePostfix(): number {
    let val = parsePrimary()
    while (true) {
      const next = peek()
      if (next?.type === 'op' && next.value === '%') {
        consume()
        val = val / 100
      } else {
        break
      }
    }
    return val
  }

  function parsePrimary(): number {
    const tok = peek()
    if (!tok) {
      throw new Error('算式不完整')
    }

    if (tok.type === 'num') {
      consume()
      return tok.value
    }

    if (tok.type === 'ident') {
      consume()
      if (tok.value in MATH_CONSTANTS) {
        return MATH_CONSTANTS[tok.value]
      }
      const fn = MATH_FUNCTIONS[tok.value]
      if (!fn) {
        throw new Error(`不支援的函式：${tok.value}`)
      }
      if (peek()?.type !== 'lparen') {
        throw new Error(`函式 ${tok.value} 需加上括號參數`)
      }
      consume() // '('
      const args: number[] = []
      if (peek()?.type !== 'rparen') {
        args.push(parseExpression())
        while (peek()?.type === 'comma') {
          consume()
          args.push(parseExpression())
        }
      }
      if (peek()?.type !== 'rparen') {
        throw new Error('缺少右括號')
      }
      consume() // ')'
      return fn(...args)
    }

    if (tok.type === 'lparen') {
      consume()
      const val = parseExpression()
      if (peek()?.type !== 'rparen') {
        throw new Error('括號未成對閉合')
      }
      consume()
      return val
    }

    throw new Error('無效的算式語法')
  }

  try {
    const result = parseExpression()
    if (pos !== tokens.length) {
      return { ok: false }
    }
    if (!Number.isFinite(result)) {
      return { ok: false, error: '計算結果超出有效數值範圍' }
    }
    const cleaned = Math.abs(result) < 1e-12 ? 0 : Number(result.toPrecision(12))
    const formatted = Number.isInteger(cleaned)
      ? cleaned.toLocaleString('zh-TW')
      : cleaned.toLocaleString('zh-TW', { maximumFractionDigits: 6 })
    return {
      ok: true,
      value: cleaned,
      formatted
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '無效的數學算式'
    }
  }
}

// ========================
// 2. 常見單位換算（長度／重量／溫度／資料容量）
// ========================

interface UnitDef {
  category: 'length' | 'weight' | 'data'
  label: string
  toBase: number
}

const LINEAR_UNITS: Record<string, UnitDef> = {
  // 長度（基準：公尺 m）
  mm: { category: 'length', label: 'mm', toBase: 0.001 },
  cm: { category: 'length', label: 'cm', toBase: 0.01 },
  m: { category: 'length', label: 'm', toBase: 1 },
  km: { category: 'length', label: 'km', toBase: 1000 },
  in: { category: 'length', label: 'in', toBase: 0.0254 },
  inch: { category: 'length', label: 'in', toBase: 0.0254 },
  inches: { category: 'length', label: 'in', toBase: 0.0254 },
  ft: { category: 'length', label: 'ft', toBase: 0.3048 },
  feet: { category: 'length', label: 'ft', toBase: 0.3048 },
  yd: { category: 'length', label: 'yd', toBase: 0.9144 },
  mi: { category: 'length', label: 'mi', toBase: 1609.344 },

  // 重量（基準：公克 g）
  mg: { category: 'weight', label: 'mg', toBase: 0.001 },
  g: { category: 'weight', label: 'g', toBase: 1 },
  kg: { category: 'weight', label: 'kg', toBase: 1000 },
  t: { category: 'weight', label: 't', toBase: 1_000_000 },
  oz: { category: 'weight', label: 'oz', toBase: 28.349523125 },
  lb: { category: 'weight', label: 'lb', toBase: 453.59237 },
  lbs: { category: 'weight', label: 'lb', toBase: 453.59237 },

  // 資料容量（二進位 1024 基準：位元組 B）
  b: { category: 'data', label: 'B', toBase: 1 },
  kb: { category: 'data', label: 'KB', toBase: 1024 },
  mb: { category: 'data', label: 'MB', toBase: 1024 ** 2 },
  gb: { category: 'data', label: 'GB', toBase: 1024 ** 3 },
  tb: { category: 'data', label: 'TB', toBase: 1024 ** 4 }
}

const TEMP_ALIAS: Record<string, 'c' | 'f' | 'k'> = {
  c: 'c',
  '°c': 'c',
  celsius: 'c',
  f: 'f',
  '°f': 'f',
  fahrenheit: 'f',
  k: 'k',
  kelvin: 'k'
}

const TEMP_LABELS: Record<'c' | 'f' | 'k', string> = {
  c: '°C',
  f: '°F',
  k: 'K'
}

function formatNumberCompact(value: number): string {
  const safe = Math.abs(value) < 1e-10 ? 0 : Number(value.toFixed(4))
  return safe.toLocaleString('zh-TW', { maximumFractionDigits: 4 })
}

export function evaluateUnitConversion(rawInput: string): CommandResultItem | null {
  const match =
    /^\s*(-?\d+(?:\.\d+)?)\s*(°?[a-zA-Z]+)\s*(?:to|in|->|=>|轉)\s*(°?[a-zA-Z]+)\s*$/i.exec(
      rawInput
    )
  if (!match) return null

  const amount = Number(match[1])
  if (!Number.isFinite(amount)) return null

  const fromKey = match[2].toLowerCase()
  const toKey = match[3].toLowerCase()

  // 溫度換算
  const fromTemp = TEMP_ALIAS[fromKey]
  const toTemp = TEMP_ALIAS[toKey]
  if (fromTemp && toTemp) {
    let celsius = amount
    if (fromTemp === 'f') celsius = ((amount - 32) * 5) / 9
    else if (fromTemp === 'k') celsius = amount - 273.15

    let result = celsius
    if (toTemp === 'f') result = (celsius * 9) / 5 + 32
    else if (toTemp === 'k') result = celsius + 273.15

    const formatted = `${formatNumberCompact(result)} ${TEMP_LABELS[toTemp]}`
    return {
      id: 'unit-temp',
      kind: 'unit',
      title: formatted,
      subtitle: `${formatNumberCompact(amount)} ${TEMP_LABELS[fromTemp]} 換算結果 · 按 Enter 複製`,
      copyValue: formatted,
      badge: '溫度換算'
    }
  }

  // 線性單位換算（長度／重量／資料容量）
  const fromDef = LINEAR_UNITS[fromKey]
  const toDef = LINEAR_UNITS[toKey]
  if (!fromDef || !toDef || fromDef.category !== toDef.category) {
    return null
  }

  const converted = (amount * fromDef.toBase) / toDef.toBase
  const formattedVal = formatNumberCompact(converted)
  const mainText = `${formattedVal} ${toDef.label}`

  let extraHint = ''
  if (toDef.label === 'ft' && converted >= 0) {
    const wholeFeet = Math.floor(converted)
    const remainInches = (converted - wholeFeet) * 12
    extraHint = `（約 ${wholeFeet} 呎 ${remainInches.toFixed(1)} 吋）`
  }

  const badgeMap: Record<UnitDef['category'], string> = {
    length: '長度換算',
    weight: '重量換算',
    data: '容量換算'
  }

  return {
    id: 'unit-linear',
    kind: 'unit',
    title: `${mainText}${extraHint}`,
    subtitle: `${formatNumberCompact(amount)} ${fromDef.label} 換算結果 · 按 Enter 複製`,
    copyValue: mainText,
    badge: badgeMap[fromDef.category]
  }
}

// ========================
// 3. 色碼互轉（HEX <-> RGB / HSL）
// ========================

function rgbToHex(r: number, g: number, b: number): string {
  const hex = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase()
}

function rgbToHsl(r: number, g: number, b: number): string {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  let h = 0
  let s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
    else if (max === gn) h = (bn - rn) / d + 2
    else h = (rn - gn) / d + 4
    h /= 6
  }
  return `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`
}

export function evaluateColorConversion(rawInput: string): CommandResultItem | null {
  const trimmed = rawInput.trim()

  const hexMatch = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(trimmed)
  if (hexMatch) {
    let raw = hexMatch[1]
    if (raw.length === 3) {
      raw = raw
        .split('')
        .map((c) => c + c)
        .join('')
    }
    const r = Number.parseInt(raw.slice(0, 2), 16)
    const g = Number.parseInt(raw.slice(2, 4), 16)
    const b = Number.parseInt(raw.slice(4, 6), 16)
    const hex = `#${raw.toUpperCase()}`
    const rgbStr = `rgb(${r}, ${g}, ${b})`
    const hslStr = rgbToHsl(r, g, b)
    return {
      id: 'color-hex',
      kind: 'color',
      title: rgbStr,
      subtitle: `${hex} · ${hslStr} · 按 Enter 複製`,
      copyValue: rgbStr,
      swatchHex: hex,
      badge: '色碼轉換'
    }
  }

  const rgbMatch = /^rgb\s*\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(trimmed)
  if (rgbMatch) {
    const r = Number.parseInt(rgbMatch[1], 10)
    const g = Number.parseInt(rgbMatch[2], 10)
    const b = Number.parseInt(rgbMatch[3], 10)
    if (r > 255 || g > 255 || b > 255) return null
    const hex = rgbToHex(r, g, b)
    const hslStr = rgbToHsl(r, g, b)
    return {
      id: 'color-rgb',
      kind: 'color',
      title: hex,
      subtitle: `rgb(${r}, ${g}, ${b}) · ${hslStr} · 按 Enter 複製`,
      copyValue: hex,
      swatchHex: hex,
      badge: '色碼轉換'
    }
  }

  return null
}

// ========================
// 4. 自然指令解析與模糊功能搜尋
// ========================

interface QuickActionDef {
  id: string
  title: string
  subtitle: string
  keywords: string[]
  item: CommandResultItem
}

const BUILTIN_QUICK_ACTIONS: readonly QuickActionDef[] = [
  {
    id: 'go-media',
    title: '前往「媒體」控制器',
    subtitle: '檢視播放中媒體、微頻譜與應用程式混音',
    keywords: ['媒體', '音樂', '混音', '播放', 'media', 'spotify'],
    item: {
      id: 'go-media',
      kind: 'action',
      title: '前往「媒體」控制器',
      subtitle: '檢視播放中媒體、微頻譜與應用程式混音',
      actionId: 'open-tab',
      tab: 'media',
      badge: '跳轉分頁'
    }
  },
  {
    id: 'go-shelf',
    title: '前往「暫存架」中轉區',
    subtitle: '管理暫存檔案、圖片壓縮 WebP 與 QR 碼',
    keywords: ['暫存', '檔案', '拖放', 'qr', 'webp', 'shelf'],
    item: {
      id: 'go-shelf',
      kind: 'action',
      title: '前往「暫存架」中轉區',
      subtitle: '管理暫存檔案、圖片壓縮 WebP 與 QR 碼',
      actionId: 'open-tab',
      tab: 'shelf',
      badge: '跳轉分頁'
    }
  },
  {
    id: 'go-notes',
    title: '前往「便利貼」筆記區',
    subtitle: '快速記錄靈感與勾選待辦核取方塊',
    keywords: ['便利貼', '筆記', '待辦', '備忘', 'note'],
    item: {
      id: 'go-notes',
      kind: 'action',
      title: '前往「便利貼」筆記區',
      subtitle: '快速記錄靈感與勾選待辦核取方塊',
      actionId: 'open-tab',
      tab: 'notes',
      badge: '跳轉分頁'
    }
  },
  {
    id: 'go-timer',
    title: '前往「計時器」與環境音',
    subtitle: '倒數計時、今日專注統計與四軌環境白噪音',
    keywords: ['計時', '番茄', '專注', '環境音', '白噪音', 'timer'],
    item: {
      id: 'go-timer',
      kind: 'action',
      title: '前往「計時器」與環境音',
      subtitle: '倒數計時、今日專注統計與四軌環境白噪音',
      actionId: 'open-tab',
      tab: 'timer',
      badge: '跳轉分頁'
    }
  },
  {
    id: 'go-settings',
    title: '前往「設定」與快捷鍵中心',
    subtitle: '自訂快捷鍵、滑鼠手勢、螢幕位置與系統診斷',
    keywords: ['設定', '快捷鍵', '手勢', '螢幕', '診斷', 'settings'],
    item: {
      id: 'go-settings',
      kind: 'action',
      title: '前往「設定」與快捷鍵中心',
      subtitle: '自訂快捷鍵、滑鼠手勢、螢幕位置與系統診斷',
      actionId: 'open-tab',
      tab: 'settings',
      badge: '跳轉分頁'
    }
  },
  {
    id: 'ambient-rain',
    title: '開啟／切換「細雨」極簡環境音',
    subtitle: '立即以 Web Audio 合成輕柔細雨陪伴專注',
    keywords: ['細雨', '下雨', '白噪音', '環境音', 'rain'],
    item: {
      id: 'ambient-rain',
      kind: 'action',
      title: '開啟／切換「細雨」極簡環境音',
      subtitle: '立即以 Web Audio 合成輕柔細雨陪伴專注',
      actionId: 'toggle-ambient-rain',
      badge: '環境音'
    }
  },
  {
    id: 'mic-toggle',
    title: '切換全域麥克風靜音',
    subtitle: '立即靜音或開啟預設麥克風輸入裝置',
    keywords: ['麥克風', '靜音', '收音', '開會', 'mic'],
    item: {
      id: 'mic-toggle',
      kind: 'action',
      title: '切換全域麥克風靜音',
      subtitle: '立即靜音或開啟預設麥克風輸入裝置',
      actionId: 'toggle-mic',
      badge: '系統音訊'
    }
  },
  {
    id: 'open-diag',
    title: '檢視系統診斷與橋接狀態',
    subtitle: '查看 SMTC、WASAPI、全螢幕偵測與快捷鍵生效表',
    keywords: ['診斷', '狀態', '橋接', 'smtc', 'wasapi'],
    item: {
      id: 'open-diag',
      kind: 'action',
      title: '檢視系統診斷與橋接狀態',
      subtitle: '查看 SMTC、WASAPI、全螢幕偵測與快捷鍵生效表',
      actionId: 'open-diagnostics',
      badge: '系統診斷'
    }
  },
  {
    id: 'reconnect-bridge',
    title: '重新連線 Windows 原生媒體橋接',
    subtitle: '重新啟動 SMTC、WASAPI 與混音工作階段監聽',
    keywords: ['重連', '重新連線', '橋接', 'smtc'],
    item: {
      id: 'reconnect-bridge',
      kind: 'action',
      title: '重新連線 Windows 原生媒體橋接',
      subtitle: '重新啟動 SMTC、WASAPI 與混音工作階段監聽',
      actionId: 'reconnect-media',
      badge: '系統維護'
    }
  }
]

function fuzzyScore(query: string, haystack: string): number {
  const q = query.toLowerCase()
  const h = haystack.toLowerCase()
  if (h.includes(q)) return 100 - h.indexOf(q)
  let qi = 0
  let score = 0
  for (let hi = 0; hi < h.length && qi < q.length; hi++) {
    if (h[hi] === q[qi]) {
      score += 10
      qi += 1
    }
  }
  return qi === q.length ? score : 0
}

/**
 * 解析神速指令列輸入，依優先順序回傳即時運算、單位換算、色碼、自然指令或模糊搜尋清單
 */
export function parseCommandBarQuery(rawQuery: string): CommandResultItem[] {
  const trimmed = rawQuery.trim()
  if (!trimmed) {
    return BUILTIN_QUICK_ACTIONS.slice(0, 5).map((a) => a.item)
  }

  const results: CommandResultItem[] = []

  // A. 自然倒數計時指令：t <分鐘數> [標籤]
  const timerMatch = /^t\s+(\d+(?:\.\d+)?)(?:\s+(.+))?$/i.exec(trimmed)
  if (timerMatch) {
    const mins = Number(timerMatch[1])
    if (Number.isFinite(mins) && mins > 0 && mins <= 1440) {
      const durationMs = Math.max(1000, Math.round(mins * 60 * 1000))
      const label = (timerMatch[2] ?? '').trim().slice(0, 40)
      results.push({
        id: 'cmd-timer',
        kind: 'timer',
        title: label ? `啟動 ${mins} 分鐘倒數「${label}」` : `啟動 ${mins} 分鐘倒數計時`,
        subtitle: '按 Enter 立即開始專注倒數',
        durationMs,
        label,
        badge: '快速計時'
      })
      return results
    }
  }

  // B. 自然快速便利貼指令：n <內容>
  const noteMatch = /^n\s+(.+)$/i.exec(trimmed)
  if (noteMatch) {
    const content = noteMatch[1].trim()
    if (content) {
      results.push({
        id: 'cmd-note',
        kind: 'note',
        title: `記下便利貼：${content.slice(0, 36)}${content.length > 36 ? '…' : ''}`,
        subtitle: '按 Enter 立即追加至目前便利貼並自動儲存',
        content,
        badge: '秒速筆記'
      })
      return results
    }
  }

  // C. 媒體快捷指令：m / pause / play / next / prev
  const lower = trimmed.toLowerCase()
  if (lower === 'm' || lower === '切換播放') {
    results.push({
      id: 'cmd-media-toggle',
      kind: 'media',
      title: '切換目前媒體播放／暫停',
      subtitle: '透過 Windows SMTC 控制目前播放程式',
      mediaAction: 'toggle',
      badge: '媒體控制'
    })
  } else if (lower === 'pause' || lower === '暫停') {
    results.push({
      id: 'cmd-media-pause',
      kind: 'media',
      title: '暫停目前播放中的媒體',
      subtitle: '立即發送暫停指令至 Windows SMTC',
      mediaAction: 'pause',
      badge: '媒體控制'
    })
  } else if (lower === 'play' || lower === '播放') {
    results.push({
      id: 'cmd-media-play',
      kind: 'media',
      title: '繼續播放媒體',
      subtitle: '立即發送播放指令至 Windows SMTC',
      mediaAction: 'play',
      badge: '媒體控制'
    })
  } else if (lower === 'next' || lower === '下一首') {
    results.push({
      id: 'cmd-media-next',
      kind: 'media',
      title: '切換至下一首曲目',
      subtitle: '立即跳轉至下一首媒體',
      mediaAction: 'next',
      badge: '媒體控制'
    })
  } else if (lower === 'prev' || lower === '上一首') {
    results.push({
      id: 'cmd-media-prev',
      kind: 'media',
      title: '切換至上一首曲目',
      subtitle: '立即返回上一首媒體',
      mediaAction: 'previous',
      badge: '媒體控制'
    })
  }

  // D. 色碼即時互轉
  const colorHit = evaluateColorConversion(trimmed)
  if (colorHit) {
    results.push(colorHit)
  }

  // E. 單位即時換算
  const unitHit = evaluateUnitConversion(trimmed)
  if (unitHit) {
    results.push(unitHit)
  }

  // F. 安全即時數學運算
  const mathRes = evaluateSafeMath(trimmed)
  if (mathRes.ok && mathRes.formatted !== undefined && mathRes.value !== undefined) {
    results.push({
      id: 'cmd-calc',
      kind: 'calc',
      title: `= ${mathRes.formatted}`,
      subtitle: `${trimmed} · 按 Enter 複製計算結果`,
      copyValue: String(mathRes.value),
      badge: '即時速算'
    })
  } else if (mathRes.error) {
    results.push({
      id: 'cmd-calc-error',
      kind: 'calc',
      title: mathRes.error,
      subtitle: '請檢查輸入的運算式內容',
      copyValue: '',
      badge: '算式提示'
    })
  }

  // G. 模糊功能搜尋
  const matchedActions = BUILTIN_QUICK_ACTIONS.map((def) => {
    const score = Math.max(
      fuzzyScore(trimmed, def.title),
      fuzzyScore(trimmed, def.subtitle),
      ...def.keywords.map((k) => fuzzyScore(trimmed, k))
    )
    return { def, score }
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((entry) => entry.def.item)

  results.push(...matchedActions)
  return results.slice(0, 6)
}
