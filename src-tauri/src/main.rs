// [Windows 桌面入口] Release 下关闭控制台黑框，直接以纯 Rust Tauri v2 桌面形态启动
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    agent_company_hq_lib::run();
}
