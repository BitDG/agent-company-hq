"""[本机物理显示器与实时抓屏模块] 基于 Win32 EnumDisplayMonitors + GDI BitBlt 零抢焦点探测真实多屏拓扑并采集局部桌面画面。"""

from __future__ import annotations

import base64
import ctypes
import io
import platform
import sys
import threading
import time
from ctypes import wintypes
from datetime import datetime
from typing import Literal

from PIL import Image
from pydantic import BaseModel, Field


class VirtualBounds(BaseModel):
    """[虚拟桌面总边界] 包围全部物理显示器的最小矩形。"""

    minX: int
    minY: int
    width: int
    height: int


class HostDisplayInfo(BaseModel):
    """[本机物理显示器信息] 真实映射当前操作系统单块显示器的几何坐标、分辨率与朝向。"""

    id: str
    index: int
    deviceName: str
    label: str
    isPrimary: bool
    x: int
    y: int
    width: int
    height: int
    scaleFactor: float = 1.0
    orientation: Literal["landscape", "portrait"] = "landscape"


class HostDisplayTopology(BaseModel):
    """[本机多屏拓扑快照] 驱动老板桌动态多屏像素布局与实景桌面视窗选屏。"""

    platform: str
    source: Literal["tauri_native", "python_native", "browser_fallback"] = "python_native"
    totalCount: int
    virtualBounds: VirtualBounds
    displays: list[HostDisplayInfo] = Field(default_factory=list)
    detectedAt: str


class DisplayCapturePayload(BaseModel):
    """[实时桌面抓屏载荷] 返回单块物理显示器的缩放图像 Data URL（仅本地回环传输）。"""

    displayId: str
    width: int
    height: int
    sourceWidth: int
    sourceHeight: int
    mimeType: str
    dataUrl: str
    capturedAt: str
    excludesSelfWindow: bool = False


_CAPTURE_CACHE_LOCK = threading.Lock()
_CAPTURE_CACHE: dict[tuple[str, int, int], tuple[float, DisplayCapturePayload]] = {}
_CAPTURE_TTL_SECONDS = 0.22
_DPI_INIT_DONE = False


def _ensure_dpi_awareness() -> None:
    """[DPI 感知] 启用 Per-Monitor DPI 感知，保证枚举与 BitBlt 获取真实物理像素坐标。"""
    global _DPI_INIT_DONE
    if _DPI_INIT_DONE or sys.platform != "win32":
        return
    _DPI_INIT_DONE = True
    try:
        # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
        return
    except (AttributeError, OSError):
        pass
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except (AttributeError, OSError):
        pass


def _now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _clean_device_name(raw_name: str, fallback_idx: int) -> str:
    cleaned = raw_name.strip().replace("\\\\.\\", "")
    return cleaned or f"DISPLAY{fallback_idx}"


def _build_display_label(index: int, is_primary: bool, width: int, height: int) -> str:
    role = "主屏" if is_primary else "副屏"
    return f"{role} {index} · {width}×{height}"


def _compute_virtual_bounds(displays: list[HostDisplayInfo]) -> VirtualBounds:
    if not displays:
        return VirtualBounds(minX=0, minY=0, width=1920, height=1080)
    min_x = min(d.x for d in displays)
    min_y = min(d.y for d in displays)
    max_x = max(d.x + d.width for d in displays)
    max_y = max(d.y + d.height for d in displays)
    return VirtualBounds(
        minX=min_x,
        minY=min_y,
        width=max(1, max_x - min_x),
        height=max(1, max_y - min_y),
    )


def _fallback_topology() -> HostDisplayTopology:
    item = HostDisplayInfo(
        id="display-1",
        index=1,
        deviceName="DISPLAY1",
        label="主屏 1 · 1920×1080",
        isPrimary=True,
        x=0,
        y=0,
        width=1920,
        height=1080,
        scaleFactor=1.0,
        orientation="landscape",
    )
    return HostDisplayTopology(
        platform=platform.system().lower() or "unknown",
        source="python_native",
        totalCount=1,
        virtualBounds=VirtualBounds(minX=0, minY=0, width=1920, height=1080),
        displays=[item],
        detectedAt=_now_iso(),
    )


