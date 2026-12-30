// [Tauri v2 桌面主入口] 纯 Rust 采集引擎 + 双形态窗口状态机 + 托盘 + 全局热键 + 开机自启 + 老板原生通知

pub mod collector;
pub mod host_displays;
pub mod ingest_http;
pub mod models;
pub mod poller;
pub mod prefs;
pub mod tray;
pub mod wallpaper;
pub mod window_mode;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::collector::integrations::ExternalIngestStore;
use crate::collector::{system_time_to_unix_f64, CompanyDataCollector};
use crate::host_displays::{
    capture_all_host_displays, capture_host_display, enumerate_host_displays,
    set_window_capture_exclusion, DisplayCapturePayload, HostDisplayTopology,
};
use crate::ingest_http::start_local_ingest_server;
use crate::models::{CompanySnapshot, DocumentPayload, ExternalAgentEvent, TeamConfig};
use crate::poller::{get_or_refresh_snapshot, start_snapshot_poller, AlertBaseline, SnapshotCache};
use crate::prefs::{load_prefs, resolve_prefs_path, save_prefs, DesktopPrefs, DesktopRuntimeState, WindowMode};
use crate::tray::{setup_tray, sync_tray_menu_checks, TrayCheckHandles};
use crate::wallpaper::{detach_wallpaper_window, WallpaperAttachment};
use crate::window_mode::{
    apply_window_mode, capture_current_geometry, start_widget_passthrough_watcher,
};

pub struct AppState {
    pub collector: Mutex<CompanyDataCollector>,
    pub ingest_store: Arc<ExternalIngestStore>,
    pub cache: Mutex<SnapshotCache>,
    pub prefs: Mutex<DesktopPrefs>,
    pub prefs_path: PathBuf,
    pub hotkey_registered: AtomicBool,
    pub mode_switching: AtomicBool,
    pub last_ignore_cursor: AtomicBool,
    pub quitting: AtomicBool,
    pub tray_checks: Mutex<Option<TrayCheckHandles>>,
    pub alert_baseline: Mutex<AlertBaseline>,
    pub pending_nav_target: Mutex<Option<String>>,
    pub desktop_switch: Mutex<DesktopSwitchTracker>,
    pub wallpaper: Mutex<WallpaperAttachment>,
}

#[derive(Debug, Default)]
pub struct DesktopSwitchTracker {
    pub switched_to_desktop: bool,
    pub return_hotkey_armed: bool,
    pub pre_switch_mode: Option<WindowMode>,
    pub switched_at: Option<Instant>,
    pub capture_exclude_self: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSwitchState {
    pub switched_to_desktop: bool,
    pub return_hotkey_armed: bool,
    pub return_hotkey_label: String,
    pub capture_exclude_self: bool,
}

impl DesktopSwitchTracker {
    pub fn to_public_state(&self) -> DesktopSwitchState {
        DesktopSwitchState {
            switched_to_desktop: self.switched_to_desktop,
            return_hotkey_armed: self.return_hotkey_armed,
            return_hotkey_label: "Shift+1".to_string(),
            capture_exclude_self: self.capture_exclude_self,
        }
    }
}

fn shift1_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::SHIFT), Code::Digit1)
}

pub fn disarm_shift1_return_hotkey(app: &AppHandle, state: &AppState) -> DesktopSwitchState {
    let was_armed = state
        .desktop_switch
        .lock()
        .map(|g| g.return_hotkey_armed)
        .unwrap_or(false);
    if was_armed {
        let _ = app.global_shortcut().unregister(shift1_shortcut());
    }
    let pub_state = {
        let mut g = state.desktop_switch.lock().expect("desktop_switch lock");
        g.switched_to_desktop = false;
        g.return_hotkey_armed = false;
        g.pre_switch_mode = None;
        g.switched_at = None;
        g.to_public_state()
    };
    let _ = app.emit("hq-desktop-switch", &pub_state);
    pub_state
}

