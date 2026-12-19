"""
PureIsland 實機打包版互動壓力與無白框像素級驗收腳本：
1. 在螢幕頂端後方建立純深色背景視窗（#12161E），排除白色背景干擾。
2. 直接啟動打包版 dist/win-unpacked/PureIsland.exe（非模擬模式）。
3. 模擬真實使用者互動序列：
   滑鼠移入膠囊 -> 滾輪調音量 -> 左鍵點擊展開 -> 點擊便利貼分頁與輸入框並打字（取得 OS 焦點）
   -> 點擊外部深色背景（失焦觸發 WM_NCACTIVATE 與點擊穿透、自動收合）-> 重複 3 輪互動循環。
4. 實拍互動中與互動後的 Windows 11 桌面截圖，針對視窗頂部左側透明區（x=左緣+10..120, y=2..26）
   執行像素亮度斷言（平均亮度必須 < 80，且不得有任何白條行 > 100），
   並同時驗證 Win32 樣式旗標、NonClientDelta == 0 與原生 bridge.py 正常運行。
"""

from __future__ import annotations

import ctypes
from ctypes import Structure, byref, c_int, c_long, c_uint, wintypes
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import tkinter as tk
import psutil
from PIL import Image, ImageGrab

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

PROJECT_ROOT = Path(__file__).resolve().parent.parent
EXE_PATH = PROJECT_ROOT / "dist" / "win-unpacked" / "PureIsland.exe"
OUT_DIR = PROJECT_ROOT / "tests" / "e2e" / "screenshots"

user32 = ctypes.windll.user32

# 啟用 Per-Monitor V2 DPI 感知，確保像素座標完全一致
try:
    user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
except Exception:
    try:
        user32.SetProcessDPIAware()
    except Exception:
        pass


class RECT(Structure):
    _fields_ = [
        ("left", c_long),
        ("top", c_long),
        ("right", c_long),
        ("bottom", c_long),
    ]


class DarkBackdropThread(threading.Thread):
    """在螢幕頂端正中央後方放置純深色（#12161E）實心視窗作為對照背景"""

    def __init__(self, x: int, y: int, width: int, height: int) -> None:
        super().__init__(daemon=True)
        self.x = x
        self.y = y
        self.width = width
        self.height = height
        self.ready = threading.Event()
        self.stop_req = threading.Event()
        self.hwnd: int = 0

    def run(self) -> None:
        root = tk.Tk()
        root.overrideredirect(True)
        root.configure(bg="#12161E")
        root.geometry(f"{self.width}x{self.height}+{self.x}+{self.y}")
        # 先短暫置頂以越過背景視窗，再立即降回一般層最上方（HWND_NOTOPMOST），
        # 確保點擊對照背景時絕不會蓋住 HWND_TOPMOST 的 PureIsland
        root.attributes("-topmost", True)
        root.update_idletasks()
        root.update()
        root.attributes("-topmost", False)
        root.lift()
        root.update()
        self.hwnd = int(root.winfo_id())
        self.ready.set()

        while not self.stop_req.is_set():
            try:
                root.update()
            except Exception:
                break
            time.sleep(0.03)
        try:
            root.destroy()
        except Exception:
            pass

    def close(self) -> None:
        self.stop_req.set()


def find_electron_main_hwnd(pid: int) -> int:
    """依行程 PID 枚舉可見的 PureIsland 主視窗 HWND（不依賴視窗標題）"""
    found: list[tuple[int, int]] = []
    EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def callback(hwnd: int, _lparam: int) -> bool:
        if not user32.IsWindowVisible(hwnd):
            return True
        win_pid = wintypes.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, byref(win_pid))
        if int(win_pid.value) != pid:
            return True
        rect = RECT()
        if user32.GetWindowRect(hwnd, byref(rect)):
            w = rect.right - rect.left
            h = rect.bottom - rect.top
            if w >= 400 and h >= 300:
                found.append((int(hwnd), w * h))
        return True

    user32.EnumWindows(EnumWindowsProc(callback), 0)
    if not found:
        return 0
    found.sort(key=lambda item: item[1], reverse=True)
    return found[0][0]


