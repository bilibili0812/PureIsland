"""
PureIsland 實機真實 Windows 滑鼠拖動與磁吸歸位驗收腳本：
1. 直接啟動重新打包後的 dist/win-unpacked/PureIsland.exe（非模擬模式）。
2. 記錄真實螢幕縮放倍率（shcore.GetScaleFactorForMonitor 與視窗實體尺寸推算值）與初始 GetWindowRect。
3. 以 Win32 真實滑鼠輸入（SetCursorPos + mouse_event）執行三大關鍵斷言：
   (a) 跟手度與零膨脹：分步往右下拖動 300px，於 100px、200px、300px 斷言
       |(視窗位移) - (游標位移)| <= 4 實體像素，且視窗寬高漂移 <= 4 實體像素。
   (b) 放開零瞬移：鬆開左鍵等待 300ms，斷言放開前後視窗座標差異 <= 2 實體像素。
   (c) 真實磁吸歸位：重新按住膠囊拖回頂端正中央偏左 65 DIP、偏下 40 DIP 處確認磁吸對齊，
       放開等待 350ms 後斷言精準停回預設頂端置中座標（誤差 <= 2 實體像素）。
"""

from __future__ import annotations

import ctypes
from ctypes import Structure, byref, c_int, c_long, wintypes
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import psutil

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

PROJECT_ROOT = Path(__file__).resolve().parent.parent
EXE_PATH = PROJECT_ROOT / "dist" / "win-unpacked" / "PureIsland.exe"

user32 = ctypes.windll.user32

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


class POINT(Structure):
    _fields_ = [
        ("x", c_long),
        ("y", c_long),
    ]


def find_electron_main_hwnd(pid: int) -> int:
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
            if w >= 300 and h >= 200:
                found.append((int(hwnd), w * h))
        return True

    user32.EnumWindows(EnumWindowsProc(callback), 0)
    if not found:
        return 0
    found.sort(key=lambda item: item[1], reverse=True)
    return found[0][0]


def get_win_rect(hwnd: int) -> tuple[int, int, int, int]:
    rect = RECT()
    user32.GetWindowRect(wintypes.HWND(hwnd), byref(rect))
    return int(rect.left), int(rect.top), int(rect.right - rect.left), int(rect.bottom - rect.top)


def get_cursor_pos() -> tuple[int, int]:
    pt = POINT()
    user32.GetCursorPos(byref(pt))
    return int(pt.x), int(pt.y)


def detect_monitor_scale(hwnd: int, phys_width: int) -> float:
    try:
        shcore = ctypes.windll.shcore
        hmon = user32.MonitorFromWindow(wintypes.HWND(hwnd), 2)
        sf = c_int(100)
        if hmon and shcore.GetScaleFactorForMonitor(wintypes.HMONITOR(hmon), byref(sf)) == 0:
            if sf.value >= 100:
                return float(sf.value) / 100.0
    except Exception:
        pass
    if phys_width > 560:
        return round(phys_width / 560.0, 2)
    return 1.0


