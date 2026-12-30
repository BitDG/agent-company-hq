"""[本地聚合与外部接入 Web 服务] 仅监听 127.0.0.1，提供 /api/snapshot、/api/document、/api/events (SSE) 以及 /api/v1/* 团队配置与外部 Agent 实时接入端点。"""

from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import os
import sys
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse, urlsplit

from pydantic import ValidationError

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from backend.collector import CompanyDataCollector
from backend.host_displays import capture_all_host_displays, capture_host_display, enumerate_host_displays
from backend.integrations import ExternalIngestStore
from backend.models import ExternalAgentEvent, ExternalTeamPayload, TeamConfig

MAX_POST_BODY_BYTES = 512 * 1024


class SnapshotCache:
    """[轻量内存缓存] 合并高频并发请求，支持推送或配置变更后立即失效刷新。"""

    def __init__(self, collector: CompanyDataCollector, ttl_seconds: float = 2.5) -> None:
        self._collector = collector
        self._ttl = ttl_seconds
        self._lock = threading.Lock()
        self._last_ts = 0.0
        self._cached_json: bytes = b""
        self._cached_etag: str = ""

    @property
    def collector(self) -> CompanyDataCollector:
        return self._collector

    def invalidate(self) -> None:
        with self._lock:
            self._last_ts = 0.0

    def get_snapshot_bytes(self, force: bool = False) -> tuple[bytes, str]:
        now = time.monotonic()
        with self._lock:
            if not force and self._cached_json and (now - self._last_ts) < self._ttl:
                return self._cached_json, self._cached_etag
            snapshot = self._collector.collect()
            payload = snapshot.model_dump_json().encode("utf-8")
            etag = hashlib.sha1(payload).hexdigest()[:16]
            self._cached_json = payload
            self._cached_etag = etag
            self._last_ts = now
            return payload, etag

    def get_document_bytes(self, doc_id: str) -> bytes | None:
        with self._lock:
            doc = self._collector.get_document(doc_id)
            if doc is None:
                return None
            return doc.model_dump_json().encode("utf-8")


def is_trusted_local_origin(origin: str) -> bool:
    """[严格本地回环 CORS 校验] 精确校验协议、主机与端口，杜绝 127.0.0.1.evil.com 或 userinfo 绕过。"""
    raw = (origin or "").strip()
    if not raw or any(ch in raw for ch in ("\r", "\n", " ", "@")):
        return False
    parsed = urlsplit(raw)
    if parsed.scheme not in ("http", "https", "tauri"):
        return False
    if parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment:
        return False
    host = (parsed.hostname or "").lower()
    if host not in {"127.0.0.1", "localhost", "::1", "tauri.localhost"}:
        return False
    try:
        _ = parsed.port
    except ValueError:
        return False
    return True


