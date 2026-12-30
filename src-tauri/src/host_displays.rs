// [本机物理显示器与实时抓屏引擎] 纯 Rust + Win32 GDI，零新增外部依赖、零抢焦点探测真实多屏并抓取桌面实时画面

use chrono::{Local, SecondsFormat};
use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VirtualBounds {
    pub min_x: i32,
    pub min_y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostDisplayInfo {
    pub id: String,
    pub index: usize,
    pub device_name: String,
    pub label: String,
    pub is_primary: bool,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub orientation: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostDisplayTopology {
    pub platform: String,
    pub source: String,
    pub total_count: usize,
    pub virtual_bounds: VirtualBounds,
    pub displays: Vec<HostDisplayInfo>,
    pub detected_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayCapturePayload {
    pub display_id: String,
    pub width: u32,
    pub height: u32,
    pub source_width: u32,
    pub source_height: u32,
    pub mime_type: String,
    pub data_url: String,
    pub captured_at: String,
    pub excludes_self_window: bool,
}

fn now_iso() -> String {
    Local::now().to_rfc3339_opts(SecondsFormat::Secs, false)
}

fn clean_device_name(raw: &str, fallback_idx: usize) -> String {
    let trimmed = raw.trim().trim_start_matches(r"\\.\");
    if trimmed.is_empty() {
        format!("DISPLAY{}", fallback_idx)
    } else {
        trimmed.to_string()
    }
}

fn build_display_label(index: usize, is_primary: bool, width: u32, height: u32) -> String {
    let role = if is_primary { "主屏" } else { "副屏" };
    format!("{} {} · {}×{}", role, index, width, height)
}

fn compute_virtual_bounds(displays: &[HostDisplayInfo]) -> VirtualBounds {
    if displays.is_empty() {
        return VirtualBounds {
            min_x: 0,
            min_y: 0,
            width: 1920,
            height: 1080,
        };
    }
    let min_x = displays.iter().map(|d| d.x).min().unwrap_or(0);
    let min_y = displays.iter().map(|d| d.y).min().unwrap_or(0);
    let max_x = displays
        .iter()
        .map(|d| d.x.saturating_add(d.width as i32))
        .max()
        .unwrap_or(1920);
    let max_y = displays
        .iter()
        .map(|d| d.y.saturating_add(d.height as i32))
        .max()
        .unwrap_or(1080);
    VirtualBounds {
        min_x,
        min_y,
        width: (max_x - min_x).max(1) as u32,
        height: (max_y - min_y).max(1) as u32,
    }
}

fn fallback_topology() -> HostDisplayTopology {
    let item = HostDisplayInfo {
        id: "display-1".to_string(),
        index: 1,
        device_name: "DISPLAY1".to_string(),
        label: "主屏 1 · 1920×1080".to_string(),
        is_primary: true,
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        scale_factor: 1.0,
        orientation: "landscape".to_string(),
    };
    HostDisplayTopology {
        platform: std::env::consts::OS.to_string(),
        source: "tauri_native".to_string(),
        total_count: 1,
        virtual_bounds: VirtualBounds {
            min_x: 0,
            min_y: 0,
            width: 1920,
            height: 1080,
        },
        displays: vec![item],
        detected_at: now_iso(),
    }
}

// [零依赖 Base64 编码器] 避免引入额外 crate
fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i] as u32;
        let b1 = if i + 1 < input.len() {
            input[i + 1] as u32
        } else {
            0
        };
        let b2 = if i + 2 < input.len() {
            input[i + 2] as u32
        } else {
            0
        };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if i + 1 < input.len() {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < input.len() {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

// [零依赖 24-bit BMP 封装] 将 GDI 32-bit BGRA top-down 缓冲区打包为标准 BMP，供 WebView2 原生高速渲染
fn encode_bmp_24_from_bgra_topdown(width: u32, height: u32, bgra: &[u8]) -> Vec<u8> {
    let row_bytes = (width as usize) * 3;
    let padded_row = (row_bytes + 3) & !3;
    let pixel_array_size = padded_row * (height as usize);
    let file_size = 54 + pixel_array_size;

    let mut bmp = Vec::with_capacity(file_size);
    // BITMAPFILEHEADER (14 bytes)
    bmp.extend_from_slice(b"BM");
    bmp.extend_from_slice(&(file_size as u32).to_le_bytes());
    bmp.extend_from_slice(&0u16.to_le_bytes());
    bmp.extend_from_slice(&0u16.to_le_bytes());
    bmp.extend_from_slice(&54u32.to_le_bytes());

    // BITMAPINFOHEADER (40 bytes) — 负高度表示 top-down，省去整帧行翻转
    bmp.extend_from_slice(&40u32.to_le_bytes());
    bmp.extend_from_slice(&(width as i32).to_le_bytes());
    bmp.extend_from_slice(&(-(height as i32)).to_le_bytes());
    bmp.extend_from_slice(&1u16.to_le_bytes());
    bmp.extend_from_slice(&24u16.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&(pixel_array_size as u32).to_le_bytes());
    bmp.extend_from_slice(&2835i32.to_le_bytes());
    bmp.extend_from_slice(&2835i32.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());

    let pad = padded_row - row_bytes;
    let w = width as usize;
    let h = height as usize;
    for y in 0..h {
        let row_start = y * w * 4;
        for x in 0..w {
            let p = row_start + x * 4;
            if p + 2 < bgra.len() {
                bmp.push(bgra[p]);     // B
                bmp.push(bgra[p + 1]); // G
                bmp.push(bgra[p + 2]); // R
            } else {
                bmp.extend_from_slice(&[24, 34, 52]);
            }
        }
        for _ in 0..pad {
            bmp.push(0);
        }
    }
    bmp
}

// [防套娃抓屏排除] 控制 Win32 SetWindowDisplayAffinity，打开实景桌面视窗时从系统抓屏排除 HQ 自身窗口
#[cfg(windows)]
pub fn set_window_capture_exclusion(window: &WebviewWindow, exclude: bool) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
    };
    if let Ok(hwnd) = window.hwnd() {
        let affinity = if exclude {
            WDA_EXCLUDEFROMCAPTURE
        } else {
            WDA_NONE
        };
        let ok = unsafe { SetWindowDisplayAffinity(hwnd.0 as _, affinity) };
        return ok != 0;
    }
    false
}

#[cfg(not(windows))]
pub fn set_window_capture_exclusion(_window: &WebviewWindow, _exclude: bool) -> bool {
    false
}

#[cfg(windows)]
struct RawMonitor {
    device_name: String,
    is_primary: bool,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

#[cfg(windows)]
unsafe extern "system" fn monitor_enum_proc(
    hmonitor: windows_sys::Win32::Graphics::Gdi::HMONITOR,
    _hdc: windows_sys::Win32::Graphics::Gdi::HDC,
    _lprect: *mut windows_sys::Win32::Foundation::RECT,
    lparam: windows_sys::Win32::Foundation::LPARAM,
) -> windows_sys::Win32::Foundation::BOOL {
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFOEXW};
    use windows_sys::Win32::UI::WindowsAndMessaging::MONITORINFOF_PRIMARY;

    let list = &mut *(lparam as *mut Vec<RawMonitor>);
    let mut info: MONITORINFOEXW = std::mem::zeroed();
    info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
    if GetMonitorInfoW(hmonitor, &mut info as *mut MONITORINFOEXW as *mut _) != 0 {
        let rc = info.monitorInfo.rcMonitor;
        let width = (rc.right - rc.left).max(1) as u32;
        let height = (rc.bottom - rc.top).max(1) as u32;
        let is_primary = (info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY) != 0;
        let nul_pos = info
            .szDevice
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(info.szDevice.len());
        let raw_name = String::from_utf16_lossy(&info.szDevice[..nul_pos]);
        list.push(RawMonitor {
            device_name: clean_device_name(&raw_name, list.len() + 1),
            is_primary,
            x: rc.left,
            y: rc.top,
            width,
            height,
        });
    }
    1
}

// [枚举本机物理显示器] Win32 EnumDisplayMonitors + Tauri scale_factor 补充
#[cfg(windows)]
pub fn enumerate_host_displays(window: Option<&WebviewWindow>) -> HostDisplayTopology {
    use windows_sys::Win32::Graphics::Gdi::EnumDisplayMonitors;

    let mut raw_list: Vec<RawMonitor> = Vec::new();
    unsafe {
        EnumDisplayMonitors(
            std::ptr::null_mut(),
            std::ptr::null(),
            Some(monitor_enum_proc),
            (&mut raw_list as *mut Vec<RawMonitor>) as windows_sys::Win32::Foundation::LPARAM,
        );
    }

    if raw_list.is_empty() {
        return fallback_topology();
    }

    // 补充 Tauri 查询到的每屏 DPI 缩放倍率（按位置匹配）
    let tauri_scales: Vec<(i32, i32, f64)> = window
        .and_then(|w| w.available_monitors().ok())
        .map(|mons| {
            mons.into_iter()
                .map(|m| (m.position().x, m.position().y, m.scale_factor()))
                .collect()
        })
        .unwrap_or_default();

    raw_list.sort_by_key(|m| (m.x, m.y, !m.is_primary));

    let displays: Vec<HostDisplayInfo> = raw_list
        .into_iter()
        .enumerate()
        .map(|(i, m)| {
            let idx = i + 1;
            let scale = tauri_scales
                .iter()
                .find(|(tx, ty, _)| (*tx - m.x).abs() <= 4 && (*ty - m.y).abs() <= 4)
                .map(|(_, _, sf)| (*sf * 100.0).round() / 100.0)
                .unwrap_or(1.0);
            let orientation = if m.height > m.width {
                "portrait".to_string()
            } else {
                "landscape".to_string()
            };
            HostDisplayInfo {
                id: format!("display-{}", idx),
                index: idx,
                device_name: m.device_name,
                label: build_display_label(idx, m.is_primary, m.width, m.height),
                is_primary: m.is_primary,
                x: m.x,
                y: m.y,
                width: m.width,
                height: m.height,
                scale_factor: scale,
                orientation,
            }
        })
        .collect();

    HostDisplayTopology {
        platform: "windows".to_string(),
        source: "tauri_native".to_string(),
        total_count: displays.len(),
        virtual_bounds: compute_virtual_bounds(&displays),
        displays,
        detected_at: now_iso(),
    }
}

#[cfg(not(windows))]
pub fn enumerate_host_displays(_window: Option<&WebviewWindow>) -> HostDisplayTopology {
    fallback_topology()
}

fn resolve_target_display<'a>(
    topology: &'a HostDisplayTopology,
    display_id: Option<&str>,
) -> Option<&'a HostDisplayInfo> {
    if let Some(raw_id) = display_id {
        let trimmed = raw_id.trim();
        if !trimmed.is_empty() {
            if let Some(found) = topology
                .displays
                .iter()
                .find(|d| d.id == trimmed || d.device_name.eq_ignore_ascii_case(trimmed))
            {
                return Some(found);
            }
        }
    }
    topology
        .displays
        .iter()
        .find(|d| d.is_primary)
        .or_else(|| topology.displays.first())
}

// [Win32 GDI 区域缩放抓屏] StretchBlt(HALFTONE) 直接硬件/GDI 缩放目标显示器，快速且零抢焦点
#[cfg(windows)]
fn capture_rect_scaled_bmp(
    src_x: i32,
    src_y: i32,
    src_w: u32,
    src_h: u32,
    dst_w: u32,
    dst_h: u32,
) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Graphics::Gdi::{
        CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
        ReleaseDC, SelectObject, SetBrushOrgEx, SetStretchBltMode, StretchBlt, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, HALFTONE, SRCCOPY,
    };

    unsafe {
        let hdc_screen = GetDC(std::ptr::null_mut());
        if hdc_screen.is_null() {
            return Err("无法获取屏幕 DC".to_string());
        }

        let hdc_mem = CreateCompatibleDC(hdc_screen);
        if hdc_mem.is_null() {
            ReleaseDC(std::ptr::null_mut(), hdc_screen);
            return Err("CreateCompatibleDC 失败".to_string());
        }

        let hbitmap = CreateCompatibleBitmap(hdc_screen, dst_w as i32, dst_h as i32);
        if hbitmap.is_null() {
            DeleteDC(hdc_mem);
            ReleaseDC(std::ptr::null_mut(), hdc_screen);
            return Err("CreateCompatibleBitmap 失败".to_string());
        }

        let old_obj = SelectObject(hdc_mem, hbitmap);
        SetStretchBltMode(hdc_mem, HALFTONE as i32);
        let _ = SetBrushOrgEx(hdc_mem, 0, 0, std::ptr::null_mut());

        let mut ok = StretchBlt(
            hdc_mem,
            0,
            0,
            dst_w as i32,
            dst_h as i32,
            hdc_screen,
            src_x,
            src_y,
            src_w as i32,
            src_h as i32,
            SRCCOPY | CAPTUREBLT,
        );
        if ok == 0 {
            ok = StretchBlt(
                hdc_mem,
                0,
                0,
                dst_w as i32,
                dst_h as i32,
                hdc_screen,
                src_x,
                src_y,
                src_w as i32,
                src_h as i32,
                SRCCOPY,
            );
        }

        let mut bmi: BITMAPINFO = std::mem::zeroed();
        bmi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        bmi.bmiHeader.biWidth = dst_w as i32;
        bmi.bmiHeader.biHeight = -(dst_h as i32);
        bmi.bmiHeader.biPlanes = 1;
        bmi.bmiHeader.biBitCount = 32;
        bmi.bmiHeader.biCompression = BI_RGB;

        let mut bgra = vec![0u8; (dst_w as usize) * (dst_h as usize) * 4];
        let lines = if ok != 0 {
            GetDIBits(
                hdc_mem,
                hbitmap,
                0,
                dst_h,
                bgra.as_mut_ptr() as *mut _,
                &mut bmi,
                DIB_RGB_COLORS,
            )
        } else {
            0
        };

        SelectObject(hdc_mem, old_obj);
        DeleteObject(hbitmap);
        DeleteDC(hdc_mem);
        ReleaseDC(std::ptr::null_mut(), hdc_screen);

        if ok == 0 || lines == 0 {
            return Err("GDI StretchBlt / GetDIBits 抓屏失败".to_string());
        }

        Ok(encode_bmp_24_from_bgra_topdown(dst_w, dst_h, &bgra))
    }
}