// [切出至真实 Windows 桌面] 收起/最小化 HQ 交还桌面操作权，并按需临时挂载一次性 Shift+1 全局返回热键（切回即卸载，不干扰日常输入 !）
pub fn switch_out_to_real_desktop(
    app: &AppHandle,
    state: &Arc<AppState>,
    arm_return_hotkey: bool,
) -> DesktopSwitchState {
    let current_mode = state
        .prefs
        .lock()
        .map(|p| p.mode)
        .unwrap_or(WindowMode::Dashboard);

    if let Some(win) = app.get_webview_window("main") {
        // 切出至真实桌面时先释放抓屏隐藏标志，确保用户自由截屏不受影响
        let _ = set_window_capture_exclusion(&win, false);
        match current_mode {
            WindowMode::Dashboard => {
                let _ = win.minimize();
            }
            WindowMode::Widget => {
                let _ = win.hide();
            }
            WindowMode::Wallpaper => {
                // 已在桌面壁纸层中，无需隐藏窗口，保留真实桌面即可
            }
        }
    }

    let mut armed = false;
    if arm_return_hotkey {
        let sc = shift1_shortcut();
        let _ = app.global_shortcut().unregister(sc);
        let state_cb = Arc::clone(state);
        if app
            .global_shortcut()
            .on_shortcut(sc, move |app_handle, _shortcut, event| {
                if event.state != ShortcutState::Pressed {
                    return;
                }
                let too_soon = state_cb
                    .desktop_switch
                    .lock()
                    .ok()
                    .and_then(|g| g.switched_at)
                    .map(|t| t.elapsed() < Duration::from_millis(280))
                    .unwrap_or(false);
                if too_soon {
                    return;
                }
                let _ = restore_from_real_desktop(app_handle, &state_cb);
            })
            .is_ok()
        {
            armed = true;
        }
    }

    let pub_state = {
        let mut g = state.desktop_switch.lock().expect("desktop_switch lock");
        g.switched_to_desktop = true;
        g.return_hotkey_armed = armed;
        g.pre_switch_mode = Some(current_mode);
        g.switched_at = Some(Instant::now());
        g.capture_exclude_self = false;
        g.to_public_state()
    };
    let _ = app.emit("hq-desktop-switch", &pub_state);
    pub_state
}

