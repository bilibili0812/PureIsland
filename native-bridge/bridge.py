"""
PureIsland Windows 原生橋接副程式（第五輪核心體驗完整版）
整合：
1. Windows SMTC（系統媒體傳輸控制：WinRT）
2. Windows WASAPI Loopback 8 頻段即時頻譜（PyAudioWPatch + NumPy，暫停即停採樣）
3. Windows Core Audio 中樞（pycaw + comtypes 單一 COM 執行緒）：
   - 系統主音量與靜音
   - 分應用程式獨立音量混音（Per-App Audio Sessions）
   - 音訊輸出裝置列舉與預設切換（含權限受限降級保護）
   - 預設麥克風靜音狀態讀取與一鍵切換
4. 真・Windows 全螢幕偵測（SHQueryUserNotificationState + 前景視窗邊界比對與行程名稱）
5. 低負載硬體／網速微遙測（psutil + 可選 NVIDIA GPU 溫度，僅於監看時每 2 秒採樣）
6. 靈動島周圍背景亮度採樣引擎（GDI 外部 16px 採樣＋遲滯防抖）
7. 頂端一甩拖放感應（Win32 GetAsyncKeyState + GetCursorPos＋起始點防誤觸護欄）
8. 系統電源／電池狀態查詢（GetSystemPowerStatus）與藍牙音訊裝置連線／電量查詢（SetupAPI 純 ctypes）
9. 待機健康心跳（heartbeat）

以 UTF-8 NDJSON 格式透過 stdin / stdout 與 Electron 主程序雙向通訊。
"""

from __future__ import annotations

import asyncio
import base64
import ctypes
from ctypes import HRESULT, POINTER, Structure, byref, cast, c_int, c_uint, c_void_p, c_wchar_p, wintypes
import json
import math
import os
import queue
import shutil
import subprocess
import sys
import threading
import time
from typing import Any, Optional

# 強制 UTF-8 編碼，避免 Windows cp950 導致繁體中文曲名或裝置名亂碼
if sys.stdout is not None and hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin is not None and hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")
if sys.stderr is not None and hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

# 啟用 Per-Monitor V2 DPI 感知，確保 Win32 螢幕採樣座標與 Electron 實體螢幕像素完全一致
try:
    ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
except Exception:
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass

STDOUT_LOCK = threading.Lock()


def emit(payload: dict[str, Any]) -> None:
    """輸出單行 NDJSON 訊息至 stdout"""
    try:
        line = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        with STDOUT_LOCK:
            sys.stdout.write(line + "\n")
            sys.stdout.flush()
    except Exception:
        pass


def log_err(message: str) -> None:
    try:
        sys.stderr.write(f"[native-bridge] {message}\n")
        sys.stderr.flush()
    except Exception:
        pass


# ========================
# Win32 + DWM 強制封殺非客戶端繪製補丁（根除 Windows 11 透明視窗互動後浮現白條）
# ========================

def patch_window_frame(hwnd_int: int) -> tuple[bool, str]:
    if not isinstance(hwnd_int, int) or hwnd_int <= 0:
        return False, "無效的視窗控制碼"
    try:
        user32 = ctypes.windll.user32
        dwmapi = ctypes.windll.dwmapi
        hwnd = wintypes.HWND(hwnd_int)

        user32.IsWindow.argtypes = [wintypes.HWND]
        user32.IsWindow.restype = wintypes.BOOL
        if not user32.IsWindow(hwnd):
            return False, f"視窗控制碼 {hex(hwnd_int)} 不存在"

        is_64bit = ctypes.sizeof(c_void_p) == 8
        get_long = user32.GetWindowLongPtrW if is_64bit else user32.GetWindowLongW
        set_long = user32.SetWindowLongPtrW if is_64bit else user32.SetWindowLongW
        get_long.argtypes = [wintypes.HWND, c_int]
        get_long.restype = ctypes.c_ssize_t
        set_long.argtypes = [wintypes.HWND, c_int, ctypes.c_ssize_t]
        set_long.restype = ctypes.c_ssize_t

        GWL_STYLE = -16
        GWL_EXSTYLE = -20

        WS_CAPTION = 0x00C00000
        WS_THICKFRAME = 0x00040000
        WS_BORDER = 0x00800000
        WS_DLGFRAME = 0x00400000
        WS_SYSMENU = 0x00080000
        WS_MINIMIZEBOX = 0x00020000
        WS_MAXIMIZEBOX = 0x00010000
        WS_POPUP = 0x80000000
        WS_EX_TOOLWINDOW = 0x00000080
        WS_EX_APPWINDOW = 0x00040000

        strip_mask = (
            WS_CAPTION
            | WS_THICKFRAME
            | WS_BORDER
            | WS_DLGFRAME
            | WS_SYSMENU
            | WS_MINIMIZEBOX
            | WS_MAXIMIZEBOX
        )

        cur_style = int(get_long(hwnd, GWL_STYLE)) & 0xFFFFFFFF
        new_style = (cur_style & ~strip_mask) | WS_POPUP
        # 以 c_int32 -> c_ssize_t 轉換避免 32-bit 最高位 WS_POPUP 溢位
        set_long(hwnd, GWL_STYLE, ctypes.c_int32(new_style).value)

        cur_ex = int(get_long(hwnd, GWL_EXSTYLE)) & 0xFFFFFFFF
        new_ex = (cur_ex | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW
        set_long(hwnd, GWL_EXSTYLE, ctypes.c_int32(new_ex).value)

        # 徹底清空 Win32 視窗標題，杜絕任何系統層繪製標題文字
        user32.SetWindowTextW.argtypes = [wintypes.HWND, c_wchar_p]
        user32.SetWindowTextW.restype = wintypes.BOOL
        user32.SetWindowTextW(hwnd, "")

        # 停用 DWM 非客戶端繪製（DWMWA_NCRENDERING_POLICY = 2, DWMNCRP_DISABLED = 1）
        dwmapi.DwmSetWindowAttribute.argtypes = [
            wintypes.HWND,
            wintypes.DWORD,
            c_void_p,
            wintypes.DWORD,
        ]
        dwmapi.DwmSetWindowAttribute.restype = HRESULT

        DWMWA_NCRENDERING_POLICY = 2
        nc_policy = c_int(1)
        dwmapi.DwmSetWindowAttribute(
            hwnd, DWMWA_NCRENDERING_POLICY, byref(nc_policy), ctypes.sizeof(nc_policy)
        )

        # Windows 11 禁止系統替透明承載視窗硬加圓角邊線（DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_DONOTROUND = 1）
        DWMWA_WINDOW_CORNER_PREFERENCE = 33
        corner_pref = c_int(1)
        dwmapi.DwmSetWindowAttribute(
            hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, byref(corner_pref), ctypes.sizeof(corner_pref)
        )

        # Windows 11 清除系統邊框著色（DWMWA_BORDER_COLOR = 34, DWMWA_COLOR_NONE = 0xFFFFFFFE）
        DWMWA_BORDER_COLOR = 34
        border_none = wintypes.DWORD(0xFFFFFFFE)
        dwmapi.DwmSetWindowAttribute(
            hwnd, DWMWA_BORDER_COLOR, byref(border_none), ctypes.sizeof(border_none)
        )

        # 套用樣式變更（SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED）
        user32.SetWindowPos.argtypes = [
            wintypes.HWND,
            wintypes.HWND,
            c_int,
            c_int,
            c_int,
            c_int,
            c_uint,
        ]
        user32.SetWindowPos.restype = wintypes.BOOL
        SWP_FLAGS = 0x0002 | 0x0001 | 0x0004 | 0x0010 | 0x0020
        user32.SetWindowPos(hwnd, None, 0, 0, 0, 0, SWP_FLAGS)

        return True, f"已封殺非客戶端繪製（style={hex(new_style)} exstyle={hex(new_ex)}）"
    except Exception as exc:
        log_err(f"patch_window_frame 失敗：{exc}")
        return False, str(exc)


# ========================
# 來源應用程式名稱友善轉換
# ========================

SOURCE_APP_MAP: list[tuple[str, str]] = [
    ("spotify", "Spotify"),
    ("chrome", "Google Chrome"),
    ("msedge", "Microsoft Edge"),
    ("firefox", "Firefox"),
    ("discord", "Discord"),
    ("applemusic", "Apple Music"),
    ("itunes", "iTunes"),
    ("vlc", "VLC"),
    ("foobar2000", "foobar2000"),
    ("musicbee", "MusicBee"),
    ("potplayer", "PotPlayer"),
    ("zune", "媒體播放程式"),
    ("microsoft.zunemusic", "媒體播放程式"),
    ("kkbox", "KKBOX"),
    ("tidal", "TIDAL"),
    ("brave", "Brave"),
    ("arc", "Arc"),
    ("line", "LINE"),
    ("obs64", "OBS Studio"),
    ("steam", "Steam"),
]


def format_app_name(raw_name: str) -> str:
    raw = (raw_name or "").strip()
    if not raw:
        return "系統音訊"
    lowered = raw.lower()
    for needle, label in SOURCE_APP_MAP:
        if needle in lowered:
            return label
    cleaned = raw.split("!")[0].split("_")[0]
    if cleaned.lower().endswith(".exe"):
        cleaned = cleaned[:-4]
    parts = [p for p in cleaned.split(".") if p]
    return parts[-1] if parts else "系統音訊"


# ========================
# Windows Core Audio 預設輸出切換（IPolicyConfig COM 介面，失敗優雅降級）
# ========================

def try_switch_default_audio_endpoint(device_id: str) -> tuple[bool, Optional[str]]:
    try:
        import comtypes  # type: ignore
        from comtypes import COMMETHOD, GUID, IUnknown  # type: ignore

        CLSID_PolicyConfigClient = GUID("{870af99c-171d-4f9e-af0d-e63df40c2bc9}")
        IID_IPolicyConfig = GUID("{f8679f50-850a-41cf-9c72-430f290290c8}")

        class IPolicyConfig(IUnknown):
            _iid_ = IID_IPolicyConfig
            _methods_ = [
                COMMETHOD([], HRESULT, "GetMixFormat", (["in"], c_wchar_p, "pszDeviceName"), (["out"], POINTER(c_void_p), "ppFormat")),
                COMMETHOD([], HRESULT, "GetDeviceFormat", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_int, "bDefault"), (["out"], POINTER(c_void_p), "ppFormat")),
                COMMETHOD([], HRESULT, "ResetDeviceFormat", (["in"], c_wchar_p, "pszDeviceName")),
                COMMETHOD([], HRESULT, "SetDeviceFormat", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_void_p, "pEndpointFormat"), (["in"], c_void_p, "pMixFormat")),
                COMMETHOD([], HRESULT, "GetProcessingPeriod", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_int, "bDefault"), (["out"], c_void_p, "pmftDefaultPeriod"), (["out"], c_void_p, "pmftMinimumPeriod")),
                COMMETHOD([], HRESULT, "SetProcessingPeriod", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_void_p, "pmftPeriod")),
                COMMETHOD([], HRESULT, "GetShareMode", (["in"], c_wchar_p, "pszDeviceName"), (["out"], c_void_p, "pMode")),
                COMMETHOD([], HRESULT, "SetShareMode", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_void_p, "pMode")),
                COMMETHOD([], HRESULT, "GetPropertyValue", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_void_p, "key"), (["out"], c_void_p, "pv")),
                COMMETHOD([], HRESULT, "SetPropertyValue", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_void_p, "key"), (["in"], c_void_p, "pv")),
                COMMETHOD([], HRESULT, "SetDefaultEndpoint", (["in"], c_wchar_p, "wszDeviceId"), (["in"], c_uint, "eRole")),
                COMMETHOD([], HRESULT, "SetEndpointVisibility", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_int, "bVisible")),
            ]

        policy = comtypes.CoCreateInstance(CLSID_PolicyConfigClient, interface=IPolicyConfig)
        # 套用至全部三個 Windows 角色（eConsole=0, eMultimedia=1, eCommunications=2）
        for role in (0, 1, 2):
            hr = policy.SetDefaultEndpoint(device_id, role)
            if hr != 0:
                return False, "目前系統權限受限，無法切換預設輸出裝置，已改為唯讀顯示"
        return True, None
    except Exception as exc:
        log_err(f"切換預設輸出裝置受限：{exc}")
        return False, "目前系統權限或音訊介面受限，僅顯示唯讀輸出裝置"


# ========================
# Windows Core Audio 整合工作執行緒（主音量、分程式混音、輸出裝置、麥克風）
# ========================

