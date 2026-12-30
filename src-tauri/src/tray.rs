// [系统托盘与完整右键菜单] 开罗复古像素托盘图标、左键切双形态、右键勾选同步与完全退出

use std::sync::atomic::Ordering;
use std::sync::Arc;

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_autostart::ManagerExt;

use crate::prefs::{save_prefs, DesktopPrefs, WindowMode};
use crate::window_mode::apply_window_mode;
use crate::{
    disarm_shift1_return_hotkey, restore_from_real_desktop, switch_out_to_real_desktop, AppState,
};

pub struct TrayCheckHandles {
    pub wallpaper_mode: CheckMenuItem<Wry>,
    pub wallpaper_primary: CheckMenuItem<Wry>,
    pub wallpaper_all: CheckMenuItem<Wry>,
    pub always_on_top: CheckMenuItem<Wry>,
    pub click_through: CheckMenuItem<Wry>,
    pub autostart: CheckMenuItem<Wry>,
}

pub fn sync_tray_menu_checks(state: &AppState, prefs: &DesktopPrefs) {
    if let Ok(guard) = state.tray_checks.lock() {
        if let Some(handles) = guard.as_ref() {
            let _ = handles.wallpaper_mode.set_checked(prefs.mode == WindowMode::Wallpaper);
            let _ = handles.wallpaper_primary.set_checked(prefs.wallpaper_target != "all");
            let _ = handles.wallpaper_all.set_checked(prefs.wallpaper_target == "all");
            let _ = handles.always_on_top.set_checked(prefs.always_on_top);
            let _ = handles.click_through.set_checked(prefs.click_through_lock);
            let _ = handles.autostart.set_checked(prefs.autostart_enabled);
        }
    }
}

