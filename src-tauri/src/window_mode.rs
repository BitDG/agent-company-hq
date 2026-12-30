// [三形态窗口状态机 + 透明空白精准穿透 + Windows 动态壁纸挂载]
// 形态 A：主屏右下角无边框真透明悬浮挂件（始终置顶、透明处穿透、绝不抢焦点）
// 形态 B：1440×860 完整公司指挥台（记忆位置尺寸、点 × 拦截缩回挂件）
// 形态 C：全屏 Windows 动态桌面壁纸（嵌入桌面图标 SHELLDLL_DefView 之下，兼容 Win11 24H2+ 与 Win10）

use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Emitter, LogicalSize, PhysicalPosition, WebviewWindow};

use crate::prefs::{save_prefs, DesktopPrefs, WindowMode};
use crate::wallpaper::{attach_window_as_wallpaper, detach_wallpaper_window};
use crate::AppState;

// 必须与前端 KairoOfficeCanvas.tsx 挂件态渲染参数完全一致
pub const WIDGET_STAGE_W: f64 = 1280.0;
pub const WIDGET_STAGE_H: f64 = 720.0;
pub const WIDGET_CAM_X: f64 = 640.0;
pub const WIDGET_CAM_Y: f64 = 368.0;
pub const WIDGET_ZOOM: f64 = 1.06;

// 38F 单层立体沙盘六边形轮廓（严格贴合 officeAtmosphere.ts 单层轮廓外扩 ~14px 容错，下方已隐藏楼层区 100% 穿透）
const ISLAND_HIT_POLYGON: &[(f64, f64)] = &[
    (640.0, 46.0),
    (1066.0, 258.0),
    (1066.0, 478.0),
    (640.0, 690.0),
    (213.0, 478.0),
    (213.0, 258.0),
];

fn point_in_polygon(px: f64, py: f64, poly: &[(f64, f64)]) -> bool {
    let mut inside = false;
    let n = poly.len();
    let mut j = n - 1;
    for i in 0..n {
        let (xi, yi) = poly[i];
        let (xj, yj) = poly[j];
        let intersects =
            ((yi > py) != (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi + f64::EPSILON) + xi);
        if intersects {
            inside = !inside;
        }
        j = i;
    }
    inside
}

// [透明空白处命中判定] 返回 true 表示光标位于立体沙盘或挂件右下角微型控制钮内（应可交互），false 表示空白背景（穿透）
pub fn is_widget_interactive_point(local_x: f64, local_y: f64, win_w: f64, win_h: f64) -> bool {
    if local_x < 0.0 || local_y < 0.0 || local_x > win_w || local_y > win_h {
        return false;
    }

    // 1. 挂件右下角极小像素控制条热区（覆盖 展开 / 壁纸 / 昼夜 / 穿透锁 四颗微钮）
    if local_x >= (win_w - 208.0).max(0.0) && local_y >= (win_h - 46.0).max(0.0) {
        return true;
    }

    // 2. 将窗口逻辑坐标映射到 1280×720 Canvas 场景坐标
    let aspect = WIDGET_STAGE_W / WIDGET_STAGE_H;
    let (canvas_w, canvas_h) = if win_w / win_h.max(1.0) > aspect {
        (win_h * aspect, win_h)
    } else {
        (win_w, win_w / aspect)
    };
    let offset_x = (win_w - canvas_w) * 0.5;
    let offset_y = (win_h - canvas_h) * 0.5;

    let raw_x = (local_x - offset_x) * (WIDGET_STAGE_W / canvas_w.max(1.0));
    let raw_y = (local_y - offset_y) * (WIDGET_STAGE_H / canvas_h.max(1.0));
    let sx = (raw_x - WIDGET_STAGE_W * 0.5) / WIDGET_ZOOM + WIDGET_CAM_X;
    let sy = (raw_y - WIDGET_STAGE_H * 0.5) / WIDGET_ZOOM + WIDGET_CAM_Y;

    point_in_polygon(sx, sy, ISLAND_HIT_POLYGON)
}

fn clamp_position_to_work_area(
    x: i32,
    y: i32,
    win_w_phys: i32,
    win_h_phys: i32,
    work_x: i32,
    work_y: i32,
    work_w: i32,
    work_h: i32,
) -> (i32, i32) {
    let max_x = (work_x + work_w - win_w_phys).max(work_x);
    let max_y = (work_y + work_h - win_h_phys).max(work_y);
    (x.clamp(work_x, max_x), y.clamp(work_y, max_y))
}

