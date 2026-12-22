<div align="center">

<img src="./resources/icon.png" width="84" height="84" alt="PureIsland 圖示" />

# PureIsland

**專為 Windows 10 / 11 打造的桌面常駐自適應極簡靈動島**

三段式透明懸浮 · 深淺畫面自動切換 · Win32/DWM 零白框 · YouTube 字幕＋LRCLIB 動態歌詞  
頂端一甩拖放 · 分程式獨立混音 · 神速指令列 · 下載／藍牙／電池 HUD · 待機微時鐘與極簡天氣

![版本](https://img.shields.io/badge/版本-v1.0.1-0f172a?style=flat-square)
![平台](https://img.shields.io/badge/平台-Windows%2010%20%2F%2011-0284c7?style=flat-square)
![授權](https://img.shields.io/badge/授權-MIT-10b981?style=flat-square)
![原生橋接](https://img.shields.io/badge/原生橋接-免安裝%20Python-334155?style=flat-square)

[核心亮點](#-核心亮點) · [視覺展示](#-視覺展示) · [下載與安裝](#-快速下載與安裝) · [技術架構](#-技術棧與架構摘要) · [開發與打包](#-本機開發與打包指令) · [使用手冊](./USER_GUIDE.md) · [常見問題](#-常見問題)

</div>

---

## 專案定位

**PureIsland** 是一套原生整合 Windows 10 / 11 的極簡桌面效率中樞。平時以低調半透明毛玻璃膠囊懸浮於螢幕頂端（亦支援按住自由拖動至任意角落並自動記憶座標），能偵測周圍背景亮度在「**淺色純白**」與「**深色曜石**」雙主題間絲滑切換；需要時一鍵展開即可控制多來源媒體、瀏覽同步完整歌詞與 YouTube 字幕、管理分程式混音、跨視窗拖放檔案、記下待辦便利貼、開啟無漂移番茄鐘與四軌環境音，或隨時按下 `Alt+Space` 呼出神速指令列。

正式安裝版已內建透過 PyInstaller 獨立封裝的 Windows 原生橋接執行檔（`pure-island-bridge.exe`），**開箱即用、無須於電腦另外安裝 Python**。

---

## 核心亮點

- **三段式透明懸浮互動**：收合待機且無動態歌詞與即時提醒時自動柔化為半透明（預設 `48%`，可調 `25%–95%`）；**顯示同步動態歌詞時強制保持清晰不透明**；滑鼠游標移上 `180ms` 恢復清晰不透明並微幅浮起（不搶先彈開，方便滾輪調音量、中鍵靜音、右鍵選單與拖動）；左鍵單擊才平滑展開（亦保留舊版「懸停自動展開」相容設定）。
- **深淺畫面自動切換**：透過 Win32 GDI 僅採樣膠囊外部 `16px` 共 `10` 個像素點（絕不採樣自身），搭配 $L = 0.299R + 0.587G + 0.114B$ 與 `115 / 145` 遲滯區間防閃爍，自動於「淺色純白」與「深色曜石」之間 300ms 平滑過渡（手動鎖定或隱藏時立即停採樣）。
- **Win32 / DWM 零白框透明視窗**：強制清除視窗非客戶端標題列樣式旗標並停用 DWM 非客戶端繪製（`WS_POPUP`、`WS_EX_TOOLWINDOW`、`DWMNCRP_DISABLED`、`NonClientDelta = 0`），歷經聚焦輸入與失焦穿透循環仍零白條殘影。
- **靈動島自由拖動與跨螢幕記憶**：按住收合膠囊或展開態頂部空白列位移超過 `6px` 即可自由拖移至任意角落或延伸螢幕（放開絕不誤觸展開），支援工作區邊界夾緊、頂端正中央寬鬆矩形遲滯磁吸（水平 `±80px`、垂直 `+56px` 吸附）與座標持久化；拖動後自動同步背景亮度採樣座標，並於右鍵選單、系統匣與設定頁提供「重設靈動島位置（置頂置中）」。
- **YouTube 字幕＋LRCLIB 動態歌詞與單一連續播放時鐘**：
  - 自動偵測 Chrome／Edge／Firefox／Brave 等瀏覽器與 YouTube 特徵，智慧清洗 `【Official MV】`、`4K`、`動態歌詞`、`中字`、`- Topic` 等雜訊並雙向組合查詢 **LRCLIB**（本機 120 首 LRU 快取）。
  - 查無時間軸歌詞時，可於背景安全抓取 YouTube 公開字幕（繁體中文優先 → 日文／英文原文字幕 → 自動產生字幕，單次上限 `5000ms`），並支援展開態「**完整歌詞**」面板、來源標籤與點擊任一句直接 Seek 跳轉。
  - 內建單一 `200ms` 連續播放時鐘與 SMTC `last_updated_time` 防回拉機制，徹底避免 Chrome 停滯時間戳造成進度條與歌詞定格；支援同時開啟多個播放器時的極簡來源切換器。
- **頂端一甩拖放感應（NotchDrop 手感）與智慧暫存架**：從螢幕頂端 `48px` 以下按住滑鼠左鍵將檔案往頂端中央一甩，即自動撐開接住並關閉穿透（中途取消 `300ms` 內自動復原）；支援作業系統級原生拖出、剪貼簿 `3` 秒智慧收納、圖片一鍵離線壓縮轉 WebP（清除 EXIF）、文字／網址離線高對比 QR 碼與自動過期清理紀錄。
- **分程式混音、輸出切換與麥克風靜音**：可摺疊「應用程式混音」抽屜獨立調整各軟體音量與靜音，頂部切換系統預設輸出裝置；另支援全域麥克風一鍵靜音（`Alt+Shift+M`）與收合態靜音微警示。
- **神速指令列（`Alt+Space`）**：零 `eval` 遞迴下降安全速算、長度／重量／溫度／容量換算、`#HEX`／`rgb()` 色碼預覽互轉、`t <分鐘>` 秒開倒數、`n <內容>` 秒寫便利貼、媒體控制與模糊功能跳轉。
- **下載進度附身與藍牙／電池 HUD**：以 `fs.watch` 零待機輪詢監看下載資料夾，下載中顯示即時容量與速率，完成後彈出 `4` 秒操作膠囊（開啟／收進暫存架／顯示位置）；整合筆電插拔電源與 `< 15%` 低電量提示，以及藍牙耳機連線電量圓環彈出。
- **待機微時鐘＋極簡天氣**：收合待機且無媒體／計時／下載時預設顯示微時鐘與目前氣溫天氣（支援 IP 自動定位與自訂城市，免 API 金鑰、離線靜默退回純時鐘），並整合多頁互動核取便利貼、無漂移番茄鐘與四軌程序化 Web Audio 環境音。

---

## 視覺展示

| 待機微時鐘＋極簡天氣（淺色純白） | 待機微時鐘＋極簡天氣（深色曜石） |
| :---: | :---: |
| ![待機微時鐘與極簡天氣淺色純白](docs/screenshots/01-idle-clock-weather-light.png) | ![待機微時鐘與極簡天氣深色曜石](docs/screenshots/02-idle-clock-weather-dark.png) |

| 展開態完整同步歌詞（淺色純白） | 多來源切換＋應用程式混音台（深色曜石） |
| :---: | :---: |
| ![展開態完整同步歌詞淺色純白](docs/screenshots/03-full-lyrics-light.png) | ![多來源切換與應用程式混音台深色曜石](docs/screenshots/04-media-mixer-dark.png) |

| 神速指令列與即時速算（淺色純白） | 頂端一甩拖放接住（深色曜石） |
| :---: | :---: |
| ![神速指令列淺色純白](docs/screenshots/05-command-bar-light.png) | ![頂端一甩拖放接住深色曜石](docs/screenshots/06-drag-approach-dark.png) |

---

## 快速下載與安裝

### 系統需求
- **作業系統**：Windows 10 / 11（64 位元）
- **執行環境**：免安裝 Python（安裝包已內嵌獨立原生橋接執行檔）

### 安裝步驟
1. 前往 **[GitHub Releases（v1.0.1）](https://github.com/bilibili0812/PureIsland/releases/latest)** 頁面，下載正式安裝檔 **[PureIsland-Setup-1.0.1.exe](https://github.com/bilibili0812/PureIsland/releases/download/v1.0.1/PureIsland-Setup-1.0.1.exe)**。
2. 執行安裝檔並依繁體中文精靈指示完成安裝（預設安裝至目前使用者目錄，免系統管理員權限，並自動建立桌面與「開始」功能表捷徑）。
3. 啟動後，靈動島會出現在螢幕頂端正中央，右下角 Windows 系統匣也會常駐 PureIsland 圖示。

> **關於 Windows SmartScreen 提醒**：  
> 本專案為個人獨立建置之開源工具，尚未掛載商用 EV 程式碼簽章憑證。首次執行安裝檔時若出現「**Windows 已保護您的電腦**」警示，請點擊「**其他資訊**」→「**仍要執行**」即可順利安裝。

> **資料保留說明**：解除安裝或覆蓋升級時，系統會保留 `%APPDATA%\pure-island` 中的便利貼、暫存架紀錄、專注統計與自訂快捷鍵設定。

---

## 技術棧與架構摘要

| 層級 | 採用技術與核心模組 |
| --- | --- |
| **桌面框架** | Electron 35 + electron-vite 3 + electron-builder（NSIS 繁體中文安裝程式） |
| **渲染層介面** | React 19 + TypeScript 5.7 + Tailwind CSS 3 + Framer Motion 12 + Lucide Icons + `qrcode` |
| **資料驗證與通訊** | `zod` 全通道強型別驗證、`contextBridge` 嚴格隔離、UTF-8 NDJSON 雙向串流 |
| **Windows 原生橋接** | Python 3.12（`native-bridge/bridge.py`，以 PyInstaller `--onedir --noconsole` 獨立封裝為 `pure-island-bridge.exe`）<br>整合 WinRT SMTC、WASAPI Loopback 8 頻段 FFT（PyAudioWPatch + NumPy）、Core Audio（`pycaw` + `comtypes` + `IPolicyConfig`）、Win32/DWM 無白框補丁、GDI 背景亮度採樣、頂端一甩拖放、`GetSystemPowerStatus`、SetupAPI 藍牙電量、`psutil` 遙測與 Pillow 離線 WebP 轉檔 |
| **主程序背景服務** | `lyricsService`（LRCLIB＋LRU 快取）、`youtubeSubtitleService`、`weatherService`、`downloadWatcherService`、`clipboardService`、`shelfService`、`notesTimerService`、`settingsService` |
| **自動化測試** | Vitest 3 單元測試 + Playwright Electron 端對端與雙主題截圖驗收 |

### 關鍵目錄結構

```text
PureIsland/
├─ src/
│  ├─ main/            # Electron 主程序服務（視窗管理、歌詞／字幕、天氣、下載、暫存架、IPC）
│  ├─ preload/         # 安全隔離預載橋接（contextBridge）
│  ├─ renderer/        # React 19 介面元件與互動鉤子
│  └─ shared/          # 共用型別、狀態機、播放時鐘、標題清洗、拖動夾緊、速算與主題引擎
├─ native-bridge/      # Windows 原生橋接 Python 原始碼與建置腳本
├─ scripts/            # 原生橋接封裝、實機探測、圖示生成與無白框壓測腳本
├─ tests/              # Vitest 單元測試與 Playwright Electron E2E 測試
├─ docs/screenshots/   # README 精選展示截圖
├─ USER_GUIDE.md       # 完整使用說明與操作手冊
└─ ARCHITECTURE.md     # 系統分層架構說明書
```

---

## 本機開發與打包指令

```powershell
# 1. 安裝 Node.js 相依套件
npm install

# 2. 建立 Python 虛擬環境並安裝 Windows 原生橋接相依套件
npm run bridge:setup

# 3. 實機探測原生橋接（非模擬模式）
npm run bridge:probe

# 4. 啟動開發模式（連動真實 Windows 媒體與音訊）
npm run dev

#    或啟動決定性繁體中文模擬模式（無播放媒體時預覽全部功能）
npm run dev:mock

# 5. 封裝獨立原生橋接執行檔（免本機 Python）並實機探測
npm run bridge:build
npm run bridge:probe -- --packaged-bridge

# 6. 執行型別檢查、Lint、單元測試、建置與端對端測試
npm run typecheck
npm run lint
npm run test:unit
npm run build
npm run test:e2e

# 7. 完整打包 Windows NSIS 正式安裝檔（輸出至 dist/PureIsland-Setup-1.0.1.exe）
npm run package:installer
```

---

## 完整文件

- **[USER_GUIDE.md](./USER_GUIDE.md)**：完整操作手冊、三段式互動心法、神速指令列語法速查表、預設全域／內部快捷鍵與排解指南
- **[ARCHITECTURE.md](./ARCHITECTURE.md)**：系統分層架構圖、各模組職責與安全隔離規範
- **[native-bridge/README.md](./native-bridge/README.md)**：Windows 原生橋接開發與相依說明

---

## 常見問題

**Q1：如何暫時隱藏或完全結束 PureIsland？**  
可從「收合膠囊右鍵選單」、「展開態右上角電源按鈕」、「設定頁底部固定操作列」或「Windows 右下角系統匣」選擇暫時隱藏或結束；暫時隱藏後隨時按下全域快捷鍵（預設 `Alt+Shift+Space`）即可喚回。

**Q2：播放 YouTube 時沒有抓到歌詞或字幕怎麼辦？**  
請確認已開啟「設定 → 外觀與互動」中的「收合態同步動態歌詞」與「YouTube 查無歌詞時嘗試抓取影片字幕」；若仍無顯示，請至「設定 → 系統診斷」確認橋接狀態為「SMTC 與 WASAPI 已連線」或點擊「重連橋接」。

**Q3：拖動靈動島後想回到螢幕頂端正中央怎麼操作？**  
拖近頂端正中央寬鬆矩形磁吸帶（水平 `±80px`、垂直 `+56px`）會自動磁吸對齊，亦可於「收合膠囊右鍵選單」、「系統匣右鍵選單」或「設定 → 外觀與互動」點擊「**重設靈動島位置（置頂置中）**」一鍵歸位。

**Q4：執行安裝檔時防毒軟體提示或出現 SmartScreen 警示？**  
因個人專案尚未購買商用程式碼簽章憑證，首次執行可能出現「其他資訊 → 仍要執行」提示；若特定防毒軟體誤攔 `resources\native-bridge\pure-island-bridge\pure-island-bridge.exe`，將 PureIsland 安裝資料夾加入排除清單即可。

---

## 授權聲明

本專案採用 **[MIT License](./LICENSE)** 開源授權條款。歡迎自由使用、修改與散佈，使用時請保留原授權聲明。