if sys.platform == "win32":
    CCHDEVICENAME = 32
    MONITORINFOF_PRIMARY = 0x00000001
    SRCCOPY = 0x00CC0020
    CAPTUREBLT = 0x40000000
    BI_RGB = 0
    DIB_RGB_COLORS = 0

    class _MONITORINFOEXW(ctypes.Structure):
        _fields_ = [
            ("cbSize", wintypes.DWORD),
            ("rcMonitor", wintypes.RECT),
            ("rcWork", wintypes.RECT),
            ("dwFlags", wintypes.DWORD),
            ("szDevice", wintypes.WCHAR * CCHDEVICENAME),
        ]

    class _BITMAPINFOHEADER(ctypes.Structure):
        _fields_ = [
            ("biSize", wintypes.DWORD),
            ("biWidth", wintypes.LONG),
            ("biHeight", wintypes.LONG),
            ("biPlanes", wintypes.WORD),
            ("biBitCount", wintypes.WORD),
            ("biCompression", wintypes.DWORD),
            ("biSizeImage", wintypes.DWORD),
            ("biXPelsPerMeter", wintypes.LONG),
            ("biYPelsPerMeter", wintypes.LONG),
            ("biClrUsed", wintypes.DWORD),
            ("biClrImportant", wintypes.DWORD),
        ]

    class _BITMAPINFO(ctypes.Structure):
        _fields_ = [
            ("bmiHeader", _BITMAPINFOHEADER),
            ("bmiColors", wintypes.DWORD * 3),
        ]

    _MONITORENUMPROC = ctypes.WINFUNCTYPE(
        wintypes.BOOL,
        wintypes.HMONITOR,
        wintypes.HDC,
        ctypes.POINTER(wintypes.RECT),
        wintypes.LPARAM,
    )


def _query_monitor_scale_win32(hmonitor: int) -> float:
    if sys.platform != "win32":
        return 1.0
    try:
        dpi_x = wintypes.UINT(96)
        dpi_y = wintypes.UINT(96)
        # MDT_EFFECTIVE_DPI = 0
        hr = ctypes.windll.shcore.GetDpiForMonitor(
            ctypes.c_void_p(hmonitor),
            0,
            ctypes.byref(dpi_x),
            ctypes.byref(dpi_y),
        )
        if hr == 0 and dpi_x.value > 0:
            return round(dpi_x.value / 96.0, 2)
    except (AttributeError, OSError):
        pass
    return 1.0


def enumerate_host_displays() -> HostDisplayTopology:
    """[本机显示器枚举] 严格按物理空间从左到右、从上到下排序，确保老板桌屏幕排布与现实一致。"""
    if sys.platform != "win32":
        return _fallback_topology()

    _ensure_dpi_awareness()
    user32 = ctypes.windll.user32
    raw_items: list[dict[str, object]] = []

    def _callback(
        hmonitor: int,
        _hdc: int,
        _lprect: object,
        _lparam: int,
    ) -> bool:
        info = _MONITORINFOEXW()
        info.cbSize = ctypes.sizeof(_MONITORINFOEXW)
        if user32.GetMonitorInfoW(ctypes.c_void_p(hmonitor), ctypes.byref(info)):
            rect = info.rcMonitor
            width = max(1, int(rect.right - rect.left))
            height = max(1, int(rect.bottom - rect.top))
            is_primary = bool(info.dwFlags & MONITORINFOF_PRIMARY)
            raw_items.append(
                {
                    "deviceName": _clean_device_name(info.szDevice, len(raw_items) + 1),
                    "isPrimary": is_primary,
                    "x": int(rect.left),
                    "y": int(rect.top),
                    "width": width,
                    "height": height,
                    "scaleFactor": _query_monitor_scale_win32(hmonitor),
                }
            )
        return True

    cb = _MONITORENUMPROC(_callback)
    try:
        user32.EnumDisplayMonitors(0, 0, cb, 0)
    except OSError:
        return _fallback_topology()

    if not raw_items:
        return _fallback_topology()

    # 按物理空间从左到右、从上到下稳定排序（与老板面向多屏的视觉顺序完全一致）
    raw_items.sort(key=lambda item: (int(item["x"]), int(item["y"]), not bool(item["isPrimary"])))

    displays: list[HostDisplayInfo] = []
    for idx, item in enumerate(raw_items, start=1):
        width = int(item["width"])
        height = int(item["height"])
        is_primary = bool(item["isPrimary"])
        orientation: Literal["landscape", "portrait"] = "portrait" if height > width else "landscape"
        displays.append(
            HostDisplayInfo(
                id=f"display-{idx}",
                index=idx,
                deviceName=str(item["deviceName"]),
                label=_build_display_label(idx, is_primary, width, height),
                isPrimary=is_primary,
                x=int(item["x"]),
                y=int(item["y"]),
                width=width,
                height=height,
                scaleFactor=float(item["scaleFactor"]),
                orientation=orientation,
            )
        )

    return HostDisplayTopology(
        platform="windows",
        source="python_native",
        totalCount=len(displays),
        virtualBounds=_compute_virtual_bounds(displays),
        displays=displays,
        detectedAt=_now_iso(),
    )