class AudioControlWorker(threading.Thread):
    def __init__(self, stop_event: threading.Event) -> None:
        super().__init__(daemon=True, name="AudioControlWorker")
        self._stop = stop_event
        self._queue: queue.Queue[dict[str, Any]] = queue.Queue()
        self._ready_event = threading.Event()
        self.volume_available = False
        self.mic_available = False
        self.mic_muted = False
        self.mic_device_name = ""
        self.can_switch_output = True
        self.output_switch_message: Optional[str] = None

    def wait_ready(self, timeout: float = 2.5) -> bool:
        self._ready_event.wait(timeout)
        return self.volume_available

    def enqueue(self, cmd: dict[str, Any]) -> None:
        self._queue.put(cmd)

    def _acquire_speaker_volume(self) -> Any:
        from comtypes import CLSCTX_ALL  # type: ignore
        from pycaw.pycaw import AudioUtilities, IAudioEndpointVolume  # type: ignore

        devices = AudioUtilities.GetSpeakers()
        if devices is None:
            return None
        if hasattr(devices, "EndpointVolume") and devices.EndpointVolume is not None:
            return devices.EndpointVolume
        if hasattr(devices, "Activate"):
            interface = devices.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
            return cast(interface, POINTER(IAudioEndpointVolume))
        return None

    def _acquire_mic_volume(self) -> tuple[Any, str]:
        from comtypes import CLSCTX_ALL  # type: ignore
        from pycaw.pycaw import AudioUtilities, EDataFlow, ERole, IAudioEndpointVolume  # type: ignore

        try:
            enumerator = AudioUtilities.GetDeviceEnumerator()
            endpoint_dev = enumerator.GetDefaultAudioEndpoint(
                EDataFlow.eCapture.value, ERole.eCommunications.value
            )
            if endpoint_dev is None:
                endpoint_dev = enumerator.GetDefaultAudioEndpoint(
                    EDataFlow.eCapture.value, ERole.eConsole.value
                )
            if endpoint_dev is None:
                return None, ""
            wrapped = AudioUtilities.CreateDevice(endpoint_dev)
            friendly = getattr(wrapped, "FriendlyName", None) or "預設麥克風"
            interface = endpoint_dev.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
            vol = cast(interface, POINTER(IAudioEndpointVolume))
            return vol, str(friendly)
        except Exception:
            try:
                mic = AudioUtilities.GetMicrophone()
                if mic is None:
                    return None, ""
                friendly = getattr(mic, "FriendlyName", None) or "預設麥克風"
                if hasattr(mic, "EndpointVolume") and mic.EndpointVolume is not None:
                    return mic.EndpointVolume, str(friendly)
                interface = mic.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
                return cast(interface, POINTER(IAudioEndpointVolume)), str(friendly)
            except Exception:
                return None, ""

    def _emit_volume(self, endpoint: Any) -> None:
        if endpoint is None:
            self.volume_available = False
            emit({"type": "volume", "level": 0, "muted": False, "available": False})
            return
        scalar = float(endpoint.GetMasterVolumeLevelScalar())
        muted = bool(endpoint.GetMute())
        level = max(0, min(100, int(round(scalar * 100.0))))
        self.volume_available = True
        emit({"type": "volume", "level": level, "muted": muted, "available": True})

    def _emit_mic(self, mic_endpoint: Any, device_name: str) -> None:
        if mic_endpoint is None:
            self.mic_available = False
            self.mic_muted = False
            self.mic_device_name = ""
            emit({"type": "mic", "muted": False, "available": False, "deviceName": ""})
            return
        muted = bool(mic_endpoint.GetMute())
        self.mic_available = True
        self.mic_muted = muted
        self.mic_device_name = device_name or "預設麥克風"
        emit(
            {
                "type": "mic",
                "muted": muted,
                "available": True,
                "deviceName": self.mic_device_name,
            }
        )

    def _emit_sessions(self) -> None:
        from pycaw.pycaw import AudioUtilities  # type: ignore

        items: list[dict[str, Any]] = []
        seen_names: set[str] = set()
        try:
            sessions = AudioUtilities.GetAllSessions()
            for idx, session in enumerate(sessions):
                proc = getattr(session, "Process", None)
                if proc is None:
                    continue
                try:
                    pid = int(proc.pid)
                    if pid <= 0 or pid == os.getpid():
                        continue
                    proc_name = proc.name() or ""
                    if not proc_name:
                        continue
                    friendly = format_app_name(proc_name)
                    dedup_key = friendly.lower()
                    if dedup_key in seen_names:
                        continue
                    simple = session.SimpleAudioVolume
                    if simple is None:
                        continue
                    vol_pct = max(0, min(100, int(round(float(simple.GetMasterVolume()) * 100.0))))
                    muted = bool(simple.GetMute())
                    seen_names.add(dedup_key)
                    items.append(
                        {
                            "pid": pid,
                            "sessionId": f"{pid}:{idx}",
                            "name": friendly,
                            "volume": vol_pct,
                            "muted": muted,
                        }
                    )
                except Exception:
                    continue
        except Exception as exc:
            log_err(f"列舉音訊工作階段失敗：{exc}")
        emit({"type": "audio-sessions", "sessions": items})

    def _emit_output_devices(self) -> None:
        from pycaw.pycaw import AudioUtilities, AudioDeviceState, EDataFlow, ERole  # type: ignore

        devices_out: list[dict[str, Any]] = []
        try:
            enumerator = AudioUtilities.GetDeviceEnumerator()
            default_id = ""
            try:
                default_ep = enumerator.GetDefaultAudioEndpoint(
                    EDataFlow.eRender.value, ERole.eConsole.value
                )
                if default_ep is not None:
                    default_id = str(default_ep.GetId())
            except Exception:
                pass

            collection = enumerator.EnumAudioEndpoints(
                EDataFlow.eRender.value, AudioDeviceState.Active.value
            )
            count = int(collection.GetCount())
            for i in range(count):
                raw_dev = collection.Item(i)
                wrapped = AudioUtilities.CreateDevice(raw_dev)
                if wrapped is None:
                    continue
                dev_id = str(getattr(wrapped, "id", "") or raw_dev.GetId())
                name = str(getattr(wrapped, "FriendlyName", "") or f"音訊輸出裝置 {i + 1}")
                if dev_id:
                    devices_out.append(
                        {
                            "id": dev_id,
                            "name": name,
                            "isDefault": dev_id == default_id,
                        }
                    )
        except Exception as exc:
            log_err(f"列舉輸出裝置失敗：{exc}")
        emit(
            {
                "type": "audio-devices",
                "devices": devices_out,
                "canSwitch": self.can_switch_output,
                "message": self.output_switch_message,
            }
        )

    def _set_session_volume(self, pid: int, volume_pct: int) -> None:
        from pycaw.pycaw import AudioUtilities  # type: ignore

        scalar = max(0.0, min(1.0, float(volume_pct) / 100.0))
        try:
            all_sessions = AudioUtilities.GetAllSessions()
            target_app_key = ""
            for s in all_sessions:
                proc = getattr(s, "Process", None)
                if proc is not None and int(proc.pid) == pid:
                    target_app_key = format_app_name(proc.name() or "").lower()
                    break
            for session in all_sessions:
                proc = getattr(session, "Process", None)
                if proc is None:
                    continue
                same_target = int(proc.pid) == pid or (
                    bool(target_app_key) and format_app_name(proc.name() or "").lower() == target_app_key
                )
                if same_target:
                    simple = session.SimpleAudioVolume
                    if simple is not None:
                        simple.SetMasterVolume(scalar, None)
                        if volume_pct > 0 and bool(simple.GetMute()):
                            simple.SetMute(0, None)
        except Exception as exc:
            log_err(f"調整應用程式 PID={pid} 音量失敗：{exc}")
        self._emit_sessions()

    def _toggle_session_mute(self, pid: int, explicit_muted: Optional[bool]) -> None:
        from pycaw.pycaw import AudioUtilities  # type: ignore

        try:
            all_sessions = AudioUtilities.GetAllSessions()
            target_app_key = ""
            resolved_mute: Optional[bool] = explicit_muted
            for s in all_sessions:
                proc = getattr(s, "Process", None)
                if proc is not None and int(proc.pid) == pid:
                    target_app_key = format_app_name(proc.name() or "").lower()
                    if resolved_mute is None and s.SimpleAudioVolume is not None:
                        resolved_mute = not bool(s.SimpleAudioVolume.GetMute())
                    break
            if resolved_mute is None:
                resolved_mute = True
            for session in all_sessions:
                proc = getattr(session, "Process", None)
                if proc is None:
                    continue
                same_target = int(proc.pid) == pid or (
                    bool(target_app_key) and format_app_name(proc.name() or "").lower() == target_app_key
                )
                if same_target:
                    simple = session.SimpleAudioVolume
                    if simple is not None:
                        simple.SetMute(1 if resolved_mute else 0, None)
        except Exception as exc:
            log_err(f"切換應用程式 PID={pid} 靜音失敗：{exc}")
        self._emit_sessions()

    def run(self) -> None:
        comtypes_mod: Any = None
        speaker_ep: Any = None
        mic_ep: Any = None
        mic_name = ""

        try:
            import comtypes  # type: ignore

            comtypes_mod = comtypes
            comtypes.CoInitialize()
            speaker_ep = self._acquire_speaker_volume()
            self._emit_volume(speaker_ep)
            mic_ep, mic_name = self._acquire_mic_volume()
            self._emit_mic(mic_ep, mic_name)
            self._emit_output_devices()
            self._emit_sessions()
        except Exception as exc:
            log_err(f"Core Audio 中樞初始化異常：{exc}")
            emit({"type": "volume", "level": 0, "muted": False, "available": False})
            emit({"type": "mic", "muted": False, "available": False, "deviceName": ""})
        finally:
            self._ready_event.set()

        while not self._stop.is_set():
            try:
                cmd = self._queue.get(timeout=0.3)
            except queue.Empty:
                continue

            cmd_type = str(cmd.get("type", ""))
            try:
                if cmd_type == "volume":
                    if speaker_ep is None:
                        speaker_ep = self._acquire_speaker_volume()
                    if speaker_ep is None:
                        self._emit_volume(None)
                        continue
                    action = str(cmd.get("action", "get"))
                    if action == "adjust":
                        delta = int(cmd.get("delta", 0))
                        current = float(speaker_ep.GetMasterVolumeLevelScalar())
                        target = max(0.0, min(1.0, round(current + (delta / 100.0), 4)))
                        speaker_ep.SetMasterVolumeLevelScalar(target, None)
                        if delta > 0 and target > 0 and bool(speaker_ep.GetMute()):
                            speaker_ep.SetMute(0, None)
                    elif action == "set":
                        level = max(0, min(100, int(cmd.get("level", 50))))
                        speaker_ep.SetMasterVolumeLevelScalar(level / 100.0, None)
                        if level > 0 and bool(speaker_ep.GetMute()):
                            speaker_ep.SetMute(0, None)
                    elif action == "toggle-mute":
                        current_mute = bool(speaker_ep.GetMute())
                        speaker_ep.SetMute(0 if current_mute else 1, None)
                    self._emit_volume(speaker_ep)

                elif cmd_type == "mic":
                    if mic_ep is None:
                        mic_ep, mic_name = self._acquire_mic_volume()
                    if mic_ep is None:
                        self._emit_mic(None, "")
                        continue
                    action = str(cmd.get("action", "get"))
                    if action == "toggle-mute":
                        current_mute = bool(mic_ep.GetMute())
                        mic_ep.SetMute(0 if current_mute else 1, None)
                    elif action == "set-mute":
                        mic_ep.SetMute(1 if bool(cmd.get("muted", False)) else 0, None)
                    self._emit_mic(mic_ep, mic_name)

                elif cmd_type == "audio-refresh":
                    self._emit_sessions()
                    self._emit_output_devices()
                    mic_ep = None
                    mic_ep, mic_name = self._acquire_mic_volume()
                    self._emit_mic(mic_ep, mic_name)

                elif cmd_type == "session-volume":
                    self._set_session_volume(int(cmd.get("pid", 0)), int(cmd.get("volume", 50)))

                elif cmd_type == "session-mute":
                    explicit = cmd.get("muted")
                    self._toggle_session_mute(
                        int(cmd.get("pid", 0)),
                        bool(explicit) if isinstance(explicit, bool) else None,
                    )

                elif cmd_type == "set-output-device":
                    device_id = str(cmd.get("deviceId", "")).strip()
                    if device_id:
                        ok, msg = try_switch_default_audio_endpoint(device_id)
                        self.can_switch_output = ok
                        self.output_switch_message = msg
                        # 切換預設裝置後重新取得主音量端點
                        speaker_ep = self._acquire_speaker_volume()
                        self._emit_volume(speaker_ep)
                        self._emit_output_devices()
                        self._emit_sessions()
            except Exception as exc:
                log_err(f"執行音訊指令 {cmd_type} 失敗：{exc}")
                speaker_ep = None
                mic_ep = None

        if comtypes_mod is not None:
            speaker_ep = None
            mic_ep = None
            try:
                comtypes_mod.CoUninitialize()
            except Exception:
                pass


# ========================
# 真・Windows 全螢幕偵測（SHQueryUserNotificationState + 前景視窗比對與行程名稱）
# ========================

class RECT(Structure):
    _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long), ("right", ctypes.c_long), ("bottom", ctypes.c_long)]


class MONITORINFO(Structure):
    _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", RECT), ("rcWork", RECT), ("dwFlags", wintypes.DWORD)]


IGNORED_SHELL_CLASSES = {"Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"}


