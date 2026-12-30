// [Windows 动态桌面壁纸引擎]
// 兼容 Windows 11 24H2/25H2+ RaisedDesktop（Progman 内嵌 SHELLDLL_DefView 之下、Child WorkerW 之上）
// 与 Windows 10 / Windows 11 23H2 传统 WorkerW 双架构；支持多屏目标定位、样式完整备份与零残影安全卸载

use std::sync::Mutex;

use tauri::WebviewWindow;

use crate::host_displays::enumerate_host_displays;

#[derive(Debug, Default, Clone)]
pub struct WallpaperAttachment {
    pub active: bool,
    pub parent_hwnd: isize,
    pub defview_hwnd: isize,
    pub is_raised_desktop: bool,
    pub saved_style: isize,
    pub saved_ex_style: isize,
    pub target_id: String,
    pub rect_x: i32,
    pub rect_y: i32,
    pub rect_w: i32,
    pub rect_h: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WallpaperTargetRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

// [解析壁纸物理目标区域] 支持 primary（主屏）、all（跨全屏虚拟桌面）或指定 display-N
pub fn resolve_wallpaper_rect(
    window: Option<&WebviewWindow>,
    target: &str,
) -> (String, WallpaperTargetRect) {
    let topo = enumerate_host_displays(window);
    let normalized = target.trim();

    if normalized.eq_ignore_ascii_case("all") {
        let vb = topo.virtual_bounds;
        return (
            "all".to_string(),
            WallpaperTargetRect {
                x: vb.min_x,
                y: vb.min_y,
                width: vb.width.max(320) as i32,
                height: vb.height.max(240) as i32,
            },
        );
    }

    if !normalized.is_empty() && !normalized.eq_ignore_ascii_case("primary") {
        if let Some(disp) = topo
            .displays
            .iter()
            .find(|d| d.id.eq_ignore_ascii_case(normalized) || d.device_name.eq_ignore_ascii_case(normalized))
        {
            return (
                disp.id.clone(),
                WallpaperTargetRect {
                    x: disp.x,
                    y: disp.y,
                    width: disp.width.max(320) as i32,
                    height: disp.height.max(240) as i32,
                },
            );
        }
    }

    if let Some(primary) = topo
        .displays
        .iter()
        .find(|d| d.is_primary)
        .or_else(|| topo.displays.first())
    {
        return (
            "primary".to_string(),
            WallpaperTargetRect {
                x: primary.x,
                y: primary.y,
                width: primary.width.max(320) as i32,
                height: primary.height.max(240) as i32,
            },
        );
    }

    (
        "primary".to_string(),
        WallpaperTargetRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        },
    )
}