def get_window_dpi_scale(hwnd: int) -> float:
    try:
        dpi = int(user32.GetDpiForWindow(wintypes.HWND(hwnd)))
        if dpi > 0:
            return dpi / 96.0
    except Exception:
        pass
    return 1.0


def move_mouse(x: int, y: int) -> None:
    user32.SetCursorPos(int(x), int(y))


def left_click(x: int, y: int) -> None:
    move_mouse(x, y)
    time.sleep(0.06)
    MOUSEEVENTF_LEFTDOWN = 0x0002
    MOUSEEVENTF_LEFTUP = 0x0004
    user32.mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
    time.sleep(0.04)
    user32.mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)


def scroll_wheel(x: int, y: int, delta: int = 120) -> None:
    move_mouse(x, y)
    time.sleep(0.05)
    MOUSEEVENTF_WHEEL = 0x0800
    user32.mouse_event(MOUSEEVENTF_WHEEL, 0, 0, int(delta), 0)


def type_ascii(text: str) -> None:
    KEYEVENTF_KEYUP = 0x0002
    for ch in text:
        vk = ord(ch.upper())
        user32.keybd_event(vk, 0, 0, 0)
        time.sleep(0.02)
        user32.keybd_event(vk, 0, KEYEVENTF_KEYUP, 0)
        time.sleep(0.02)


def measure_region_luminance(img: Image.Image, x1: int, y1: int, x2: int, y2: int) -> tuple[float, float, tuple[float, float, float]]:
    """回傳指定矩形的 (平均感知亮度, 單列最大平均亮度, 平均 RGB)"""
    w, h = img.size
    cx1 = max(0, min(w - 1, x1))
    cy1 = max(0, min(h - 1, y1))
    cx2 = max(cx1 + 1, min(w, x2))
    cy2 = max(cy1 + 1, min(h, y2))

    crop = img.crop((cx1, cy1, cx2, cy2)).convert("RGB")
    cw, ch = crop.size
    pixels = list(
        crop.get_flattened_data() if hasattr(crop, "get_flattened_data") else crop.getdata()
    )
    total = len(pixels)
    if total == 0:
        return 255.0, 255.0, (255.0, 255.0, 255.0)

    avg_r = sum(p[0] for p in pixels) / total
    avg_g = sum(p[1] for p in pixels) / total
    avg_b = sum(p[2] for p in pixels) / total
    avg_lum = 0.299 * avg_r + 0.587 * avg_g + 0.114 * avg_b

    max_row_lum = 0.0
    for row in range(ch):
        row_px = pixels[row * cw : (row + 1) * cw]
        row_lum = sum(0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2] for p in row_px) / len(row_px)
        if row_lum > max_row_lum:
            max_row_lum = row_lum

    return round(avg_lum, 2), round(max_row_lum, 2), (round(avg_r, 1), round(avg_g, 1), round(avg_b, 1))


