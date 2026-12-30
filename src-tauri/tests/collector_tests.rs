// [Rust 采集引擎与桌面挂件单测] 对齐 backend/tests/test_collector.py 并覆盖降级容错与透明穿透判定

use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use agent_company_hq_lib::collector::antigravity::{
    classify_ag_turn_state, extract_ag_user_request_hints,
};
use agent_company_hq_lib::collector::codex::is_codex_rollout_completed;
use agent_company_hq_lib::collector::integrations::{save_team_config, ExternalIngestStore};
use agent_company_hq_lib::collector::{route_game_studio_line, CompanyDataCollector};
use agent_company_hq_lib::models::{
    CustomAgentConfig, DepartmentId, EngineId, ExternalAgentEvent, RoomId, TeamConfig, TeamMode,
    WorkState,
};
use agent_company_hq_lib::window_mode::is_widget_interactive_point;
use regex::Regex;

#[test]
fn test_real_snapshot_has_13_agents_and_boss_decisions() {
    let mut collector = CompanyDataCollector::default();
    let snap = collector.collect();

    assert!(snap.collector_ms < 3500, "采集过慢: {}ms", snap.collector_ms);
    assert_eq!(snap.agents.len(), 13);

    let agent_ids: HashSet<&str> = snap.agents.iter().map(|a| a.id.as_str()).collect();
    for aid in [
        "chief-orchestrator",
        "liveops-config",
        "visual-art-3d",
        "ui-ux-craft",
        "infra-nas-ops",
        "qa-release-verifier",
        "personal-strategy",
        "retro-curator",
        "game-line-a",
        "game-line-b",
        "game-line-c",
        "game-line-d",
        "game-line-e",
    ] {
        assert!(agent_ids.contains(aid), "缺少常驻岗位: {}", aid);
    }

    if collector.agent_os_root.is_dir() {
        assert_eq!(snap.boss_decisions.retro_digests.len(), 2);
        assert!(snap.boss_decisions.p0_focus_items.len() >= 3);
        assert!(snap.boss_decisions.freeze_alerts.len() >= 5);
        assert!(!snap.boss_decisions.proposals.is_empty());
        assert_eq!(snap.game_studio_modules.len(), 3);
    }

    let codex = snap
        .summary
        .engines
        .iter()
        .find(|e| e.engine == EngineId::Codex)
        .expect("codex engine metrics");
    let ag = snap
        .summary
        .engines
        .iter()
        .find(|e| e.engine == EngineId::Antigravity)
        .expect("antigravity engine metrics");
    if collector.agent_os_root.is_dir() {
        assert!(codex.available && ag.available);
    }
}

#[test]
fn test_game_studio_line_attribution_rules() {
    assert_eq!(route_game_studio_line("verifier_task", "任意任务").0, "game-line-e");
    assert_eq!(route_game_studio_line("media_task", "舰船立绘").0, "game-line-c");
    assert_eq!(route_game_studio_line("", "制作 PV 海港全景与发行视频").0, "game-line-a");
    assert_eq!(route_game_studio_line("", "海港模拟经营货币数值与剧情").0, "game-line-b");
    assert_eq!(route_game_studio_line("", "军舰立绘与 3D 装备位重构").0, "game-line-c");
    assert_eq!(route_game_studio_line("", "重构战斗代码与 UI").0, "game-line-d");
    assert_eq!(route_game_studio_line("", "近距离交战 GIF 验收").0, "game-line-e");
}

#[test]
fn test_snapshot_contains_no_leaked_secrets() {
    let mut collector = CompanyDataCollector::default();
    let snap = collector.collect();
    let raw_json = serde_json::to_string(&snap).expect("serialize snapshot");

    for pat in [
        r"sk-[A-Za-z0-9_\-]{18,}",
        r"ghp_[A-Za-z0-9]{20,}",
        r"AIza[0-9A-Za-z\-_]{24,}",
        r#""Authorization"\s*:"#,
        r#""apiKey"\s*:"#,
    ] {
        let re = Regex::new(pat).unwrap();
        assert!(!re.is_match(&raw_json), "快照疑似泄露敏感模式: {}", pat);
    }

    let parsed: serde_json::Value = serde_json::from_str(&raw_json).unwrap();
    let expected_keys: HashSet<&str> = HashSet::from([
        "name",
        "engines",
        "command",
        "transport",
        "enabled",
        "sourceLabel",
    ]);
    for mcp in parsed["mcps"].as_array().unwrap() {
        let keys: HashSet<&str> = mcp
            .as_object()
            .unwrap()
            .keys()
            .map(|k| k.as_str())
            .collect();
        assert_eq!(keys, expected_keys);
    }
}

