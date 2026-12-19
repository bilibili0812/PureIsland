# PureIsland 系統架構說明書（ARCHITECTURE.md — 第五輪核心體驗旗艦版）

## 1. 整體分層架構

PureIsland 採用嚴格隔離的三層 Electron + Windows 原生背景副程式（Sidecar，正式版以 PyInstaller `--onedir --noconsole` 獨立封裝為免 Python 環境的 `pure-island-bridge.exe`）架構，所有程序間邊界皆透過強型別 TypeScript 與全繁體中文化 `zod` 驗證保護：

```mermaid
flowchart TB
    subgraph OS["Windows 10/11 作業系統層"]
        SMTC["Windows SMTC 系統媒體控制"]
        WASAPI["WASAPI Loopback 系統輸出音訊"]
        COREAUDIO["Core Audio 主音量 / 分程式混音 / 輸出裝置 / 麥克風"]
        WINAPI["全螢幕偵測 / 外部亮度 GDI / 頂端拖放感應 / 電源與藍牙 SetupAPI / 下載資料夾"]
    end

    subgraph Sidecar["獨立封裝原生橋接 pure-island-bridge.exe (native-bridge/bridge.py)"]
        PY_SMTC["WinRT SMTC 多工作階段監聽與待機心跳"]
        PY_FFT["PyAudioWPatch + NumPy 8 頻段 FFT"]
        PY_AUDIO["AudioControlWorker 單一 COM 執行緒（pycaw + IPolicyConfig）"]
        PY_LIVE["FullscreenWatcher / TelemetryWorker / LuminanceSampler / DragApproachWatcher / Power & Bluetooth"]
    end

    subgraph Main["Electron 主程序 src/main/"]
        IDX["index.ts 生命週期 / powerMonitor / 7 組全域快捷鍵 / 獨立橋接轉 WebP"]
        WM["windowManager.ts 560x460 無白框透明視窗 / 像素穿透 / 頂端熱區換算 / DWM 補丁"]
        MS["mediaService.ts Sidecar / NDJSON / 混音 / 遙測 / 亮度 / 拖放與藍牙電源事件"]
        LYR["lyricsService.ts 主程序 LRCLIB 查詢 / AbortController / 本機 120 首 LRU 快取"]
        DL["downloadWatcherService.ts fs.watch 零待機輪詢下載附身與完成事件"]
        SS["shelfService.ts 暫存架持久化 / 縮圖記憶體上限 / WebP / 自動過期清理"]
        CS["clipboardService.ts 輕量剪貼簿監聽與 SHA-256 去重"]
        NTS["notesTimerService.ts 多便利貼 / 秒追加 / 無漂移倒數 / 專注統計"]
        SET["settingsService.ts 7 組全域快捷鍵狀態追蹤 / 衝突檢查 / 設定持久化"]
        IPC["ipcHandlers.ts 全通道 zod 參數驗證"]
    end

    subgraph Preload["安全預載橋接 src/preload/index.ts"]
        CB["contextBridge window.pureIsland + webUtils.getPathForFile"]
    end

    subgraph Renderer["React 19 渲染層 src/renderer/"]
        APP["App.tsx 透明畫布 / hudPriority 統一排程 / 系統動態 HUD / 頂端一甩復原"]
        SHELL_UI["IslandShell.tsx 四態雙主題彈簧毛玻璃容器（淺色純白 / 深色曜石）"]
        CMD["CommandBar.tsx 零 eval 速算 / 單位換算 / 色碼 / 自然指令"]
        HOTKEY["HotkeyRecorder.tsx 互動錄製 / 衝突阻擋 / 註冊狀態標示"]
        VIEWS["MediaView（含歌詞快切與混音）/ ShelfView（含離線 QR 與 WebP）/ NotesView / TimerView（含四軌環境音）/ SettingsView / UserGuideView"]
    end

    SMTC <--> PY_SMTC
    WASAPI --> PY_FFT
    COREAUDIO <--> PY_AUDIO
    WINAPI --> PY_LIVE
    PY_SMTC & PY_FFT & PY_AUDIO & PY_LIVE <-->|UTF-8 NDJSON| MS
    MS & LYR & DL & SS & CS & NTS & SET & WM --> IPC
    IPC <--> CB
    CB <--> APP
    APP --> SHELL_UI & CMD & HOTKEY & VIEWS
```