#[cfg(windows)]
mod win_impl {
    use super::*;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, POINT};
    use windows_sys::Win32::Graphics::Gdi::{
        InvalidateRect, RedrawWindow, ScreenToClient, RDW_ALLCHILDREN, RDW_ERASE, RDW_INVALIDATE,
        RDW_UPDATENOW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, FindWindowExW, FindWindowW, GetWindowLongPtrW, IsWindow, SendMessageTimeoutW,
        SetLayeredWindowAttributes, SetParent, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE,
        GWL_STYLE, HWND_NOTOPMOST, HWND_TOP, LWA_ALPHA, SMTO_NORMAL, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, WS_BORDER,
        WS_CAPTION, WS_CHILD, WS_CLIPSIBLINGS, WS_DLGFRAME, WS_EX_APPWINDOW, WS_EX_CLIENTEDGE,
        WS_EX_DLGMODALFRAME, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_NOREDIRECTIONBITMAP,
        WS_EX_STATICEDGE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_WINDOWEDGE, WS_MAXIMIZEBOX,
        WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME, WS_VISIBLE,
    };

    fn wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    struct LegacyWorkerSearch {
        defview_w: Vec<u16>,
        workerw_w: Vec<u16>,
        target_workerw: HWND,
    }

    unsafe extern "system" fn enum_find_legacy_workerw(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam as *mut LegacyWorkerSearch);
        let defview = FindWindowExW(hwnd, null_mut(), ctx.defview_w.as_ptr(), null());
        if !defview.is_null() {
            let next_worker = FindWindowExW(null_mut(), hwnd, ctx.workerw_w.as_ptr(), null());
            if !next_worker.is_null() {
                ctx.target_workerw = next_worker;
                return 0;
            }
        }
        1
    }

    struct DesktopHostLayer {
        parent_hwnd: HWND,
        defview_hwnd: HWND,
        is_raised_desktop: bool,
    }

    unsafe fn resolve_desktop_host_layer() -> Result<DesktopHostLayer, String> {
        let progman_w = wide_null("Progman");
        let defview_w = wide_null("SHELLDLL_DefView");
        let workerw_w = wide_null("WorkerW");

        let progman = FindWindowW(progman_w.as_ptr(), null());
        if progman.is_null() {
            return Err("未找到 Windows Progman 桌面宿主窗口".to_string());
        }

        // 触发系统确保桌面壁纸分层（Win10 生成兄弟 WorkerW，Win11 24H2+ 确保子 WorkerW 就绪）
        let mut msg_result: usize = 0;
        let _ = SendMessageTimeoutW(
            progman,
            0x052C,
            0x000D,
            0x0001,
            SMTO_NORMAL,
            1000,
            &mut msg_result,
        );

        let progman_ex = GetWindowLongPtrW(progman, GWL_EXSTYLE) as u32;
        let defview_in_progman = FindWindowExW(progman, null_mut(), defview_w.as_ptr(), null());
        let child_workerw = FindWindowExW(progman, null_mut(), workerw_w.as_ptr(), null());

        // 路径 A：Windows 11 24H2 / 25H2+ RaisedDesktop（Progman 含 WS_EX_NOREDIRECTIONBITMAP，且 SHELLDLL_DefView 与 WorkerW 均为其子窗）
        if !defview_in_progman.is_null()
            && ((progman_ex & WS_EX_NOREDIRECTIONBITMAP) != 0 || !child_workerw.is_null())
        {
            return Ok(DesktopHostLayer {
                parent_hwnd: progman,
                defview_hwnd: defview_in_progman,
                is_raised_desktop: true,
            });
        }

        // 路径 B：Windows 10 / Windows 11 23H2 传统兄弟 WorkerW
        let mut search = LegacyWorkerSearch {
            defview_w,
            workerw_w: workerw_w.clone(),
            target_workerw: null_mut(),
        };
        EnumWindows(
            Some(enum_find_legacy_workerw),
            (&mut search as *mut LegacyWorkerSearch) as LPARAM,
        );
        if !search.target_workerw.is_null() {
            return Ok(DesktopHostLayer {
                parent_hwnd: search.target_workerw,
                defview_hwnd: null_mut(),
                is_raised_desktop: false,
            });
        }

        // 兜底：若 Progman 下仍有子 WorkerW，挂入其中
        if !child_workerw.is_null() {
            return Ok(DesktopHostLayer {
                parent_hwnd: child_workerw,
                defview_hwnd: null_mut(),
                is_raised_desktop: false,
            });
        }

        Err("未能定位 Windows 桌面壁纸容器 (WorkerW / Progman)".to_string())
    }

    pub fn attach_window_as_wallpaper(
        window: &WebviewWindow,
        target: &str,
        attachment_lock: &Mutex<WallpaperAttachment>,
    ) -> Result<WallpaperAttachment, String> {
        let hwnd = window
            .hwnd()
            .map_err(|e| format!("获取主窗口句柄失败: {}", e))?
            .0 as HWND;
        let (resolved_target_id, rect) = resolve_wallpaper_rect(Some(window), target);

        unsafe {
            let host = resolve_desktop_host_layer()?;

            let mut guard = attachment_lock
                .lock()
                .map_err(|_| "壁纸状态锁异常".to_string())?;

            // 仅首次进入壁纸态时保存原始顶层样式，防止反复切换污染备份
            if !guard.active {
                guard.saved_style = GetWindowLongPtrW(hwnd, GWL_STYLE);
                guard.saved_ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            }

            let base_style = guard.saved_style as u32;
            let base_ex = guard.saved_ex_style as u32;

            let strip_style = WS_CAPTION
                | WS_THICKFRAME
                | WS_MINIMIZEBOX
                | WS_MAXIMIZEBOX
                | WS_SYSMENU
                | WS_POPUP
                | WS_BORDER
                | WS_DLGFRAME;
            let new_style = (base_style & !strip_style) | WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS;

            let strip_ex = WS_EX_DLGMODALFRAME
                | WS_EX_WINDOWEDGE
                | WS_EX_CLIENTEDGE
                | WS_EX_STATICEDGE
                | WS_EX_APPWINDOW
                | WS_EX_TOPMOST;
            let mut new_ex = (base_ex & !strip_ex) | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;

            // Win11 24H2+ Progman 具备 WS_EX_NOREDIRECTIONBITMAP，子窗需 WS_EX_LAYERED 参与 DWM 合成（且保留原有 WS_EX_NOREDIRECTIONBITMAP 以兼容 WebView2 DirectComposition）
            if host.is_raised_desktop {
                new_ex |= WS_EX_LAYERED;
            }

            SetWindowLongPtrW(hwnd, GWL_STYLE, new_style as isize);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex as isize);

            // 若未携带 WS_EX_NOREDIRECTIONBITMAP（非 DirectComposition 表面），补齐不透明 Alpha 属性
            if host.is_raised_desktop && (new_ex & WS_EX_NOREDIRECTIONBITMAP) == 0 {
                let _ = SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA);
            }

            let _ = SetParent(hwnd, host.parent_hwnd);

            // 将目标显示器物理屏幕坐标转换为父容器（Progman / WorkerW）客户区局部坐标（兼容多屏负坐标偏移）
            let mut origin = POINT {
                x: rect.x,
                y: rect.y,
            };
            let _ = ScreenToClient(host.parent_hwnd, &mut origin);

            // RaisedDesktop：精确夹在 SHELLDLL_DefView（桌面图标）紧后方、系统静态壁纸 WorkerW 之上
            let insert_after = if host.is_raised_desktop && !host.defview_hwnd.is_null() {
                host.defview_hwnd
            } else {
                HWND_TOP
            };

            let _ = SetWindowPos(
                hwnd,
                insert_after,
                origin.x,
                origin.y,
                rect.width,
                rect.height,
                SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW,
            );

            guard.active = true;
            guard.parent_hwnd = host.parent_hwnd as isize;
            guard.defview_hwnd = host.defview_hwnd as isize;
            guard.is_raised_desktop = host.is_raised_desktop;
            guard.target_id = resolved_target_id;
            guard.rect_x = rect.x;
            guard.rect_y = rect.y;
            guard.rect_w = rect.width;
            guard.rect_h = rect.height;

            Ok(guard.clone())
        }
    }

    pub fn detach_wallpaper_window(
        window: &WebviewWindow,
        attachment_lock: &Mutex<WallpaperAttachment>,
    ) -> bool {
        let prev = match attachment_lock.lock() {
            Ok(mut guard) => {
                if !guard.active {
                    return false;
                }
                let snap = guard.clone();
                guard.active = false;
                snap
            }
            Err(_) => return false,
        };

        let Ok(raw_hwnd) = window.hwnd() else {
            return false;
        };
        let hwnd = raw_hwnd.0 as HWND;

        unsafe {
            // 1. 脱离 Progman / WorkerW，恢复为独立顶层窗口
            let _ = SetParent(hwnd, null_mut());

            // 2. 还原进入壁纸前的完整样式与扩展样式
            let restored_style = (prev.saved_style as u32) & !WS_CHILD;
            SetWindowLongPtrW(hwnd, GWL_STYLE, restored_style as isize);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, prev.saved_ex_style);

            let _ = SetWindowPos(
                hwnd,
                HWND_NOTOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );

            // 3. 主动通知 Progman / WorkerW 重绘背景，杜绝退出壁纸后桌面残留上一帧残影
            let parent = prev.parent_hwnd as HWND;
            if !parent.is_null() && IsWindow(parent) != 0 {
                let _ = RedrawWindow(
                    parent,
                    null(),
                    null_mut(),
                    RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN | RDW_UPDATENOW,
                );
                let workerw_w = wide_null("WorkerW");
                let child_workerw = FindWindowExW(parent, null_mut(), workerw_w.as_ptr(), null());
                if !child_workerw.is_null() {
                    let _ = InvalidateRect(child_workerw, null(), 1);
                }
            }
        }
        true
    }

    // [实时自检] 校验当前窗口是否仍正确挂载在桌面父窗与图标层下方（供真机诊断与测试核验）
    pub fn inspect_wallpaper_hwnd_state(
        window: &WebviewWindow,
        attachment_lock: &Mutex<WallpaperAttachment>,
    ) -> (bool, isize, isize, bool) {
        let Ok(raw_hwnd) = window.hwnd() else {
            return (false, 0, 0, false);
        };
        let hwnd = raw_hwnd.0 as HWND;
        let active = attachment_lock
            .lock()
            .map(|g| g.active)
            .unwrap_or(false);
        let parent = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetParent(hwnd) } as isize;
        let expected_parent = attachment_lock
            .lock()
            .map(|g| g.parent_hwnd)
            .unwrap_or(0);
        let is_raised = attachment_lock
            .lock()
            .map(|g| g.is_raised_desktop)
            .unwrap_or(false);
        (active && parent != 0 && parent == expected_parent, parent, expected_parent, is_raised)
    }

    // 仅供无窗口清理路径兜底使用
    #[allow(dead_code)]
    pub fn noop_swp_flag() -> u32 {
        SWP_NOZORDER
    }
}