#[test]
fn test_document_whitelist_blocks_traversal() {
    let mut collector = CompanyDataCollector::default();
    let _ = collector.collect();

    assert!(collector.get_document("../../.codex/auth.json").is_none());
    let home_auth = collector
        .home_dir
        .join(".codex")
        .join("auth.json")
        .to_string_lossy()
        .replace('\\', "/");
    assert!(collector.get_document(&home_auth).is_none());
    if collector
        .agent_os_root
        .join("orchestrator")
        .join("POLICY.md")
        .is_file()
    {
        assert!(collector.get_document("doc:policy").is_some());
    } else {
        // 干净 CI 环境下通过临时白名单策略文件验证正向命中
        let uniq = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp = std::env::temp_dir().join(format!("agent_hq_policy_test_{}", uniq));
        let orch = tmp.join("_agent-os").join("orchestrator");
        fs::create_dir_all(&orch).unwrap();
        fs::write(orch.join("POLICY.md"), "# Test Policy\n").unwrap();
        let mut isolated = CompanyDataCollector::new(
            tmp.join("_agent-os"),
            tmp.join("game-studio"),
            tmp.clone(),
            tmp.join("home"),
        );
        let _ = isolated.collect();
        assert!(isolated.get_document("doc:policy").is_some());
        assert!(isolated.get_document("../../etc/passwd").is_none());
        let _ = fs::remove_dir_all(&tmp);
    }
}

#[test]
fn test_missing_paths_graceful_degradation_never_panics() {
    let fake_root = PathBuf::from(r"F:\__non_existent_vibespace_dir_for_test__");
    let mut collector = CompanyDataCollector::new(
        fake_root.join("_agent-os"),
        fake_root.join("_shared").join("game-studio"),
        fake_root.clone(),
        fake_root.join("home"),
    );
    let snap = collector.collect();

    assert_eq!(snap.agents.len(), 13);
    assert!(snap.data_health.iter().any(|h| !h.ok));
    assert!(snap.projects.is_empty());
    assert!(collector.get_document("doc:policy").is_none());
}

#[test]
fn test_widget_hit_polygon_passthrough() {
    // 460×320 挂件窗口中心点位于 38F 单层立体沙盘内部 -> 可交互
    assert!(is_widget_interactive_point(230.0, 160.0, 460.0, 320.0));
    // 38F 单层最底端楼板尖角附近 -> 可交互
    assert!(is_widget_interactive_point(230.0, 278.0, 460.0, 320.0));
    // 左上角纯透明天空区域 -> 必须穿透
    assert!(!is_widget_interactive_point(12.0, 12.0, 460.0, 320.0));
    // 右上角纯透明天空区域 -> 必须穿透
    assert!(!is_widget_interactive_point(448.0, 12.0, 460.0, 320.0));
    // 左下方原下层楼体所在位置（单层化后为纯透明区域）-> 必须穿透
    assert!(!is_widget_interactive_point(110.0, 270.0, 460.0, 320.0));
    // 右下角极小像素控制条区域 -> 可交互
    assert!(is_widget_interactive_point(430.0, 300.0, 460.0, 320.0));
}

