$ErrorActionPreference = "Stop"
$BridgeDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$VenvDir = Join-Path $BridgeDir ".venv"

Write-Host "[PureIsland] 正在檢查 Python 環境..."
$pythonCmd = Get-Command python -ErrorAction SilentlyContinue
if (-not $pythonCmd) {
    Write-Error "找不到 Python，請先安裝 Python 3.10 以上版本。"
    exit 1
}

if (-not (Test-Path $VenvDir)) {
    Write-Host "[PureIsland] 正在建立獨立虛擬環境 (.venv)..."
    & python -m venv $VenvDir
}

$VenvPython = Join-Path $VenvDir "Scripts\python.exe"
Write-Host "[PureIsland] 正在安裝 Windows SMTC 與 WASAPI 橋接相依套件..."
& $VenvPython -m pip install --upgrade pip --quiet
& $VenvPython -m pip install -r (Join-Path $BridgeDir "requirements.txt")

Write-Host "[PureIsland] 原生媒體橋接環境建置完成：$VenvPython"