#[cfg(not(windows))]
mod win_impl {
    use super::*;

    pub fn attach_window_as_wallpaper(
        _window: &WebviewWindow,
        target: &str,
        attachment_lock: &Mutex<WallpaperAttachment>,
    ) -> Result<WallpaperAttachment, String> {
        let (resolved_target_id, rect) = resolve_wallpaper_rect(None, target);
        let mut guard = attachment_lock
            .lock()
            .map_err(|_| "壁纸状态锁异常".to_string())?;
        guard.active = true;
        guard.target_id = resolved_target_id;
        guard.rect_x = rect.x;
        guard.rect_y = rect.y;
        guard.rect_w = rect.width;
        guard.rect_h = rect.height;
        Ok(guard.clone())
    }

    pub fn detach_wallpaper_window(
        _window: &WebviewWindow,
        attachment_lock: &Mutex<WallpaperAttachment>,
    ) -> bool {
        if let Ok(mut guard) = attachment_lock.lock() {
            if !guard.active {
                return false;
            }
            guard.active = false;
            return true;
        }
        false
    }

    pub fn inspect_wallpaper_hwnd_state(
        _window: &WebviewWindow,
        attachment_lock: &Mutex<WallpaperAttachment>,
    ) -> (bool, isize, isize, bool) {
        let active = attachment_lock.lock().map(|g| g.active).unwrap_or(false);
        (active, 0, 0, false)
    }
}

pub use win_impl::{
    attach_window_as_wallpaper, detach_wallpaper_window, inspect_wallpaper_hwnd_state,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_wallpaper_rect_primary_and_all() {
        let (id_primary, rect_primary) = resolve_wallpaper_rect(None, "primary");
        assert_eq!(id_primary, "primary");
        assert!(rect_primary.width >= 320 && rect_primary.height >= 240);

        let (id_all, rect_all) = resolve_wallpaper_rect(None, "all");
        assert_eq!(id_all, "all");
        assert!(rect_all.width >= rect_primary.width);
        assert!(rect_all.height >= rect_primary.height);
    }
}