class FullscreenWatcher(threading.Thread):
    def __init__(self, stop_event: threading.Event) -> None:
        super().__init__(daemon=True, name="FullscreenWatcher")
        self._stop = stop_event
        self._last_tuple: Optional[tuple[bool, str, str]] = None
        self._last_clipboard_seq: Optional[int] = None
        self._cached_hwnd: int = 0
        self._cached_pid: int = 0
        self._cached_proc_name: str = ""
        self._psutil: Any = None
        try:
            import psutil  # type: ignore

            self._psutil = psutil
        except Exception:
            pass
        self._init_win32()

    def _init_win32(self) -> None:
        user32 = ctypes.windll.user32
        shell32 = ctypes.windll.shell32
        user32.GetForegroundWindow.argtypes = []
        user32.GetForegroundWindow.restype = wintypes.HWND
        user32.GetClassNameW.argtypes = [wintypes.HWND, c_wchar_p, c_int]
        user32.GetClassNameW.restype = c_int
        user32.GetWindowTextW.argtypes = [wintypes.HWND, c_wchar_p, c_int]
        user32.GetWindowTextW.restype = c_int
        user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, POINTER(wintypes.DWORD)]
        user32.GetWindowThreadProcessId.restype = wintypes.DWORD
        user32.GetWindowRect.argtypes = [wintypes.HWND, POINTER(RECT)]
        user32.GetWindowRect.restype = wintypes.BOOL
        user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
        user32.MonitorFromWindow.restype = wintypes.HMONITOR
        user32.GetMonitorInfoW.argtypes = [wintypes.HMONITOR, POINTER(MONITORINFO)]
        user32.GetMonitorInfoW.restype = wintypes.BOOL
        user32.GetClipboardSequenceNumber.argtypes = []
        user32.GetClipboardSequenceNumber.restype = wintypes.DWORD
        shell32.SHQueryUserNotificationState.argtypes = [POINTER(wintypes.DWORD)]
        shell32.SHQueryUserNotificationState.restype = HRESULT

    def _inspect_foreground(self) -> tuple[bool, str, str]:
        user32 = ctypes.windll.user32
        shell32 = ctypes.windll.shell32

        # 1. 取得前景視窗、類別名、標題與行程名稱
        hwnd = user32.GetForegroundWindow()
        hwnd_int = int(hwnd) if hwnd else 0
        proc_name = ""
        win_title = ""
        rect_is_fullscreen = False

        if hwnd_int:
            class_buf = ctypes.create_unicode_buffer(128)
            user32.GetClassNameW(hwnd, class_buf, 128)
            cls_name = class_buf.value

            title_buf = ctypes.create_unicode_buffer(256)
            user32.GetWindowTextW(hwnd, title_buf, 256)
            win_title = title_buf.value.strip()

            pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(hwnd, byref(pid))
            pid_val = int(pid.value)
            if pid_val and pid_val != os.getpid() and self._psutil is not None:
                if hwnd_int == self._cached_hwnd and pid_val == self._cached_pid:
                    proc_name = self._cached_proc_name
                else:
                    try:
                        proc_name = self._psutil.Process(pid_val).name()
                    except Exception:
                        proc_name = ""
                    self._cached_hwnd = hwnd_int
                    self._cached_pid = pid_val
                    self._cached_proc_name = proc_name
            else:
                self._cached_hwnd = 0
                self._cached_pid = 0
                self._cached_proc_name = ""

            if cls_name not in IGNORED_SHELL_CLASSES and pid_val != os.getpid():
                win_rect = RECT()
                if user32.GetWindowRect(hwnd, byref(win_rect)):
                    hmon = user32.MonitorFromWindow(hwnd, 2)  # MONITOR_DEFAULTTONEAREST
                    mi = MONITORINFO()
                    mi.cbSize = ctypes.sizeof(MONITORINFO)
                    if hmon and user32.GetMonitorInfoW(hmon, byref(mi)):
                        mr = mi.rcMonitor
                        # 視窗覆蓋整個螢幕邊界（排除無邊框桌面殼層）
                        covers_monitor = (
                            win_rect.left <= mr.left
                            and win_rect.top <= mr.top
                            and win_rect.right >= mr.right
                            and win_rect.bottom >= mr.bottom
                            and (win_rect.right - win_rect.left) >= (mr.right - mr.left)
                            and (win_rect.bottom - win_rect.top) >= (mr.bottom - mr.top)
                        )
                        if covers_monitor and proc_name.lower() != "explorer.exe":
                            rect_is_fullscreen = True
        else:
            self._cached_hwnd = 0
            self._cached_pid = 0
            self._cached_proc_name = ""

        # 2. 結合 SHQueryUserNotificationState（偵測 D3D 全螢幕遊戲與簡報模式）
        quns_fullscreen = False
        try:
            state = wintypes.DWORD(0)
            hr = shell32.SHQueryUserNotificationState(byref(state))
            if hr == 0:
                quns_fullscreen = state.value in (3, 4)
        except Exception:
            pass

        is_fs = bool(quns_fullscreen or rect_is_fullscreen)
        return is_fs, proc_name if is_fs else "", win_title if is_fs else ""

    def run(self) -> None:
        while not self._stop.is_set():
            try:
                current = self._inspect_foreground()
            except Exception:
                current = (False, "", "")
            if current != self._last_tuple:
                self._last_tuple = current
                emit(
                    {
                        "type": "fullscreen",
                        "isFullscreen": current[0],
                        "processName": current[1],
                        "windowTitle": current[2],
                    }
                )
            try:
                clip_seq = int(ctypes.windll.user32.GetClipboardSequenceNumber())
                if clip_seq != self._last_clipboard_seq:
                    self._last_clipboard_seq = clip_seq
                    emit({"type": "clipboard-seq", "seq": clip_seq})
            except Exception:
                pass
            self._stop.wait(1.0)


# ========================
# 靈動島周圍背景亮度採樣引擎（只採樣外部 16px，絕不採樣自身像素，含 115/145 遲滯防抖）
# ========================

class BITMAPINFOHEADER(Structure):
    _fields_ = [
        ("biSize", wintypes.DWORD),
        ("biWidth", ctypes.c_long),
        ("biHeight", ctypes.c_long),
        ("biPlanes", wintypes.WORD),
        ("biBitCount", wintypes.WORD),
        ("biCompression", wintypes.DWORD),
        ("biSizeImage", wintypes.DWORD),
        ("biXPelsPerMeter", ctypes.c_long),
        ("biYPelsPerMeter", ctypes.c_long),
        ("biClrUsed", wintypes.DWORD),
        ("biClrImportant", wintypes.DWORD),
    ]


class BITMAPINFO(Structure):
    _fields_ = [
        ("bmiHeader", BITMAPINFOHEADER),
        ("bmiColors", wintypes.DWORD * 3),
    ]


class LuminanceSamplerWorker(threading.Thread):
    EXTERIOR_OFFSET_PX = 16
    DARK_THRESHOLD = 115.0
    LIGHT_THRESHOLD = 145.0
    SAMPLE_INTERVAL_SEC = 1.5

    def __init__(self, stop_event: threading.Event) -> None:
        super().__init__(daemon=True, name="LuminanceSamplerWorker")
        self._stop = stop_event
        self._enabled_event = threading.Event()
        self._rect_lock = threading.Lock()
        self._rect: Optional[dict[str, int]] = None
        self._suggested_theme: str = "light"
        self._last_emitted_theme: Optional[str] = None
        self._last_emitted_lum: float = -1.0
        self._init_gdi_signatures()

    def _init_gdi_signatures(self) -> None:
        # 關鍵防漏修補：於 64 位元 Windows 必須明確宣告 HDC／HBITMAP／HGDIOBJ／HDESK 指標型別，
        # 避免 ctypes 預設 c_int 截斷控制代碼，造成 ReleaseDC／DeleteDC／DeleteObject 靜默失敗而洩漏 GDI
        user32 = ctypes.windll.user32
        gdi32 = ctypes.windll.gdi32
        user32.GetDC.argtypes = [wintypes.HWND]
        user32.GetDC.restype = wintypes.HDC
        user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
        user32.ReleaseDC.restype = c_int
        user32.GetSystemMetrics.argtypes = [c_int]
        user32.GetSystemMetrics.restype = c_int
        user32.OpenInputDesktop.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        user32.OpenInputDesktop.restype = wintypes.HANDLE
        user32.CloseDesktop.argtypes = [wintypes.HANDLE]
        user32.CloseDesktop.restype = wintypes.BOOL

        gdi32.CreateCompatibleDC.argtypes = [wintypes.HDC]
        gdi32.CreateCompatibleDC.restype = wintypes.HDC
        gdi32.CreateDIBSection.argtypes = [
            wintypes.HDC,
            POINTER(BITMAPINFO),
            wintypes.UINT,
            POINTER(c_void_p),
            wintypes.HANDLE,
            wintypes.DWORD,
        ]
        gdi32.CreateDIBSection.restype = wintypes.HBITMAP
        gdi32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
        gdi32.SelectObject.restype = wintypes.HGDIOBJ
        gdi32.BitBlt.argtypes = [
            wintypes.HDC,
            c_int,
            c_int,
            c_int,
            c_int,
            wintypes.HDC,
            c_int,
            c_int,
            wintypes.DWORD,
        ]
        gdi32.BitBlt.restype = wintypes.BOOL
        gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
        gdi32.DeleteObject.restype = wintypes.BOOL
        gdi32.DeleteDC.argtypes = [wintypes.HDC]
        gdi32.DeleteDC.restype = wintypes.BOOL
        gdi32.GetPixel.argtypes = [wintypes.HDC, c_int, c_int]
        gdi32.GetPixel.restype = wintypes.COLORREF

    def _is_desktop_locked(self) -> bool:
        user32 = ctypes.windll.user32
        hdesk = None
        try:
            # DESKTOP_SWITCHDESKTOP = 0x0100：鎖定畫面或 UAC 安全桌面下將無法開啟輸入桌面
            hdesk = user32.OpenInputDesktop(0, False, 0x0100)
            return not bool(hdesk)
        except Exception:
            return False
        finally:
            if hdesk:
                user32.CloseDesktop(hdesk)

    def configure(self, enabled: bool, rect: Optional[dict[str, Any]] = None) -> None:
        if isinstance(rect, dict):
            parsed = self._parse_rect(rect)
            if parsed is not None:
                with self._rect_lock:
                    prev = self._rect
                    self._rect = parsed
                    if (
                        prev is None
                        or abs(prev["left"] - parsed["left"]) >= 8
                        or abs(prev["top"] - parsed["top"]) >= 8
                    ):
                        # 座標變更後重設上次發射值，確保移動至新角落立即刷新背景亮度
                        self._last_emitted_lum = -1.0
        if enabled:
            self._enabled_event.set()
        else:
            self._enabled_event.clear()

    def _parse_rect(self, raw: dict[str, Any]) -> Optional[dict[str, int]]:
        try:
            left = int(round(float(raw["left"])))
            top = int(round(float(raw["top"])))
            right = int(round(float(raw["right"])))
            bottom = int(round(float(raw["bottom"])))
            if right <= left or bottom <= top:
                return None
            user32 = ctypes.windll.user32
            screen_w = int(user32.GetSystemMetrics(0)) or 1920
            screen_h = int(user32.GetSystemMetrics(1)) or 1080
            mon_left = int(round(float(raw.get("monitorLeft", 0))))
            mon_top = int(round(float(raw.get("monitorTop", 0))))
            mon_right = int(round(float(raw.get("monitorRight", screen_w))))
            mon_bottom = int(round(float(raw.get("monitorBottom", screen_h))))
            return {
                "left": left,
                "top": top,
                "right": right,
                "bottom": bottom,
                "monitorLeft": mon_left,
                "monitorTop": mon_top,
                "monitorRight": max(mon_left + 1, mon_right),
                "monitorBottom": max(mon_top + 1, mon_bottom),
            }
        except Exception:
            return None

    def _default_top_center_rect(self) -> dict[str, int]:
        user32 = ctypes.windll.user32
        screen_w = int(user32.GetSystemMetrics(0)) or 1920
        screen_h = int(user32.GetSystemMetrics(1)) or 1080
        half_w = 110
        cx = screen_w // 2
        return {
            "left": max(24, cx - half_w),
            "top": 12,
            "right": min(screen_w - 24, cx + half_w),
            "bottom": 50,
            "monitorLeft": 0,
            "monitorTop": 0,
            "monitorRight": screen_w,
            "monitorBottom": screen_h,
        }

    def _build_exterior_points(self, rect: dict[str, int]) -> list[tuple[int, int]]:
        """
        僅取樣膠囊左側外 16px（3 點）、右側外 16px（3 點）與正下方外 16px（4 點），
        共 10 個嚴格位於膠囊外框之外的螢幕座標，絕對不採樣靈動島自身像素。
        """
        left = rect["left"]
        top = rect["top"]
        right = rect["right"]
        bottom = rect["bottom"]
        width = max(1, right - left)
        height = max(1, bottom - top)
        mon_l = rect["monitorLeft"]
        mon_t = rect["monitorTop"]
        mon_r = rect["monitorRight"] - 1
        mon_b = rect["monitorBottom"] - 1
        off = self.EXTERIOR_OFFSET_PX

        raw_points: list[tuple[int, int]] = []
        # 左側外部 16px（3 點）
        lx = left - off
        for ratio in (0.25, 0.5, 0.75):
            raw_points.append((lx, int(round(top + height * ratio))))

        # 右側外部 16px（3 點）
        rx = right + off
        for ratio in (0.25, 0.5, 0.75):
            raw_points.append((rx, int(round(top + height * ratio))))

        # 正下方外部 16px（4 點）
        by = bottom + off
        for ratio in (0.15, 0.38, 0.62, 0.85):
            raw_points.append((int(round(left + width * ratio)), by))

        # 若靈動島被拖動離開螢幕頂端，亦於正上方外部 16px 取樣（3 點），確保拖至底部角落依然準確
        ty = top - off
        if ty >= mon_t:
            for ratio in (0.2, 0.5, 0.8):
                raw_points.append((int(round(left + width * ratio)), ty))

        valid: list[tuple[int, int]] = []
        for px, py in raw_points:
            cx = max(mon_l, min(mon_r, px))
            cy = max(mon_t, min(mon_b, py))
            # 雙重防護：確保任何夾擠後的點絕不落回膠囊自身範圍內
            if left - 4 <= cx <= right + 4 and top - 4 <= cy <= bottom + 4:
                continue
            valid.append((cx, cy))
        return valid

    def _read_pixels_via_bitblt(self, points: list[tuple[int, int]]) -> list[tuple[int, int, int]]:
        if not points:
            return []

        user32 = ctypes.windll.user32
        gdi32 = ctypes.windll.gdi32
        SRCCOPY = 0x00CC0020  # 故意不加 CAPTUREBLT，使分層透明視窗亦不會被擷取
        BI_RGB = 0
        DIB_RGB_COLORS = 0

        screen_dc = user32.GetDC(None)
        if not screen_dc:
            return []

        mem_dc = None
        hbitmap = None
        old_obj = None
        try:
            mem_dc = gdi32.CreateCompatibleDC(screen_dc)
            if not mem_dc:
                return []

            # 僅建立 1×1 DIB Section 逐點取樣外部像素，避免大型 BitBlt（>20,000 px）干擾 DWM 與游標合成
            bmi = BITMAPINFO()
            bmi.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
            bmi.bmiHeader.biWidth = 1
            bmi.bmiHeader.biHeight = -1  # Top-down DIB
            bmi.bmiHeader.biPlanes = 1
            bmi.bmiHeader.biBitCount = 32
            bmi.bmiHeader.biCompression = BI_RGB

            bits_ptr = c_void_p()
            hbitmap = gdi32.CreateDIBSection(
                mem_dc, byref(bmi), DIB_RGB_COLORS, byref(bits_ptr), None, 0
            )
            if not hbitmap or not bits_ptr.value:
                return []

            old_obj = gdi32.SelectObject(mem_dc, hbitmap)
            if not old_obj:
                return []

            rgb_samples: list[tuple[int, int, int]] = []
            pixel_buf = (ctypes.c_ubyte * 4).from_address(bits_ptr.value)
            for px, py in points:
                if gdi32.BitBlt(mem_dc, 0, 0, 1, 1, screen_dc, px, py, SRCCOPY):
                    b = int(pixel_buf[0])
                    g = int(pixel_buf[1])
                    r = int(pixel_buf[2])
                    rgb_samples.append((r, g, b))
            return rgb_samples
        except Exception as exc:
            log_err(f"BitBlt 背景亮度採樣異常，改用 GetPixel 備援：{exc}")
            return []
        finally:
            if mem_dc and old_obj:
                gdi32.SelectObject(mem_dc, old_obj)
            if hbitmap:
                gdi32.DeleteObject(hbitmap)
            if mem_dc:
                gdi32.DeleteDC(mem_dc)
            user32.ReleaseDC(None, screen_dc)

    def _read_pixels_via_getpixel(self, points: list[tuple[int, int]]) -> list[tuple[int, int, int]]:
        user32 = ctypes.windll.user32
        gdi32 = ctypes.windll.gdi32
        screen_dc = user32.GetDC(None)
        if not screen_dc:
            return []
        rgb_samples: list[tuple[int, int, int]] = []
        try:
            for px, py in points:
                colorref = int(gdi32.GetPixel(screen_dc, px, py))
                if colorref < 0 or colorref == 0xFFFFFFFF:
                    continue
                r = colorref & 0xFF
                g = (colorref >> 8) & 0xFF
                b = (colorref >> 16) & 0xFF
                rgb_samples.append((r, g, b))
        finally:
            user32.ReleaseDC(None, screen_dc)
        return rgb_samples

    def sample_once(self, explicit_rect: Optional[dict[str, Any]] = None, force_emit: bool = True) -> None:
        rect: Optional[dict[str, int]] = None
        if isinstance(explicit_rect, dict):
            rect = self._parse_rect(explicit_rect)
        if rect is None:
            with self._rect_lock:
                rect = dict(self._rect) if self._rect is not None else None
        if rect is None:
            rect = self._default_top_center_rect()

        points = self._build_exterior_points(rect)
        if not points:
            return

        samples = self._read_pixels_via_bitblt(points)
        if not samples:
            samples = self._read_pixels_via_getpixel(points)
        if not samples:
            return

        count = len(samples)
        avg_r = sum(s[0] for s in samples) / float(count)
        avg_g = sum(s[1] for s in samples) / float(count)
        avg_b = sum(s[2] for s in samples) / float(count)
        lum = round(0.299 * avg_r + 0.587 * avg_g + 0.114 * avg_b, 2)

        # 遲滯防抖區間：L < 115 -> dark，L > 145 -> light，介於 115–145 維持原主題
        if lum < self.DARK_THRESHOLD:
            self._suggested_theme = "dark"
        elif lum > self.LIGHT_THRESHOLD:
            self._suggested_theme = "light"

        should_emit = (
            force_emit
            or self._last_emitted_theme != self._suggested_theme
            or abs(lum - self._last_emitted_lum) >= 4.0
        )
        if not should_emit:
            return

        self._last_emitted_theme = self._suggested_theme
        self._last_emitted_lum = lum
        emit(
            {
                "type": "luminance",
                "luminance": lum,
                "avgR": round(avg_r, 1),
                "avgG": round(avg_g, 1),
                "avgB": round(avg_b, 1),
                "sampleCount": count,
                "suggestedTheme": self._suggested_theme,
                "timestamp": int(time.time() * 1000),
            }
        )

    def run(self) -> None:
        while not self._stop.is_set():
            if not self._enabled_event.wait(timeout=0.5):
                continue
            if self._stop.is_set():
                break
            if not self._is_desktop_locked():
                try:
                    self.sample_once(force_emit=False)
                except Exception as exc:
                    log_err(f"周圍背景亮度採樣失敗：{exc}")
            self._stop.wait(self.SAMPLE_INTERVAL_SEC)


