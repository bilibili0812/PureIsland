import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { MediaService } from '../../src/main/mediaService'
import {
  buildPythonProcessEnv,
  buildPythonCandidates,
  resolveBridgeLaunchPlan
} from '../../src/main/pythonResolver'
import {
  DEFAULT_FULLSCREEN_STATUS,
  DEFAULT_TELEMETRY_STATE,
  DiagnosticsSnapshotSchema,
  type MediaState
} from '../../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('MediaService 實機橋接嚴格模式（禁止靜默降級為假歌）', () => {
  it('缺少 bridge.py 時保持 disconnected 且不播放假歌「清晨白霧」', () => {
    const emptyDir = makeTempDir('pureisland-missing-bridge-')
    const states: MediaState[] = []
    const svc = new MediaService({
      useMockMedia: false,
      bridgeDir: emptyDir,
      onStateChange: (s) => states.push(s)
    })

    svc.start()
    const current = svc.getState()
    svc.destroy()

    expect(svc.isMockMode()).toBe(false)
    expect(current.bridgeStatus).toBe('disconnected')
    expect(current.hasMedia).toBe(false)
    expect(current.track).toBeNull()
    expect(current.bridgeScriptPath).toBe(join(emptyDir, 'bridge.py'))
    expect(current.errorMessage).toContain('找不到原生媒體橋接腳本')
    expect(states.every((s) => s.track?.title !== '清晨白霧')).toBe(true)
  })

  it('找不到 Python 3 時保持 disconnected 並記錄嘗試清單', () => {
    const dir = makeTempDir('pureisland-no-python-')
    writeFileSync(join(dir, 'bridge.py'), 'print("ok")\n', 'utf-8')

    const svc = new MediaService({
      useMockMedia: false,
      bridgeDir: dir,
      pythonResolver: () => ({ runtime: null, attempted: ['python', 'py -3'] }),
      onStateChange: () => undefined
    })

    svc.start()
    const current = svc.getState()
    svc.destroy()

    expect(svc.isMockMode()).toBe(false)
    expect(current.bridgeStatus).toBe('disconnected')
    expect(current.hasMedia).toBe(false)
    expect(current.track).toBeNull()
    expect(current.lastStderr).toContain('python、py -3')
    expect(current.errorMessage).toContain('Python 3')
  })

  it('子程序回傳非零退出碼與 stderr 時記錄診斷資訊且絕不偽造假歌', async () => {
    const dir = makeTempDir('pureisland-crash-bridge-')
    writeFileSync(join(dir, 'bridge.py'), '# dummy\n', 'utf-8')

    const states: MediaState[] = []
    const svc = new MediaService({
      useMockMedia: false,
      bridgeDir: dir,
      // 使用本機 node 模擬立即報錯退出的 sidecar（尾端 -- 讓後續 -u bridge.py 成為腳本參數）
      pythonResolver: () => ({
        runtime: {
          command: process.execPath,
          prefixArgs: [
            '-e',
            'process.stderr.write("模擬錯誤：缺少 winrt 套件\\n"); process.exit(42);',
            '--'
          ],
          displayName: process.execPath,
          env: buildPythonProcessEnv(dir),
          hasWinrt: false
        },
        attempted: [process.execPath]
      }),
      onStateChange: (s) => states.push(s)
    })

    svc.start()

    // 等待第一次子程序退出事件觸發
    await new Promise<void>((resolve) => {
      const deadline = Date.now() + 3000
      const check = (): void => {
        const st = svc.getState()
        if (st.lastExitCode === 42 || Date.now() >= deadline) {
          resolve()
          return
        }
        setTimeout(check, 25)
      }
      check()
    })

    const stateAfterExit = svc.getState()
    svc.destroy()

    expect(svc.isMockMode()).toBe(false)
    expect(stateAfterExit.hasMedia).toBe(false)
    expect(stateAfterExit.track).toBeNull()
    expect(stateAfterExit.lastExitCode).toBe(42)
    expect(stateAfterExit.lastStderr).toContain('模擬錯誤：缺少 winrt 套件')
    expect(stateAfterExit.pythonExecutable).toBe(process.execPath)
    expect(states.every((s) => s.bridgeStatus !== 'mock')).toBe(true)
  })

  it('僅在明確傳入 useMockMedia: true 時才啟用模擬媒體模式', () => {
    const dir = makeTempDir('pureisland-explicit-mock-')
    const svc = new MediaService({
      useMockMedia: true,
      bridgeDir: dir,
      onStateChange: () => undefined
    })

    svc.start()
    const isMock = svc.isMockMode()
    const current = svc.getState()
    svc.destroy()

    expect(isMock).toBe(true)
    expect(current.bridgeStatus).toBe('mock')
    expect(current.hasMedia).toBe(true)
    expect(current.track?.title).toBe('清晨白霧')
  })
})