def create_handler(cache: SnapshotCache, static_root: Path, public_assets_root: Path) -> type[BaseHTTPRequestHandler]:
    ingest_token = os.environ.get("AGENT_HQ_INGEST_TOKEN", "").strip()

    class AgentHQHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            return

        def _check_local_cors_origin(self) -> str | None:
            origin = self.headers.get("Origin", "").strip()
            if is_trusted_local_origin(origin):
                return origin
            return None

        def _send_json(self, body: bytes, status: int = HTTPStatus.OK) -> None:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            cors_origin = self._check_local_cors_origin()
            if cors_origin:
                self.send_header("Access-Control-Allow-Origin", cors_origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _send_error_json(self, status: int, code: str, message: str) -> None:
            body = json.dumps({"status": "error", "code": code, "message": message}, ensure_ascii=False).encode("utf-8")
            self._send_json(body, status=status)

        def _check_ingest_auth(self) -> bool:
            if not ingest_token:
                return True
            auth = self.headers.get("Authorization", "").strip()
            if auth == f"Bearer {ingest_token}":
                return True
            self._send_error_json(HTTPStatus.UNAUTHORIZED, "UNAUTHORIZED", "缺少或无效的 AGENT_HQ_INGEST_TOKEN")
            return False

        def _read_json_body(self) -> dict[str, object] | list[object] | None:
            raw_len = self.headers.get("Content-Length", "0").strip()
            try:
                content_len = int(raw_len)
            except ValueError:
                self._send_error_json(HTTPStatus.BAD_REQUEST, "INVALID_LENGTH", "无效的 Content-Length")
                return None
            if content_len <= 0 or content_len > MAX_POST_BODY_BYTES:
                self._send_error_json(
                    HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                    "PAYLOAD_TOO_LARGE",
                    f"请求体大小须在 1 B ~ {MAX_POST_BODY_BYTES} B 之间",
                )
                return None
            raw = self.rfile.read(content_len)
            try:
                parsed = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                self._send_error_json(HTTPStatus.BAD_REQUEST, "INVALID_JSON", f"JSON 解析失败: {exc}")
                return None
            if not isinstance(parsed, (dict, list)):
                self._send_error_json(HTTPStatus.BAD_REQUEST, "INVALID_JSON", "JSON 根节点须为对象或数组")
                return None
            return parsed

        def _serve_static(self, rel_path: str) -> None:
            clean = rel_path.lstrip("/")
            if not clean:
                clean = "index.html"
            if ".." in clean or clean.startswith("/"):
                self._send_error_json(HTTPStatus.BAD_REQUEST, "INVALID_PATH", "非法路径请求")
                return

            candidate = (static_root / clean).resolve()
            if not candidate.exists() or not candidate.is_file():
                alt = (public_assets_root / clean).resolve()
                if alt.exists() and alt.is_file() and str(alt).startswith(str(public_assets_root.resolve())):
                    candidate = alt
                else:
                    index_file = (static_root / "index.html").resolve()
                    if "." not in Path(clean).name and index_file.exists():
                        candidate = index_file
                    else:
                        self._send_error_json(HTTPStatus.NOT_FOUND, "NOT_FOUND", f"未找到资源: {clean}")
                        return

            valid_roots = (str(static_root.resolve()), str(public_assets_root.resolve()))
            if not any(str(candidate).startswith(root) for root in valid_roots):
                self._send_error_json(HTTPStatus.FORBIDDEN, "FORBIDDEN", "禁止访问目录外资源")
                return

            mime, _ = mimetypes.guess_type(str(candidate))
            content = candidate.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime or "application/octet-stream")
            if clean.endswith(".png") or clean.endswith(".webp"):
                self.send_header("Cache-Control", "public, max-age=300")
            else:
                self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def _handle_sse(self) -> None:
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()

            last_etag = ""
            try:
                for _ in range(120):
                    payload, etag = cache.get_snapshot_bytes()
                    if etag != last_etag:
                        last_etag = etag
                        chunk = b"event: snapshot\ndata: " + payload + b"\n\n"
                        self.wfile.write(chunk)
                        self.wfile.flush()
                    else:
                        self.wfile.write(b": heartbeat\n\n")
                        self.wfile.flush()
                    time.sleep(2.5)
            except (BrokenPipeError, ConnectionResetError, OSError):
                return

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(HTTPStatus.NO_CONTENT)
            cors_origin = self._check_local_cors_origin()
            if cors_origin:
                self.send_header("Access-Control-Allow-Origin", cors_origin)
                self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            route = parsed.path

            if route == "/favicon.ico":
                self.send_response(HTTPStatus.NO_CONTENT)
                self.end_headers()
                return

            if route in ("/api/health", "/api/v1/health"):
                payload, _ = cache.get_snapshot_bytes()
                parsed_snap = json.loads(payload.decode("utf-8"))
                resp = json.dumps(
                    {
                        "status": "ok",
                        "generatedAt": parsed_snap["generatedAt"],
                        "collectorMs": parsed_snap["collectorMs"],
                        "activeSessions5m": parsed_snap["summary"]["activeSessions5m"],
                        "integrationMeta": parsed_snap.get("integrationMeta", {}),
                        "dataHealth": parsed_snap["dataHealth"],
                    },
                    ensure_ascii=False,
                ).encode("utf-8")
                self._send_json(resp)
                return

            if route in ("/api/snapshot", "/api/v1/snapshot"):
                qs = parse_qs(parsed.query)
                force = qs.get("force", ["0"])[0] == "1"
                payload, _ = cache.get_snapshot_bytes(force=force)
                self._send_json(payload)
                return

            # [REST 接口] 读取当前团队配置 (team.config.json)
            if route == "/api/v1/config":
                cfg = cache.collector.get_team_config()
                self._send_json(cfg.model_dump_json().encode("utf-8"))
                return

            # [REST 接口] 枚举当前设备真实物理显示器拓扑（驱动老板桌动态多屏）
            if route == "/api/v1/displays":
                topo = enumerate_host_displays()
                self._send_json(topo.model_dump_json().encode("utf-8"))
                return

            # [REST 接口] 抓取指定物理显示器实时桌面画面（供老板桌实景桌面镜像）
            if route == "/api/v1/displays/capture":
                qs = parse_qs(parsed.query)
                disp_id = qs.get("id", [""])[0].strip() or None
                try:
                    max_w = int(qs.get("maxW", ["960"])[0])
                    quality = int(qs.get("quality", ["74"])[0])
                except ValueError:
                    max_w, quality = 960, 74
                try:
                    cap = capture_host_display(display_id=disp_id, max_width=max_w, quality=quality)
                    self._send_json(cap.model_dump_json().encode("utf-8"))
                except RuntimeError as exc:
                    self._send_error_json(HTTPStatus.INTERNAL_SERVER_ERROR, "CAPTURE_FAILED", str(exc))
                return

            # [REST 接口] 批量抓取全部显示器微缩略图（单次请求同步老板桌多联像素屏幕）
            if route == "/api/v1/displays/capture-all":
                qs = parse_qs(parsed.query)
                try:
                    max_w = int(qs.get("maxW", ["180"])[0])
                    quality = int(qs.get("quality", ["62"])[0])
                except ValueError:
                    max_w, quality = 180, 62
                caps = capture_all_host_displays(max_width=max_w, quality=quality)
                body = json.dumps([c.model_dump() for c in caps], ensure_ascii=False).encode("utf-8")
                self._send_json(body)
                return

            if route == "/api/document":
                qs = parse_qs(parsed.query)
                doc_id = qs.get("id", [""])[0].strip()
                if not doc_id:
                    self._send_error_json(HTTPStatus.BAD_REQUEST, "MISSING_DOC_ID", "缺少参数 id")
                    return
                doc_bytes = cache.get_document_bytes(doc_id)
                if doc_bytes is None:
                    self._send_error_json(HTTPStatus.NOT_FOUND, "DOC_NOT_FOUND", f"白名单文档不存在: {doc_id}")
                    return
                self._send_json(doc_bytes)
                return

            if route == "/api/events":
                self._handle_sse()
                return

            self._serve_static(route)

        def do_POST(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            route = parsed.path

            if not self._check_ingest_auth():
                return

            body = self._read_json_body()
            if body is None:
                return

            # [REST 接口] 保存自定义团队配置 (team.config.json)
            if route == "/api/v1/config":
                if not isinstance(body, dict):
                    self._send_error_json(HTTPStatus.BAD_REQUEST, "INVALID_CONFIG", "配置必须为 JSON 对象")
                    return
                try:
                    cfg = TeamConfig.model_validate(body)
                    saved = cache.collector.update_team_config(cfg)
                    cache.invalidate()
                    self._send_json(saved.model_dump_json().encode("utf-8"))
                except ValidationError as exc:
                    self._send_error_json(HTTPStatus.BAD_REQUEST, "VALIDATION_ERROR", str(exc)[:400])
                return

            # [REST 接口] 外部 Agent 实时心跳或注册 (单条或批量)
            if route in ("/api/v1/heartbeat", "/api/v1/agents/register"):
                try:
                    items = body if isinstance(body, list) else (body.get("agents") if isinstance(body, dict) and isinstance(body.get("agents"), list) else [body])
                    accepted = 0
                    for raw_item in items:
                        ev = ExternalAgentEvent.model_validate(raw_item)
                        if not ev.resolved_id():
                            raise ValueError("缺少 agentId / id 字段")
                        cache.collector.ingest_store.upsert_agent(ev)
                        accepted += 1
                    cache.invalidate()
                    resp = json.dumps({"status": "ok", "accepted": accepted}, ensure_ascii=False).encode("utf-8")
                    self._send_json(resp)
                except (ValidationError, ValueError) as exc:
                    self._send_error_json(HTTPStatus.BAD_REQUEST, "INVALID_EVENT", str(exc)[:400])
                return

            # [REST 接口] 外部整队状态与派单连线批量推送
            if route == "/api/v1/snapshot/push":
                if not isinstance(body, dict):
                    self._send_error_json(HTTPStatus.BAD_REQUEST, "INVALID_PAYLOAD", "整队推送必须为 JSON 对象")
                    return
                try:
                    payload = ExternalTeamPayload.model_validate(body)
                    accepted = cache.collector.ingest_store.push_team_payload(payload)
                    cache.invalidate()
                    resp = json.dumps(
                        {"status": "ok", "acceptedAgents": accepted, "spawnLinks": len(payload.spawnLinks)},
                        ensure_ascii=False,
                    ).encode("utf-8")
                    self._send_json(resp)
                except (ValidationError, ValueError) as exc:
                    self._send_error_json(HTTPStatus.BAD_REQUEST, "INVALID_PAYLOAD", str(exc)[:400])
                return

            self._send_error_json(HTTPStatus.NOT_FOUND, "UNKNOWN_ENDPOINT", f"未找到接口: {route}")

        def do_DELETE(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            route = parsed.path

            if not self._check_ingest_auth():
                return

            # [REST 接口] 移除通过 HTTP Push 接入的临时 Agent
            if route.startswith("/api/v1/agents/"):
                agent_id = unquote(route[len("/api/v1/agents/"):]).strip()
                if not agent_id:
                    self._send_error_json(HTTPStatus.BAD_REQUEST, "MISSING_AGENT_ID", "缺少 agentId")
                    return
                removed = cache.collector.ingest_store.delete_agent(agent_id)
                cache.invalidate()
                resp = json.dumps({"status": "ok", "agentId": agent_id, "removed": removed}, ensure_ascii=False).encode("utf-8")
                self._send_json(resp)
                return

            self._send_error_json(HTTPStatus.NOT_FOUND, "UNKNOWN_ENDPOINT", f"未找到接口: {route}")

    return AgentHQHandler


def run_server(port: int, host: str = "127.0.0.1") -> None:
    ingest_store = ExternalIngestStore()
    collector = CompanyDataCollector(
        ingest_store=ingest_store,
        http_ingest_url=f"http://{host}:{port}/api/v1/heartbeat",
        http_ingest_active=True,
    )
    cache = SnapshotCache(collector, ttl_seconds=2.5)
    static_root = PROJECT_ROOT / "dist"
    public_assets_root = PROJECT_ROOT / "public"
    handler = create_handler(cache, static_root, public_assets_root)
    server = ThreadingHTTPServer((host, port), handler)
    print(f"[OPC 项目] Server listening on http://{host}:{port}", flush=True)
    print(f"[OPC 项目] Universal Push API: http://{host}:{port}/api/v1/heartbeat", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


def main() -> int:
    parser = argparse.ArgumentParser(description="启动 OPC 项目本地聚合与多团队接入服务")
    parser.add_argument("--host", default="127.0.0.1", help="仅允许绑定本地回环地址")
    parser.add_argument("--port", type=int, default=int(os.environ.get("AGENT_HQ_PORT", "4329")), help="监听端口")
    args = parser.parse_args()
    if args.host not in ("127.0.0.1", "localhost"):
        print("安全红线：仅允许绑定 127.0.0.1 / localhost", file=sys.stderr)
        return 2
    run_server(port=args.port, host=args.host)
    return 0


if __name__ == "__main__":
    sys.exit(main())
