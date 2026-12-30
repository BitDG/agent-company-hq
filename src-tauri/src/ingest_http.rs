// [嵌入式本地 HTTP 接收服务] 纯 Rust std::net，严格仅绑定 127.0.0.1，让便携单文件 .exe 也具备完整 /api/v1/* 通用外部接入接口

use std::env;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, SystemTime};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::collector::integrations::save_team_config;
use crate::collector::system_time_to_unix_f64;
use crate::models::{ExternalAgentEvent, ExternalTeamPayload, TeamConfig};
use crate::poller::get_or_refresh_snapshot;
use crate::AppState;

const MAX_BODY_BYTES: usize = 512 * 1024;

// 绑定 127.0.0.1:<preferred_port>（端口冲突时在 preferred_port..=preferred_port+5 自动顺延，绝不阻断桌面启动）
pub fn start_local_ingest_server(
    app: AppHandle,
    state: Arc<AppState>,
    preferred_port: u16,
) -> Option<u16> {
    let mut bound: Option<(TcpListener, u16)> = None;
    for offset in 0..=5u16 {
        let port = preferred_port.saturating_add(offset);
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", port)) {
            let _ = listener.set_nonblocking(true);
            bound = Some((listener, port));
            break;
        }
    }

    let (listener, port) = bound?;
    let ingest_token = env::var("AGENT_HQ_INGEST_TOKEN").unwrap_or_default().trim().to_string();

    thread::spawn(move || {
        loop {
            if state.quitting.load(Ordering::SeqCst) {
                break;
            }
            match listener.accept() {
                Ok((stream, _addr)) => {
                    let app_c = app.clone();
                    let state_c = Arc::clone(&state);
                    let tok_c = ingest_token.clone();
                    thread::spawn(move || {
                        handle_connection(stream, &app_c, &state_c, &tok_c);
                    });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(60));
                }
                Err(_) => {
                    thread::sleep(Duration::from_millis(200));
                }
            }
        }
    });

    Some(port)
}

fn read_http_request(stream: &mut TcpStream) -> Option<(String, String, Vec<(String, String)>, Vec<u8>)> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));

    let mut raw = Vec::new();
    let mut buf = [0u8; 4096];
    let header_end: usize;

    loop {
        let n = stream.read(&mut buf).ok()?;
        if n == 0 {
            return None;
        }
        raw.extend_from_slice(&buf[..n]);
        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
        if raw.len() > 32 * 1024 {
            return None;
        }
    }

    let header_str = String::from_utf8_lossy(&raw[..header_end]);
    let mut lines = header_str.lines();
    let req_line = lines.next()?;
    let mut parts = req_line.split_whitespace();
    let method = parts.next()?.to_uppercase();
    let path = parts.next()?.to_string();

    let mut headers: Vec<(String, String)> = Vec::new();
    let mut content_len = 0usize;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let kl = k.trim().to_lowercase();
            let vt = v.trim().to_string();
            if kl == "content-length" {
                content_len = vt.parse::<usize>().unwrap_or(0);
            }
            headers.push((kl, vt));
        }
    }

    if content_len > MAX_BODY_BYTES {
        return None;
    }

    let mut body = raw[header_end..].to_vec();
    while body.len() < content_len {
        let n = stream.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&buf[..n]);
        if body.len() > MAX_BODY_BYTES {
            return None;
        }
    }
    body.truncate(content_len);
    Some((method, path, headers, body))
}

fn find_header<'a>(headers: &'a [(String, String)], key: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.as_str())
}

// [严格本地回环 CORS 校验] 精确校验协议、主机与可选数值端口，杜绝 127.0.0.1.evil.com 或 userinfo 绕过
pub fn is_trusted_local_origin(origin: &str) -> bool {
    let raw = origin.trim();
    if raw.is_empty() || raw.chars().any(|c| c.is_whitespace() || c.is_control() || c == '@') {
        return false;
    }
    let Some((scheme, rest)) = raw.split_once("://") else {
        return false;
    };
    if !matches!(scheme, "http" | "https" | "tauri") {
        return false;
    }
    if rest.contains('/') || rest.contains('?') || rest.contains('#') {
        return false;
    }
    let (host, port_opt) = if let Some(after_open) = rest.strip_prefix('[') {
        let Some((ipv6_host, tail)) = after_open.split_once(']') else {
            return false;
        };
        if tail.is_empty() {
            (ipv6_host, None)
        } else if let Some(p) = tail.strip_prefix(':') {
            (ipv6_host, Some(p))
        } else {
            return false;
        }
    } else if let Some((h, p)) = rest.rsplit_once(':') {
        (h, Some(p))
    } else {
        (rest, None)
    };

    if let Some(p_str) = port_opt {
        if p_str.is_empty() || p_str.parse::<u16>().map(|p| p == 0).unwrap_or(true) {
            return false;
        }
    }
    matches!(
        host.to_ascii_lowercase().as_str(),
        "127.0.0.1" | "localhost" | "::1" | "tauri.localhost"
    )
}