describe('Python 環境探測與 UTF-8 設定', () => {
  it('buildPythonProcessEnv 一律強制 PYTHONUTF8=1、PYTHONIOENCODING=utf-8 並掛載 site-packages', () => {
    const dir = makeTempDir('pureisland-py-env-')
    const bundledSitePackages = join(dir, 'site-packages')
    mkdirSync(bundledSitePackages, { recursive: true })

    const env = buildPythonProcessEnv(dir, { PATH: 'C:\\Windows' })
    expect(env['PYTHONUTF8']).toBe('1')
    expect(env['PYTHONIOENCODING']).toBe('utf-8')
    expect(env['PYTHONPATH']).toContain(bundledSitePackages)
  })

  it('buildPythonCandidates 優先排序 .venv、python 與 py -3', () => {
    const dir = makeTempDir('pureisland-py-candidates-')
    const venvScripts = join(dir, '.venv', 'Scripts')
    mkdirSync(venvScripts, { recursive: true })
    const venvExe = join(venvScripts, 'python.exe')
    writeFileSync(venvExe, '', 'utf-8')

    const candidates = buildPythonCandidates(dir, {})
    expect(candidates[0]?.command).toBe(venvExe)
    expect(candidates.some((c) => c.command === 'python')).toBe(true)
    expect(candidates.some((c) => c.command === 'py' && c.prefixArgs[0] === '-3')).toBe(true)
  })

  it('resolveBridgeLaunchPlan 在打包模式優先使用獨立 pure-island-bridge.exe 且免呼叫 Python', () => {
    const dir = makeTempDir('pureisland-standalone-plan-')
    const exeDir = join(dir, 'pure-island-bridge')
    mkdirSync(exeDir, { recursive: true })
    const exePath = join(exeDir, 'pure-island-bridge.exe')
    writeFileSync(exePath, '', 'utf-8')
    writeFileSync(join(dir, 'bridge.py'), 'print("dev")\n', 'utf-8')

    let pythonProbed = false
    const packagedPlan = resolveBridgeLaunchPlan({
      bridgeDir: dir,
      preferStandalone: true,
      pythonResolver: () => {
        pythonProbed = true
        return { runtime: null, attempted: [] }
      }
    })
    expect(pythonProbed).toBe(false)
    expect(packagedPlan.plan?.mode).toBe('standalone')
    expect(packagedPlan.plan?.command).toBe(exePath)
    expect(packagedPlan.plan?.args).toEqual([])
  })

  it('DiagnosticsSnapshotSchema 驗證包含完整橋接啟動診斷欄位', () => {
    const parsed = DiagnosticsSnapshotSchema.safeParse({
      bridgeStatus: 'disconnected',
      bridgeMode: 'standalone',
      smtcConnected: false,
      wasapiReady: false,
      wasapiDevice: '',
      volumeAvailable: false,
      micAvailable: false,
      micDeviceName: '',
      lastHeartbeatAt: null,
      bridgeScriptPath: 'C:\\PureIsland\\resources\\native-bridge\\bridge.py',
      pythonExecutable: 'C:\\Python312\\python.exe',
      lastExitCode: 1,
      lastStderr: 'ModuleNotFoundError: No module named winrt',
      errorMessage: '原生媒體橋接已異常中止（退出碼 1）',
      fullscreen: { ...DEFAULT_FULLSCREEN_STATUS },
      hotkeyStatuses: [],
      telemetry: { ...DEFAULT_TELEMETRY_STATE }
    })
    expect(parsed.success).toBe(true)
  })
})
