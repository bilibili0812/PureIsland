# PureIsland Windows 原生媒體與音訊橋接層（`native-bridge`）

本目錄包含 PureIsland 在 Windows 10/11 上的原生背景副程式（Sidecar），透過 UTF-8 **NDJSON（換行分隔 JSON）** 經由 `stdin`／`stdout` 與 Electron 主程序雙向通訊。

## 整合能力
1. **Windows SMTC（系統媒體傳輸控制）**：透過 `winrt-Windows.Media.Control` 即時監聽 Spotify、Chrome／Edge（YouTube）、Apple Music、VLC 等工作階段與專輯封面，並支援反向控制與跳轉進度。
2. **WASAPI Loopback 8 頻段即時微頻譜**：透過 `pyaudiowpatch` + `numpy` 於啟動時實機探測預設 Loopback 輸出裝置後立即釋放；僅於播放中開啟擷取串流並限頻 ~30fps 回傳，暫停或待機時立即關閉串流確保低於 1% CPU 佔用。
3. **Windows Core Audio 主音量控制**：透過 `pycaw` + `comtypes` 專用 COM 執行緒提供系統主音量 ±2% 微調、指定百分比與一鍵靜音／解除靜音。
4. **全螢幕避讓與健康心跳**：以 `shell32.SHQueryUserNotificationState` 偵測全螢幕程式，並每 5 秒（及回應 `ping` 時）回傳健康心跳，確保待機無播放時亦可驗證連線狀態。

## 本機建置與實機探測指令

```powershell
# 建立獨立虛擬環境 (.venv) 並安裝所有相依套件
npm run bridge:setup

# 不加 --mock-media 實機探測 SMTC、WASAPI、主音量與待機心跳
npm run bridge:probe
```