def main() -> int:
    if not EXE_PATH.exists():
        print(f"[失敗] 找不到打包執行檔：{EXE_PATH}")
        return 1

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    screen_w = int(user32.GetSystemMetrics(0)) or 1920
    backdrop_w = 1040
    backdrop_h = 640
    backdrop_x = max(0, (screen_w - backdrop_w) // 2)
    backdrop = DarkBackdropThread(backdrop_x, 0, backdrop_w, backdrop_h)
    backdrop.start()
    backdrop.ready.wait(timeout=4.0)
    time.sleep(0.35)

    user_data = tempfile.mkdtemp(prefix="pureisland-stress-verify-")
    env = os.environ.copy()
    env.pop("PUREISLAND_MOCK_MEDIA", None)
    env.pop("PUREISLAND_TEST_MODE", None)

    print(f"[實機壓力驗收] 啟動打包版：{EXE_PATH}")
    proc = subprocess.Popen([str(EXE_PATH), f"--user-data-dir={user_data}"], env=env)

    try:
        hwnd = 0
        for _ in range(60):
            time.sleep(0.2)
            hwnd = find_electron_main_hwnd(proc.pid)
            if hwnd:
                break

        if not hwnd:
            print("[失敗] 12 秒內找不到可見的 PureIsland 主視窗")
            return 1

        # 等待原生 Python bridge.py 連線並套用 Win32/DWM 無框補丁
        time.sleep(2.5)

        # 確保深色對照背景位於一般視窗最上層、且嚴格低於 HWND_TOPMOST 的 PureIsland
        if backdrop.hwnd:
            SWP_NOMOVE = 0x0002
            SWP_NOSIZE = 0x0001
            SWP_NOACTIVATE = 0x0010
            HWND_TOPMOST = -1
            HWND_NOTOPMOST = -2
            user32.SetWindowPos(
                wintypes.HWND(backdrop.hwnd),
                wintypes.HWND(HWND_NOTOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            )
            user32.SetWindowPos(
                wintypes.HWND(hwnd),
                wintypes.HWND(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            )
            time.sleep(0.15)

        wrect = RECT()
        user32.GetWindowRect(hwnd, byref(wrect))
        scale = get_window_dpi_scale(hwnd)
        w_w = wrect.right - wrect.left
        w_h = wrect.bottom - wrect.top
        center_x = wrect.left + w_w // 2
        capsule_y = wrect.top + int(round(28 * scale))
        outside_dark_x = max(backdrop_x + 40, wrect.left - 80)
        outside_dark_y = wrect.top + int(round(180 * scale))

        print(f"[資訊] HWND={hex(hwnd)} DPI縮放={scale:.2f} 視窗位置=({wrect.left},{wrect.top}) 尺寸={w_w}x{w_h}")

        # 階段 1：滑鼠移入收合膠囊 -> 滾輪調音量
        print("[步驟 1/4] 滑鼠移入收合膠囊並滾動滾輪調整音量...")
        scroll_wheel(center_x, capsule_y, 120)
        time.sleep(0.18)
        scroll_wheel(center_x, capsule_y, -120)
        time.sleep(1.5)  # 等待 1.2s 音量 HUD 自然退場

        # 階段 2：左鍵點擊展開 -> 切換便利貼分頁 -> 點擊輸入框打字（取得真實 OS 焦點）
        print("[步驟 2/4] 點擊展開靈動島、切換至便利貼並輸入文字取得 OS 焦點...")
        left_click(center_x, capsule_y)
        time.sleep(0.55)

        # 點擊頂部導覽列「便利貼」分頁（約視窗寬度 32.5%、頂部 38px）
        notes_tab_x = wrect.left + int(round(w_w * 0.325))
        notes_tab_y = wrect.top + int(round(w_h * 0.085))
        left_click(notes_tab_x, notes_tab_y)
        time.sleep(0.45)

        # 點擊便利貼文字輸入區並送出鍵盤輸入，強制觸發 OS 視窗焦點與 WM_NCACTIVATE
        notes_editor_y = wrect.top + int(round(w_h * 0.42))
        left_click(center_x, notes_editor_y)
        time.sleep(0.25)
        type_ascii("PUREISLAND")
        time.sleep(0.35)
        fg_during_notes = int(user32.GetForegroundWindow())
        focused_notes_ok = fg_during_notes == hwnd
        print(f"  • 便利貼輸入聚焦檢查：GetForegroundWindow={hex(fg_during_notes)} == PureIsland({hex(hwnd)}) -> {focused_notes_ok}")

        # 實拍展開且取得焦點時的真實 Windows 11 桌面畫面
        expanded_shot_path = OUT_DIR / "win11-stress-expanded-focused.png"
        expanded_img = ImageGrab.grab(bbox=(wrect.left, wrect.top, wrect.right, wrect.bottom))
        expanded_img.save(expanded_shot_path)

        # 階段 3：點擊外部深色背景（觸發失焦 WM_NCACTIVATE(FALSE)、點擊穿透與自動收合），並重複 3 輪互動循環
        print("[步驟 3/4] 點擊膠囊外深色背景失焦並重複切換穿透／展開 3 輪...")
        left_click(outside_dark_x, outside_dark_y)
        time.sleep(0.65)
        fg_after_blur = int(user32.GetForegroundWindow())
        blurred_ok = fg_after_blur != hwnd
        print(f"  • 失焦檢查：GetForegroundWindow={hex(fg_after_blur)} != PureIsland({hex(hwnd)}) -> {blurred_ok}")

        for cycle in range(1, 4):
            move_mouse(center_x, capsule_y)
            time.sleep(0.18)
            scroll_wheel(center_x, capsule_y, 120)
            time.sleep(0.2)
            left_click(center_x, capsule_y)
            time.sleep(0.45)
            # 在展開態內點擊取得焦點
            left_click(center_x, wrect.top + int(round(120 * scale)))
            time.sleep(0.25)
            # 點擊外部深色背景使視窗失焦、切回點擊穿透並自動收合
            left_click(outside_dark_x, outside_dark_y)
            time.sleep(0.55)
            print(f"  • 完成第 {cycle}/3 輪「移入 → 滾輪 → 展開聚焦 → 外部點擊失焦收合」循環")

        # 靜待音量 HUD 與收合動畫完全落地
        time.sleep(1.3)

        # 階段 4：重新讀取 Win32 樣式與實拍互動完成後的桌面畫面並執行像素斷言
        print("[步驟 4/4] 檢查 Win32/DWM 樣式旗標與頂部透明區像素亮度...")
        GWL_STYLE = -16
        GWL_EXSTYLE = -20
        is_64bit = ctypes.sizeof(ctypes.c_void_p) == 8
        get_long = user32.GetWindowLongPtrW if is_64bit else user32.GetWindowLongW
        get_long.argtypes = [wintypes.HWND, c_int]
        get_long.restype = ctypes.c_ssize_t

        style = int(get_long(wintypes.HWND(hwnd), GWL_STYLE)) & 0xFFFFFFFF
        exstyle = int(get_long(wintypes.HWND(hwnd), GWL_EXSTYLE)) & 0xFFFFFFFF

        title_buf = ctypes.create_unicode_buffer(128)
        user32.GetWindowTextW(hwnd, title_buf, 128)
        win_title = title_buf.value

        user32.GetWindowRect(hwnd, byref(wrect))
        crect = RECT()
        user32.GetClientRect(hwnd, byref(crect))
        w_w = wrect.right - wrect.left
        w_h = wrect.bottom - wrect.top
        c_w = crect.right - crect.left
        c_h = crect.bottom - crect.top
        dx = w_w - c_w
        dy = w_h - c_h

        WS_CAPTION = 0x00C00000
        WS_THICKFRAME = 0x00040000
        WS_BORDER = 0x00800000
        WS_DLGFRAME = 0x00400000
        WS_SYSMENU = 0x00080000
        WS_POPUP = 0x80000000
        WS_EX_TOOLWINDOW = 0x00000080

        has_caption = bool(style & WS_CAPTION)
        has_thick = bool(style & WS_THICKFRAME)
        has_border = bool(style & WS_BORDER)
        has_dlgframe = bool(style & WS_DLGFRAME)
        has_sysmenu = bool(style & WS_SYSMENU)
        has_popup = bool(style & WS_POPUP)
        has_toolwindow = bool(exstyle & WS_EX_TOOLWINDOW)

        # 擷取互動完成後（收合態）的真實 Windows 11 桌面截圖
        after_shot_path = OUT_DIR / "win11-stress-after-interactions.png"
        after_img = ImageGrab.grab(bbox=(wrect.left, wrect.top, wrect.right, wrect.bottom))
        after_img.save(after_shot_path)

        # 檢查條件：
        # 1. 收合態互動後：視窗左緣 + 10..120px, y = 2..26px（膠囊本體左側之外的透明視窗頂部）
        after_lum, after_max_row, after_rgb = measure_region_luminance(after_img, 10, 2, 120, 26)
        # 2. 展開取得焦點當下：視窗左緣 + 4..28px, y = 2..26px（展開膠囊左側之外的透明視窗頂部）
        exp_lum, exp_max_row, exp_rgb = measure_region_luminance(expanded_img, 4, 2, 28, 26)

        # 檢查子程序原生橋接（封裝版應啟動獨立 pure-island-bridge.exe，無需系統 python）
        p = psutil.Process(proc.pid)
        children = p.children(recursive=True)
        standalone_bridge_procs = [
            c.cmdline()
            for c in children
            if any("pure-island-bridge.exe" in arg.lower() for arg in (c.cmdline() or []))
        ]
        legacy_bridge_procs = [
            c.cmdline()
            for c in children
            if any("bridge.py" in arg.lower() for arg in (c.cmdline() or []))
        ]
        bridge_procs = standalone_bridge_procs or legacy_bridge_procs

        print("\n=== PureIsland 打包版實機互動後驗收報告 ===")
        print(f"• Win32 視窗標題：'{win_title}'（應為空字串）")
        print(f"• GWL_STYLE={hex(style)} GWL_EXSTYLE={hex(exstyle)}")
        print(
            f"• 樣式旗標：WS_POPUP={has_popup} WS_EX_TOOLWINDOW={has_toolwindow} "
            f"WS_CAPTION={has_caption} WS_THICKFRAME={has_thick} WS_BORDER={has_border} "
            f"WS_DLGFRAME={has_dlgframe} WS_SYSMENU={has_sysmenu}"
        )
        print(f"• NonClientDelta：dx={dx} dy={dy}（Window={w_w}x{w_h}, Client={c_w}x{c_h}）")
        print(
            f"• [展開聚焦當下] 頂部左側透明區 (x=4..28, y=2..26)："
            f"RGB={exp_rgb} 平均亮度={exp_lum} 最大單列亮度={exp_max_row}（要求 < 80）"
        )
        print(
            f"• [3輪互動收合後] 頂部左側透明區 (x=10..120, y=2..26)："
            f"RGB={after_rgb} 平均亮度={after_lum} 最大單列亮度={after_max_row}（要求 < 80）"
        )
        print(
            f"• 原生橋接子程序數：{len(bridge_procs)}（獨立 pure-island-bridge.exe={len(standalone_bridge_procs)}）"
        )
        for cmd in bridge_procs:
            print(f"  - 啟動命令：{cmd}")
        print(f"• 實拍截圖已存檔：\n  - {expanded_shot_path}\n  - {after_shot_path}")

        failures: list[str] = []
        if win_title != "":
            failures.append(f"視窗標題不為空：{win_title!r}")
        if has_caption or has_thick or has_border or has_dlgframe or has_sysmenu:
            failures.append("仍殘留非客戶端標題列或邊框樣式旗標")
        if not has_popup or not has_toolwindow:
            failures.append("未套用 WS_POPUP 與 WS_EX_TOOLWINDOW")
        if dx != 0 or dy != 0:
            failures.append(f"NonClientDelta 非零（dx={dx}, dy={dy}）")
        if after_lum >= 80.0 or after_max_row >= 100.0:
            failures.append(
                f"互動後頂部左側區域偵測到白色標題列殘影！（平均亮度={after_lum}, 最大單列亮度={after_max_row}）"
            )
        if exp_lum >= 80.0 or exp_max_row >= 100.0:
            failures.append(
                f"展開取得焦點當下頂部左側區域偵測到白條殘影！（平均亮度={exp_lum}, 最大單列亮度={exp_max_row}）"
            )
        if not focused_notes_ok:
            failures.append("互動流程未能讓 PureIsland 實際取得 OS 前景焦點")
        if not blurred_ok:
            failures.append("點擊外部背景未能讓 PureIsland 實際失焦觸發 WM_NCACTIVATE")
        if len(standalone_bridge_procs) < 1:
            failures.append("打包版未啟動獨立封裝的 pure-island-bridge.exe")

        if failures:
            print("\n[未通過] 實機互動驗收失敗項目：")
            for item in failures:
                print(f"  ✗ {item}")
            return 2

        print("\n[通過] 打包版歷經滾輪、點擊、便利貼聚焦輸入、失焦穿透與 3 輪循環後，頂部零白條殘影！")
        return 0
    finally:
        try:
            p = psutil.Process(proc.pid)
            for ch in p.children(recursive=True):
                ch.kill()
            p.kill()
            proc.wait(timeout=5)
        except Exception:
            pass
        backdrop.close()
        backdrop.join(timeout=2.0)
        shutil.rmtree(user_data, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
