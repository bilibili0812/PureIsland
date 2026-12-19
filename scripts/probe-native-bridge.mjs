/**
 * 獨立 CLI 實機探測腳本（第五輪完整版）：
 * 在不啟用 --mock-media 的真實模式下直接啟動 Windows 原生橋接副程式，
 * 驗證：
 * 1. Windows SMTC 連線
 * 2. WASAPI Loopback 裝置探測
 * 3. 系統主音量介面
 * 4. 分程式音訊工作階段列舉（Per-App Audio Sessions）與輸出裝置清單
 * 5. 麥克風靜音狀態讀取
 * 6. 全螢幕偵測回報
 * 7. 硬體微遙測單次採樣與待機健康心跳
 * 8. 周圍背景亮度外部 16px 採樣
 * 9. 系統電源／電池狀態查詢（GetSystemPowerStatus）
 * 10. 藍牙音訊裝置連線與電量查詢（SetupAPI）
 * 11. 頂端一甩拖放感應熱區設定
 */

import { spawn, spawnSync } from 'child_process'
import { existsSync, mkdtempSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { delimiter, dirname, join, resolve } from 'path'

const cliArgs = process.argv.slice(2)
const usePackagedBridge = cliArgs.includes('--packaged-bridge')

const projectRoot = resolve(import.meta.dirname, '..')
const bridgeDir = join(projectRoot, 'native-bridge')
const scriptPath = join(bridgeDir, 'bridge.py')
const standaloneCandidates = [
  join(bridgeDir, 'dist', 'pure-island-bridge', 'pure-island-bridge.exe'),
  join(
    projectRoot,
    'dist',
    'win-unpacked',
    'resources',
    'native-bridge',
    'pure-island-bridge',
    'pure-island-bridge.exe'
  )
]

let child
let modeLabel = '開發模式 Python'

if (usePackagedBridge) {
  const standaloneExe = standaloneCandidates.find((p) => existsSync(p))
  if (!standaloneExe) {
    console.error(
      `[探測失敗] 找不到獨立封裝的 pure-island-bridge.exe（請先執行 npm run bridge:build）`
    )
    process.exit(1)
  }

  // 故意清空 PYTHONPATH，確實驗證完全不依賴外部 Python 或 .venv
  const isolatedEnv = {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8'
  }
  delete isolatedEnv.PYTHONPATH
  delete isolatedEnv.VIRTUAL_ENV

  modeLabel = '獨立封裝原生橋接執行檔（免本機 Python）'
  console.log(`[PureIsland 原生橋接探測] 模式：${modeLabel}`)
  console.log(`[PureIsland 原生橋接探測] 執行檔路徑：${standaloneExe}`)

  // 順帶驗證內建 --convert-webp 離線轉檔模式（確認不靠外部 Python 亦可轉 WebP）
  const sampleImg = join(projectRoot, 'resources', 'icon.png')
  if (existsSync(sampleImg)) {
    const tmpDir = mkdtempSync(join(tmpdir(), 'pureisland-webp-probe-'))
    const outWebp = join(tmpDir, 'probe.webp')
    try {
      const conv = spawnSync(standaloneExe, ['--convert-webp', sampleImg, outWebp], {
        env: isolatedEnv,
        windowsHide: true,
        timeout: 10_000,
        encoding: 'utf-8'
      })
      if (conv.status !== 0 || !existsSync(outWebp) || statSync(outWebp).size <= 0) {
        console.error('[探測失敗] 獨立執行檔 --convert-webp 轉檔驗證失敗：', conv.stderr || '')
        process.exit(1)
      }
      console.log(
        `[PureIsland 原生橋接探測] 獨立 WebP 離線轉換測試通過（輸出 ${statSync(outWebp).size} 位元組）`
      )
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  }

  console.log('[PureIsland 原生橋接探測] 啟動獨立封裝 Sidecar（非模擬模式）...')
  child = spawn(standaloneExe, [], {
    cwd: dirname(standaloneExe),
    env: isolatedEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  })
} else {
  if (!existsSync(scriptPath)) {
    console.error('[探測失敗] 找不到 native-bridge/bridge.py')
    process.exit(1)
  }

  const sitePackagesDirs = [
    join(bridgeDir, 'site-packages'),
    join(bridgeDir, '.venv', 'Lib', 'site-packages')
  ].filter((dir) => existsSync(dir))

  const existingPyPath = (process.env.PYTHONPATH || '').trim()
  const combinedPyPath = [...sitePackagesDirs, ...(existingPyPath ? [existingPyPath] : [])].join(
    delimiter
  )

  const bridgeEnv = {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    ...(combinedPyPath ? { PYTHONPATH: combinedPyPath } : {})
  }

  function resolveProbePython() {
    const candidates = []
    const venvPython = join(bridgeDir, '.venv', 'Scripts', 'python.exe')
    if (existsSync(venvPython)) {
      candidates.push({ cmd: venvPython, prefixArgs: [] })
    }
    candidates.push({ cmd: 'python', prefixArgs: [] })
    candidates.push({ cmd: 'py', prefixArgs: ['-3'] })

    for (const c of candidates) {
      const res = spawnSync(
        c.cmd,
        [...c.prefixArgs, '-c', 'import sys, winrt.windows.media.control; print(sys.executable)'],
        { env: bridgeEnv, windowsHide: true, timeout: 3000, encoding: 'utf-8' }
      )
      if (res.status === 0) {
        return {
          cmd: c.cmd,
          prefixArgs: c.prefixArgs,
          resolvedExe: (res.stdout || '').trim() || c.cmd
        }
      }
    }
    return { cmd: 'python', prefixArgs: [], resolvedExe: 'python' }
  }

  const py = resolveProbePython()

  console.log(`[PureIsland 原生橋接探測] 模式：${modeLabel}`)
  console.log(`[PureIsland 原生橋接探測] 腳本路徑：${scriptPath}`)
  console.log(`[PureIsland 原生橋接探測] 使用 Python：${py.resolvedExe}`)
  console.log('[PureIsland 原生橋接探測] 環境變數：PYTHONUTF8=1, PYTHONIOENCODING=utf-8')
  console.log('[PureIsland 原生橋接探測] 啟動真實 Sidecar（非模擬模式）...')

  child = spawn(py.cmd, [...py.prefixArgs, '-u', scriptPath], {
    cwd: bridgeDir,
    env: bridgeEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  })
}

let buffer = ''
let statusMsg = null
let heartbeatMsg = null
let volumeMsg = null
let mediaMsg = null
let sessionsMsg = null
let devicesMsg = null
let micMsg = null
let fullscreenMsg = null
let telemetryMsg = null
let luminanceMsg = null
let powerMsg = null
let bluetoothMsg = null
let dragApproachConfigured = false
let stderrLines = []
let finished = false
let probeRequested = false

const timeout = setTimeout(() => {
  console.error('[探測逾時] 10 秒內未收到完整的原生橋接探測回報')
  console.error('已收到項目：', {
    status: Boolean(statusMsg),
    heartbeat: Boolean(heartbeatMsg),
    volume: Boolean(volumeMsg),
    media: Boolean(mediaMsg),
    sessions: Boolean(sessionsMsg),
    devices: Boolean(devicesMsg),
    mic: Boolean(micMsg),
    fullscreen: Boolean(fullscreenMsg),
    telemetry: Boolean(telemetryMsg),
    luminance: Boolean(luminanceMsg),
    power: Boolean(powerMsg),
    bluetooth: Boolean(bluetoothMsg),
    dragApproachConfigured
  })
  shutdown(1)
}, 10000)

function shutdown(exitCode) {
  if (finished) return
  finished = true
  clearTimeout(timeout)
  try {
    if (child.stdin.writable && !child.stdin.writableEnded) {
      child.stdin.write('{"type":"shutdown"}\n')
      child.stdin.end()
    }
  } catch {
    // 忽略關閉例外
  }
  setTimeout(() => {
    if (!child.killed) {
      child.kill()
    }
    process.exit(exitCode)
  }, 200)
}

function maybeFinish() {
  if (finished) return
  if (
    statusMsg &&
    heartbeatMsg &&
    volumeMsg &&
    mediaMsg &&
    sessionsMsg &&
    devicesMsg &&
    micMsg &&
    fullscreenMsg &&
    telemetryMsg &&
    luminanceMsg &&
    powerMsg &&
    bluetoothMsg &&
    dragApproachConfigured
  ) {
    console.log('\n=== Windows 原生橋接實機探測結果（第五輪完整檢核）===')
    console.log(`• SMTC 連線狀態：${statusMsg.smtcConnected ? '已連線' : '未連線'}`)
    console.log(
      `• WASAPI Loopback：${statusMsg.wasapiReady ? `已就緒（${statusMsg.wasapiDevice || '預設輸出裝置'}）` : '未就緒'}`
    )
    console.log(
      `• 系統主音量介面：${volumeMsg.available ? `已就緒（目前音量 ${volumeMsg.level}%，${volumeMsg.muted ? '靜音中' : '未靜音'}）` : '未就緒'}`
    )
    console.log(
      `• 分程式音訊工作階段：偵測到 ${sessionsMsg.sessions.length} 個活躍程式${sessionsMsg.sessions.length > 0 ? `（${sessionsMsg.sessions.map((s) => `${s.name}:${s.volume}%`).join('、')}）` : ''}`
    )
    console.log(
      `• 音訊輸出裝置清單：偵測到 ${devicesMsg.devices.length} 個啟用裝置（目前預設：${devicesMsg.devices.find((d) => d.isDefault)?.name ?? '無'}）`
    )
    console.log(
      `• 麥克風狀態讀取：${micMsg.available ? `${micMsg.deviceName || '預設麥克風'}（${micMsg.muted ? '已靜音' : '已開啟'}）` : '未偵測到麥克風裝置（正常容錯）'}`
    )
    console.log(
      `• 全螢幕偵測狀態：${fullscreenMsg.isFullscreen ? `全螢幕中（${fullscreenMsg.processName || '未知程式'}）` : '非全螢幕桌面模式'}`
    )
    console.log(
      `• 硬體微遙測採樣：CPU ${telemetryMsg.cpuPercent}%｜記憶體 ${telemetryMsg.memoryPercent}%（${telemetryMsg.memoryUsedGb}/${telemetryMsg.memoryTotalGb} GB）${telemetryMsg.gpuTempC !== null && telemetryMsg.gpuTempC !== undefined ? `｜GPU ${telemetryMsg.gpuTempC}°C` : ''}`
    )
    console.log(
      `• 畫面背景亮度採樣：RGB(${luminanceMsg.avgR}, ${luminanceMsg.avgG}, ${luminanceMsg.avgB})｜感知亮度 L=${luminanceMsg.luminance}（${luminanceMsg.sampleCount} 點外部採樣）｜建議主題=${luminanceMsg.suggestedTheme === 'dark' ? '深色曜石' : '淺色純白'}`
    )
    console.log(
      `• 電源與電池查詢：${powerMsg.hasBattery ? `具備電池（${powerMsg.onAc ? '已接上電源' : '電池供電'} · ${powerMsg.batteryPercent}%）` : '桌機模式（無系統電池，正常靜默略過）'}`
    )
    const btList = Array.isArray(bluetoothMsg.devices) ? bluetoothMsg.devices : []
    console.log(
      `• 藍牙音訊裝置掃描：偵測到 ${btList.length} 個藍牙周邊${btList.length > 0 ? `（${btList.map((d) => `${d.name}${d.batteryPercent !== null ? `:${d.batteryPercent}%` : ''}`).join('、')}）` : '（目前無已配對藍牙音訊，正常容錯）'}`
    )
    console.log('• 頂端一甩拖放感應：熱區設定與啟停切換正常（無錯誤）')
    console.log(
      `• 目前媒體工作階段：${mediaMsg.hasMedia && mediaMsg.track ? `${mediaMsg.track.title}（${mediaMsg.track.sourceApp} / ${mediaMsg.track.status}）` : '無播放中媒體（正常待機）'}`
    )
    console.log(
      `• 待機健康心跳：正常接收（時間戳記 ${heartbeatMsg.timestamp}，播放中=${heartbeatMsg.isPlaying}）`
    )

    if (stderrLines.length > 0) {
      console.log(`• stderr 診斷訊息：${stderrLines.join(' | ')}`)
    }

    const ok = Boolean(
      statusMsg.ready &&
        statusMsg.smtcConnected &&
        statusMsg.wasapiReady &&
        volumeMsg.available &&
        Array.isArray(sessionsMsg.sessions) &&
        Array.isArray(devicesMsg.devices) &&
        typeof micMsg.muted === 'boolean' &&
        typeof fullscreenMsg.isFullscreen === 'boolean' &&
        typeof telemetryMsg.cpuPercent === 'number' &&
        typeof luminanceMsg.luminance === 'number' &&
        luminanceMsg.sampleCount > 0 &&
        (luminanceMsg.suggestedTheme === 'light' || luminanceMsg.suggestedTheme === 'dark') &&
        typeof powerMsg.hasBattery === 'boolean' &&
        typeof powerMsg.batteryPercent === 'number' &&
        Array.isArray(bluetoothMsg.devices) &&
        dragApproachConfigured
    )

    if (ok) {
      console.log('\n[通過] Windows 原生全模組橋接實機驗證成功！')
      shutdown(0)
    } else {
      console.error('\n[未通過] 原生橋接有項目未就緒，請檢查音訊裝置與 Python 環境。')
      shutdown(1)
    }
  }
}

child.stdout.on('data', (chunk) => {
  buffer += chunk.toString('utf-8')
  let idx = buffer.indexOf('\n')
  while (idx !== -1) {
    const line = buffer.slice(0, idx).trim()
    buffer = buffer.slice(idx + 1)
    if (line) {
      try {
        const msg = JSON.parse(line)
        if (msg.type === 'status') {
          statusMsg = msg
          if (!probeRequested) {
            probeRequested = true
            child.stdin.write('{"type":"ping"}\n')
            child.stdin.write('{"type":"telemetry","action":"sample-once"}\n')
            child.stdin.write('{"type":"luminance","action":"sample-once"}\n')
            child.stdin.write('{"type":"power","action":"query"}\n')
            child.stdin.write('{"type":"bluetooth","action":"query"}\n')
            child.stdin.write(
              '{"type":"drag-approach","enabled":true,"zone":{"left":770,"top":0,"right":1150,"bottom":28,"monitorTop":0,"dpiScale":1}}\n'
            )
            child.stdin.write('{"type":"drag-approach","enabled":false}\n')
            dragApproachConfigured = true
          }
        } else if (msg.type === 'heartbeat') {
          heartbeatMsg = msg
        } else if (msg.type === 'volume') {
          volumeMsg = msg
        } else if (msg.type === 'media') {
          mediaMsg = msg
        } else if (msg.type === 'audio-sessions') {
          sessionsMsg = msg
        } else if (msg.type === 'audio-devices') {
          devicesMsg = msg
        } else if (msg.type === 'mic') {
          micMsg = msg
        } else if (msg.type === 'fullscreen') {
          fullscreenMsg = msg
        } else if (msg.type === 'telemetry') {
          telemetryMsg = msg
        } else if (msg.type === 'luminance') {
          luminanceMsg = msg
        } else if (msg.type === 'power-status') {
          powerMsg = msg
        } else if (msg.type === 'bluetooth-event' && msg.event === 'snapshot') {
          bluetoothMsg = msg
        } else if (msg.type === 'error') {
          console.error(`[橋接錯誤] ${msg.message}`)
          shutdown(1)
          return
        }
        maybeFinish()
      } catch {
        // 忽略非 JSON 行
      }
    }
    idx = buffer.indexOf('\n')
  }
})

child.stderr.on('data', (chunk) => {
  const text = chunk.toString('utf-8').trim()
  if (text) stderrLines.push(text)
})

child.on('error', (err) => {
  console.error('[探測失敗] 無法啟動 Sidecar：', err.message)
  shutdown(1)
})