#[cfg(not(windows))]
fn capture_rect_scaled_bmp(
    _src_x: i32,
    _src_y: i32,
    _src_w: u32,
    _src_h: u32,
    dst_w: u32,
    dst_h: u32,
) -> Result<Vec<u8>, String> {
    let bgra = vec![36u8; (dst_w as usize) * (dst_h as usize) * 4];
    Ok(encode_bmp_24_from_bgra_topdown(dst_w, dst_h, &bgra))
}

pub fn capture_host_display(
    window: Option<&WebviewWindow>,
    display_id: Option<&str>,
    max_width: u32,
    excludes_self_window: bool,
) -> Result<DisplayCapturePayload, String> {
    let topo = enumerate_host_displays(window);
    let target = resolve_target_display(&topo, display_id)
        .ok_or_else(|| "未找到可用物理显示器".to_string())?;

    let clamped_w = max_width.clamp(80, 1920);
    let (dst_w, dst_h) = if target.width > clamped_w {
        let ratio = clamped_w as f64 / target.width.max(1) as f64;
        (clamped_w, ((target.height as f64 * ratio).round() as u32).max(1))
    } else {
        (target.width.max(1), target.height.max(1))
    };

    let bmp_bytes = capture_rect_scaled_bmp(
        target.x,
        target.y,
        target.width,
        target.height,
        dst_w,
        dst_h,
    )?;
    let b64 = encode_base64(&bmp_bytes);

    Ok(DisplayCapturePayload {
        display_id: target.id.clone(),
        width: dst_w,
        height: dst_h,
        source_width: target.width,
        source_height: target.height,
        mime_type: "image/bmp".to_string(),
        data_url: format!("data:image/bmp;base64,{}", b64),
        captured_at: now_iso(),
        excludes_self_window,
    })
}