# ========================
# 低負載硬體／網速微遙測（僅於啟用監看時每 2 秒採樣，待機 0% CPU）
# ========================

class TelemetryWorker(threading.Thread):
    def __init__(self, stop_event: threading.Event) -> None:
        super().__init__(daemon=True, name="TelemetryWorker")
        self._stop = stop_event
        self._enabled_event = threading.Event()
        self._psutil: Any = None
        self._nvidia_smi_path: Optional[str] = shutil.which("nvidia-smi")
        self._last_net: Any = None
        self._last_net_ts: float = 0.0

        try:
            import psutil  # type: ignore

            self._psutil = psutil
            # 預熱一次 CPU 基準讀數（非阻塞）
            psutil.cpu_percent(interval=None)
            self._last_net = psutil.net_io_counters()
            self._last_net_ts = time.monotonic()
        except Exception as exc:
            log_err(f"psutil 遙測初始化失敗：{exc}")

    def set_enabled(self, enabled: bool) -> None:
        if enabled:
            self._enabled_event.set()
        else:
            self._enabled_event.clear()

    def _query_gpu(self) -> tuple[Optional[float], Optional[float]]:
        if not self._nvidia_smi_path:
            return None, None
        try:
            creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            proc = subprocess.run(
                [
                    self._nvidia_smi_path,
                    "--query-gpu=temperature.gpu,utilization.gpu",
                    "--format=csv,noheader,nounits",
                ],
                capture_output=True,
                text=True,
                timeout=1.2,
                creationflags=creation_flags,
            )
            if proc.returncode != 0:
                return None, None
            first_line = (proc.stdout or "").strip().splitlines()[0]
            parts = [p.strip() for p in first_line.split(",")]
            if len(parts) >= 2:
                return float(parts[0]), float(parts[1])
        except Exception:
            pass
        return None, None

    def sample_once(self) -> None:
        if self._psutil is None:
            return
        try:
            cpu_pct = float(self._psutil.cpu_percent(interval=None))
            vm = self._psutil.virtual_memory()
            mem_pct = float(vm.percent)
            mem_used_gb = round(float(vm.used) / (1024 ** 3), 1)
            mem_total_gb = round(float(vm.total) / (1024 ** 3), 1)

            now_mono = time.monotonic()
            net = self._psutil.net_io_counters()
            down_bps = 0.0
            up_bps = 0.0
            if self._last_net is not None and now_mono > self._last_net_ts:
                dt = now_mono - self._last_net_ts
                down_bps = max(0.0, float(net.bytes_recv - self._last_net.bytes_recv) / dt)
                up_bps = max(0.0, float(net.bytes_sent - self._last_net.bytes_sent) / dt)
            self._last_net = net
            self._last_net_ts = now_mono

            gpu_temp, gpu_load = self._query_gpu()

            emit(
                {
                    "type": "telemetry",
                    "cpuPercent": round(max(0.0, min(100.0, cpu_pct)), 1),
                    "memoryPercent": round(max(0.0, min(100.0, mem_pct)), 1),
                    "memoryUsedGb": mem_used_gb,
                    "memoryTotalGb": mem_total_gb,
                    "netDownBytesPerSec": round(down_bps, 1),
                    "netUpBytesPerSec": round(up_bps, 1),
                    "gpuTempC": round(gpu_temp, 1) if gpu_temp is not None else None,
                    "gpuLoadPercent": round(gpu_load, 1) if gpu_load is not None else None,
                    "timestamp": int(time.time() * 1000),
                }
            )
        except Exception as exc:
            log_err(f"硬體遙測採樣失敗：{exc}")

    def run(self) -> None:
        while not self._stop.is_set():
            if not self._enabled_event.wait(timeout=0.5):
                continue
            if self._stop.is_set():
                break
            self.sample_once()
            self._stop.wait(2.0)


# ========================
# WASAPI Loopback 8 頻段即時頻譜（啟動真實探測 + 暫停即停採樣）
# ========================

class SpectrumWorker(threading.Thread):
    BAND_COUNT = 8
    TARGET_FPS = 30.0
    MIN_INTERVAL = 1.0 / TARGET_FPS

    def __init__(self, stop_event: threading.Event) -> None:
        super().__init__(daemon=True, name="SpectrumWorker")
        self._stop = stop_event
        self._active_event = threading.Event()
        self._state_lock = threading.Lock()
        self._playing = False
        self._consumer_visible = True
        self._last_was_all_zero = True
        self._smoothed = [0.0] * self.BAND_COUNT
        self._available = False
        self.wasapi_ready = False
        self.wasapi_device = ""
        self._pyaudio_mod: Any = None
        self._np_mod: Any = None

        try:
            import pyaudiowpatch as pyaudio  # type: ignore
            import numpy as np  # type: ignore

            self._pyaudio_mod = pyaudio
            self._np_mod = np
            self._available = True
            self._probe_wasapi_device()
        except Exception as exc:
            log_err(f"WASAPI 頻譜模組未就緒：{exc}")

    def _find_loopback_device(self, pa: Any) -> Optional[dict[str, Any]]:
        wasapi_info = pa.get_host_api_info_by_type(self._pyaudio_mod.paWASAPI)
        default_speakers = pa.get_device_info_by_index(wasapi_info["defaultOutputDevice"])
        if default_speakers.get("isLoopbackDevice", False):
            return default_speakers
        for loopback in pa.get_loopback_device_info_generator():
            if default_speakers["name"] in loopback["name"]:
                return loopback
        for loopback in pa.get_loopback_device_info_generator():
            return loopback
        return None

    def _probe_wasapi_device(self) -> None:
        pa = None
        try:
            pa = self._pyaudio_mod.PyAudio()
            device = self._find_loopback_device(pa)
            if device is not None:
                self.wasapi_ready = True
                self.wasapi_device = str(device.get("name", "Windows WASAPI Loopback"))
            else:
                self.wasapi_ready = False
                self.wasapi_device = ""
        except Exception as exc:
            log_err(f"WASAPI Loopback 探測失敗：{exc}")
            self.wasapi_ready = False
        finally:
            if pa is not None:
                try:
                    pa.terminate()
                except Exception:
                    pass

    def _sync_active_state(self) -> None:
        should_run = False
        emit_reset = False
        with self._state_lock:
            should_run = self._playing and self._consumer_visible
            was_active = self._active_event.is_set()
            if should_run:
                self._active_event.set()
            else:
                self._active_event.clear()
                if was_active:
                    self._smoothed = [0.0] * self.BAND_COUNT
                    if not self._last_was_all_zero:
                        self._last_was_all_zero = True
                        emit_reset = True
        if emit_reset:
            emit({"type": "spectrum", "bands": [0.0] * self.BAND_COUNT})

    def set_playing(self, playing: bool) -> None:
        with self._state_lock:
            self._playing = bool(playing)
        self._sync_active_state()

    def set_visible(self, visible: bool) -> None:
        with self._state_lock:
            self._consumer_visible = bool(visible)
        self._sync_active_state()

    def _compute_bands(self, raw_bytes: bytes, channels: int, sample_rate: int) -> list[float]:
        np = self._np_mod
        samples = np.frombuffer(raw_bytes, dtype=np.int16)
        if samples.size == 0:
            return [0.0] * self.BAND_COUNT

        if channels > 1:
            usable = (samples.size // channels) * channels
            samples = samples[:usable].reshape(-1, channels).mean(axis=1)

        mono = samples.astype(np.float32) / 32768.0
        n = mono.size
        if n < 64:
            return [0.0] * self.BAND_COUNT

        window = np.hanning(n)
        spectrum = np.abs(np.fft.rfft(mono * window)) / (n * 0.5)
        freqs = np.fft.rfftfreq(n, d=1.0 / float(sample_rate))

        edges = [60, 140, 280, 560, 1100, 2200, 4500, 8200, 14000]
        raw_bands: list[float] = []
        for i in range(self.BAND_COUNT):
            low, high = edges[i], edges[i + 1]
            mask = (freqs >= low) & (freqs < high)
            if not np.any(mask):
                val = 0.0
            else:
                mag = float(np.sqrt(np.mean(spectrum[mask] ** 2)))
                val = min(1.0, max(0.0, math.log1p(mag * 48.0) / math.log1p(14.0)))
            prev = self._smoothed[i]
            alpha = 0.55 if val > prev else 0.28
            smoothed = prev + alpha * (val - prev)
            self._smoothed[i] = smoothed
            raw_bands.append(round(smoothed, 3))
        return raw_bands

    def _stream_loop(self) -> None:
        pa = self._pyaudio_mod.PyAudio()
        stream = None
        try:
            loopback = self._find_loopback_device(pa)
            if loopback is None:
                self.wasapi_ready = False
                self._stop.wait(1.5)
                return

            self.wasapi_ready = True
            self.wasapi_device = str(loopback.get("name", self.wasapi_device))

            channels = max(1, int(loopback["maxInputChannels"]))
            sample_rate = max(16000, int(loopback["defaultSampleRate"]))
            frames_per_buffer = max(512, int(sample_rate / 30))

            stream = pa.open(
                format=self._pyaudio_mod.paInt16,
                channels=channels,
                rate=sample_rate,
                frames_per_buffer=frames_per_buffer,
                input=True,
                input_device_index=int(loopback["index"]),
            )

            last_emit = 0.0
            while not self._stop.is_set() and self._active_event.is_set():
                try:
                    data = stream.read(frames_per_buffer, exception_on_overflow=False)
                except Exception:
                    break
                now = time.monotonic()
                if now - last_emit >= self.MIN_INTERVAL:
                    bands = self._compute_bands(data, channels, sample_rate)
                    is_all_zero = all(v == 0.0 for v in bands)
                    if not (is_all_zero and self._last_was_all_zero):
                        self._last_was_all_zero = is_all_zero
                        emit({"type": "spectrum", "bands": bands})
                    last_emit = now
        except Exception as exc:
            log_err(f"WASAPI 擷取暫時中斷：{exc}")
            self._stop.wait(1.5)
        finally:
            if stream is not None:
                try:
                    stream.stop_stream()
                    stream.close()
                except Exception:
                    pass
            try:
                pa.terminate()
            except Exception:
                pass

    def run(self) -> None:
        if not self._available:
            return
        while not self._stop.is_set():
            if not self._active_event.wait(timeout=0.5):
                continue
            if self._stop.is_set():
                break
            self._stream_loop()


# ========================
# 頂端一甩拖放感應（NotchDrop 手感，含起始點防誤觸護欄）
# ========================

class POINT(Structure):
    _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]


