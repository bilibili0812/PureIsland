"""
PureIsland 長時穩定度、Win32 GDI／USER／Handle 防漏與 CPU 待機壓測腳本：
1. 啟動打包版 dist/win-unpacked/PureIsland.exe（非模擬模式，真實配對獨立 pure-island-bridge.exe）。
2. 連續運行 60 秒，每 5 秒採樣一次兩大核心程序（PureIsland 主程序、Electron 全體與 pure-island-bridge.exe）：
   - GDI 物件數（GetGuiResources(hProc, GR_GDIOBJECTS=0)）
   - USER 物件數（GetGuiResources(hProc, GR_USEROBJECTS=1)）
   - 系統控制代碼數（GetProcessHandleCount）
   - 記憶體 Working Set（MB）
   - CPU 使用率（總系統百分比，亦附單核心百分比供參考）
3. 斷言最後 30 秒（t=30s → t=60s）無持續單調遞增洩漏：
   - GDI 增長 <= 5
   - USER 增長 <= 5
   - 控制代碼增長 <= 20
   - 待機平均 CPU 使用率 < 1.5%
4. 同時驗證 bridge.py 藍牙裝置過濾器確實排除無線滑鼠／鍵盤並保留音訊耳機。
"""

from __future__ import annotations

import ctypes
from ctypes import byref, wintypes
import importlib.util
import os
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
BRIDGE_SRC_PATH = PROJECT_ROOT / "native-bridge" / "bridge.py"

PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
GR_GDIOBJECTS = 0
GR_USEROBJECTS = 1

SOAK_DURATION_SEC = 60
SAMPLE_INTERVAL_SEC = 5
WARMUP_SEC = 4.0

MAX_GDI_GROWTH_LAST_30S = 5
MAX_USER_GROWTH_LAST_30S = 5
MAX_HANDLE_GROWTH_LAST_30S = 20
MAX_IDLE_AVG_CPU_PCT = 1.5

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32

kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
kernel32.OpenProcess.restype = wintypes.HANDLE
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
kernel32.CloseHandle.restype = wintypes.BOOL
kernel32.GetProcessHandleCount.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
kernel32.GetProcessHandleCount.restype = wintypes.BOOL
user32.GetGuiResources.argtypes = [wintypes.HANDLE, wintypes.DWORD]
user32.GetGuiResources.restype = wintypes.DWORD


def read_win32_resource_counts(pid: int) -> tuple[int, int, int]:
    """回傳 (gdi_objects, user_objects, handle_count)，失敗時回傳 (-1, -1, -1)"""
    hproc = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
    if not hproc:
        return -1, -1, -1
    try:
        gdi = int(user32.GetGuiResources(hproc, GR_GDIOBJECTS))
        usr = int(user32.GetGuiResources(hproc, GR_USEROBJECTS))
        handles = wintypes.DWORD(0)
        ok = bool(kernel32.GetProcessHandleCount(hproc, byref(handles)))
        return gdi, usr, int(handles.value) if ok else -1
    finally:
        kernel32.CloseHandle(hproc)


def find_bridge_child(root_proc: psutil.Process) -> psutil.Process | None:
    try:
        for child in root_proc.children(recursive=True):
            try:
                if "pure-island-bridge" in (child.name() or "").lower():
                    return child
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        return None
    return None