def _capture_rect_win32(x: int, y: int, width: int, height: int) -> Image.Image:
    """[Win32 GDI 零抢焦点区域抓屏] 直接从屏幕 DC BitBlt 抓取指定物理显示器区域。"""
    _ensure_dpi_awareness()
    user32 = ctypes.windll.user32
    gdi32 = ctypes.windll.gdi32

    user32.GetDC.argtypes = [wintypes.HWND]
    user32.GetDC.restype = wintypes.HDC
    user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
    user32.ReleaseDC.restype = ctypes.c_int

    gdi32.CreateCompatibleDC.argtypes = [wintypes.HDC]
    gdi32.CreateCompatibleDC.restype = wintypes.HDC
    gdi32.CreateCompatibleBitmap.argtypes = [wintypes.HDC, ctypes.c_int, ctypes.c_int]
    gdi32.CreateCompatibleBitmap.restype = wintypes.HBITMAP
    gdi32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
    gdi32.SelectObject.restype = wintypes.HGDIOBJ
    gdi32.BitBlt.argtypes = [
        wintypes.HDC,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        wintypes.HDC,
        ctypes.c_int,
        ctypes.c_int,
        wintypes.DWORD,
    ]
    gdi32.BitBlt.restype = wintypes.BOOL
    gdi32.GetDIBits.argtypes = [
        wintypes.HDC,
        wintypes.HBITMAP,
        wintypes.UINT,
        wintypes.UINT,
        ctypes.c_void_p,
        ctypes.POINTER(_BITMAPINFO),
        wintypes.UINT,
    ]
    gdi32.GetDIBits.restype = ctypes.c_int
    gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
    gdi32.DeleteDC.argtypes = [wintypes.HDC]

    hdc_screen = user32.GetDC(None)
    if not hdc_screen:
        raise RuntimeError("无法获取桌面屏幕 DC")

    hdc_mem = None
    hbitmap = None
    old_obj = None
    try:
        hdc_mem = gdi32.CreateCompatibleDC(hdc_screen)
        if not hdc_mem:
            raise RuntimeError("CreateCompatibleDC 失败")
        hbitmap = gdi32.CreateCompatibleBitmap(hdc_screen, width, height)
        if not hbitmap:
            raise RuntimeError("CreateCompatibleBitmap 失败")
        old_obj = gdi32.SelectObject(hdc_mem, hbitmap)

        ok = gdi32.BitBlt(hdc_mem, 0, 0, width, height, hdc_screen, x, y, SRCCOPY | CAPTUREBLT)
        if not ok:
            ok = gdi32.BitBlt(hdc_mem, 0, 0, width, height, hdc_screen, x, y, SRCCOPY)
        if not ok:
            raise RuntimeError("BitBlt 抓屏失败")

        bmi = _BITMAPINFO()
        bmi.bmiHeader.biSize = ctypes.sizeof(_BITMAPINFOHEADER)
        bmi.bmiHeader.biWidth = width
        bmi.bmiHeader.biHeight = -height  # top-down DIB
        bmi.bmiHeader.biPlanes = 1
        bmi.bmiHeader.biBitCount = 32
        bmi.bmiHeader.biCompression = BI_RGB

        buf_size = width * height * 4
        raw_buf = ctypes.create_string_buffer(buf_size)
        lines = gdi32.GetDIBits(hdc_mem, hbitmap, 0, height, raw_buf, ctypes.byref(bmi), DIB_RGB_COLORS)
        if lines == 0:
            raise RuntimeError("GetDIBits 读取像素失败")

        return Image.frombuffer("RGB", (width, height), raw_buf.raw, "raw", "BGRX", 0, 1).copy()
    finally:
        if hdc_mem and old_obj:
            gdi32.SelectObject(hdc_mem, old_obj)
        if hbitmap:
            gdi32.DeleteObject(hbitmap)
        if hdc_mem:
            gdi32.DeleteDC(hdc_mem)
        user32.ReleaseDC(None, hdc_screen)