#[test]
fn test_turn_state_and_anti_pollution_hints() {
    let (st_done, ev_done) = classify_ag_turn_state("PLANNER_RESPONSE", "DONE", false, 5.0);
    assert_eq!(st_done, WorkState::Recent);
    assert_eq!(ev_done, "transcript:turn_done");

    let (st_tc, ev_tc) = classify_ag_turn_state("PLANNER_RESPONSE", "DONE", true, 12.0);
    assert_eq!(st_tc, WorkState::Active);
    assert_eq!(ev_tc, "transcript:running:PLANNER_RESPONSE");

    let (st_old, ev_old) = classify_ag_turn_state("GENERIC", "DONE", false, 180.0);
    assert_eq!(st_old, WorkState::Recent);
    assert_eq!(ev_old, "transcript:stalled:GENERIC");

    let fake_head = r#"{"type":"USER_INPUT","content":"<t3_code_instructions>复盘与立绘说明</t3_code_instructions><user_request>核查路由配置</user_request>"}"#;
    assert_eq!(extract_ag_user_request_hints(fake_head), "");

    let art_head = r#"{"type":"USER_INPUT","content":"<user_request>优化舰船立绘与模型</user_request>"}"#;
    let hints = extract_ag_user_request_hints(art_head);
    assert!(hints.contains("立绘") && hints.contains("模型"));

    let tmp_done = std::env::temp_dir().join("agent_hq_test_rollout_done.jsonl");
    std::fs::write(
        &tmp_done,
        "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_complete\"}}\n",
    )
    .unwrap();
    assert!(is_codex_rollout_completed(&tmp_done.to_string_lossy()));
    let _ = std::fs::remove_file(&tmp_done);
}

#[test]
fn test_custom_team_config_json_feed_and_http_push_store() {
    let uniq = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let base = std::env::temp_dir().join(format!("agent_hq_rust_test_{}", uniq));
    let home = base.join("home");
    let feeds_dir = home.join(".agent-company-hq").join("feeds");
    let claude_agents = home.join(".claude").join("agents");
    fs::create_dir_all(&feeds_dir).unwrap();
    fs::create_dir_all(&claude_agents).unwrap();

    // 1. 测试自动发现本机 Claude Code 子代理
    fs::write(
        claude_agents.join("planner.md"),
        "---\nname: Lead Planner\ndescription: Plans user tasks\n---\n",
    )
    .unwrap();

    let cfg_path = home.join(".agent-company-hq").join("team.config.json");
    let auto_cfg = TeamConfig {
        mode: TeamMode::Auto,
        feeds_dir: feeds_dir.to_string_lossy().into_owned(),
        ..TeamConfig::default()
    };
    save_team_config(&cfg_path, auto_cfg).unwrap();

    let ingest_store = Arc::new(ExternalIngestStore::default());
    let mut collector = CompanyDataCollector::new(
        base.join("missing-os"),
        base.join("missing-gs"),
        base.clone(),
        home.clone(),
    )
    .with_ingest(
        Arc::clone(&ingest_store),
        "http://127.0.0.1:4330/api/v1/heartbeat".to_string(),
        true,
    );
    collector.config_path = cfg_path.clone();

    let snap_auto = collector.collect();
    assert_eq!(snap_auto.integration_meta.team_mode, TeamMode::Auto);
    assert!(snap_auto.agents.iter().any(|a| a.id == "planner"));

    // 2. 测试自定义编制 + 零端口 JSON Feed + 内存 Push Store + 敏感信息脱敏
    let custom_cfg = TeamConfig {
        mode: TeamMode::Custom,
        company_name: "Rust External Studio · HQ".to_string(),
        feeds_dir: feeds_dir.to_string_lossy().into_owned(),
        agents: vec![CustomAgentConfig {
            id: "lead-arch".to_string(),
            name: "主架构师".to_string(),
            role_title: "Architect".to_string(),
            department: DepartmentId::Executive,
            room: RoomId::MainHall,
            line_badge: "LEAD".to_string(),
            sprite_id: "char_chief".to_string(),
            codex_role: "architect_task".to_string(),
            match_roles: vec!["architect_task".to_string()],
            match_projects: vec![],
            match_keywords: vec![],
            profile_path: String::new(),
            lessons_path: String::new(),
            hard_redlines: vec![],
            managed_projects: vec![],
        }],
        ..TeamConfig::default()
    };
    collector.update_team_config(custom_cfg).unwrap();

    fs::write(
        feeds_dir.join("external_team.json"),
        r#"{
            "agentId": "feed-agent",
            "name": "文件投递员",
            "workState": "active",
            "bubbleText": "token leak sk-1234567890abcdef12345678",
            "currentProject": "demo-feed"
        }"#,
    )
    .unwrap();

    let now_ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs_f64();
    ingest_store
        .upsert_agent(
            ExternalAgentEvent {
                agent_id: "push-worker".to_string(),
                id: String::new(),
                name: Some("推送执行员".to_string()),
                role_title: Some("LangGraph Worker".to_string()),
                department: None,
                room: Some(RoomId::GameStudio),
                line_badge: Some("LG".to_string()),
                sprite_id: Some("char_game_d".to_string()),
                engine: EngineId::CustomPush,
                work_state: WorkState::Active,
                bubble_text: "实时处理队列中".to_string(),
                current_project: "demo-push".to_string(),
                model: "gpt-5".to_string(),
                session_title: "处理工单".to_string(),
                tokens_used: 9500,
                evidence_kind: "http_push".to_string(),
                updated_at: None,
                ttl_seconds: 300,
                managed_projects: vec![],
                hard_redlines: vec![],
                spawn_from_agent_id: Some("lead-arch".to_string()),
                external_url: None,
            },
            now_ts,
        )
        .unwrap();

    let snap_custom = collector.collect();
    assert_eq!(snap_custom.summary.company_name, "Rust External Studio · HQ");
    assert_eq!(snap_custom.integration_meta.team_mode, TeamMode::Custom);
    let ids: HashSet<&str> = snap_custom.agents.iter().map(|a| a.id.as_str()).collect();
    assert!(ids.contains("lead-arch"));
    assert!(ids.contains("feed-agent"));
    assert!(ids.contains("push-worker"));
    let feed_emp = snap_custom
        .agents
        .iter()
        .find(|a| a.id == "feed-agent")
        .unwrap();
    assert!(feed_emp.bubble_text.contains("[REDACTED]"));
    assert!(!feed_emp.bubble_text.contains("sk-1234567890"));
    assert!(snap_custom
        .spawn_links
        .iter()
        .any(|l| l.from_agent_id == "lead-arch" && l.to_agent_id == "push-worker"));

    let _ = fs::remove_dir_all(&base);
}