fn compute_widget_position(window: &WebviewWindow, prefs: &DesktopPrefs) -> PhysicalPosition<i32> {
    let scale = window.scale_factor().unwrap_or(1.0);
    let win_w = (prefs.widget_width as f64 * scale).round() as i32;
    let win_h = (prefs.widget_height as f64 * scale).round() as i32;
    let margin = (14.0 * scale).round() as i32;

    if let Ok(Some(monitor)) = window.primary_monitor() {
        let area = monitor.work_area();
        let wx = area.position.x;
        let wy = area.position.y;
        let ww = area.size.width as i32;
        let wh = area.size.height as i32;

        if let (Some(saved_x), Some(saved_y)) = (prefs.widget_x, prefs.widget_y) {
            let (cx, cy) = clamp_position_to_work_area(saved_x, saved_y, win_w, win_h, wx, wy, ww, wh);
            return PhysicalPosition::new(cx, cy);
        }

        // 首次启动：自动停靠在主显示器工作区右下角（避开任务栏）
        let default_x = (wx + ww - win_w - margin).max(wx);
        let default_y = (wy + wh - win_h - margin).max(wy);
        return PhysicalPosition::new(default_x, default_y);
    }

    PhysicalPosition::new(prefs.widget_x.unwrap_or(800), prefs.widget_y.unwrap_or(480))
}

fn compute_dashboard_rect(
    window: &WebviewWindow,
    prefs: &DesktopPrefs,
) -> (LogicalSize<f64>, PhysicalPosition<i32>) {
    let scale = window.scale_factor().unwrap_or(1.0);
    let mut target_w = prefs.dashboard_width as f64;
    let mut target_h = prefs.dashboard_height as f64;

    if let Ok(Some(monitor)) = window.primary_monitor() {
        let area = monitor.work_area();
        let work_w_log = area.size.width as f64 / scale;
        let work_h_log = area.size.height as f64 / scale;
        target_w = target_w.min((work_w_log * 0.94).max(960.0));
        target_h = target_h.min((work_h_log * 0.92).max(620.0));

        let win_w = (target_w * scale).round() as i32;
        let win_h = (target_h * scale).round() as i32;
        let wx = area.position.x;
        let wy = area.position.y;
        let ww = area.size.width as i32;
        let wh = area.size.height as i32;

        let pos = if let (Some(sx), Some(sy)) = (prefs.dashboard_x, prefs.dashboard_y) {
            let (cx, cy) = clamp_position_to_work_area(sx, sy, win_w, win_h, wx, wy, ww, wh);
            PhysicalPosition::new(cx, cy)
        } else {
            let cx = wx + ((ww - win_w) / 2).max(0);
            let cy = wy + ((wh - win_h) / 2).max(0);
            PhysicalPosition::new(cx, cy)
        };
        return (LogicalSize::new(target_w, target_h), pos);
    }

    (
        LogicalSize::new(target_w, target_h),
        PhysicalPosition::new(prefs.dashboard_x.unwrap_or(120), prefs.dashboard_y.unwrap_or(80)),
    )
}

