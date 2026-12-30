// [桌面偏好持久化] 记忆窗口双形态、停靠坐标、尺寸、始终置顶、全穿透锁、开机自启与昼夜光影偏好

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const DEFAULT_WIDGET_WIDTH: u32 = 460;
pub const DEFAULT_WIDGET_HEIGHT: u32 = 320;
pub const DEFAULT_DASHBOARD_WIDTH: u32 = 1440;
pub const DEFAULT_DASHBOARD_HEIGHT: u32 = 860;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WindowMode {
    Widget,
    Dashboard,
    Wallpaper,
}

impl Default for WindowMode {
    fn default() -> Self {
        WindowMode::Widget
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopPrefs {
    #[serde(default)]
    pub mode: WindowMode,
    #[serde(default = "default_true")]
    pub always_on_top: bool,
    #[serde(default)]
    pub click_through_lock: bool,
    #[serde(default = "default_true")]
    pub autostart_enabled: bool,
    #[serde(default = "default_lighting")]
    pub lighting_pref: String,
    #[serde(default = "default_wallpaper_target")]
    pub wallpaper_target: String,
    #[serde(default)]
    pub widget_x: Option<i32>,
    #[serde(default)]
    pub widget_y: Option<i32>,
    #[serde(default = "default_widget_w")]
    pub widget_width: u32,
    #[serde(default = "default_widget_h")]
    pub widget_height: u32,
    #[serde(default)]
    pub dashboard_x: Option<i32>,
    #[serde(default)]
    pub dashboard_y: Option<i32>,
    #[serde(default = "default_dash_w")]
    pub dashboard_width: u32,
    #[serde(default = "default_dash_h")]
    pub dashboard_height: u32,
}

fn default_true() -> bool {
    true
}

fn default_lighting() -> String {
    "auto".to_string()
}

fn default_wallpaper_target() -> String {
    "primary".to_string()
}

fn default_widget_w() -> u32 {
    DEFAULT_WIDGET_WIDTH
}

fn default_widget_h() -> u32 {
    DEFAULT_WIDGET_HEIGHT
}

fn default_dash_w() -> u32 {
    DEFAULT_DASHBOARD_WIDTH
}

fn default_dash_h() -> u32 {
    DEFAULT_DASHBOARD_HEIGHT
}

impl Default for DesktopPrefs {
    fn default() -> Self {
        Self {
            mode: WindowMode::Widget,
            always_on_top: true,
            click_through_lock: false,
            autostart_enabled: true,
            lighting_pref: "auto".to_string(),
            wallpaper_target: "primary".to_string(),
            widget_x: None,
            widget_y: None,
            widget_width: DEFAULT_WIDGET_WIDTH,
            widget_height: DEFAULT_WIDGET_HEIGHT,
            dashboard_x: None,
            dashboard_y: None,
            dashboard_width: DEFAULT_DASHBOARD_WIDTH,
            dashboard_height: DEFAULT_DASHBOARD_HEIGHT,
        }
    }
}

// [前端状态载荷] 通过 IPC / Event 同步给前端渲染挂件与指挥台控件
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopRuntimeState {
    pub mode: WindowMode,
    pub always_on_top: bool,
    pub click_through_lock: bool,
    pub autostart_enabled: bool,
    pub hotkey_registered: bool,
    pub lighting_pref: String,
    pub wallpaper_target: String,
}

impl DesktopPrefs {
    pub fn to_runtime_state(&self, hotkey_registered: bool) -> DesktopRuntimeState {
        DesktopRuntimeState {
            mode: self.mode,
            always_on_top: self.always_on_top,
            click_through_lock: self.click_through_lock,
            autostart_enabled: self.autostart_enabled,
            hotkey_registered,
            lighting_pref: self.lighting_pref.clone(),
            wallpaper_target: self.wallpaper_target.clone(),
        }
    }
}

pub fn load_prefs(config_path: &Path) -> (DesktopPrefs, bool) {
    let resolved_path = if config_path.is_file() {
        config_path.to_path_buf()
    } else {
        return (DesktopPrefs::default(), true);
    };
    match fs::read_to_string(&resolved_path) {
        Ok(raw) => match serde_json::from_str::<DesktopPrefs>(&raw) {
            Ok(mut p) => {
                p.widget_width = p.widget_width.clamp(360, 960);
                p.widget_height = p.widget_height.clamp(250, 680);
                p.dashboard_width = p.dashboard_width.clamp(960, 3840);
                p.dashboard_height = p.dashboard_height.clamp(620, 2160);
                (p, false)
            }
            Err(_) => (DesktopPrefs::default(), false),
        },
        Err(_) => (DesktopPrefs::default(), false),
    }
}

pub fn save_prefs(config_path: &Path, prefs: &DesktopPrefs) {
    if let Some(parent) = config_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(serialized) = serde_json::to_string_pretty(prefs) {
        let _ = fs::write(config_path, serialized);
    }
}

pub fn resolve_prefs_path(app_config_dir: Option<PathBuf>) -> PathBuf {
    let base = app_config_dir.unwrap_or_else(|| {
        std::env::var("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("."))
            .join("opc-kairo-office")
    });
    base.join("desktop-prefs.json")
}