fn write_json_response(
    stream: &mut TcpStream,
    status_line: &str,
    cors_origin: Option<&str>,
    body_bytes: &[u8],
) {
    let mut resp = format!(
        "HTTP/1.1 {}\r\nContent-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\n",
        status_line
    );
    if let Some(origin) = cors_origin {
        resp.push_str(&format!(
            "Access-Control-Allow-Origin: {}\r\nVary: Origin\r\nAccess-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type, Authorization\r\n",
            origin
        ));
    }
    resp.push_str(&format!("Content-Length: {}\r\n\r\n", body_bytes.len()));
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.write_all(body_bytes);
    let _ = stream.flush();
}

fn refresh_and_emit(app: &AppHandle, state: &AppState) {
    let snap = get_or_refresh_snapshot(state, true);
    let _ = app.emit("hq-snapshot", &snap);
}

fn handle_connection(mut stream: TcpStream, app: &AppHandle, state: &AppState, ingest_token: &str) {
    let Some((method, raw_path, headers, body)) = read_http_request(&mut stream) else {
        return;
    };

    let origin = find_header(&headers, "origin").filter(|o| is_trusted_local_origin(o));

    if method == "OPTIONS" {
        write_json_response(&mut stream, "204 No Content", origin, b"");
        return;
    }

    let route = raw_path.split('?').next().unwrap_or(&raw_path);

    // 鉴权检查（写操作仅当配置了 AGENT_HQ_INGEST_TOKEN 时校验 Bearer Token）
    if matches!(method.as_str(), "POST" | "DELETE") && !ingest_token.is_empty() {
        let expected = format!("Bearer {}", ingest_token);
        let actual = find_header(&headers, "authorization").unwrap_or("");
        if actual != expected {
            let err = json!({"status": "error", "code": "UNAUTHORIZED", "message": "无效的 AGENT_HQ_INGEST_TOKEN"}).to_string();
            write_json_response(&mut stream, "401 Unauthorized", origin, err.as_bytes());
            return;
        }
    }

    match (method.as_str(), route) {
        ("GET", "/api/health") | ("GET", "/api/v1/health") => {
            let snap = get_or_refresh_snapshot(state, false);
            let resp = json!({
                "status": "ok",
                "generatedAt": snap.generated_at,
                "collectorMs": snap.collector_ms,
                "activeSessions5m": snap.summary.active_sessions_5m,
                "integrationMeta": snap.integration_meta,
                "dataHealth": snap.data_health,
            })
            .to_string();
            write_json_response(&mut stream, "200 OK", origin, resp.as_bytes());
        }
        ("GET", "/api/snapshot") | ("GET", "/api/v1/snapshot") => {
            let force = raw_path.contains("force=1");
            let snap = get_or_refresh_snapshot(state, force);
            let payload = serde_json::to_vec(&snap).unwrap_or_else(|_| b"{}".to_vec());
            write_json_response(&mut stream, "200 OK", origin, &payload);
        }
        ("GET", "/api/v1/config") => {
            let cfg = state
                .collector
                .lock()
                .map(|c| c.get_team_config())
                .unwrap_or_default();
            let payload = serde_json::to_vec(&cfg).unwrap_or_else(|_| b"{}".to_vec());
            write_json_response(&mut stream, "200 OK", origin, &payload);
        }
        ("POST", "/api/v1/config") => {
            match serde_json::from_slice::<TeamConfig>(&body) {
                Ok(cfg) => {
                    let config_path = state
                        .collector
                        .lock()
                        .map(|c| c.config_path.clone())
                        .ok();
                    if let Some(cpath) = config_path {
                        match save_team_config(&cpath, cfg) {
                            Ok(saved) => {
                                refresh_and_emit(app, state);
                                let payload =
                                    serde_json::to_vec(&saved).unwrap_or_else(|_| b"{}".to_vec());
                                write_json_response(&mut stream, "200 OK", origin, &payload);
                            }
                            Err(msg) => {
                                let err = json!({"status": "error", "code": "SAVE_FAILED", "message": msg}).to_string();
                                write_json_response(
                                    &mut stream,
                                    "500 Internal Server Error",
                                    origin,
                                    err.as_bytes(),
                                );
                            }
                        }
                    }
                }
                Err(e) => {
                    let err = json!({"status": "error", "code": "INVALID_CONFIG", "message": e.to_string()}).to_string();
                    write_json_response(&mut stream, "400 Bad Request", origin, err.as_bytes());
                }
            }
        }
        ("POST", "/api/v1/heartbeat") | ("POST", "/api/v1/agents/register") => {
            let now_ts = system_time_to_unix_f64(SystemTime::now());
            match serde_json::from_slice::<Value>(&body) {
                Ok(val) => {
                    let items: Vec<Value> = if let Some(arr) = val.as_array() {
                        arr.clone()
                    } else if let Some(arr) = val.get("agents").and_then(|v| v.as_array()) {
                        arr.clone()
                    } else {
                        vec![val]
                    };
                    let mut accepted = 0usize;
                    let mut last_err: Option<String> = None;
                    for item in items {
                        match serde_json::from_value::<ExternalAgentEvent>(item) {
                            Ok(ev) => match state.ingest_store.upsert_agent(ev, now_ts) {
                                Ok(_) => accepted += 1,
                                Err(e) => last_err = Some(e),
                            },
                            Err(e) => last_err = Some(e.to_string()),
                        }
                    }
                    if accepted == 0 {
                        let err = json!({
                            "status": "error",
                            "code": "INVALID_EVENT",
                            "message": last_err.unwrap_or_else(|| "缺少有效的 agentId 事件".to_string())
                        })
                        .to_string();
                        write_json_response(&mut stream, "400 Bad Request", origin, err.as_bytes());
                    } else {
                        refresh_and_emit(app, state);
                        let resp = json!({"status": "ok", "accepted": accepted}).to_string();
                        write_json_response(&mut stream, "200 OK", origin, resp.as_bytes());
                    }
                }
                Err(e) => {
                    let err = json!({"status": "error", "code": "INVALID_JSON", "message": e.to_string()}).to_string();
                    write_json_response(&mut stream, "400 Bad Request", origin, err.as_bytes());
                }
            }
        }
        ("POST", "/api/v1/snapshot/push") => {
            let now_ts = system_time_to_unix_f64(SystemTime::now());
            match serde_json::from_slice::<ExternalTeamPayload>(&body) {
                Ok(payload) => {
                    let link_cnt = payload.spawn_links.len();
                    let accepted = state.ingest_store.push_team_payload(payload, now_ts);
                    refresh_and_emit(app, state);
                    let resp = json!({
                        "status": "ok",
                        "acceptedAgents": accepted,
                        "spawnLinks": link_cnt
                    })
                    .to_string();
                    write_json_response(&mut stream, "200 OK", origin, resp.as_bytes());
                }
                Err(e) => {
                    let err = json!({"status": "error", "code": "INVALID_PAYLOAD", "message": e.to_string()}).to_string();
                    write_json_response(&mut stream, "400 Bad Request", origin, err.as_bytes());
                }
            }
        }
        ("DELETE", path) if path.starts_with("/api/v1/agents/") => {
            let aid = path["/api/v1/agents/".len()..].trim();
            if aid.is_empty() {
                let err = json!({"status": "error", "code": "MISSING_AGENT_ID", "message": "缺少 agentId"}).to_string();
                write_json_response(&mut stream, "400 Bad Request", origin, err.as_bytes());
            } else {
                let removed = state.ingest_store.delete_agent(aid);
                refresh_and_emit(app, state);
                let resp = json!({"status": "ok", "agentId": aid, "removed": removed}).to_string();
                write_json_response(&mut stream, "200 OK", origin, resp.as_bytes());
            }
        }
        _ => {
            let err = json!({"status": "error", "code": "NOT_FOUND", "message": format!("未找到接口: {} {}", method, route)}).to_string();
            write_json_response(&mut stream, "404 Not Found", origin, err.as_bytes());
        }
    }
}