pub fn capture_all_host_displays(
    window: Option<&WebviewWindow>,
    max_width: u32,
    excludes_self_window: bool,
) -> Vec<DisplayCapturePayload> {
    let topo = enumerate_host_displays(window);
    let mut results = Vec::with_capacity(topo.displays.len());
    for disp in &topo.displays {
        if let Ok(cap) =
            capture_host_display(window, Some(&disp.id), max_width, excludes_self_window)
        {
            results.push(cap);
        }
    }
    results
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_base64_and_bmp_encoding() {
        assert_eq!(encode_base64(b"HQ"), "SFE=");
        assert_eq!(encode_base64(b"abc"), "YWJj");
        let bgra = vec![255, 128, 64, 255, 10, 20, 30, 255, 0, 0, 0, 255, 255, 255, 255, 255];
        let bmp = encode_bmp_24_from_bgra_topdown(2, 2, &bgra);
        assert_eq!(&bmp[0..2], b"BM");
        assert!(bmp.len() >= 54 + 16);
    }

    #[test]
    fn test_enumerate_and_capture_display() {
        let topo = enumerate_host_displays(None);
        assert!(topo.total_count >= 1);
        assert_eq!(topo.total_count, topo.displays.len());
        match capture_host_display(None, Some(&topo.displays[0].id), 160, false) {
            Ok(cap) => {
                assert!(cap.data_url.starts_with("data:image/bmp;base64,"));
                assert!(cap.width <= 160 && cap.width >= 60);
            }
            Err(_) if std::env::var_os("CI").is_some() => {
                // 无头 CI Runner 无交互式桌面会话时允许 GDI 抓屏优雅降级
            }
            Err(err) => panic!("capture primary display: {}", err),
        }
    }
}
