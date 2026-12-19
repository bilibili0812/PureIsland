import { spawnSync } from 'child_process'
import { existsSync, readdirSync } from 'fs'
import { delimiter, dirname, join } from 'path'

export interface PythonCandidate {
  command: string
  prefixArgs: string[]
  displayName: string
}

export interface ResolvedPythonRuntime {
  command: string
  prefixArgs: string[]
  displayName: string
  env: NodeJS.ProcessEnv
  hasWinrt: boolean
}

export interface PythonProbeResult {
  runtime: ResolvedPythonRuntime | null
  attempted: string[]
}

export interface BridgeLaunchPlan {
  mode: 'standalone' | 'python'
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  scriptOrExePath: string
  runtimeDisplay: string
}

export interface BridgeLaunchResolution {
  plan: BridgeLaunchPlan | null
  checkedPath: string
  attemptedSummary: string
  errorMessage: string | null
}

/**
 * 探測獨立封裝的 Windows 原生橋接執行檔（pure-island-bridge.exe）
 */
export function resolveStandaloneBridgeExe(bridgeDir: string): string | null {
  const candidates = [
    join(bridgeDir, 'pure-island-bridge', 'pure-island-bridge.exe'),
    join(bridgeDir, 'dist', 'pure-island-bridge', 'pure-island-bridge.exe'),
    join(bridgeDir, 'pure-island-bridge.exe')
  ]
  for (const exePath of candidates) {
    if (existsSync(exePath)) {
      return exePath
    }
  }
  return null
}

/**
 * 組合傳給 Python 子程序的 UTF-8 與 PYTHONPATH 環境變數，
 * 避免繁體中文 Windows 預設 cp950 導致曲名／JSON 編碼異常，
 * 並自動掛載開發版 .venv 或打包版 site-packages 依賴目錄。
 */
export function buildPythonProcessEnv(
  bridgeDir: string,
  baseEnv: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const sitePackageDirs = [
    join(bridgeDir, 'site-packages'),
    join(bridgeDir, '.venv', 'Lib', 'site-packages')
  ].filter((dir) => existsSync(dir))

  const existingPythonPath = (baseEnv['PYTHONPATH'] ?? '').trim()
  const combinedPythonPath = [...sitePackageDirs, ...(existingPythonPath ? [existingPythonPath] : [])]
    .filter((entry, idx, arr) => entry.length > 0 && arr.indexOf(entry) === idx)
    .join(delimiter)

  return {
    ...baseEnv,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    ...(combinedPythonPath ? { PYTHONPATH: combinedPythonPath } : {})
  }
}

function collectWindowsSystemPythons(baseEnv: NodeJS.ProcessEnv): string[] {
  const found: string[] = []
  const localAppData = baseEnv['LOCALAPPDATA'] ?? ''
  if (localAppData) {
    const programsPythonDir = join(localAppData, 'Programs', 'Python')
    if (existsSync(programsPythonDir)) {
      try {
        const dirs = readdirSync(programsPythonDir)
          .filter((name) => /^Python3\d+$/i.test(name))
          .sort((a, b) => {
            // 優先匹配與常見套件最相容的 Python312，其餘由高版本至低版本排序
            if (a.toLowerCase() === 'python312') return -1
            if (b.toLowerCase() === 'python312') return 1
            return b.localeCompare(a, undefined, { numeric: true })
          })
        for (const dir of dirs) {
          const exe = join(programsPythonDir, dir, 'python.exe')
          if (existsSync(exe)) {
            found.push(exe)
          }
        }
      } catch {
        // 忽略無法列舉的系統資料夾
      }
    }
  }

  const staticPaths = [
    'C:\\Python312\\python.exe',
    'C:\\Python313\\python.exe',
    'C:\\Python311\\python.exe',
    'C:\\Program Files\\Python312\\python.exe',
    'C:\\Program Files\\Python313\\python.exe',
    'C:\\Program Files\\Python311\\python.exe'
  ]
  for (const exe of staticPaths) {
    if (existsSync(exe) && !found.includes(exe)) {
      found.push(exe)
    }
  }
  return found
}