// [从真实桌面切回 HQ] 立即卸载临时全局 Shift+1，并恢复切出前的窗口形态与焦点
pub fn restore_from_real_desktop(
    app: &AppHandle,
    state: &Arc<AppState>,
) -> DesktopSwitchState {
    let prev_mode = state
        .desktop_switch
        .lock()
        .ok()
        .and_then(|g| g.pre_switch_mode)
        .unwrap_or(WindowMode::Dashboard);
    let pub_state = disarm_shift1_return_hotkey(app, state);

    if let Some(win) = app.get_webview_window("main") {
        match prev_mode {
            WindowMode::Widget => {
                let _ = apply_window_mode(app, &win, state, WindowMode::Widget, false);
            }
            WindowMode::Wallpaper => {
                let _ = apply_window_mode(app, &win, state, WindowMode::Wallpaper, false);
            }
            WindowMode::Dashboard => {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }
    }
    pub_state
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NavigateEventPayload {
    target: String,
}

fn emit_pending_navigation(app: &AppHandle, state: &AppState) {
    let target = state
        .pending_nav_target
        .lock()
        .ok()
        .and_then(|mut g| g.take());
    if let Some(target) = target {
        let _ = app.emit("hq-navigate", NavigateEventPayload { target });
    }
}

// [IPC 接口] 获取只读公司全量快照（走内存 TTL 缓存，force=true 强制重采）
#[tauri::command]
fn get_snapshot(state: State<'_, Arc<AppState>>, force: Option<bool>) -> CompanySnapshot {
    get_or_refresh_snapshot(&state, force.unwrap_or(false))
}

// [IPC 接口] 安全白名单文档全文读取
#[tauri::command]
fn get_document(state: State<'_, Arc<AppState>>, doc_id: String) -> Result<DocumentPayload, String> {
    let mut collector = state
        .collector
        .lock()
        .map_err(|_| "采集器锁异常".to_string())?;
    collector
        .get_document(doc_id.trim())
        .ok_or_else(|| format!("白名单文档不存在: {}", doc_id))
}

// [IPC 接口] 读取当前桌面运行态与偏好
#[tauri::command]
fn get_desktop_state(state: State<'_, Arc<AppState>>) -> DesktopRuntimeState {
    let prefs = state.prefs.lock().expect("prefs lock");
    prefs.to_runtime_state(state.hotkey_registered.load(Ordering::SeqCst))
}

// [IPC 接口] 切换挂件态 / 完整指挥台态
#[tauri::command]
fn set_window_mode(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    mode: WindowMode,
) -> Result<DesktopRuntimeState, String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不可用".to_string())?;
    let rt = apply_window_mode(&app, &win, state.inner(), mode, false);
    if mode == WindowMode::Dashboard {
        emit_pending_navigation(&app, state.inner());
    }
    Ok(rt)
}

// [IPC 接口] 切换始终置顶
#[tauri::command]
fn toggle_always_on_top(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> DesktopRuntimeState {
    let (prefs_snap, rt) = {
        let mut p = state.prefs.lock().expect("prefs lock");
        p.always_on_top = !p.always_on_top;
        save_prefs(&state.prefs_path, &p);
        (
            p.clone(),
            p.to_runtime_state(state.hotkey_registered.load(Ordering::SeqCst)),
        )
    };
    if prefs_snap.mode == WindowMode::Widget {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.set_always_on_top(prefs_snap.always_on_top);
        }
    }
    sync_tray_menu_checks(&state, &prefs_snap);
    let _ = app.emit("hq-desktop-state", &rt);
    rt
}

// [IPC 接口] 切换防误触锁定（全穿透）
#[tauri::command]
fn toggle_click_through_lock(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> DesktopRuntimeState {
    let (prefs_snap, rt) = {
        let mut p = state.prefs.lock().expect("prefs lock");
        p.click_through_lock = !p.click_through_lock;
        save_prefs(&state.prefs_path, &p);
        (
            p.clone(),
            p.to_runtime_state(state.hotkey_registered.load(Ordering::SeqCst)),
        )
    };
    if prefs_snap.mode == WindowMode::Widget {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.set_ignore_cursor_events(prefs_snap.click_through_lock);
            state
                .last_ignore_cursor
                .store(prefs_snap.click_through_lock, Ordering::SeqCst);
        }
    }
    sync_tray_menu_checks(&state, &prefs_snap);
    let _ = app.emit("hq-desktop-state", &rt);
    rt
}

// [IPC 接口] 切换开机自启
#[tauri::command]
fn toggle_autostart(app: AppHandle, state: State<'_, Arc<AppState>>) -> DesktopRuntimeState {
    let desired = {
        let p = state.prefs.lock().expect("prefs lock");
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
        let mut p = state.prefs.lock().expect("prefs lock");
        p.autostart_enabled = applied;
        save_prefs(&state.prefs_path, &p);
        (
            p.clone(),
            p.to_runtime_state(state.hotkey_registered.load(Ordering::SeqCst)),
        )
    };
    sync_tray_menu_checks(&state, &prefs_snap);
    let _ = app.emit("hq-desktop-state", &rt);
    rt
}

// [IPC 接口] 保存昼夜光影偏好
#[tauri::command]
fn set_lighting_pref(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    pref: String,
) -> DesktopRuntimeState {
    let normalized = match pref.as_str() {
        "day" | "sunset" | "night" | "auto" => pref,
        _ => "auto".to_string(),
    };
    let rt = {
        let mut p = state.prefs.lock().expect("prefs lock");
        p.lighting_pref = normalized;
        save_prefs(&state.prefs_path, &p);
        p.to_runtime_state(state.hotkey_registered.load(Ordering::SeqCst))
    };
    let _ = app.emit("hq-desktop-state", &rt);
    rt
}

// [IPC 接口] 挂件态发起原生窗口拖动（不抢焦点、顺滑跟手）
#[tauri::command]
fn start_widget_dragging(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let mode = state.prefs.lock().expect("prefs lock").mode;
    if mode != WindowMode::Widget {
        return Ok(());
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_ignore_cursor_events(false);
        state.last_ignore_cursor.store(false, Ordering::SeqCst);
        win.start_dragging().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// [IPC 接口] 读取通用团队配置 (team.config.json)
#[tauri::command]
fn get_team_config(state: State<'_, Arc<AppState>>) -> Result<TeamConfig, String> {
    let collector = state
        .collector
        .lock()
        .map_err(|_| "采集器锁异常".to_string())?;
    Ok(collector.get_team_config())
}

// [IPC 接口] 保存自定义团队配置并立即触发快照刷新
#[tauri::command]
fn save_team_config_cmd(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    config: TeamConfig,
) -> Result<TeamConfig, String> {
    let saved = {
        let collector = state
            .collector
            .lock()
            .map_err(|_| "采集器锁异常".to_string())?;
        collector.update_team_config(config)?
    };
    let snap = get_or_refresh_snapshot(&state, true);
    let _ = app.emit("hq-snapshot", &snap);
    Ok(saved)
}

// [IPC 接口] 推送外部 Agent 心跳事件（供前端测试按钮与桌面本地调试）
#[tauri::command]
fn push_external_heartbeat(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    event: ExternalAgentEvent,
) -> Result<ExternalAgentEvent, String> {
    let now_ts = system_time_to_unix_f64(SystemTime::now());
    let saved = state.ingest_store.upsert_agent(event, now_ts)?;
    let snap = get_or_refresh_snapshot(&state, true);
    let _ = app.emit("hq-snapshot", &snap);
    Ok(saved)
}

// [IPC 接口] 删除临时外部推送 Agent
#[tauri::command]
fn delete_external_agent(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    agent_id: String,
) -> bool {
    let removed = state.ingest_store.delete_agent(agent_id.trim());
    let snap = get_or_refresh_snapshot(&state, true);
    let _ = app.emit("hq-snapshot", &snap);
    removed
}

// [IPC 接口] 枚举当前设备真实物理显示器拓扑（驱动老板桌动态多屏布局）
#[tauri::command]
fn get_host_displays(app: AppHandle) -> HostDisplayTopology {
    let win = app.get_webview_window("main");
    enumerate_host_displays(win.as_ref())
}

// [IPC 接口] 抓取单块物理显示器实时画面（供老板实景桌面镜像）
#[tauri::command]
fn capture_host_display_cmd(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    display_id: Option<String>,
    max_width: Option<u32>,
) -> Result<DisplayCapturePayload, String> {
    let win = app.get_webview_window("main");
    let excludes_self = state
        .desktop_switch
        .lock()
        .map(|g| g.capture_exclude_self)
        .unwrap_or(false);
    capture_host_display(
        win.as_ref(),
        display_id.as_deref(),
        max_width.unwrap_or(880),
        excludes_self,
    )
}

// [IPC 接口] 批量抓取全部显示器微缩略图（驱动老板办公桌多联实时像素屏）
#[tauri::command]
fn capture_all_host_displays_cmd(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    max_width: Option<u32>,
) -> Vec<DisplayCapturePayload> {
    let win = app.get_webview_window("main");
    let excludes_self = state
        .desktop_switch
        .lock()
        .map(|g| g.capture_exclude_self)
        .unwrap_or(false);
    capture_all_host_displays(win.as_ref(), max_width.unwrap_or(160), excludes_self)
}

// [IPC 接口] 控制防套娃抓屏排除（开启后系统抓屏自动跳过 HQ 窗口，呈现被遮挡的真实桌面）
#[tauri::command]
fn set_capture_exclude_self(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    exclude: bool,
) -> DesktopSwitchState {
    let applied = if let Some(win) = app.get_webview_window("main") {
        if set_window_capture_exclusion(&win, exclude) {
            exclude
        } else {
            false
        }
    } else {
        false
    };
    let pub_state = {
        let mut g = state.desktop_switch.lock().expect("desktop_switch lock");
        g.capture_exclude_self = applied;
        g.to_public_state()
    };
    let _ = app.emit("hq-desktop-switch", &pub_state);
    pub_state
}

// [IPC 接口] Shift+1 切至真实 Windows 桌面（或从真实桌面切回 HQ）
#[tauri::command]
fn switch_to_real_desktop(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    arm_return_hotkey: Option<bool>,
) -> DesktopSwitchState {
    let is_switched = state
        .desktop_switch
        .lock()
        .map(|g| g.switched_to_desktop)
        .unwrap_or(false);
    if is_switched {
        restore_from_real_desktop(&app, state.inner())
    } else {
        switch_out_to_real_desktop(&app, state.inner(), arm_return_hotkey.unwrap_or(true))
    }
}

// [IPC 接口] 获取桌面切换与防套娃状态
#[tauri::command]
fn get_desktop_switch_state(state: State<'_, Arc<AppState>>) -> DesktopSwitchState {
    state
        .desktop_switch
        .lock()
        .expect("desktop_switch lock")
        .to_public_state()
}

// [IPC 接口] 切换全屏 Windows 动态壁纸模式（点击全屏按钮直接嵌入 Windows 桌面作为动态壁纸；再次触发切回完整指挥台）
#[tauri::command]
fn toggle_fullscreen(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<bool, String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不可用".to_string())?;
    let current_mode = state
        .prefs
        .lock()
        .map(|p| p.mode)
        .unwrap_or(WindowMode::Dashboard);
    let next_mode = if current_mode == WindowMode::Wallpaper {
        WindowMode::Dashboard
    } else {
        WindowMode::Wallpaper
    };
    let rt = apply_window_mode(&app, &win, state.inner(), next_mode, false);
    Ok(rt.mode == WindowMode::Wallpaper)
}

// [IPC 接口] 显式切换或设置 Windows 动态壁纸目标显示器（primary / all / display-N）
#[tauri::command]
fn set_wallpaper_target(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    target: String,
    activate: Option<bool>,
) -> Result<DesktopRuntimeState, String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不可用".to_string())?;
    let normalized = if target.trim().is_empty() {
        "primary".to_string()
    } else {
        target.trim().to_string()
    };
    let should_apply_wallpaper = {
        let mut p = state.prefs.lock().expect("prefs lock");
        p.wallpaper_target = normalized;
        save_prefs(&state.prefs_path, &p);
        activate.unwrap_or(p.mode == WindowMode::Wallpaper)
    };
    if should_apply_wallpaper {
        Ok(apply_window_mode(&app, &win, state.inner(), WindowMode::Wallpaper, false))
    } else {
        let p = state.prefs.lock().expect("prefs lock").clone();
        let rt = p.to_runtime_state(state.hotkey_registered.load(Ordering::SeqCst));
        sync_tray_menu_checks(state.inner(), &p);
        let _ = app.emit("hq-desktop-state", &rt);
        Ok(rt)
    }
}

// [IPC 接口] 完全退出桌面程序（先安全脱离壁纸宿主，确保 Windows 原壁纸瞬间无残影复原）
#[tauri::command]
fn quit_app(app: AppHandle, state: State<'_, Arc<AppState>>) {
    let _ = disarm_shift1_return_hotkey(&app, state.inner());
    if let Some(win) = app.get_webview_window("main") {
        let _ = detach_wallpaper_window(&win, &state.wallpaper);
    }
    state.quitting.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let is_autostart_launch = std::env::args().any(|arg| arg == "--autostart");

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_snapshot,
            get_document,
            get_team_config,
            save_team_config_cmd,
            push_external_heartbeat,
            delete_external_agent,
            get_desktop_state,
            set_window_mode,
            toggle_always_on_top,
            toggle_click_through_lock,
            toggle_autostart,
            set_lighting_pref,
            start_widget_dragging,
            get_host_displays,
            capture_host_display_cmd,
            capture_all_host_displays_cmd,
            set_capture_exclude_self,
            switch_to_real_desktop,
            get_desktop_switch_state,
            toggle_fullscreen,
            set_wallpaper_target,
            quit_app,
        ])
        .setup(move |app| {
            let prefs_path = resolve_prefs_path(app.path().app_config_dir().ok());
            let (mut prefs, is_first_run) = load_prefs(&prefs_path);

            // 首次启动进入挂件态；开机自启时若用户已设为动态壁纸则自动保留壁纸态，否则静默进入挂件态
            if is_first_run || (is_autostart_launch && prefs.mode != WindowMode::Wallpaper) {
                prefs.mode = WindowMode::Widget;
            }

            // 同步开机自启默认偏好（首次运行默认启用，容错降级绝不阻断启动）
            let autolaunch = app.autolaunch();
            if is_first_run && prefs.autostart_enabled {
                if autolaunch.enable().is_err() {
                    prefs.autostart_enabled = autolaunch.is_enabled().unwrap_or(false);
                }
            } else if let Ok(actual_enabled) = autolaunch.is_enabled() {
                prefs.autostart_enabled = actual_enabled;
            }
            save_prefs(&prefs_path, &prefs);

            let ingest_store = Arc::new(ExternalIngestStore::default());
            let initial_collector =
                CompanyDataCollector::default().with_ingest(Arc::clone(&ingest_store), String::new(), false);
            let initial_team_cfg = initial_collector.get_team_config();

            let state = Arc::new(AppState {
                collector: Mutex::new(initial_collector),
                ingest_store,
                cache: Mutex::new(SnapshotCache::default()),
                prefs: Mutex::new(prefs.clone()),
                prefs_path,
                hotkey_registered: AtomicBool::new(false),
                mode_switching: AtomicBool::new(false),
                last_ignore_cursor: AtomicBool::new(false),
                quitting: AtomicBool::new(false),
                tray_checks: Mutex::new(None),
                alert_baseline: Mutex::new(AlertBaseline::default()),
                pending_nav_target: Mutex::new(None),
                desktop_switch: Mutex::new(DesktopSwitchTracker::default()),
                wallpaper: Mutex::new(WallpaperAttachment::default()),
            });

            // 0. 启动本地回环 HTTP 接入服务 (127.0.0.1:4330)，让单文件 .exe 也支持外部框架推送
            if initial_team_cfg.enable_local_ingest_server {
                if let Some(bound_port) = start_local_ingest_server(
                    app.handle().clone(),
                    Arc::clone(&state),
                    initial_team_cfg.ingest_port,
                ) {
                    if let Ok(mut col) = state.collector.lock() {
                        col.http_ingest_url =
                            format!("http://127.0.0.1:{}/api/v1/heartbeat", bound_port);
                        col.http_ingest_active = true;
                    }
                }
            }

            app.manage(Arc::clone(&state));

            // 1. 构建开罗像素系统托盘与右键菜单
            setup_tray(app.handle(), Arc::clone(&state))?;

            // 2. 注册全局热键 Ctrl+Alt+O（被占用时容错降级，绝不崩溃）
            let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyO);
            let state_hotkey = Arc::clone(&state);
            if app
                .global_shortcut()
                .on_shortcut(shortcut, move |app_handle, _shortcut, event| {
                    if event.state != ShortcutState::Pressed {
                        return;
                    }
                    if let Some(win) = app_handle.get_webview_window("main") {
                        let _ = disarm_shift1_return_hotkey(app_handle, &state_hotkey);
                        let current = state_hotkey.prefs.lock().expect("prefs lock").mode;
                        let next = match current {
                            WindowMode::Widget => WindowMode::Dashboard,
                            WindowMode::Dashboard => WindowMode::Widget,
                            WindowMode::Wallpaper => WindowMode::Dashboard,
                        };
                        let _ = apply_window_mode(app_handle, &win, &state_hotkey, next, false);
                        if next == WindowMode::Dashboard {
                            emit_pending_navigation(app_handle, &state_hotkey);
                        }
                    }
                })
                .is_ok()
            {
                state.hotkey_registered.store(true, Ordering::SeqCst);
            }

            // 3. 绑定主窗口事件（拦截关闭缩回挂件 + 自动持久化位置尺寸）并应用初始形态
            if let Some(win) = app.get_webview_window("main") {
                let initial_mode = state.prefs.lock().expect("prefs lock").mode;
                let _ = apply_window_mode(app.handle(), &win, &state, initial_mode, true);

                let app_handle_ev = app.handle().clone();
                let win_ev = win.clone();
                let state_ev = Arc::clone(&state);
                win.on_window_event(move |event| match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        if !state_ev.quitting.load(Ordering::SeqCst) {
                            api.prevent_close();
                            let _ = apply_window_mode(
                                &app_handle_ev,
                                &win_ev,
                                &state_ev,
                                WindowMode::Widget,
                                false,
                            );
                        } else {
                            let _ = detach_wallpaper_window(&win_ev, &state_ev.wallpaper);
                        }
                    }
                    WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                        capture_current_geometry(&win_ev, &state_ev);
                    }
                    WindowEvent::Focused(true) => {
                        // 用户通过任务栏手动还原 HQ 时，自动卸载一次性全局 Shift+1 返回热键，避免拦截日常输入 !
                        let should_disarm = state_ev
                            .desktop_switch
                            .lock()
                            .ok()
                            .map(|g| {
                                g.switched_to_desktop
                                    && g.switched_at
                                        .map(|t| t.elapsed() >= Duration::from_millis(350))
                                        .unwrap_or(true)
                            })
                            .unwrap_or(false);
                        if should_disarm && !win_ev.is_minimized().unwrap_or(false) {
                            let _ = disarm_shift1_return_hotkey(&app_handle_ev, &state_ev);
                        }
                    }
                    _ => {}
                });

                // 4. 启动挂件透明空白鼠标穿透检测线程
                start_widget_passthrough_watcher(win, Arc::clone(&state));
            }

            // 5. 启动后台增量快照推流与老板原生气泡通知线程
            start_snapshot_poller(app.handle().clone(), Arc::clone(&state));

            Ok(())
        });

    builder
        .run(tauri::generate_context!())
        .expect("error while running OPC 项目 desktop application");
}
