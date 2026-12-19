/**
 * 使用 PyInstaller (--onedir --noconsole) 將 native-bridge/bridge.py 及其全部依賴
 * （WinRT SMTC、WASAPI Loopback、pycaw、comtypes、numpy、psutil、Pillow）
 * 封裝為免本機 Python 環境的獨立 Windows 執行檔：
 *   native-bridge/dist/pure-island-bridge/pure-island-bridge.exe
 */

import { spawnSync } from 'child_process'
import { existsSync, readdirSync, rmSync, statSync } from 'fs'
import { join, resolve } from 'path'

const projectRoot = resolve(import.meta.dirname, '..')
const bridgeDir = join(projectRoot, 'native-bridge')
const entryScript = join(bridgeDir, 'bridge.py')
const distRoot = join(bridgeDir, 'dist')
const workRoot = join(bridgeDir, 'build-pyinstaller')
const outputDir = join(distRoot, 'pure-island-bridge')
const outputExe = join(outputDir, 'pure-island-bridge.exe')
const iconPath = join(projectRoot, 'build', 'icon.ico')

const venvPython = join(bridgeDir, '.venv', 'Scripts', 'python.exe')
const pythonBin = existsSync(venvPython) ? venvPython : 'python'

if (!existsSync(entryScript)) {
  console.error(`[建置失敗] 找不到原生橋接主程式：${entryScript}`)
  process.exit(1)
}

// 確認 PyInstaller 已安裝
const pyiCheck = spawnSync(pythonBin, ['-m', 'PyInstaller', '--version'], {
  encoding: 'utf-8',
  windowsHide: true
})
if (pyiCheck.status !== 0) {
  console.error('[建置失敗] 找不到 PyInstaller，請先於 native-bridge/.venv 執行 pip install pyinstaller')
  process.exit(1)
}

console.log(`[PureIsland 原生橋接封裝] Python：${pythonBin}`)
console.log(`[PureIsland 原生橋接封裝] PyInstaller：${(pyiCheck.stdout || '').trim()}`)

// 清理舊的封裝輸出避免殘留過期檔案
rmSync(outputDir, { recursive: true, force: true })
rmSync(workRoot, { recursive: true, force: true })

const args = [
  '-m',
  'PyInstaller',
  '--onedir',
  '--noconsole',
  '--noconfirm',
  '--clean',
  '--name',
  'pure-island-bridge',
  '--distpath',
  distRoot,
  '--workpath',
  workRoot,
  '--specpath',
  workRoot,
  // 完整收集 WinRT 與音訊原生套件（含 .pyd、執行期 DLL 與 namespace 子模組）
  '--collect-all',
  'winrt',
  '--collect-all',
  'pycaw',
  '--collect-all',
  'comtypes',
  '--collect-all',
  'pyaudiowpatch',
  '--collect-submodules',
  'PIL',
  '--hidden-import',
  'winrt.runtime',
  '--hidden-import',
  'winrt.windows.foundation',
  '--hidden-import',
  'winrt.windows.foundation.collections',
  '--hidden-import',
  'winrt.windows.media.control',
  '--hidden-import',
  'winrt.windows.storage.streams',
  '--hidden-import',
  'comtypes.stream',
  '--hidden-import',
  'pycaw.pycaw',
  '--hidden-import',
  'pyaudiowpatch',
  '--hidden-import',
  'numpy',
  '--hidden-import',
  'psutil',
  '--hidden-import',
  'PIL.Image',
  '--hidden-import',
  'PIL.ImageOps',
  '--hidden-import',
  'PIL.WebPImagePlugin',
  // 排除不需要的肥大模組以縮減體積與加速啟動
  '--exclude-module',
  'tkinter',
  '--exclude-module',
  'unittest',
  '--exclude-module',
  'pydoc',
  '--exclude-module',
  'doctest',
  '--exclude-module',
  'pytest',
  '--exclude-module',
  'matplotlib',
  '--exclude-module',
  'scipy',
  ...(existsSync(iconPath) ? ['--icon', iconPath] : []),
  entryScript
]

console.log('[PureIsland 原生橋接封裝] 正在執行 PyInstaller (--onedir --noconsole)...')
const build = spawnSync(pythonBin, args, {
  cwd: bridgeDir,
  stdio: 'inherit',
  windowsHide: true,
  env: {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8'
  }
})

if (build.status !== 0 || !existsSync(outputExe)) {
  console.error(`[建置失敗] PyInstaller 封裝失敗（退出碼 ${build.status ?? '未知'}）`)
  process.exit(build.status || 1)
}

function getDirSizeBytes(dir) {
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      total += getDirSizeBytes(full)
    } else {
      total += statSync(full).size
    }
  }
  return total
}

const totalMb = (getDirSizeBytes(outputDir) / (1024 * 1024)).toFixed(2)
console.log(`\n[封裝完成] 獨立原生橋接執行檔已產出：${outputExe}`)
console.log(`[封裝完成] onedir 目錄總容量：${totalMb} MB`)