class DragApproachWatcher(threading.Thread):
    VK_LBUTTON = 0x01
    MIN_START_OFFSET_PX = 48
    LEAVE_BUFFER_X_PX = 40
    LEAVE_BUFFER_Y_PX = 36
    IDLE_POLL_SEC = 0.13  # 待機回落至 130ms 低頻，避免頻繁呼叫 GetAsyncKeyState 干擾滑鼠
    ACTIVE_POLL_SEC = 0.028  # ~35Hz 僅於按住左鍵拖曳時啟動

    def __init__(self, stop_event: threading.Event) -> None:
        super().__init__(daemon=True, name="DragApproachWatcher")
        self._stop = stop_event
        self._enabled_event = threading.Event()
        self._lock = threading.Lock()
        self._zone: Optional[dict[str, float]] = None
        self._was_down = False
        self._armed = False
        self._active = False

    def configure(self, enabled: bool, zone: Optional[dict[str, Any]] = None) -> None:
        should_emit_leave = False
        with self._lock:
            if isinstance(zone, dict):
                try:
                    left = float(zone["left"])
                    top = float(zone["top"])
                    right = float(zone["right"])
                    bottom = float(zone["bottom"])
                    monitor_top = float(zone.get("monitorTop", top))
                    dpi_scale = max(1.0, float(zone.get("dpiScale", 1.0)))
                    if right > left and bottom > top:
                        self._zone = {
                            "left": left,
                            "top": top,
                            "right": right,
                            "bottom": bottom,
                            "monitorTop": monitor_top,
                            "dpiScale": dpi_scale,
                        }
                except (KeyError, TypeError, ValueError):
                    pass
            if not enabled:
                if self._active:
                    self._active = False
                    should_emit_leave = True
                self._armed = False
                self._was_down = False
        if enabled:
            self._enabled_event.set()
        else:
            self._enabled_event.clear()
        if should_emit_leave:
            emit({"type": "drag-approach", "phase": "leave"})

    def run(self) -> None:
        user32 = ctypes.windll.user32
        user32.GetAsyncKeyState.argtypes = [c_int]
        user32.GetAsyncKeyState.restype = ctypes.c_short
        user32.GetCursorPos.argtypes = [POINTER(POINT)]
        user32.GetCursorPos.restype = wintypes.BOOL

        pt = POINT()
        while not self._stop.is_set():
            if not self._enabled_event.is_set():
                self._enabled_event.wait(0.35)
                continue

            with self._lock:
                zone = dict(self._zone) if self._zone is not None else None

            if zone is None:
                self._stop.wait(0.2)
                continue

            try:
                is_down = bool(user32.GetAsyncKeyState(self.VK_LBUTTON) & 0x8000)

                if is_down and not self._was_down:
                    self._was_down = True
                    if user32.GetCursorPos(byref(pt)):
                        min_offset = int(round(self.MIN_START_OFFSET_PX * zone["dpiScale"]))
                        # 關鍵防誤觸護欄：僅在滑鼠最初按下位置位於頂端熱區下方外部（> 48px）時才啟動接住偵測
                        self._armed = (pt.y - zone["monitorTop"]) > min_offset
                    else:
                        self._armed = False
                    self._stop.wait(self.ACTIVE_POLL_SEC if self._armed else self.IDLE_POLL_SEC)
                    continue

                if not is_down:
                    was_active = False
                    with self._lock:
                        if self._active:
                            self._active = False
                            was_active = True
                        self._armed = False
                        self._was_down = False
                    if was_active:
                        emit({"type": "drag-approach", "phase": "leave"})
                    self._stop.wait(self.IDLE_POLL_SEC)
                    continue

                # 左鍵持續按住中
                if not self._armed:
                    self._stop.wait(self.IDLE_POLL_SEC)
                    continue

                if user32.GetCursorPos(byref(pt)):
                    cx = int(pt.x)
                    cy = int(pt.y)
                    scale = zone["dpiScale"]
                    if not self._active:
                        if (
                            zone["left"] <= cx <= zone["right"]
                            and zone["top"] <= cy <= zone["bottom"]
                        ):
                            with self._lock:
                                self._active = True
                            emit(
                                {
                                    "type": "drag-approach",
                                    "phase": "enter",
                                    "cursorX": cx,
                                    "cursorY": cy,
                                }
                            )
                    else:
                        buf_x = self.LEAVE_BUFFER_X_PX * scale
                        buf_y = self.LEAVE_BUFFER_Y_PX * scale
                        in_buffered = (
                            (zone["left"] - buf_x) <= cx <= (zone["right"] + buf_x)
                            and (zone["monitorTop"] - 4) <= cy <= (zone["bottom"] + buf_y)
                        )
                        if not in_buffered:
                            with self._lock:
                                self._active = False
                            emit(
                                {
                                    "type": "drag-approach",
                                    "phase": "leave",
                                    "cursorX": cx,
                                    "cursorY": cy,
                                }
                            )

                self._stop.wait(self.ACTIVE_POLL_SEC)
            except Exception as exc:
                log_err(f"頂端拖放感應異常，已重設回待機低頻：{exc}")
                was_active = False
                with self._lock:
                    if self._active:
                        self._active = False
                        was_active = True
                    self._armed = False
                    self._was_down = False
                if was_active:
                    emit({"type": "drag-approach", "phase": "leave"})
                self._stop.wait(self.IDLE_POLL_SEC)


# ========================
# 本機電源與筆電電池狀態查詢（Win32 GetSystemPowerStatus）
# ========================

class SYSTEM_POWER_STATUS(Structure):
    _fields_ = [
        ("ACLineStatus", ctypes.c_ubyte),
        ("BatteryFlag", ctypes.c_ubyte),
        ("BatteryLifePercent", ctypes.c_ubyte),
        ("SystemStatusFlag", ctypes.c_ubyte),
        ("BatteryLifeTime", wintypes.DWORD),
        ("BatteryFullLifeTime", wintypes.DWORD),
    ]


class PowerStatusWatcher(threading.Thread):
    POLL_INTERVAL_SEC = 15.0

    def __init__(self, stop_event: threading.Event) -> None:
        super().__init__(daemon=True, name="PowerStatusWatcher")
        self._stop = stop_event
        self._enabled_event = threading.Event()
        self._enabled_event.set()
        self._last_tuple: Optional[tuple[bool, bool, int, bool]] = None
        self._has_battery_detected: Optional[bool] = None

    def set_enabled(self, enabled: bool) -> None:
        if enabled:
            self._enabled_event.set()
        else:
            self._enabled_event.clear()

    def read_status(self) -> dict[str, Any]:
        kernel32 = ctypes.windll.kernel32
        kernel32.GetSystemPowerStatus.argtypes = [POINTER(SYSTEM_POWER_STATUS)]
        kernel32.GetSystemPowerStatus.restype = wintypes.BOOL

        sps = SYSTEM_POWER_STATUS()
        ok = bool(kernel32.GetSystemPowerStatus(byref(sps)))
        if not ok:
            return {
                "hasBattery": False,
                "onAc": True,
                "batteryPercent": 100,
                "isCharging": False,
            }

        battery_flag = int(sps.BatteryFlag)
        raw_percent = int(sps.BatteryLifePercent)
        ac_status = int(sps.ACLineStatus)

        # BatteryFlag == 128 (0x80) 代表桌機或無系統電池；255 代表未知
        has_battery = (
            (battery_flag & 0x80) == 0
            and battery_flag != 255
            and 0 <= raw_percent <= 100
        )
        on_ac = ac_status == 1
        percent = raw_percent if has_battery else 100
        is_charging = bool(
            has_battery and (((battery_flag & 0x08) != 0) or (on_ac and percent < 100))
        )
        self._has_battery_detected = has_battery
        return {
            "hasBattery": has_battery,
            "onAc": on_ac,
            "batteryPercent": percent,
            "isCharging": is_charging,
        }

    def query_once(self, force_emit: bool = True) -> dict[str, Any]:
        status = self.read_status()
        sig = (
            bool(status["hasBattery"]),
            bool(status["onAc"]),
            int(status["batteryPercent"]),
            bool(status["isCharging"]),
        )
        if force_emit or sig != self._last_tuple:
            self._last_tuple = sig
            emit(
                {
                    "type": "power-status",
                    "hasBattery": status["hasBattery"],
                    "onAc": status["onAc"],
                    "batteryPercent": status["batteryPercent"],
                    "isCharging": status["isCharging"],
                    "timestamp": int(time.time() * 1000),
                }
            )
        return status

    def run(self) -> None:
        try:
            initial = self.query_once(force_emit=True)
        except Exception as exc:
            log_err(f"初始化系統電源查詢失敗：{exc}")
            initial = {"hasBattery": False}

        # 桌機無電池時不進行背景輪詢，保持零負載（仍可回應手動 query 指令）
        if not initial.get("hasBattery"):
            return

        while not self._stop.is_set():
            if not self._enabled_event.is_set():
                self._enabled_event.wait(1.0)
                continue
            self._stop.wait(self.POLL_INTERVAL_SEC)
            if self._stop.is_set() or not self._enabled_event.is_set():
                continue
            try:
                self.query_once(force_emit=False)
            except Exception as exc:
                log_err(f"定期查詢電池狀態失敗：{exc}")


# ========================
# 藍牙音訊裝置連線與電量查詢（純 ctypes Win32 SetupAPI，零額外 C 套件）
# ========================

class WIN32_GUID(Structure):
    _fields_ = [
        ("Data1", wintypes.DWORD),
        ("Data2", wintypes.WORD),
        ("Data3", wintypes.WORD),
        ("Data4", ctypes.c_ubyte * 8),
    ]


class DEVPROPKEY(Structure):
    _fields_ = [
        ("fmtid", WIN32_GUID),
        ("pid", wintypes.DWORD),
    ]


class SP_DEVINFO_DATA(Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("ClassGuid", WIN32_GUID),
        ("DevInst", wintypes.DWORD),
        ("Reserved", c_void_p),
    ]


def _make_devpropkey(d1: int, d2: int, d3: int, d4: tuple[int, ...], pid: int) -> DEVPROPKEY:
    guid = WIN32_GUID(d1, d2, d3, (ctypes.c_ubyte * 8)(*d4))
    return DEVPROPKEY(guid, pid)


# DEVPKEY_Device_DeviceDesc: {A45C254E-DF1C-4EFD-8020-67D146A850E0}, 2
DEVPKEY_DEVICE_DESC = _make_devpropkey(
    0xA45C254E, 0xDF1C, 0x4EFD, (0x80, 0x20, 0x67, 0xD1, 0x46, 0xA8, 0x50, 0xE0), 2
)
# DEVPKEY_Device_Service: {A45C254E-DF1C-4EFD-8020-67D146A850E0}, 4
DEVPKEY_DEVICE_SERVICE = _make_devpropkey(
    0xA45C254E, 0xDF1C, 0x4EFD, (0x80, 0x20, 0x67, 0xD1, 0x46, 0xA8, 0x50, 0xE0), 4
)
# DEVPKEY_Device_Class: {A45C254E-DF1C-4EFD-8020-67D146A850E0}, 7
DEVPKEY_DEVICE_CLASS = _make_devpropkey(
    0xA45C254E, 0xDF1C, 0x4EFD, (0x80, 0x20, 0x67, 0xD1, 0x46, 0xA8, 0x50, 0xE0), 7
)
# DEVPKEY_Device_FriendlyName: {A45C254E-DF1C-4EFD-8020-67D146A850E0}, 14
DEVPKEY_DEVICE_FRIENDLY_NAME = _make_devpropkey(
    0xA45C254E, 0xDF1C, 0x4EFD, (0x80, 0x20, 0x67, 0xD1, 0x46, 0xA8, 0x50, 0xE0), 14
)
# DEVPKEY_Device_ContainerId: {8C7ED206-3F8A-4827-B3AB-AE9E1FAEFC6C}, 2
DEVPKEY_DEVICE_CONTAINER_ID = _make_devpropkey(
    0x8C7ED206, 0x3F8A, 0x4827, (0xB3, 0xAB, 0xAE, 0x9E, 0x1F, 0xAE, 0xFC, 0x6C), 2
)
# DEVPKEY_Device_IsConnected (AEP / PnP): {83DA6326-97A6-4088-9453-A1923F573B29}, 15
DEVPKEY_DEVICE_IS_CONNECTED = _make_devpropkey(
    0x83DA6326, 0x97A6, 0x4088, (0x94, 0x53, 0xA1, 0x92, 0x3F, 0x57, 0x3B, 0x29), 15
)
# DEVPKEY_Bluetooth_Battery: {104EA319-6EE2-4701-BD47-8DDBF425BBE5}, 2
DEVPKEY_BLUETOOTH_BATTERY = _make_devpropkey(
    0x104EA319, 0x6EE2, 0x4701, (0xBD, 0x47, 0x8D, 0xDB, 0xF4, 0x25, 0xBB, 0xE5), 2
)

BT_PROFILE_SUFFIXES = (
    " Hands-Free AG Audio",
    " Hands-Free HF Audio",
    " Hands-Free",
    " Avrcp Transport",
    " Audio Gateway",
    " Stereo",
    " Headset",
    " 免持聽筒",
    " 立體聲",
)

BT_IGNORED_NAMES = (
    "microsoft bluetooth enumerator",
    "microsoft bluetooth le enumerator",
    "bluetooth device (rfcomm protocol tdi)",
    "bluetooth device (personal area network)",
    "generic bluetooth adapter",
    "intel(r) wireless bluetooth",
    "realtek bluetooth adapter",
    "mediatel bluetooth",
    "device information service",
    "generic access profile",
    "generic attribute profile",
    "service discovery service",
)


def _clean_bt_device_name(raw_name: str) -> str:
    name = (raw_name or "").strip()
    if not name:
        return ""
    for suffix in BT_PROFILE_SUFFIXES:
        if name.lower().endswith(suffix.lower()) and len(name) > len(suffix) + 1:
            name = name[: -len(suffix)].strip()
    return name


def _is_ignored_bt_name(name: str) -> bool:
    lower = name.strip().lower()
    if not lower or len(lower) <= 1:
        return True
    for needle in BT_IGNORED_NAMES:
        if needle in lower:
            return True
    return False