def _resolve_target_display(topology: HostDisplayTopology, display_id: str | None) -> HostDisplayInfo:
    if not topology.displays:
        return _fallback_topology().displays[0]
    cleaned = (display_id or "").strip()
    if cleaned:
        for disp in topology.displays:
            if disp.id == cleaned or disp.deviceName.lower() == cleaned.lower():
                return disp
    for disp in topology.displays:
        if disp.isPrimary:
            return disp
    return topology.displays[0]


def capture_host_display(
    display_id: str | None = None,
    max_width: int = 960,
    quality: int = 74,
) -> DisplayCapturePayload:
    """[单屏实时抓取] 按目标显示器抓屏并缩放为轻量 JPEG Data URL，带 220ms 防抖缓存。"""
    clamped_w = max(80, min(1920, int(max_width)))
    clamped_q = max(35, min(92, int(quality)))
    topology = enumerate_host_displays()
    target = _resolve_target_display(topology, display_id)

    cache_key = (target.id, clamped_w, clamped_q)
    now_mono = time.monotonic()
    with _CAPTURE_CACHE_LOCK:
        cached = _CAPTURE_CACHE.get(cache_key)
        if cached and (now_mono - cached[0]) < _CAPTURE_TTL_SECONDS:
            return cached[1]

    if sys.platform != "win32":
        img = Image.new("RGB", (min(clamped_w, target.width), max(60, int(min(clamped_w, target.width) * 9 / 16))), (26, 39, 64))
    else:
        img = _capture_rect_win32(target.x, target.y, target.width, target.height)

    if img.width > clamped_w:
        new_h = max(1, round(img.height * (clamped_w / img.width)))
        img = img.resize((clamped_w, new_h), Image.Resampling.BILINEAR)

    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=clamped_q, optimize=False)
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")

    payload = DisplayCapturePayload(
        displayId=target.id,
        width=img.width,
        height=img.height,
        sourceWidth=target.width,
        sourceHeight=target.height,
        mimeType="image/jpeg",
        dataUrl=f"data:image/jpeg;base64,{encoded}",
        capturedAt=_now_iso(),
        excludesSelfWindow=False,
    )

    with _CAPTURE_CACHE_LOCK:
        _CAPTURE_CACHE[cache_key] = (now_mono, payload)
    return payload


def capture_all_host_displays(max_width: int = 180, quality: int = 62) -> list[DisplayCapturePayload]:
    """[全屏批量缩略抓取] 供老板办公桌动态微屏单次请求获取全部显示器的实时画面。"""
    topology = enumerate_host_displays()
    results: list[DisplayCapturePayload] = []
    for disp in topology.displays:
        try:
            results.append(capture_host_display(disp.id, max_width=max_width, quality=quality))
        except RuntimeError:
            continue
    return results