def verify_bridge_filters() -> None:
    spec = importlib.util.spec_from_file_location("pureisland_bridge_check", BRIDGE_SRC_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"無法載入 {BRIDGE_SRC_PATH}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    # 驗證輪詢門檻
    assert mod.LuminanceSamplerWorker.SAMPLE_INTERVAL_SEC >= 1.5, "亮度採樣間隔過短"
    assert mod.BluetoothDeviceWatcher.POLL_INTERVAL_SEC >= 20.0, "藍牙輪詢間隔過短"
    assert mod.DragApproachWatcher.IDLE_POLL_SEC >= 0.12, "頂端拖放待機間隔過短"

    # 驗證藍牙輸入裝置（無線滑鼠／鍵盤）排除邏輯
    assert mod._is_input_bt_device("LOGI M240", "Mouse", "mouhid") is True
    assert mod._is_input_bt_device("ROG KERIS II ORIGIN", "HIDClass", "hidbth") is True
    assert mod._is_input_bt_device("Keychron K2", "Keyboard", "kbdhid") is True
    assert mod._is_input_bt_device("AirPods Pro", "MEDIA", "BTHHFAud") is False
    assert mod._is_input_bt_device("Sony WH-1000XM5", "AudioEndpoint", "BthA2dp") is False

    assert mod._is_audio_bt_device("BTHHFENUM", "AirPods Pro Hands-Free", "MEDIA") is True
    assert mod._is_audio_bt_device("BTHENUM", "Sony WH-1000XM5 Stereo", "MEDIA") is True
    assert mod._is_audio_bt_device("BTHENUM", "LOGI M240", "Mouse") is False
    print("[通過] bridge.py 藍牙滑鼠／鍵盤排除過濾與輪詢間隔檢查皆正確")


def is_monotonically_increasing(values: list[int]) -> bool:
    if len(values) < 4:
        return False
    strict_ups = sum(1 for a, b in zip(values, values[1:]) if b > a)
    downs = sum(1 for a, b in zip(values, values[1:]) if b < a)
    return values[-1] > values[0] and downs == 0 and strict_ups >= 3


def main() -> int:
    if not EXE_PATH.exists():
        print(f"[錯誤] 找不到打包執行檔：{EXE_PATH}")
        return 1

    verify_bridge_filters()

    cpu_count = max(1, os.cpu_count() or 1)
    user_data_dir = Path(tempfile.mkdtemp(prefix="pureisland-soak-"))
    proc: subprocess.Popen[bytes] | None = None

    try:
        print(f"[啟動] {EXE_PATH}（獨立使用者資料夾：{user_data_dir}，邏輯核心數：{cpu_count}）")
        proc = subprocess.Popen(
            [str(EXE_PATH), "--test-mode", f"--user-data-dir={user_data_dir}"],
            cwd=str(EXE_PATH.parent),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        root_ps = psutil.Process(proc.pid)

        # 等待橋接副程式啟動完成
        bridge_ps: psutil.Process | None = None
        wait_deadline = time.monotonic() + 15.0
        while time.monotonic() < wait_deadline:
            bridge_ps = find_bridge_child(root_ps)
            if bridge_ps is not None:
                break
            if proc.poll() is not None:
                print(f"[錯誤] PureIsland.exe 提前退出，退出碼：{proc.returncode}")
                return 1
            time.sleep(0.25)

        if bridge_ps is None:
            print("[錯誤] 未偵測到獨立 pure-island-bridge.exe 子程序")
            return 1

        initial_bridge_pid = bridge_ps.pid
        print(f"[預熱] PureIsland PID={root_ps.pid}，pure-island-bridge PID={initial_bridge_pid}，等待 {WARMUP_SEC:.1f}s 穩定基準")
        time.sleep(WARMUP_SEC)

        # 暖機 CPU 基準讀數（非阻塞）
        tracked_cpu_procs: dict[int, psutil.Process] = {}

        def refresh_tree() -> list[psutil.Process]:
            tree = [root_ps]
            try:
                tree.extend(root_ps.children(recursive=True))
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                pass
            alive_pids = set()
            alive_procs: list[psutil.Process] = []
            for p in tree:
                try:
                    if not p.is_running():
                        continue
                    alive_pids.add(p.pid)
                    if p.pid not in tracked_cpu_procs:
                        p.cpu_percent(interval=None)
                        tracked_cpu_procs[p.pid] = p
                    alive_procs.append(tracked_cpu_procs[p.pid])
                except (psutil.NoSuchProcess, psutil.AccessDenied):
                    continue
            for stale_pid in list(tracked_cpu_procs.keys()):
                if stale_pid not in alive_pids:
                    tracked_cpu_procs.pop(stale_pid, None)
            return alive_procs

        refresh_tree()
        time.sleep(0.5)

        print(
            "\n時間 | 主程序 GDI/USER/Hdl/MB/CPU% | 橋接程序 GDI/USER/Hdl/MB/CPU% | 全程序總 MB / 總系統 CPU%"
        )
        print("-" * 102)

        samples: list[dict[str, float | int]] = []
        start_mono = time.monotonic()
        total_steps = SOAK_DURATION_SEC // SAMPLE_INTERVAL_SEC

        for step in range(total_steps + 1):
            target_elapsed = step * SAMPLE_INTERVAL_SEC
            now_elapsed = time.monotonic() - start_mono
            if target_elapsed > now_elapsed:
                time.sleep(target_elapsed - now_elapsed)

            if proc.poll() is not None:
                print(f"[失敗] PureIsland.exe 於 {target_elapsed}s 時意外退出（退出碼：{proc.returncode}）")
                return 1

            cur_bridge = find_bridge_child(root_ps)
            if cur_bridge is None or cur_bridge.pid != initial_bridge_pid:
                print(
                    f"[失敗] pure-island-bridge.exe 於 {target_elapsed}s 遺失或重新啟動"
                    f"（原始 PID={initial_bridge_pid}，目前={cur_bridge.pid if cur_bridge else '無'}）"
                )
                return 1

            tree_procs = refresh_tree()
            main_gdi, main_usr, main_hdl = read_win32_resource_counts(root_ps.pid)
            br_gdi, br_usr, br_hdl = read_win32_resource_counts(cur_bridge.pid)

            main_ws_mb = 0.0
            main_cpu_raw = 0.0
            br_ws_mb = 0.0
            br_cpu_raw = 0.0
            total_ws_mb = 0.0
            total_cpu_raw = 0.0

            for p in tree_procs:
                try:
                    ws_mb = p.memory_info().rss / (1024.0 * 1024.0)
                    cpu_raw = p.cpu_percent(interval=None)
                except (psutil.NoSuchProcess, psutil.AccessDenied):
                    continue
                total_ws_mb += ws_mb
                total_cpu_raw += cpu_raw
                if p.pid == root_ps.pid:
                    main_ws_mb = ws_mb
                    main_cpu_raw = cpu_raw
                elif p.pid == cur_bridge.pid:
                    br_ws_mb = ws_mb
                    br_cpu_raw = cpu_raw

            main_cpu_sys = main_cpu_raw / cpu_count
            br_cpu_sys = br_cpu_raw / cpu_count
            total_cpu_sys = total_cpu_raw / cpu_count

            row: dict[str, float | int] = {
                "t": target_elapsed,
                "main_gdi": main_gdi,
                "main_usr": main_usr,
                "main_hdl": main_hdl,
                "main_mb": round(main_ws_mb, 1),
                "main_cpu": round(main_cpu_sys, 2),
                "br_gdi": br_gdi,
                "br_usr": br_usr,
                "br_hdl": br_hdl,
                "br_mb": round(br_ws_mb, 1),
                "br_cpu": round(br_cpu_sys, 2),
                "total_mb": round(total_ws_mb, 1),
                "total_cpu": round(total_cpu_sys, 2),
            }
            samples.append(row)

            print(
                f"{target_elapsed:3d}s | "
                f"{main_gdi:3d}/{main_usr:3d}/{main_hdl:4d}/{main_ws_mb:5.1f}/{main_cpu_sys:4.2f}% | "
                f"{br_gdi:3d}/{br_usr:3d}/{br_hdl:4d}/{br_ws_mb:5.1f}/{br_cpu_sys:4.2f}% | "
                f"{total_ws_mb:6.1f} MB / {total_cpu_sys:4.2f}%"
            )

        last_30 = [s for s in samples if int(s["t"]) >= 30]
        first_30 = [s for s in samples if int(s["t"]) <= 30]

        def summarize(label: str, gdi_k: str, usr_k: str, hdl_k: str, mb_k: str, cpu_k: str) -> list[str]:
            errors: list[str] = []
            gdi_vals = [int(s[gdi_k]) for s in last_30]
            usr_vals = [int(s[usr_k]) for s in last_30]
            hdl_vals = [int(s[hdl_k]) for s in last_30]
            mb_vals = [float(s[mb_k]) for s in last_30]
            cpu_vals = [float(s[cpu_k]) for s in last_30 if int(s["t"]) > 30]

            gdi_delta = gdi_vals[-1] - gdi_vals[0]
            usr_delta = usr_vals[-1] - usr_vals[0]
            hdl_delta = hdl_vals[-1] - hdl_vals[0]
            mb_delta = round(mb_vals[-1] - mb_vals[0], 1)
            avg_cpu = sum(cpu_vals) / len(cpu_vals) if cpu_vals else 0.0

            print(
                f"[最後 30 秒統計] {label}: "
                f"GDI {gdi_vals[0]}→{gdi_vals[-1]} (Δ{gdi_delta:+d}) | "
                f"USER {usr_vals[0]}→{usr_vals[-1]} (Δ{usr_delta:+d}) | "
                f"Handles {hdl_vals[0]}→{hdl_vals[-1]} (Δ{hdl_delta:+d}) | "
                f"WorkingSet {mb_vals[0]:.1f}→{mb_vals[-1]:.1f} MB (Δ{mb_delta:+.1f}) | "
                f"AvgCPU {avg_cpu:.2f}%"
            )

            if gdi_vals[0] < 0 or usr_vals[0] < 0 or hdl_vals[0] < 0:
                errors.append(f"{label} 無法讀取 Win32 資源計數")
            if gdi_delta > MAX_GDI_GROWTH_LAST_30S:
                errors.append(f"{label} GDI 物件數最後 30 秒增長過大：{gdi_delta:+d} > {MAX_GDI_GROWTH_LAST_30S}")
            if is_monotonically_increasing(gdi_vals):
                errors.append(f"{label} GDI 物件數最後 30 秒呈現單調遞增：{gdi_vals}")
            if usr_delta > MAX_USER_GROWTH_LAST_30S:
                errors.append(f"{label} USER 物件數最後 30 秒增長過大：{usr_delta:+d} > {MAX_USER_GROWTH_LAST_30S}")
            if is_monotonically_increasing(usr_vals):
                errors.append(f"{label} USER 物件數最後 30 秒呈現單調遞增：{usr_vals}")
            if hdl_delta > MAX_HANDLE_GROWTH_LAST_30S:
                errors.append(f"{label} 控制代碼數最後 30 秒增長過大：{hdl_delta:+d} > {MAX_HANDLE_GROWTH_LAST_30S}")
            if is_monotonically_increasing(hdl_vals):
                errors.append(f"{label} 控制代碼數最後 30 秒呈現單調遞增：{hdl_vals}")
            if avg_cpu >= MAX_IDLE_AVG_CPU_PCT:
                errors.append(f"{label} 待機平均 CPU 過高：{avg_cpu:.2f}% >= {MAX_IDLE_AVG_CPU_PCT:.2f}%")
            return errors

        print("\n=== 長時穩定度驗收摘要 ===")
        print(
            f"[前 30 秒基準] 主程序 GDI {first_30[0]['main_gdi']}→{first_30[-1]['main_gdi']} / "
            f"Handles {first_30[0]['main_hdl']}→{first_30[-1]['main_hdl']}；"
            f"橋接程序 GDI {first_30[0]['br_gdi']}→{first_30[-1]['br_gdi']} / "
            f"Handles {first_30[0]['br_hdl']}→{first_30[-1]['br_hdl']}"
        )

        failures: list[str] = []
        failures.extend(summarize("PureIsland.exe 主程序", "main_gdi", "main_usr", "main_hdl", "main_mb", "main_cpu"))
        failures.extend(summarize("pure-island-bridge.exe", "br_gdi", "br_usr", "br_hdl", "br_mb", "br_cpu"))

        total_cpu_vals = [float(s["total_cpu"]) for s in last_30 if int(s["t"]) > 30]
        total_avg_cpu = sum(total_cpu_vals) / len(total_cpu_vals) if total_cpu_vals else 0.0
        print(f"[全程序合計] 最後 30 秒平均總系統 CPU：{total_avg_cpu:.2f}%（上限 < {MAX_IDLE_AVG_CPU_PCT:.2f}%）")
        if total_avg_cpu >= MAX_IDLE_AVG_CPU_PCT:
            failures.append(f"全程序待機平均總系統 CPU 過高：{total_avg_cpu:.2f}% >= {MAX_IDLE_AVG_CPU_PCT:.2f}%")

        if failures:
            print("\n[失敗] 長時穩定度驗收未通過：")
            for f in failures:
                print(f"  - {f}")
            return 1

        print("\n[通過] 60 秒長時穩定度、GDI／USER／控制代碼防漏與低 CPU 驗收全數通過！")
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
        shutil.rmtree(user_data_dir, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