BT_INPUT_CLASSES = {"hidclass", "mouse", "keyboard", "bluetoothvirtual"}
BT_AUDIO_CLASSES = {"media", "audioendpoint"}
BT_INPUT_SERVICES = ("mouhid", "kbdhid", "hidbth", "hidusb", "i8042prt")
BT_INPUT_KEYWORDS = (
    "mouse",
    "keyboard",
    "keypad",
    "pointer",
    "trackpad",
    "touchpad",
    "gamepad",
    "controller",
    "joystick",
    "stylus",
    "receiver",
    "滑鼠",
    "鍵盤",
    "指標",
    "觸控板",
    "手把",
    "搖桿",
    "接收器",
)
BT_AUDIO_KEYWORDS = (
    "audio",
    "head",
    "ear",
    "pods",
    "buds",
    "speaker",
    "airpods",
    "hands-free",
    "stereo",
    "音訊",
    "耳機",
    "喇叭",
    "立體聲",
    "免持",
)


def _is_input_bt_device(name: str, dev_class: str, service: str) -> bool:
    cls_l = (dev_class or "").strip().lower()
    svc_l = (service or "").strip().lower()
    text_l = (name or "").strip().lower()
    if cls_l in BT_INPUT_CLASSES:
        return True
    if any(svc_l == s or s in svc_l for s in BT_INPUT_SERVICES):
        return True
    return any(kw in text_l for kw in BT_INPUT_KEYWORDS)


def _is_audio_bt_device(enumerator: str, text: str, dev_class: str) -> bool:
    cls_l = (dev_class or "").strip().lower()
    if enumerator == "BTHHFENUM" or cls_l in BT_AUDIO_CLASSES:
        return True
    lower = (text or "").strip().lower()
    return any(kw in lower for kw in BT_AUDIO_KEYWORDS)


class BluetoothDeviceWatcher(threading.Thread):
    # 嚴禁高頻掃描藍牙／HID（容易直接造成無線滑鼠瞬卡），僅每 25 秒低頻偵測音訊裝置
    POLL_INTERVAL_SEC = 25.0
    DIGCF_PRESENT = 0x00000002
    DIGCF_ALLCLASSES = 0x00000004
    DEVPROP_TYPE_BYTE = 0x00000003
    DEVPROP_TYPE_UINT32 = 0x00000007
    DEVPROP_TYPE_GUID = 0x0000000D
    DEVPROP_TYPE_BOOLEAN = 0x00000011
    DEVPROP_TYPE_STRING = 0x00000012

    def __init__(self, stop_event: threading.Event) -> None:
        super().__init__(daemon=True, name="BluetoothDeviceWatcher")
        self._stop = stop_event
        self._enabled_event = threading.Event()
        self._enabled_event.set()
        self._baseline_ready = False
        self._prev_connected: dict[str, bool] = {}
        self._setupapi: Any = None
        self._init_setupapi()

    def _init_setupapi(self) -> None:
        try:
            sa = ctypes.windll.setupapi
            sa.SetupDiGetClassDevsW.argtypes = [c_void_p, c_wchar_p, wintypes.HWND, wintypes.DWORD]
            sa.SetupDiGetClassDevsW.restype = c_void_p
            sa.SetupDiEnumDeviceInfo.argtypes = [c_void_p, wintypes.DWORD, POINTER(SP_DEVINFO_DATA)]
            sa.SetupDiEnumDeviceInfo.restype = wintypes.BOOL
            sa.SetupDiGetDevicePropertyW.argtypes = [
                c_void_p,
                POINTER(SP_DEVINFO_DATA),
                POINTER(DEVPROPKEY),
                POINTER(wintypes.DWORD),
                c_void_p,
                wintypes.DWORD,
                POINTER(wintypes.DWORD),
                wintypes.DWORD,
            ]
            sa.SetupDiGetDevicePropertyW.restype = wintypes.BOOL
            sa.SetupDiDestroyDeviceInfoList.argtypes = [c_void_p]
            sa.SetupDiDestroyDeviceInfoList.restype = wintypes.BOOL
            self._setupapi = sa
        except Exception as exc:
            log_err(f"載入 SetupAPI 失敗：{exc}")
            self._setupapi = None

    def set_enabled(self, enabled: bool) -> None:
        if enabled:
            self._enabled_event.set()
        else:
            self._enabled_event.clear()

    def _read_dev_prop(
        self, hdev: Any, dev_info: SP_DEVINFO_DATA, prop_key: DEVPROPKEY
    ) -> tuple[int, Optional[bytes]]:
        sa = self._setupapi
        if sa is None:
            return 0, None
        prop_type = wintypes.DWORD(0)
        req_size = wintypes.DWORD(0)
        sa.SetupDiGetDevicePropertyW(
            hdev, byref(dev_info), byref(prop_key), byref(prop_type), None, 0, byref(req_size), 0
        )
        size = int(req_size.value)
        if size <= 0 or size > 4096:
            return 0, None
        buf = (ctypes.c_ubyte * size)()
        ok = sa.SetupDiGetDevicePropertyW(
            hdev, byref(dev_info), byref(prop_key), byref(prop_type), buf, size, byref(req_size), 0
        )
        if not ok:
            return 0, None
        return int(prop_type.value), bytes(buf)

    def _read_string_prop(
        self, hdev: Any, dev_info: SP_DEVINFO_DATA, prop_key: DEVPROPKEY
    ) -> str:
        ptype, raw = self._read_dev_prop(hdev, dev_info, prop_key)
        if ptype != self.DEVPROP_TYPE_STRING or not raw:
            return ""
        try:
            return raw.decode("utf-16-le", errors="ignore").rstrip("\x00").strip()
        except Exception:
            return ""

    def _read_bool_prop(
        self, hdev: Any, dev_info: SP_DEVINFO_DATA, prop_key: DEVPROPKEY
    ) -> Optional[bool]:
        ptype, raw = self._read_dev_prop(hdev, dev_info, prop_key)
        if ptype != self.DEVPROP_TYPE_BOOLEAN or not raw:
            return None
        return raw[0] != 0

    def _read_battery_prop(
        self, hdev: Any, dev_info: SP_DEVINFO_DATA
    ) -> Optional[int]:
        ptype, raw = self._read_dev_prop(hdev, dev_info, DEVPKEY_BLUETOOTH_BATTERY)
        if not raw:
            return None
        if ptype == self.DEVPROP_TYPE_BYTE and len(raw) >= 1:
            val = int(raw[0])
            return val if 0 <= val <= 100 else None
        if ptype == self.DEVPROP_TYPE_UINT32 and len(raw) >= 4:
            val = int.from_bytes(raw[:4], byteorder="little", signed=False)
            return val if 0 <= val <= 100 else None
        return None

    def _read_container_id(self, hdev: Any, dev_info: SP_DEVINFO_DATA) -> str:
        ptype, raw = self._read_dev_prop(hdev, dev_info, DEVPKEY_DEVICE_CONTAINER_ID)
        if ptype == self.DEVPROP_TYPE_GUID and raw and len(raw) == 16:
            return raw.hex()
        return ""

    def scan_devices(self) -> list[dict[str, Any]]:
        sa = self._setupapi
        if sa is None:
            return []

        invalid_handle = ctypes.c_void_p(-1).value
        containers: dict[str, dict[str, Any]] = {}

        # 僅掃描傳統音訊藍牙列舉器（排除 BTHLE 低功耗滑鼠／鍵盤／HID 週邊，杜絕干擾無線滑鼠）
        for enumerator in ("BTHENUM", "BTHHFENUM"):
            hdev = sa.SetupDiGetClassDevsW(
                None, enumerator, None, self.DIGCF_ALLCLASSES | self.DIGCF_PRESENT
            )
            if not hdev or hdev == invalid_handle:
                continue
            try:
                index = 0
                while index < 256:
                    dev_info = SP_DEVINFO_DATA()
                    dev_info.cbSize = ctypes.sizeof(SP_DEVINFO_DATA)
                    if not sa.SetupDiEnumDeviceInfo(hdev, index, byref(dev_info)):
                        break
                    index += 1

                    dev_class = self._read_string_prop(hdev, dev_info, DEVPKEY_DEVICE_CLASS)
                    dev_service = self._read_string_prop(hdev, dev_info, DEVPKEY_DEVICE_SERVICE)
                    raw_friendly = self._read_string_prop(hdev, dev_info, DEVPKEY_DEVICE_FRIENDLY_NAME)
                    raw_desc = self._read_string_prop(hdev, dev_info, DEVPKEY_DEVICE_DESC)
                    combined_text = f"{raw_friendly} {raw_desc}"

                    # 嚴格跳過 HID／滑鼠／鍵盤等輸入裝置，防止無線滑鼠卡頓
                    if _is_input_bt_device(combined_text, dev_class, dev_service):
                        continue

                    candidate_name = _clean_bt_device_name(raw_friendly or raw_desc)
                    if _is_ignored_bt_name(candidate_name):
                        continue

                    is_audio = _is_audio_bt_device(enumerator, combined_text, dev_class)
                    container_id = self._read_container_id(hdev, dev_info) or f"{enumerator}:{candidate_name.lower()}"
                    is_connected = self._read_bool_prop(hdev, dev_info, DEVPKEY_DEVICE_IS_CONNECTED)
                    battery = self._read_battery_prop(hdev, dev_info)

                    entry = containers.get(container_id)
                    if entry is None:
                        entry = {
                            "id": container_id,
                            "name": candidate_name,
                            "connected": bool(is_connected) if is_connected is not None else False,
                            "batteryPercent": battery,
                            "isAudioHint": is_audio,
                        }
                        containers[container_id] = entry
                    else:
                        # 保留較短且乾淨的裝置名稱
                        if candidate_name and len(candidate_name) < len(entry["name"]):
                            entry["name"] = candidate_name
                        if is_connected:
                            entry["connected"] = True
                        if battery is not None:
                            entry["batteryPercent"] = battery
                        if is_audio:
                            entry["isAudioHint"] = True
            except Exception as exc:
                log_err(f"掃描藍牙枚舉器 {enumerator} 異常：{exc}")
            finally:
                try:
                    sa.SetupDiDestroyDeviceInfoList(hdev)
                except Exception:
                    pass

        devices: list[dict[str, Any]] = []
        for item in containers.values():
            # 僅回報具備音訊特徵的藍牙耳機／喇叭，絕不納入帶電量的滑鼠／鍵盤或一般週邊
            if not item["isAudioHint"]:
                continue
            devices.append(
                {
                    "id": item["id"],
                    "name": item["name"],
                    "connected": bool(item["connected"]),
                    "batteryPercent": item["batteryPercent"],
                }
            )
        return devices

    def query_snapshot(self) -> list[dict[str, Any]]:
        try:
            devices = self.scan_devices()
        except Exception as exc:
            log_err(f"藍牙裝置快照掃描失敗：{exc}")
            devices = []
        emit(
            {
                "type": "bluetooth-event",
                "event": "snapshot",
                "devices": [
                    {
                        "name": d["name"],
                        "connected": d["connected"],
                        "batteryPercent": d["batteryPercent"],
                    }
                    for d in devices
                ],
                "timestamp": int(time.time() * 1000),
            }
        )
        return devices

    def run(self) -> None:
        while not self._stop.is_set():
            if not self._enabled_event.is_set():
                self._enabled_event.wait(0.8)
                continue

            try:
                devices = self.scan_devices()
                current_map: dict[str, bool] = {}
                for dev in devices:
                    dev_id = dev["id"]
                    is_conn = bool(dev["connected"])
                    current_map[dev_id] = is_conn

                    if self._baseline_ready:
                        was_conn = self._prev_connected.get(dev_id, False)
                        if is_conn and not was_conn:
                            emit(
                                {
                                    "type": "bluetooth-event",
                                    "event": "connected",
                                    "deviceName": dev["name"],
                                    "batteryPercent": dev["batteryPercent"],
                                    "timestamp": int(time.time() * 1000),
                                }
                            )

                self._prev_connected = current_map
                self._baseline_ready = True
            except Exception as exc:
                log_err(f"藍牙監聽週期失敗：{exc}")

            self._stop.wait(self.POLL_INTERVAL_SEC)


# ========================
# Windows SMTC 控制器與事件監聽（多工作階段優先選取 + 800ms 安全差異輪詢）
# ========================