export function buildPythonCandidates(
  bridgeDir: string,
  baseEnv: NodeJS.ProcessEnv = process.env
): PythonCandidate[] {
  const candidates: PythonCandidate[] = []
  const seen = new Set<string>()

  const pushUnique = (command: string, prefixArgs: string[], displayName?: string): void => {
    const key = `${command.toLowerCase()}::${prefixArgs.join(' ')}`
    if (seen.has(key)) return
    seen.add(key)
    candidates.push({
      command,
      prefixArgs,
      displayName: displayName ?? (prefixArgs.length > 0 ? `${command} ${prefixArgs.join(' ')}` : command)
    })
  }

  const venvPython = join(bridgeDir, '.venv', 'Scripts', 'python.exe')
  if (existsSync(venvPython)) {
    pushUnique(venvPython, [], venvPython)
  }

  const envOverride = (baseEnv['PUREISLAND_PYTHON'] ?? '').trim()
  if (envOverride && existsSync(envOverride)) {
    pushUnique(envOverride, [], envOverride)
  }

  pushUnique('python', [], 'python')
  pushUnique('py', ['-3'], 'py -3')

  for (const sysExe of collectWindowsSystemPythons(baseEnv)) {
    pushUnique(sysExe, [], sysExe)
  }

  return candidates
}

function probeCandidateExecutable(
  candidate: PythonCandidate,
  env: NodeJS.ProcessEnv
): { valid: boolean; resolvedExe: string; hasWinrt: boolean } {
  try {
    const res = spawnSync(
      candidate.command,
      [
        ...candidate.prefixArgs,
        '-c',
        'import sys; print(sys.executable); import winrt.windows.media.control; print("WINRT_OK")'
      ],
      {
        env,
        windowsHide: true,
        timeout: 3000,
        encoding: 'utf-8'
      }
    )

    const stdout = (res.stdout ?? '').trim()
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0)

    if (res.status === 0 && lines.includes('WINRT_OK')) {
      return {
        valid: true,
        resolvedExe: lines[0] && lines[0] !== 'WINRT_OK' ? lines[0] : candidate.displayName,
        hasWinrt: true
      }
    }

    // 即使缺少 winrt，只要能正常回傳 sys.executable（排除 Windows Store 假捷徑）仍記為可用 Python
    if (lines.length > 0 && /python(\d+(\.\d+)?)?(\.exe)?$/i.test(lines[0])) {
      return {
        valid: true,
        resolvedExe: lines[0],
        hasWinrt: false
      }
    }

    // 再做一次純 --version 檢查（避免 import 例外發生在 print(sys.executable) 之前的情況）
    const ver = spawnSync(candidate.command, [...candidate.prefixArgs, '--version'], {
      env,
      windowsHide: true,
      timeout: 2000,
      encoding: 'utf-8'
    })
    const combined = `${ver.stdout ?? ''} ${ver.stderr ?? ''}`
    if (ver.status === 0 && /Python\s+3\./i.test(combined)) {
      return {
        valid: true,
        resolvedExe: candidate.displayName,
        hasWinrt: false
      }
    }
  } catch {
    // 執行檔不存在或無法啟動，繼續探測下一個候選項目
  }
  return { valid: false, resolvedExe: '', hasWinrt: false }
}

/**
 * 自動探測可用的 Python 3 執行環境：
 * 1. 優先選取可直接載入 winrt（含掛載 site-packages）的 Python 執行檔
 * 2. 若所有候選皆缺少套件，退回第一個有效 Python 3（讓橋接程序輸出完整 stderr 供系統診斷排查）
 */