---

## 2. 核心模組職責與安全規範

| 路徑 | 職責說明 |
| :--- | :--- |
| `src/shared/types.ts` | 全系統共用 TypeScript 型別、中文化 `zod` Schema（含向後相容 `.default()`）與 `IPC_CHANNELS` 常數表 |
| `src/shared/lyricsParser.ts` | 純函式 LRC 時間軸解析器（支援多時間標籤與 `[offset]`）、`Date.now()` 進度內插與二分搜尋定位 |
| `src/shared/hudPriority.ts` | 收合態多 HUD 統一優先權排程器、筆電低電量每輪單次去重追蹤器、頂端一甩拖放防誤觸護欄狀態機 |
| `src/shared/downloadTracker.ts` | 瀏覽器下載暫存檔（`.crdownload`/`.part`/`.opdownload`）平滑速率計算與完成事件去重器 |
| `src/shared/themeEngine.ts` | 感知亮度公式（$L = 0.299R + 0.587G + 0.114B$）、`115/145` 遲滯區間防閃爍與四種外觀模式解析 |
| `src/shared/hotkeys.ts` | 鍵盤事件轉 Electron Accelerator、友善中文顯示格式化、跨全域／內部雙範圍衝突檢查與內部快捷鍵比對 |
| `src/shared/commandEngine.ts` | 零 `eval` 遞迴下降數學運算器、長度／重量／溫度／資料容量換算、HEX↔RGB/HSL 色碼轉換、自然指令（`t` / `n` / 媒體）與模糊搜尋 |
| `src/shared/islandStateMachine.ts` | 四態純函式狀態機（`collapsed` / `drag-target` / `expanded` / `command-bar`）、點擊／懸停觸發＋滾輪鎖定保護與全螢幕白名單決策 |
| `src/shared/ambientEngine.ts` | 純 Web Audio API 四軌程序化環境音混音器（細雨、粉紅噪音、微風、輕柔咖啡館底噪）與完整資源釋放 |
| `src/main/lyricsService.ts` | 主程序專屬 LRCLIB 查詢（維持渲染層嚴格 CSP）、切歌 `AbortController`、4500ms 逾時與 120 首本機 LRU 快取 |
| `src/main/downloadWatcherService.ts` | `fs.watch` 零待機輪詢監看下載資料夾，有暫存檔才啟動 700ms 速率採樣，完成後即停並支援一鍵收進暫存架 |
| `src/main/settingsService.ts` | 7 組全域快捷鍵獨立註冊與實際狀態回報（`active` / `occupied` / `disabled`）、內部衝突阻擋與設定原子寫入 |
| `src/main/shelfService.ts` | 暫存架持久化、圖片縮圖記憶體預算控制、離線 WebP 壓縮（剝除 EXIF）與僅清紀錄不刪原檔的過期清理 |
| `native-bridge/bridge.py` | 單一 COM 執行緒 Core Audio 中樞、WinRT SMTC、WASAPI Loopback、全螢幕偵測、外部 16px 亮度採樣、Win32+DWM 無白框補丁、頂端一甩拖放感應、電源查詢與純 `ctypes` SetupAPI 藍牙電量監聽 |
| `scripts/build-native-bridge.mjs` | PyInstaller `--onedir --noconsole` 獨立封裝腳本（產出免 Python 依賴之 `pure-island-bridge.exe`） |
| `scripts/probe-native-bridge.mjs` | 獨立 CLI 實機探測腳本（支援 `--packaged-bridge` 驗證獨立封裝橋接之全部 Windows 原生能力） |