class SmtcBridge:
    POLL_INTERVAL_SEC = 0.8

    def __init__(
        self,
        loop: asyncio.AbstractEventLoop,
        spectrum: SpectrumWorker,
        audio: AudioControlWorker,
    ) -> None:
        self._loop = loop
        self._spectrum = spectrum
        self._audio = audio
        self._manager: Any = None
        self._manager_tokens: list[tuple[str, Any]] = []
        self._session: Any = None
        self._bound_app_id: str = ""
        self._bound_session_key: str = ""
        self._bound_status: str = ""
        self._preferred_session_key: Optional[str] = None
        self._session_broken: bool = False
        self._tokens: list[tuple[str, Any]] = []
        self._refresh_task: Optional[asyncio.Task[None]] = None
        self._sync_lock = asyncio.Lock()
        self._thumbnail_cache_key: str = ""
        self._thumbnail_cache_data: Optional[str] = None
        self._last_media_fingerprint: Optional[tuple[Any, ...]] = None
        self._clock_track_key: tuple[str, str, str, str, str, int] = ("", "", "", "", "", 0)
        self._clock_status: str = "idle"
        self._clock_anchor_pos: float = 0.0
        self._clock_anchor_mono: float = 0.0
        self._clock_last_raw_pos: float = -1.0
        self._clock_last_updated_unix: Optional[float] = None
        self.is_playing: bool = False
        self.smtc_connected: bool = False
        self._stop_requested = False

        from winrt.windows.media.control import (  # type: ignore
            GlobalSystemMediaTransportControlsSessionManager,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus,
        )
        from winrt.windows.storage.streams import Buffer, InputStreamOptions  # type: ignore

        self._SessionManager = GlobalSystemMediaTransportControlsSessionManager
        self._PlaybackStatus = GlobalSystemMediaTransportControlsSessionPlaybackStatus
        self._Buffer = Buffer
        self._InputStreamOptions = InputStreamOptions

    async def start(self) -> None:
        self._manager = await self._SessionManager.request_async()
        self.smtc_connected = self._manager is not None
        if self._manager is not None:
            try:
                self._manager_tokens.append(
                    (
                        "current_session_changed",
                        self._manager.add_current_session_changed(self._on_manager_sessions_changed),
                    )
                )
            except Exception as exc:
                log_err(f"註冊 SMTC current_session_changed 失敗：{exc}")
            try:
                if hasattr(self._manager, "add_sessions_changed"):
                    self._manager_tokens.append(
                        (
                            "sessions_changed",
                            self._manager.add_sessions_changed(self._on_manager_sessions_changed),
                        )
                    )
            except Exception as exc:
                log_err(f"註冊 SMTC sessions_changed 失敗：{exc}")

        await self._sync_selected_session(force_publish=True)
        emit(
            {
                "type": "status",
                "ready": True,
                "smtcConnected": self.smtc_connected,
                "wasapiReady": self._spectrum.wasapi_ready,
                "wasapiDevice": self._spectrum.wasapi_device,
                "volumeReady": self._audio.volume_available,
                "micAvailable": self._audio.mic_available,
                "message": "已連線 Windows SMTC、WASAPI 與音訊控制橋接",
            }
        )
        self.emit_heartbeat()

    def emit_heartbeat(self) -> None:
        emit(
            {
                "type": "heartbeat",
                "smtcConnected": self.smtc_connected,
                "wasapiReady": self._spectrum.wasapi_ready,
                "volumeReady": self._audio.volume_available,
                "micAvailable": self._audio.mic_available,
                "isPlaying": self.is_playing,
                "timestamp": int(time.time() * 1000),
            }
        )

    def _schedule_refresh(self, delay: float = 0.08, force_publish: bool = False) -> None:
        if self._stop_requested:
            return
        if self._refresh_task and not self._refresh_task.done():
            self._refresh_task.cancel()

        async def _debounced() -> None:
            try:
                if delay > 0:
                    await asyncio.sleep(delay)
                await self._sync_selected_session(force_publish=force_publish)
            except asyncio.CancelledError:
                pass
            except Exception as exc:
                log_err(f"更新媒體狀態失敗：{exc}")

        self._refresh_task = self._loop.create_task(_debounced())

    def _on_manager_sessions_changed(self, _sender: Any, _args: Any) -> None:
        if self._stop_requested:
            return
        try:
            self._loop.call_soon_threadsafe(lambda: self._schedule_refresh(0.06, False))
        except RuntimeError:
            pass

    def _on_session_event(self, _sender: Any, _args: Any) -> None:
        if self._stop_requested:
            return
        try:
            self._loop.call_soon_threadsafe(lambda: self._schedule_refresh(0.08, False))
        except RuntimeError:
            pass

    def _detach_session_listeners(self) -> None:
        if not self._session:
            self._tokens.clear()
            return
        for event_name, token in self._tokens:
            try:
                remover = getattr(self._session, f"remove_{event_name}", None)
                if remover:
                    remover(token)
            except Exception:
                pass
        self._tokens.clear()

    def _detach_manager_listeners(self) -> None:
        if not self._manager:
            self._manager_tokens.clear()
            return
        for event_name, token in self._manager_tokens:
            try:
                remover = getattr(self._manager, f"remove_{event_name}", None)
                if remover:
                    remover(token)
            except Exception:
                pass
        self._manager_tokens.clear()

    def _safe_session_status(self, session: Any) -> str:
        try:
            playback_info = session.get_playback_info()
            return self._map_status(getattr(playback_info, "playback_status", None))
        except Exception:
            return "idle"

    def _get_all_sessions(self) -> list[Any]:
        if not self._manager:
            return []
        try:
            raw_sessions = self._manager.get_sessions()
            if raw_sessions is None:
                return []
            return list(raw_sessions)
        except Exception as exc:
            log_err(f"枚舉 SMTC get_sessions() 失敗：{exc}")
            return []

    def select_session(self, session_key: Optional[str]) -> None:
        normalized = session_key.strip() if isinstance(session_key, str) and session_key.strip() else None
        self._preferred_session_key = normalized
        self._last_media_fingerprint = None
        self._schedule_refresh(0.0, force_publish=True)

    async def _enumerate_session_entries(self) -> list[dict[str, Any]]:
        sessions = self._get_all_sessions()
        entries: list[dict[str, Any]] = []
        seen_counts: dict[str, int] = {}

        for s in sessions:
            raw_app_id = (getattr(s, "source_app_user_model_id", "") or "").strip()
            base_key = (raw_app_id or "unknown").lower()
            idx = seen_counts.get(base_key, 0) + 1
            seen_counts[base_key] = idx
            session_key = base_key if idx == 1 else f"{base_key}#{idx}"
            source_app = format_app_name(raw_app_id)
            status = self._safe_session_status(s)
            media_props = None
            title = ""
            artist = ""
            try:
                media_props = await s.try_get_media_properties_async()
                title = (getattr(media_props, "title", "") or "").strip()
                artist = (getattr(media_props, "artist", "") or "").strip()
            except Exception:
                media_props = None

            if not title and status in ("stopped", "idle"):
                continue

            entries.append(
                {
                    "session": s,
                    "sessionKey": session_key,
                    "appId": raw_app_id,
                    "appIdLower": base_key,
                    "sourceApp": source_app,
                    "title": title or "未命名媒體",
                    "artist": artist or source_app,
                    "status": status,
                    "mediaProps": media_props,
                }
            )
        return entries

    def _select_best_session_entry(self, entries: list[dict[str, Any]]) -> Optional[dict[str, Any]]:
        if not self._manager or not entries:
            self._preferred_session_key = None
            return None

        # 優先級 0：使用者於多媒體來源切換器明確鎖定的工作階段（若該播放器已關閉則自動退回自動選取）
        if self._preferred_session_key:
            for entry in entries:
                if entry["sessionKey"] == self._preferred_session_key:
                    return entry
            self._preferred_session_key = None

        try:
            current_session = self._manager.get_current_session()
        except Exception:
            current_session = None

        current_app_id = (
            (getattr(current_session, "source_app_user_model_id", "") or "").lower()
            if current_session is not None
            else ""
        )

        # 優先級 1：優先選取正在播放（PLAYING）的活躍工作階段（例如 YouTube / Spotify）
        playing_entries = [e for e in entries if e["status"] == "playing"]
        paused_entries = [e for e in entries if e["status"] == "paused"]

        if playing_entries:
            if current_app_id:
                for entry in playing_entries:
                    if entry["appIdLower"] == current_app_id:
                        return entry
            return playing_entries[0]

        # 優先級 2：若無正在播放，退回系統 current_session（若其為暫停或可用）
        if current_app_id:
            for entry in entries:
                if entry["appIdLower"] == current_app_id and entry["status"] in ("playing", "paused"):
                    return entry

        # 優先級 3：退回最近一次暫停的工作階段（優先保留先前已綁定的工作階段）
        if paused_entries:
            if self._bound_session_key:
                for entry in paused_entries:
                    if entry["sessionKey"] == self._bound_session_key:
                        return entry
            if self._bound_app_id:
                prev_lower = self._bound_app_id.lower()
                for entry in paused_entries:
                    if entry["appIdLower"] == prev_lower:
                        return entry
            return paused_entries[0]

        if current_app_id:
            for entry in entries:
                if entry["appIdLower"] == current_app_id:
                    return entry

        return entries[0]

    def _attach_session_listeners(
        self, session: Any, app_id: str, session_key: str, status: str
    ) -> None:
        self._detach_session_listeners()
        self._session = session
        self._bound_app_id = app_id
        self._bound_session_key = session_key
        self._bound_status = status
        self._session_broken = False
        if session is None:
            return
        try:
            self._tokens.append(
                (
                    "media_properties_changed",
                    session.add_media_properties_changed(self._on_session_event),
                )
            )
            self._tokens.append(
                (
                    "playback_info_changed",
                    session.add_playback_info_changed(self._on_session_event),
                )
            )
            self._tokens.append(
                (
                    "timeline_properties_changed",
                    session.add_timeline_properties_changed(self._on_session_event),
                )
            )
        except Exception as exc:
            log_err(f"註冊 SMTC 工作階段事件失敗：{exc}")

    async def _sync_selected_session(self, force_publish: bool = False) -> None:
        if self._stop_requested or not self._manager:
            return
        async with self._sync_lock:
            entries = await self._enumerate_session_entries()
            selected = self._select_best_session_entry(entries)
            if selected is None:
                if self._session is not None:
                    self._detach_session_listeners()
                    self._session = None
                    self._bound_app_id = ""
                    self._bound_session_key = ""
                    self._bound_status = ""
                    self._session_broken = False
                await self.publish_state(
                    session_override=None,
                    force=force_publish,
                    sessions_payload=[],
                    active_session_key=None,
                )
                return

            best = selected["session"]
            best_app_id = selected["appId"]
            best_session_key = selected["sessionKey"]
            best_status = selected["status"]

            sessions_payload = [
                {
                    "sessionKey": entry["sessionKey"],
                    "sourceApp": entry["sourceApp"],
                    "title": entry["title"],
                    "artist": entry["artist"],
                    "status": entry["status"],
                    "isActive": entry["sessionKey"] == best_session_key,
                }
                for entry in entries
            ]

            need_rebind = (
                self._session is None
                or self._session_broken
                or best_session_key != self._bound_session_key
                or best_app_id != self._bound_app_id
                or (best_status == "playing" and self._bound_status != "playing")
            )
            if need_rebind:
                self._attach_session_listeners(best, best_app_id, best_session_key, best_status)
            else:
                self._bound_status = best_status

            await self.publish_state(
                session_override=best,
                force=force_publish,
                sessions_payload=sessions_payload,
                active_session_key=best_session_key,
                media_props_override=selected["mediaProps"],
            )

    async def _read_thumbnail_data_url(self, thumbnail_ref: Any, cache_key: str) -> Optional[str]:
        if cache_key and cache_key == self._thumbnail_cache_key and self._thumbnail_cache_data:
            return self._thumbnail_cache_data
        if thumbnail_ref is None:
            return None
        stream = None
        try:
            stream = await thumbnail_ref.open_read_async()
            size = int(stream.size)
            if size <= 0 or size > 4 * 1024 * 1024:
                return None
            buf = self._Buffer(size)
            read_buf = await stream.read_async(buf, size, self._InputStreamOptions.READ_AHEAD)
            raw = bytes(read_buf)
            if not raw:
                return None
            if raw[:4] == b"\x89PNG":
                mime = "image/png"
            elif raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
                mime = "image/webp"
            else:
                mime = "image/jpeg"
            data_url = f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"
            self._thumbnail_cache_key = cache_key
            self._thumbnail_cache_data = data_url
            return data_url
        except Exception:
            return None
        finally:
            if stream is not None:
                try:
                    stream.close()
                except Exception:
                    pass

    def _map_status(self, status_val: Any) -> str:
        ps = self._PlaybackStatus
        if status_val == ps.PLAYING:
            return "playing"
        if status_val == ps.PAUSED:
            return "paused"
        if status_val == ps.STOPPED:
            return "stopped"
        return "idle"

    def _emit_empty_media_if_changed(
        self, force: bool = False, sessions_payload: Optional[list[dict[str, Any]]] = None
    ) -> None:
        self.is_playing = False
        self._spectrum.set_playing(False)
        self._clock_track_key = ("", "", "", "", "", 0)
        self._clock_status = "idle"
        self._clock_anchor_pos = 0.0
        self._clock_anchor_mono = 0.0
        self._clock_last_raw_pos = -1.0
        self._clock_last_updated_unix = None
        resolved_sessions = sessions_payload or []
        fp = (
            "none",
            self._preferred_session_key,
            tuple((s["sessionKey"], s["status"]) for s in resolved_sessions),
        )
        if force or fp != self._last_media_fingerprint:
            self._last_media_fingerprint = fp
            emit(
                {
                    "type": "media",
                    "hasMedia": False,
                    "track": None,
                    "sessions": resolved_sessions,
                    "activeSessionKey": None,
                    "selectedSessionKey": self._preferred_session_key,
                }
            )

    def _resolve_live_position(
        self,
        track_key: tuple[str, str, str, str, str, int],
        status: str,
        raw_pos_sec: float,
        end_sec: float,
        last_updated_unix: Optional[float],
    ) -> float:
        """
        結合 timeline.last_updated_time 與本地單調時鐘推算真實播放秒數，
        防止 Chrome / Edge SMTC 停滯舊 position 把已往前推進的時鐘倒退拉回。
        """
        now_mono = time.monotonic()
        now_unix = time.time()

        def clamp_pos(val: float) -> float:
            safe = max(0.0, float(val))
            return min(end_sec, safe) if end_sec > 0 else safe

        projected_pos = clamp_pos(raw_pos_sec)
        if status == "playing" and last_updated_unix is not None:
            elapsed_since_update = now_unix - last_updated_unix
            max_sane_elapsed = max(end_sec + 30.0, 86400.0)
            if 0.0 <= elapsed_since_update <= max_sane_elapsed:
                projected_pos = clamp_pos(raw_pos_sec + elapsed_since_update)

        same_track = track_key == self._clock_track_key
        if not same_track:
            self._clock_track_key = track_key
            self._clock_status = status
            self._clock_anchor_pos = projected_pos
            self._clock_anchor_mono = now_mono
            self._clock_last_raw_pos = raw_pos_sec
            self._clock_last_updated_unix = last_updated_unix
            return projected_pos

        local_pos = (
            clamp_pos(self._clock_anchor_pos + max(0.0, now_mono - self._clock_anchor_mono))
            if self._clock_status == "playing"
            else clamp_pos(self._clock_anchor_pos)
        )

        same_raw_pos = abs(raw_pos_sec - self._clock_last_raw_pos) <= 0.05
        same_updated_ts = (
            (last_updated_unix is None and self._clock_last_updated_unix is None)
            or (
                last_updated_unix is not None
                and self._clock_last_updated_unix is not None
                and abs(last_updated_unix - self._clock_last_updated_unix) <= 0.05
            )
        )

        # 狀態切換（playing <-> paused / stopped）
        if status != self._clock_status:
            if self._clock_status == "playing" and status != "playing":
                resolved = projected_pos if (not same_raw_pos or not same_updated_ts) else local_pos
            elif self._clock_status != "playing" and status == "playing":
                resolved = projected_pos if not same_raw_pos else local_pos
            else:
                resolved = projected_pos
            self._clock_status = status
            self._clock_anchor_pos = clamp_pos(resolved)
            self._clock_anchor_mono = now_mono
            self._clock_last_raw_pos = raw_pos_sec
            self._clock_last_updated_unix = last_updated_unix
            return self._clock_anchor_pos

        # 同曲持續播放中
        if status == "playing":
            if same_raw_pos and same_updated_ts:
                # 若 last_updated_time 無效或未更新，嚴禁用過期舊 position 倒退覆寫本地時鐘
                if last_updated_unix is not None and abs(projected_pos - local_pos) <= 1.8:
                    return max(local_pos, projected_pos)
                return local_pos

            self._clock_last_raw_pos = raw_pos_sec
            self._clock_last_updated_unix = last_updated_unix
            if abs(projected_pos - local_pos) > 1.8:
                # 實質 Seek／跳轉（> 1.8s）-> 立即校準錨點
                self._clock_anchor_pos = projected_pos
                self._clock_anchor_mono = now_mono
                return projected_pos
            # 差異 <= 1.8s -> 絕不倒退拉回
            if projected_pos > local_pos:
                self._clock_anchor_pos = projected_pos
                self._clock_anchor_mono = now_mono
                return projected_pos
            return local_pos

        # 同曲非播放中（例如暫停下使用者手動拖曳進度條）
        if not same_raw_pos or not same_updated_ts:
            self._clock_anchor_pos = projected_pos
            self._clock_anchor_mono = now_mono
            self._clock_last_raw_pos = raw_pos_sec
            self._clock_last_updated_unix = last_updated_unix
            return projected_pos

        return local_pos

    async def publish_state(
        self,
        session_override: Any = None,
        force: bool = False,
        sessions_payload: Optional[list[dict[str, Any]]] = None,
        active_session_key: Optional[str] = None,
        media_props_override: Any = None,
    ) -> None:
        session = session_override if session_override is not None else self._session
        resolved_sessions = sessions_payload if sessions_payload is not None else []
        resolved_active_key = (
            active_session_key
            if active_session_key is not None
            else (self._bound_session_key or None)
        )
        if session is None:
            self._emit_empty_media_if_changed(force=force, sessions_payload=resolved_sessions)
            return

        try:
            media_props = (
                media_props_override
                if media_props_override is not None
                else await session.try_get_media_properties_async()
            )
            playback_info = session.get_playback_info()
            timeline = session.get_timeline_properties()
        except Exception:
            self._session_broken = True
            self._emit_empty_media_if_changed(force=force, sessions_payload=resolved_sessions)
            return

        title = (getattr(media_props, "title", "") or "").strip()
        artist = (getattr(media_props, "artist", "") or "").strip()
        album = (getattr(media_props, "album_title", "") or "").strip()
        source_app = format_app_name(getattr(session, "source_app_user_model_id", "") or "")
        status = self._map_status(getattr(playback_info, "playback_status", None))

        if not title and status in ("stopped", "idle"):
            self._emit_empty_media_if_changed(force=force, sessions_payload=resolved_sessions)
            return

        controls = getattr(playback_info, "controls", None)
        can_play = bool(getattr(controls, "is_play_enabled", True))
        can_pause = bool(getattr(controls, "is_pause_enabled", True))
        can_next = bool(getattr(controls, "is_next_enabled", True))
        can_previous = bool(getattr(controls, "is_previous_enabled", True))
        can_seek = bool(getattr(controls, "is_playback_position_enabled", True))

        def td_to_sec(val: Any) -> float:
            if val is None:
                return 0.0
            if hasattr(val, "total_seconds"):
                return max(0.0, float(val.total_seconds()))
            dur = getattr(val, "duration", 0)
            return max(0.0, float(dur) / 10_000_000.0)

        def dt_to_unix_sec(val: Any) -> Optional[float]:
            if val is None:
                return None
            try:
                if hasattr(val, "timestamp"):
                    year = getattr(val, "year", 0)
                    if year <= 1970:
                        return None
                    if getattr(val, "tzinfo", None) is None:
                        import datetime as _dt

                        val = val.replace(tzinfo=_dt.timezone.utc)
                    ts = float(val.timestamp())
                    return ts if ts > 0 else None
                ut = getattr(val, "universal_time", None)
                if isinstance(ut, (int, float)) and ut > 116444736000000000:
                    return (float(ut) - 116444736000000000.0) / 10_000_000.0
            except Exception:
                return None
            return None

        raw_position_sec = td_to_sec(getattr(timeline, "position", None))
        end_sec = td_to_sec(getattr(timeline, "end_time", None))
        last_updated_unix = dt_to_unix_sec(getattr(timeline, "last_updated_time", None))
        if end_sec > 0 and raw_position_sec > end_sec:
            raw_position_sec = end_sec

        resolved_title = title or "未命名媒體"
        resolved_artist = artist or source_app
        clock_track_key = (
            resolved_active_key or source_app,
            source_app,
            resolved_title,
            resolved_artist,
            album,
            int(round(end_sec)),
        )
        position_sec = self._resolve_live_position(
            clock_track_key,
            status,
            raw_position_sec,
            end_sec,
            last_updated_unix,
        )

        cache_key = f"{source_app}|{title}|{artist}|{album}"
        thumb = await self._read_thumbnail_data_url(
            getattr(media_props, "thumbnail", None), cache_key
        )

        self.is_playing = status == "playing"
        self._spectrum.set_playing(self.is_playing)

        rounded_pos = round(position_sec, 2)
        rounded_dur = round(end_sec, 2)
        thumb_sig = f"{len(thumb)}:{thumb[-24:]}" if thumb else ""

        sessions_sig = tuple(
            (
                s["sessionKey"],
                s["sourceApp"],
                s["title"],
                s["status"],
                bool(s["isActive"]),
            )
            for s in resolved_sessions
        )
        fingerprint = (
            "media",
            resolved_active_key,
            self._preferred_session_key,
            sessions_sig,
            resolved_title,
            resolved_artist,
            album,
            source_app,
            status,
            int(round(rounded_pos)),
            int(round(rounded_dur)),
            can_play,
            can_pause,
            can_next,
            can_previous,
            can_seek and end_sec > 0,
            thumb_sig,
        )

        if not force and fingerprint == self._last_media_fingerprint:
            return

        self._last_media_fingerprint = fingerprint
        emit(
            {
                "type": "media",
                "hasMedia": True,
                "sessions": resolved_sessions,
                "activeSessionKey": resolved_active_key,
                "selectedSessionKey": self._preferred_session_key,
                "track": {
                    "title": resolved_title,
                    "artist": resolved_artist,
                    "album": album,
                    "sourceApp": source_app,
                    "thumbnailDataUrl": thumb,
                    "status": status,
                    "positionSec": rounded_pos,
                    "durationSec": rounded_dur,
                    "canPlay": can_play,
                    "canPause": can_pause,
                    "canNext": can_next,
                    "canPrevious": can_previous,
                    "canSeek": can_seek and end_sec > 0,
                    "updatedAt": int(time.time() * 1000),
                },
            }
        )

    async def handle_control(self, action: str, position_sec: Optional[float]) -> None:
        if self._session is None or self._session_broken:
            await self._sync_selected_session(force_publish=False)
        session = self._session
        if session is None:
            return
        try:
            if action == "play":
                await session.try_play_async()
            elif action == "pause":
                await session.try_pause_async()
            elif action == "toggle":
                await session.try_toggle_play_pause_async()
            elif action == "next":
                await session.try_skip_next_async()
            elif action == "previous":
                await session.try_skip_previous_async()
            elif action == "seek" and position_sec is not None:
                target_pos = max(0.0, float(position_sec))
                self._clock_anchor_pos = target_pos
                self._clock_anchor_mono = time.monotonic()
                self._clock_last_raw_pos = target_pos
                ticks = max(0, int(target_pos * 10_000_000))
                await session.try_change_playback_position_async(ticks)
        except Exception as exc:
            log_err(f"執行媒體指令 {action} 失敗：{exc}")
            self._session_broken = True
        finally:
            self._schedule_refresh(0.12, True)

    async def periodic_tasks(self, stop_event: threading.Event) -> None:
        elapsed_ticks = 0
        while not stop_event.is_set():
            await asyncio.sleep(self.POLL_INTERVAL_SEC)
            if stop_event.is_set():
                break
            elapsed_ticks += 1
            try:
                await self._sync_selected_session(force_publish=False)
            except Exception as exc:
                log_err(f"定時輪詢 SMTC 工作階段異常：{exc}")
            if elapsed_ticks % 6 == 0:
                self.emit_heartbeat()

    def stop(self) -> None:
        self._stop_requested = True
        self._detach_session_listeners()
        self._detach_manager_listeners()
        self._spectrum.set_playing(False)