export function resolvePythonRuntime(
  bridgeDir: string,
  baseEnv: NodeJS.ProcessEnv = process.env
): PythonProbeResult {
  const env = buildPythonProcessEnv(bridgeDir, baseEnv)
  const candidates = buildPythonCandidates(bridgeDir, baseEnv)
  const attempted: string[] = []
  let fallbackRuntime: ResolvedPythonRuntime | null = null

  for (const candidate of candidates) {
    attempted.push(candidate.displayName)
    const probe = probeCandidateExecutable(candidate, env)
    if (!probe.valid) continue

    const runtime: ResolvedPythonRuntime = {
      command: candidate.command,
      prefixArgs: candidate.prefixArgs,
      displayName: probe.resolvedExe || candidate.displayName,
      env,
      hasWinrt: probe.hasWinrt
    }

    if (probe.hasWinrt) {
      return { runtime, attempted }
    }
    if (!fallbackRuntime) {
      fallbackRuntime = runtime
    }
  }

  return { runtime: fallbackRuntime, attempted }
}

/**
 * 依執行環境解析原生橋接啟動方案：
 * - 正式打包環境（preferStandalone = true）：優先直接啟動獨立封裝的 pure-island-bridge.exe（免外部 Python）
 * - 開發環境（preferStandalone = false）：優先啟動 native-bridge/bridge.py + .venv Python 以利快速開發迭代
 */
export function resolveBridgeLaunchPlan(options: {
  bridgeDir: string
  preferStandalone: boolean
  pythonResolver?: (bridgeDir: string) => PythonProbeResult
  baseEnv?: NodeJS.ProcessEnv
}): BridgeLaunchResolution {
  const { bridgeDir, preferStandalone } = options
  const baseEnv = options.baseEnv ?? process.env
  const pyResolver = options.pythonResolver ?? ((dir) => resolvePythonRuntime(dir, baseEnv))

  const standaloneExe = resolveStandaloneBridgeExe(bridgeDir)
  const scriptPath = join(bridgeDir, 'bridge.py')

  const makeStandalonePlan = (exePath: string): BridgeLaunchResolution => ({
    plan: {
      mode: 'standalone',
      command: exePath,
      args: [],
      cwd: dirname(exePath),
      env: {
        ...baseEnv,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8'
      },
      scriptOrExePath: exePath,
      runtimeDisplay: '獨立原生橋接執行檔（免安裝 Python）'
    },
    checkedPath: exePath,
    attemptedSummary: exePath,
    errorMessage: null
  })

  if (preferStandalone && standaloneExe) {
    return makeStandalonePlan(standaloneExe)
  }

  if (existsSync(scriptPath)) {
    const probe = pyResolver(bridgeDir)
    if (probe.runtime) {
      return {
        plan: {
          mode: 'python',
          command: probe.runtime.command,
          args: [...probe.runtime.prefixArgs, '-u', scriptPath],
          cwd: bridgeDir,
          env: probe.runtime.env,
          scriptOrExePath: scriptPath,
          runtimeDisplay: probe.runtime.displayName
        },
        checkedPath: scriptPath,
        attemptedSummary: probe.attempted.join('、'),
        errorMessage: null
      }
    }

    if (standaloneExe) {
      return makeStandalonePlan(standaloneExe)
    }

    const tried = probe.attempted.length > 0 ? probe.attempted.join('、') : 'python、py -3'
    return {
      plan: null,
      checkedPath: scriptPath,
      attemptedSummary: `已嘗試的 Python 執行檔：${tried}`,
      errorMessage: '本機找不到可用的 Python 3 執行環境，請安裝 Python 3 或執行 bridge:setup'
    }
  }

  if (standaloneExe) {
    return makeStandalonePlan(standaloneExe)
  }

  const expectedPath = preferStandalone
    ? join(bridgeDir, 'pure-island-bridge', 'pure-island-bridge.exe')
    : scriptPath
  return {
    plan: null,
    checkedPath: expectedPath,
    attemptedSummary: `找不到原生橋接檔案：${expectedPath}`,
    errorMessage: preferStandalone
      ? '找不到獨立原生媒體橋接執行檔（pure-island-bridge.exe），請確認安裝檔案是否完整'
      : '找不到原生媒體橋接腳本（bridge.py），請確認安裝目錄或資源檔是否完整'
  }
}