// [零抢焦点显示挂件窗] 先由 Tauri 正常激活 WebView2 渲染管线，再以 Win32 SetWindowPos(SWP_NOACTIVATE) 锁死置顶与位置
#[cfg(windows)]
fn finalize_widget_window_win32(
    window: &WebviewWindow,
    pos: PhysicalPosition<i32>,
    width_phys: i32,
    height_phys: i32,
    always_on_top: bool,
) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW,
    };
    let _ = window.show();
    if let Ok(hwnd) = window.hwnd() {
        let insert_after = if always_on_top {
            HWND_TOPMOST
        } else {
            HWND_NOTOPMOST
        };
        unsafe {
            SetWindowPos(
                hwnd.0 as _,
                insert_after,
                pos.x,
                pos.y,
                width_phys,
                height_phys,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    }
}

#[cfg(not(windows))]
fn finalize_widget_window_win32(
    window: &WebviewWindow,
    _pos: PhysicalPosition<i32>,
    _width_phys: i32,
    _height_phys: i32,
    _always_on_top: bool,
) {
    let _ = window.show();
}

// [记录当前形态的几何位置与尺寸]
pub fn capture_current_geometry(window: &WebviewWindow, state: &AppState) {
    if state.mode_switching.load(Ordering::SeqCst) {
        return;
    }
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let Ok(pos) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.inner_size() else {
        return;
    };
    let scale = window.scale_factor().unwrap_or(1.0);
    let log_w = (size.width as f64 / scale).round() as u32;
    let log_h = (size.height as f64 / scale).round() as u32;

    if let Ok(mut prefs) = state.prefs.lock() {
        match prefs.mode {
            WindowMode::Widget => {
                prefs.widget_x = Some(pos.x);
                prefs.widget_y = Some(pos.y);
            }
            WindowMode::Dashboard => {
                prefs.dashboard_x = Some(pos.x);
                prefs.dashboard_y = Some(pos.y);
                if log_w >= 900 && log_h >= 580 {
                    prefs.dashboard_width = log_w;
                    prefs.dashboard_height = log_h;
                }
            }
            WindowMode::Wallpaper => {
                // 壁纸态由物理显示器几何决定，不覆盖指挥台/挂件的记忆窗口尺寸
                return;
            }
        }
        save_prefs(&state.prefs_path, &prefs);
    }
}

// [应用双形态窗口状态]
pub fn apply_window_mode(
    app: &AppHandle,
    window: &WebviewWindow,
    state: &Arc<AppState>,
    target_mode: WindowMode,
    is_cold_boot: bool,
) -> crate::prefs::DesktopRuntimeState {
    if !is_cold_boot {
        capture_current_geometry(window, state);
    }

    state.mode_switching.store(true, Ordering::SeqCst);

    // 若离开壁纸态，先安全脱离 Progman / WorkerW 并恢复顶层窗口样式与桌面刷新
    if target_mode != WindowMode::Wallpaper {
        let _ = detach_wallpaper_window(window, &state.wallpaper);
    }

    let (prefs_snapshot, mut runtime_state) = {
        let mut prefs = state.prefs.lock().expect("prefs lock");
        prefs.mode = target_mode;
        // 主动展开指挥台或切入壁纸时自动解锁穿透，防止误锁死
        if (target_mode == WindowMode::Dashboard || target_mode == WindowMode::Wallpaper)
            && prefs.click_through_lock
        {
            prefs.click_through_lock = false;
        }
        save_prefs(&state.prefs_path, &prefs);
        let rt = prefs.to_runtime_state(state.hotkey_registered.load(Ordering::SeqCst));
        (prefs.clone(), rt)
    };

    match target_mode {
        WindowMode::Widget => {
            let _ = window.set_fullscreen(false);
            let _ = window.unminimize();
            let _ = window.set_decorations(false);
            let _ = window.set_shadow(false);
            let _ = window.set_resizable(false);
            let _ = window.set_size(LogicalSize::new(
                prefs_snapshot.widget_width as f64,
                prefs_snapshot.widget_height as f64,
            ));
            let pos = compute_widget_position(window, &prefs_snapshot);
            let _ = window.set_position(pos);

            let scale = window.scale_factor().unwrap_or(1.0);
            let width_phys = (prefs_snapshot.widget_width as f64 * scale).round() as i32;
            let height_phys = (prefs_snapshot.widget_height as f64 * scale).round() as i32;

            // 先激活 WebView2 可见渲染，再锁定无任务栏与置顶（严禁抢占焦点）
            finalize_widget_window_win32(
                window,
                pos,
                width_phys,
                height_phys,
                prefs_snapshot.always_on_top,
            );
            let _ = window.set_skip_taskbar(true);
            let _ = window.set_always_on_top(prefs_snapshot.always_on_top);

            let ignore_now = prefs_snapshot.click_through_lock;
            let _ = window.set_ignore_cursor_events(ignore_now);
            state.last_ignore_cursor.store(ignore_now, Ordering::SeqCst);
        }
        WindowMode::Dashboard => {
            let _ = window.set_fullscreen(false);
            let _ = window.set_ignore_cursor_events(false);
            state.last_ignore_cursor.store(false, Ordering::SeqCst);
            let _ = window.set_skip_taskbar(false);
            let _ = window.set_decorations(true);
            let _ = window.set_shadow(true);
            let _ = window.set_resizable(true);
            let _ = window.set_always_on_top(false);
            let (size, pos) = compute_dashboard_rect(window, &prefs_snapshot);
            let _ = window.set_size(size);
            let _ = window.set_position(pos);
            let _ = window.unminimize();
            let _ = window.show();
            if !is_cold_boot {
                let _ = window.set_focus();
            }
        }
        WindowMode::Wallpaper => {
            let _ = window.set_fullscreen(false);
            let _ = window.set_ignore_cursor_events(false);
            state.last_ignore_cursor.store(false, Ordering::SeqCst);
            let _ = window.unminimize();
            let _ = window.set_always_on_top(false);
            let _ = window.set_decorations(false);
            let _ = window.set_shadow(false);
            let _ = window.set_resizable(false);
            let _ = window.set_skip_taskbar(true);
            let _ = window.show();

            match attach_window_as_wallpaper(window, &prefs_snapshot.wallpaper_target, &state.wallpaper) {
                Ok(attached) => {
                    if attached.target_id != prefs_snapshot.wallpaper_target {
                        if let Ok(mut p) = state.prefs.lock() {
                            p.wallpaper_target = attached.target_id.clone();
                            save_prefs(&state.prefs_path, &p);
                            runtime_state = p.to_runtime_state(state.hotkey_registered.load(Ordering::SeqCst));
                        }
                    }
                }
                Err(_) => {
                    // 极少数受限桌面环境下优雅降级回完整指挥台，绝不丢窗
                    let _ = detach_wallpaper_window(window, &state.wallpaper);
                    let (fallback_prefs, fallback_rt) = {
                        let mut p = state.prefs.lock().expect("prefs lock");
                        p.mode = WindowMode::Dashboard;
                        save_prefs(&state.prefs_path, &p);
                        (
                            p.clone(),
                            p.to_runtime_state(state.hotkey_registered.load(Ordering::SeqCst)),
                        )
                    };
                    let _ = window.set_skip_taskbar(false);
                    let _ = window.set_decorations(true);
                    let _ = window.set_shadow(true);
                    let _ = window.set_resizable(true);
                    let (size, pos) = compute_dashboard_rect(window, &fallback_prefs);
                    let _ = window.set_size(size);
                    let _ = window.set_position(pos);
                    let _ = window.show();
                    runtime_state = fallback_rt;
                }
            }
        }
    }

    state.mode_switching.store(false, Ordering::SeqCst);
    let final_prefs = state.prefs.lock().expect("prefs lock").clone();
    let _ = app.emit("hq-desktop-state", &runtime_state);
    crate::tray::sync_tray_menu_checks(state, &final_prefs);

    runtime_state
}

// [后台挂件鼠标穿透检测线程]
// 仅在 Widget 模式且未锁定全穿透时以 25Hz 检测系统光标坐标，实现透明空白 100% 穿透、移入立体办公室瞬间可交互（零死锁、零焦点抢占）
#[cfg(windows)]
pub fn start_widget_passthrough_watcher(window: WebviewWindow, state: Arc<AppState>) {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;

    thread::spawn(move || {
        let mut cursor = POINT { x: 0, y: 0 };
        loop {
            if state.quitting.load(Ordering::SeqCst) {
                break;
            }

            let (mode, click_lock) = match state.prefs.lock() {
                Ok(p) => (p.mode, p.click_through_lock),
                Err(_) => (WindowMode::Widget, false),
            };

            if mode != WindowMode::Widget || state.mode_switching.load(Ordering::SeqCst) {
                thread::sleep(Duration::from_millis(220));
                continue;
            }

            if click_lock {
                if !state.last_ignore_cursor.load(Ordering::SeqCst) {
                    let _ = window.set_ignore_cursor_events(true);
                    state.last_ignore_cursor.store(true, Ordering::SeqCst);
                }
                thread::sleep(Duration::from_millis(160));
                continue;
            }

            // 若左键正在按住且当前处于可交互状态（例如拖动挂件），保持不穿透直至松手
            let lbutton_down = unsafe { (GetAsyncKeyState(0x01) as u16 & 0x8000) != 0 };
            if lbutton_down && !state.last_ignore_cursor.load(Ordering::SeqCst) {
                thread::sleep(Duration::from_millis(40));
                continue;
            }

            let got_cursor = unsafe { GetCursorPos(&mut cursor) } != 0;
            if got_cursor {
                if let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) {
                    let scale = window.scale_factor().unwrap_or(1.0);
                    let local_x = (cursor.x - pos.x) as f64 / scale;
                    let local_y = (cursor.y - pos.y) as f64 / scale;
                    let win_w = size.width as f64 / scale;
                    let win_h = size.height as f64 / scale;

                    let interactive = is_widget_interactive_point(local_x, local_y, win_w, win_h);
                    let should_ignore = !interactive;
                    let prev = state.last_ignore_cursor.load(Ordering::SeqCst);
                    if should_ignore != prev {
                        if window.set_ignore_cursor_events(should_ignore).is_ok() {
                            state.last_ignore_cursor.store(should_ignore, Ordering::SeqCst);
                        }
                    }
                }
            }

            thread::sleep(Duration::from_millis(40));
        }
    });
}

#[cfg(not(windows))]
pub fn start_widget_passthrough_watcher(_window: WebviewWindow, _state: Arc<AppState>) {}