async def main() -> None:
    stop_event = threading.Event()
    loop = asyncio.get_running_loop()

    audio = AudioControlWorker(stop_event)
    audio.start()
    audio.wait_ready(timeout=2.5)

    spectrum = SpectrumWorker(stop_event)
    spectrum.start()

    fullscreen = FullscreenWatcher(stop_event)
    fullscreen.start()

    telemetry = TelemetryWorker(stop_event)
    telemetry.start()

    luminance = LuminanceSamplerWorker(stop_event)
    luminance.start()

    drag_approach = DragApproachWatcher(stop_event)
    drag_approach.start()

    power_watcher = PowerStatusWatcher(stop_event)
    power_watcher.start()

    bluetooth_watcher = BluetoothDeviceWatcher(stop_event)
    bluetooth_watcher.start()

    bridge: Optional[SmtcBridge] = None
    try:
        bridge = SmtcBridge(loop, spectrum, audio)
        await bridge.start()
    except Exception as exc:
        log_err(f"SMTC 初始化失敗：{exc}")
        emit({"type": "error", "message": f"SMTC 初始化失敗：{exc}"})
        stop_event.set()
        return

    periodic_task = asyncio.create_task(bridge.periodic_tasks(stop_event))

    def stdin_reader() -> None:
        for raw_line in sys.stdin:
            line = raw_line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            msg_type = msg.get("type")
            if msg_type == "shutdown":
                stop_event.set()
                break
            elif msg_type == "ping":
                loop.call_soon_threadsafe(bridge.emit_heartbeat)  # type: ignore
            elif msg_type == "refresh":
                loop.call_soon_threadsafe(lambda: bridge._schedule_refresh(0.0, True))  # type: ignore
                audio.enqueue({"type": "audio-refresh"})
            elif msg_type in (
                "volume",
                "mic",
                "audio-refresh",
                "session-volume",
                "session-mute",
                "set-output-device",
            ):
                audio.enqueue(msg)
            elif msg_type == "telemetry":
                if msg.get("action") == "sample-once":
                    telemetry.sample_once()
                else:
                    telemetry.set_enabled(bool(msg.get("enabled", False)))
            elif msg_type == "luminance":
                if msg.get("action") == "sample-once":
                    luminance.sample_once(
                        explicit_rect=msg.get("rect") if isinstance(msg.get("rect"), dict) else None,
                        force_emit=True,
                    )
                else:
                    luminance.configure(
                        enabled=bool(msg.get("enabled", False)),
                        rect=msg.get("rect") if isinstance(msg.get("rect"), dict) else None,
                    )
            elif msg_type == "drag-approach":
                drag_approach.configure(
                    enabled=bool(msg.get("enabled", False)),
                    zone=msg.get("zone") if isinstance(msg.get("zone"), dict) else None,
                )
            elif msg_type == "spectrum":
                spectrum.set_visible(bool(msg.get("enabled", True)))
            elif msg_type == "power":
                if msg.get("action") == "query":
                    power_watcher.query_once(force_emit=True)
                elif "enabled" in msg:
                    power_watcher.set_enabled(bool(msg.get("enabled", True)))
            elif msg_type == "bluetooth":
                if msg.get("action") == "query":
                    bluetooth_watcher.query_snapshot()
                elif "enabled" in msg:
                    bluetooth_watcher.set_enabled(bool(msg.get("enabled", True)))
            elif msg_type == "patch_window_frame":
                raw_hwnd = msg.get("hwnd")
                try:
                    hwnd_int = int(raw_hwnd) if raw_hwnd is not None else 0
                except (TypeError, ValueError):
                    hwnd_int = 0
                ok, detail = patch_window_frame(hwnd_int)
                emit(
                    {
                        "type": "window-frame-patched",
                        "hwnd": hwnd_int,
                        "ok": ok,
                        "message": detail,
                    }
                )
            elif msg_type == "select-session":
                raw_key = msg.get("sessionKey")
                session_key = (
                    str(raw_key).strip()
                    if isinstance(raw_key, str) and raw_key.strip()
                    else None
                )
                loop.call_soon_threadsafe(lambda k=session_key: bridge.select_session(k))
            elif msg_type == "control":
                action = str(msg.get("action", ""))
                pos = msg.get("positionSec")
                pos_val = float(pos) if isinstance(pos, (int, float)) else None
                loop.call_soon_threadsafe(
                    lambda a=action, p=pos_val: loop.create_task(bridge.handle_control(a, p))  # type: ignore
                )
        stop_event.set()

    reader_thread = threading.Thread(target=stdin_reader, daemon=True, name="StdinReader")
    reader_thread.start()

    while not stop_event.is_set():
        await asyncio.sleep(0.25)

    periodic_task.cancel()
    try:
        await periodic_task
    except asyncio.CancelledError:
        pass
    bridge.stop()


def run_convert_webp_cli(source_path: str, output_path: str) -> int:
    """供封裝版 PureIsland 免外部 Python 直接呼叫的離線 WebP 轉換＋清除 EXIF 模式"""
    try:
        from PIL import Image, ImageOps  # type: ignore

        with Image.open(source_path) as im:
            im = ImageOps.exif_transpose(im)
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
            im.save(output_path, format="WEBP", quality=82, method=4)
        return 0
    except Exception as exc:
        log_err(f"WebP 離線轉換失敗：{exc}")
        return 1


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "--convert-webp":
        sys.exit(run_convert_webp_cli(sys.argv[2], sys.argv[3]))
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