def move_smooth(x0: int, y0: int, x1: int, y1: int, step_px: int = 10, delay_sec: float = 0.014) -> None:
    dx = x1 - x0
    dy = y1 - y0
    dist = max(abs(dx), abs(dy))
    steps = max(1, int((dist + step_px - 1) // step_px))
    for i in range(1, steps + 1):
        nx = int(round(x0 + dx * i / steps))
        ny = int(round(y0 + dy * i / steps))
        user32.SetCursorPos(nx, ny)
        time.sleep(delay_sec)


def main() -> int:
    if not EXE_PATH.exists():
        print(f"[錯誤] 找不到打包執行檔：{EXE_PATH}")
        return 1

    user_data_dir = Path(tempfile.mkdtemp(prefix="pureisland-real-drag-"))
    orig_cursor = get_cursor_pos()
    proc: subprocess.Popen[bytes] | None = None
    failures: list[str] = []

    try:
        print(f"[實機拖動驗收] 啟動打包版：{EXE_PATH}")
        proc = subprocess.Popen(
            [str(EXE_PATH), "--test-mode", f"--user-data-dir={user_data_dir}"],
            cwd=str(EXE_PATH.parent),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        hwnd = 0
        deadline = time.monotonic() + 15.0
        while time.monotonic() < deadline:
            hwnd = find_electron_main_hwnd(proc.pid)
            if hwnd:
                break
            time.sleep(0.25)

        if not hwnd:
            print("[錯誤] 無法取得 PureIsland 主視窗 HWND")
            return 1

        time.sleep(1.5)
        x0, y0, w0, h0 = get_win_rect(hwnd)
        scale = detect_monitor_scale(hwnd, w0)
        phys_scale = w0 / 560.0
        print(
            f"[基準] HWND={hex(hwnd)} shcoreScale={scale:.2f} physWidthScale={phys_scale:.2f} "
            f"初始矩形=({x0}, {y0}, {w0}x{h0})"
        )

        # 收合膠囊位於視窗頂部正中央（邏輯 y=10..46）
        grab_x0 = int(round(x0 + w0 / 2.0))
        grab_y0 = int(round(y0 + 28 * scale))

        user32.SetCursorPos(grab_x0, grab_y0)
        time.sleep(0.25)
        win_start = get_win_rect(hwnd)
        cur_start = get_cursor_pos()
        user32.mouse_event(0x0002, 0, 0, 0, 0)  # LEFTDOWN
        time.sleep(0.08)

        # (a) 分步往右下方拖動 300px，檢查 100px / 200px / 300px 三個檢查點
        prev_x, prev_y = grab_x0, grab_y0
        for checkpoint in (100, 200, 300):
            target_x = grab_x0 + checkpoint
            target_y = grab_y0 + checkpoint
            move_smooth(prev_x, prev_y, target_x, target_y, step_px=10, delay_sec=0.016)
            time.sleep(0.08)
            prev_x, prev_y = target_x, target_y

            cur_now = get_cursor_pos()
            win_now = get_win_rect(hwnd)
            dc_x = cur_now[0] - cur_start[0]
            dc_y = cur_now[1] - cur_start[1]
            dw_x = win_now[0] - win_start[0]
            dw_y = win_now[1] - win_start[1]
            err_x = dw_x - dc_x
            err_y = dw_y - dc_y
            size_dw = win_now[2] - w0
            size_dh = win_now[3] - h0
            print(
                f"[跟手檢查 {checkpoint:3d}px] cur={cur_now} dc=({dc_x:+d},{dc_y:+d}) "
                f"win={win_now} dw=({dw_x:+d},{dw_y:+d}) err=({err_x:+d},{err_y:+d}) "
                f"sizeDelta=({size_dw:+d},{size_dh:+d})"
            )
            if abs(err_x) > 4 or abs(err_y) > 4:
                failures.append(f"{checkpoint}px 跟手誤差超標：err=({err_x:+d}, {err_y:+d}) 要求 ±4 px")
            if abs(size_dw) > 4 or abs(size_dh) > 4:
                failures.append(f"{checkpoint}px 視窗尺寸膨脹：sizeDelta=({size_dw:+d}, {size_dh:+d}) 要求 ±4 px")

        # (b) 鬆開左鍵並確認放開前後零瞬移（<= 2px）
        pre_up = get_win_rect(hwnd)
        user32.mouse_event(0x0004, 0, 0, 0, 0)  # LEFTUP
        time.sleep(0.32)
        post_up = get_win_rect(hwnd)
        jump_x = post_up[0] - pre_up[0]
        jump_y = post_up[1] - pre_up[1]
        print(
            f"[放開檢查] PRE_UP={pre_up} POST_UP={post_up} "
            f"jump=({jump_x:+d},{jump_y:+d}) sizeDelta=({post_up[2]-w0:+d},{post_up[3]-h0:+d})"
        )
        if abs(jump_x) > 2 or abs(jump_y) > 2:
            failures.append(f"放開瞬間發生瞬移：jump=({jump_x:+d}, {jump_y:+d}) 要求 ±2 px")
        if abs(post_up[2] - w0) > 2 or abs(post_up[3] - h0) > 2:
            failures.append(f"放開後視窗尺寸變化：({post_up[2]-w0:+d}, {post_up[3]-h0:+d}) 要求 ±2 px")

        # (c) 重新抓起膠囊，拖回頂端正中央偏左 65 DIP、偏下 40 DIP（舊 52/38 帶外、新 80/56 帶內）確認磁吸歸位
        regrab_x = int(round(post_up[0] + post_up[2] / 2.0))
        regrab_y = int(round(post_up[1] + 28 * scale))
        snap_offset_dx_dip = -65
        snap_offset_dy_dip = 40
        snap_target_x = grab_x0 + int(round(snap_offset_dx_dip * phys_scale))
        snap_target_y = grab_y0 + int(round(snap_offset_dy_dip * phys_scale))

        user32.SetCursorPos(regrab_x, regrab_y)
        time.sleep(0.22)
        user32.mouse_event(0x0002, 0, 0, 0, 0)  # LEFTDOWN
        time.sleep(0.08)
        move_smooth(regrab_x, regrab_y, snap_target_x, snap_target_y, step_px=12, delay_sec=0.016)
        time.sleep(0.12)
        snap_pre = get_win_rect(hwnd)
        user32.mouse_event(0x0004, 0, 0, 0, 0)  # LEFTUP
        time.sleep(0.35)
        snap_post = get_win_rect(hwnd)

        snap_pre_err = (snap_pre[0] - x0, snap_pre[1] - y0)
        snap_post_err = (snap_post[0] - x0, snap_post[1] - y0)
        print(
            f"[磁吸檢查] 偏移=({snap_offset_dx_dip} DIP, +{snap_offset_dy_dip} DIP) "
            f"目標游標=({snap_target_x},{snap_target_y}) "
            f"SNAP_PRE={snap_pre} err={snap_pre_err} | "
            f"SNAP_POST={snap_post} err={snap_post_err}"
        )
        if abs(snap_pre_err[0]) > 2 or abs(snap_pre_err[1]) > 2:
            failures.append(f"拖回頂端正中央附近時未進入磁吸：SNAP_PRE err={snap_pre_err} 要求 ±2 px")
        if abs(snap_post_err[0]) > 2 or abs(snap_post_err[1]) > 2:
            failures.append(f"放開後未精準歸位頂端正中央：SNAP_POST err={snap_post_err} 要求 ±2 px")

        if failures:
            print("\n[失敗] 實機真實滑鼠拖動驗收未通過：")
            for item in failures:
                print(f"  - {item}")
            return 1

        print("\n[通過] 實機真實滑鼠拖動跟手度、零膨脹、放開零瞬移與頂端磁吸歸位全數通過！")
        return 0
    finally:
        if proc is not None:
            try:
                parent = psutil.Process(proc.pid)
                children = parent.children(recursive=True)
                for c in children:
                    try:
                        c.terminate()
                    except (psutil.NoSuchProcess, psutil.AccessDenied):
                        pass
                parent.terminate()
                _, alive = psutil.wait_procs([parent, *children], timeout=4.0)
                for p in alive:
                    try:
                        p.kill()
                    except (psutil.NoSuchProcess, psutil.AccessDenied):
                        pass
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                pass
        finally_cursor = orig_cursor
        try:
            user32.SetCursorPos(finally_cursor[0], finally_cursor[1])
        except Exception:
            pass
        shutil.rmtree(user_data_dir, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