pub fn setup_tray(app: &AppHandle, state: Arc<AppState>) -> tauri::Result<()> {
    let prefs_init = state.prefs.lock().expect("prefs lock").clone();

    let item_dashboard = MenuItem::with_id(app, "open_dashboard", "展开完整指挥台", true, None::<&str>)?;
    let item_widget = MenuItem::with_id(app, "switch_widget", "切换桌面挂件", true, None::<&str>)?;
    let item_wallpaper = CheckMenuItem::with_id(
        app,
        "toggle_wallpaper",
        "设为 Windows 动态壁纸 (全屏)",
        true,
        prefs_init.mode == WindowMode::Wallpaper,
        None::<&str>,
    )?;
    let item_wp_primary = CheckMenuItem::with_id(
        app,
        "wallpaper_target_primary",
        "  └ 壁纸范围：主显示器",
        true,
        prefs_init.wallpaper_target != "all",
        None::<&str>,
    )?;
    let item_wp_all = CheckMenuItem::with_id(
        app,
        "wallpaper_target_all",
        "  └ 壁纸范围：跨全部显示器铺满",
        true,
        prefs_init.wallpaper_target == "all",
        None::<&str>,
    )?;
    let item_desktop_switch = MenuItem::with_id(
        app,
        "toggle_real_desktop",
        "切至真实桌面 / 返回 OPC (Shift+1)",
        true,
        None::<&str>,
    )?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let item_top = CheckMenuItem::with_id(
        app,
        "toggle_always_on_top",
        "始终置顶",
        true,
        prefs_init.always_on_top,
        None::<&str>,
    )?;
    let item_passthrough = CheckMenuItem::with_id(
        app,
        "toggle_click_through",
        "防误触锁定 (全穿透)",
        true,
        prefs_init.click_through_lock,
        None::<&str>,
    )?;
    let item_autostart = CheckMenuItem::with_id(
        app,
        "toggle_autostart",
        "开机自启",
        true,
        prefs_init.autostart_enabled,
        None::<&str>,
    )?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let item_refresh = MenuItem::with_id(app, "refresh_now", "立即刷新快照", true, None::<&str>)?;
    let item_quit = MenuItem::with_id(app, "quit_app", "完全退出", true, None::<&str>)?;

    if let Ok(mut guard) = state.tray_checks.lock() {
        *guard = Some(TrayCheckHandles {
            wallpaper_mode: item_wallpaper.clone(),
            wallpaper_primary: item_wp_primary.clone(),
            wallpaper_all: item_wp_all.clone(),
            always_on_top: item_top.clone(),
            click_through: item_passthrough.clone(),
            autostart: item_autostart.clone(),
        });
    }

    let menu = Menu::with_items(
        app,
        &[
            &item_dashboard,
            &item_widget,
            &item_wallpaper,
            &item_wp_primary,
            &item_wp_all,
            &item_desktop_switch,
            &sep1,
            &item_top,
            &item_passthrough,
            &item_autostart,
            &sep2,
            &item_refresh,
            &item_quit,
        ],
    )?;

    let icon_bytes = include_bytes!("../icons/32x32.png");
    let tray_icon = Image::from_bytes(icon_bytes)?;

    let state_for_menu = Arc::clone(&state);
    let state_for_click = Arc::clone(&state);

    let _tray = TrayIconBuilder::with_id("main-tray")
        .icon(tray_icon)
        .tooltip("OPC 项目 · 2.5D 开罗观测台 (Ctrl+Alt+O 切换)")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| {
            let id = event.id().as_ref();
            match id {
                "open_dashboard" => {
                    let _ = disarm_shift1_return_hotkey(app, &state_for_menu);
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = apply_window_mode(app, &win, &state_for_menu, WindowMode::Dashboard, false);
                    }
                }
                "switch_widget" => {
                    let _ = disarm_shift1_return_hotkey(app, &state_for_menu);
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = apply_window_mode(app, &win, &state_for_menu, WindowMode::Widget, false);
                    }
                }
                "toggle_wallpaper" => {
                    let _ = disarm_shift1_return_hotkey(app, &state_for_menu);
                    if let Some(win) = app.get_webview_window("main") {
                        let current = state_for_menu.prefs.lock().expect("prefs lock").mode;
                        let next = if current == WindowMode::Wallpaper {
                            WindowMode::Dashboard
                        } else {
                            WindowMode::Wallpaper
                        };
                        let _ = apply_window_mode(app, &win, &state_for_menu, next, false);
                    }
                }
                "wallpaper_target_primary" | "wallpaper_target_all" => {
                    let new_target = if id == "wallpaper_target_all" {
                        "all"
                    } else {
                        "primary"
                    };
                    let (is_wallpaper, prefs_snap, rt) = {
                        let mut p = state_for_menu.prefs.lock().expect("prefs lock");
                        p.wallpaper_target = new_target.to_string();
                        save_prefs(&state_for_menu.prefs_path, &p);
                        (
                            p.mode == WindowMode::Wallpaper,
                            p.clone(),
                            p.to_runtime_state(
                                state_for_menu.hotkey_registered.load(Ordering::SeqCst),
                            ),
                        )
                    };
                    if is_wallpaper {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = apply_window_mode(app, &win, &state_for_menu, WindowMode::Wallpaper, false);
                        }
                    } else {
                        sync_tray_menu_checks(&state_for_menu, &prefs_snap);
                        let _ = app.emit("hq-desktop-state", &rt);
                    }
                }
                "toggle_real_desktop" => {
                    let is_switched = state_for_menu
                        .desktop_switch
                        .lock()
                        .map(|g| g.switched_to_desktop)
                        .unwrap_or(false);
                    if is_switched {
                        let _ = restore_from_real_desktop(app, &state_for_menu);
                    } else {
                        let _ = switch_out_to_real_desktop(app, &state_for_menu, true);
                    }
                }
                "toggle_always_on_top" => {
                    let (prefs_snap, rt) = {
                        let mut p = state_for_menu.prefs.lock().expect("prefs lock");
                        p.always_on_top = !p.always_on_top;
                        save_prefs(&state_for_menu.prefs_path, &p);
                        (
                            p.clone(),
                            p.to_runtime_state(
                                state_for_menu.hotkey_registered.load(Ordering::SeqCst),
                            ),
                        )
                    };
                    if prefs_snap.mode == WindowMode::Widget {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.set_always_on_top(prefs_snap.always_on_top);
                        }
                    }
                    sync_tray_menu_checks(&state_for_menu, &prefs_snap);
                    let _ = app.emit("hq-desktop-state", &rt);
                }
                "toggle_click_through" => {
                    let (prefs_snap, rt) = {
                        let mut p = state_for_menu.prefs.lock().expect("prefs lock");
                        p.click_through_lock = !p.click_through_lock;
                        save_prefs(&state_for_menu.prefs_path, &p);
                        (
                            p.clone(),
                            p.to_runtime_state(
                                state_for_menu.hotkey_registered.load(Ordering::SeqCst),
                            ),
                        )
                    };
                    if prefs_snap.mode == WindowMode::Widget {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.set_ignore_cursor_events(prefs_snap.click_through_lock);
                            state_for_menu
                                .last_ignore_cursor
                                .store(prefs_snap.click_through_lock, Ordering::SeqCst);
                        }
                    }
                    sync_tray_menu_checks(&state_for_menu, &prefs_snap);
                    let _ = app.emit("hq-desktop-state", &rt);
                }
                "toggle_autostart" => {
                    let desired = {
                        let p = state_for_menu.prefs.lock().expect("prefs lock");
                        !p.autostart_enabled
                    };
                    let autolaunch = app.autolaunch();
                    let applied = if desired {
                        autolaunch.enable().is_ok()
                    } else {
                        let _ = autolaunch.disable();
                        false
                    };
                    let (prefs_snap, rt) = {
                        let mut p = state_for_menu.prefs.lock().expect("prefs lock");
                        p.autostart_enabled = applied;
                        save_prefs(&state_for_menu.prefs_path, &p);
                        (
                            p.clone(),
                            p.to_runtime_state(
                                state_for_menu.hotkey_registered.load(Ordering::SeqCst),
                            ),
                        )
                    };
                    sync_tray_menu_checks(&state_for_menu, &prefs_snap);
                    let _ = app.emit("hq-desktop-state", &rt);
                }
                "refresh_now" => {
                    let snap = crate::poller::get_or_refresh_snapshot(&state_for_menu, true);
                    let _ = app.emit("hq-snapshot", &snap);
                }
                "quit_app" => {
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = crate::wallpaper::detach_wallpaper_window(&win, &state_for_menu.wallpaper);
                    }
                    state_for_menu.quitting.store(true, Ordering::SeqCst);
                    app.exit(0);
                }
                _ => {}
            }
        })
        .on_tray_icon_event(move |tray, event| {
            let toggle_triggered = matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } | TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                }
            );
            if toggle_triggered {
                let app = tray.app_handle();
                let is_switched = state_for_click
                    .desktop_switch
                    .lock()
                    .map(|g| g.switched_to_desktop)
                    .unwrap_or(false);
                if is_switched {
                    let _ = restore_from_real_desktop(app, &state_for_click);
                    return;
                }
                if let Some(win) = app.get_webview_window("main") {
                    let current = state_for_click.prefs.lock().expect("prefs lock").mode;
                    let next = match current {
                        WindowMode::Widget => WindowMode::Dashboard,
                        WindowMode::Dashboard => WindowMode::Widget,
                        WindowMode::Wallpaper => WindowMode::Dashboard,
                    };
                    let _ = apply_window_mode(app, &win, &state_for_click, next, false);
                }
            }
        })
        .build(app)?;

    Ok(())
}