#[test]
fn test_paperclip_allowlist_readonly_guard() {
    use agent_company_hq_lib::collector::paperclip::is_allowed_paperclip_path;

    assert!(is_allowed_paperclip_path("/api/health"));
    assert!(is_allowed_paperclip_path("/api/companies"));
    assert!(is_allowed_paperclip_path("/api/companies?scope=accessible"));
    assert!(is_allowed_paperclip_path("/api/companies/co-1/agents"));
    assert!(is_allowed_paperclip_path(
        "/api/companies/co-1/issues?status=in_progress,blocked&limit=500"
    ));
    assert!(is_allowed_paperclip_path(
        "/api/companies/co-1/approvals?status=pending"
    ));
    assert!(is_allowed_paperclip_path("/api/companies/co-1/costs/summary"));

    assert!(!is_allowed_paperclip_path("/api/companies/co-1/secrets"));
    assert!(!is_allowed_paperclip_path("/api/companies/../secrets"));
    assert!(!is_allowed_paperclip_path("/api/approvals/ap-1/approve"));
}

#[test]
fn test_strict_cors_and_non_loopback_plaintext_token_guard() {
    use agent_company_hq_lib::collector::integrations::http_get_json_body_with_auth;
    use agent_company_hq_lib::ingest_http::is_trusted_local_origin;
    use std::time::Duration;

    assert!(is_trusted_local_origin("http://127.0.0.1:4330"));
    assert!(is_trusted_local_origin("http://localhost:5179"));
    assert!(is_trusted_local_origin("http://[::1]:4330"));
    assert!(is_trusted_local_origin("tauri://localhost"));
    assert!(is_trusted_local_origin("http://tauri.localhost"));

    assert!(!is_trusted_local_origin("http://127.0.0.1.evil.com"));
    assert!(!is_trusted_local_origin("http://localhost.attacker.io:4330"));
    assert!(!is_trusted_local_origin("http://127.0.0.1@evil.com"));
    assert!(!is_trusted_local_origin("http://127.0.0.1:4330/extra"));

    let res = http_get_json_body_with_auth(
        "http://example.com:3100/api/health",
        Duration::from_millis(200),
        Some("secret_tok_abc"),
    );
    assert!(res.is_err());
    assert!(res.unwrap_err().contains("非回环明文 HTTP"));
}
