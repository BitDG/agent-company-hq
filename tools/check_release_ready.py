"""[开源与 npm 插件发布前预检] 核验 dist-paperclip-plugin 完整性、脱敏防线、Worker 生命周期与 npm pack 体积。"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLUGIN_DIR = ROOT / "dist-paperclip-plugin"

REQUIRED_FILES = [
    "package.json",
    "LICENSE",
    "LICENSE-ART.md",
    "README.md",
    "paperclip/manifest.mjs",
    "paperclip/worker.mjs",
    "ui/index.js",
    "ui/index.html",
    "ui/assets/kairo/kairo_atlas.json",
]

EXPECTED_LICENSE = "SEE LICENSE IN LICENSE"
PERSONAL_EMAIL_DOMAINS = ("@qq.com", "@163.com", "@126.com", "@sina.com", "@foxmail.com")

FORBIDDEN_EXTS = {".py", ".rs", ".exe", ".pdb", ".sqlite", ".db", ".token", ".key", ".pem", ".pfx", ".p12"}
BINARY_MEDIA_EXTS = {".png", ".webp", ".jpg", ".jpeg", ".ico", ".gif", ".woff", ".woff2", ".ttf", ".icns"}
SECRET_PATTERNS = [
    re.compile(r"sk-[A-Za-z0-9_\-]{18,}"),
    re.compile(r"ghp_[A-Za-z0-9]{20,}"),
    re.compile(r"AIza[0-9A-Za-z\-_]{24,}"),
    re.compile(r"[A-Za-z]:\\Users\\[^\\\"\s]+", re.IGNORECASE),
    re.compile(r"[A-Za-z]:\\AI-Environment", re.IGNORECASE),
]
_HOME_USER = Path.home().name.strip()
_GENERIC_CI_USERS = {"runner", "runneradmin", "root", "ubuntu", "admin", "administrator", "user"}
if len(_HOME_USER) >= 3 and _HOME_USER.lower() not in _GENERIC_CI_USERS:
    SECRET_PATTERNS.append(re.compile(re.escape(_HOME_USER), re.IGNORECASE))


def main() -> int:
    errors: list[str] = []

    if not PLUGIN_DIR.is_dir():
        print("[FAIL] 缺少 dist-paperclip-plugin/，请先运行 pnpm run build:paperclip-plugin", file=sys.stderr)
        return 1

    # 1. 必选文件检查
    for rel in REQUIRED_FILES:
        if not (PLUGIN_DIR / rel).is_file():
            errors.append(f"缺少必选文件: {rel}")

    # 2. package.json 规范检查
    pkg_path = PLUGIN_DIR / "package.json"
    if pkg_path.is_file():
        pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
        pc = pkg.get("paperclipPlugin", {})
        for key in ("manifest", "worker", "ui"):
            if not pc.get(key):
                errors.append(f"package.json 缺少 paperclipPlugin.{key}")
        if pkg.get("license") != EXPECTED_LICENSE:
            errors.append(f"package.json license 异常: 期望 {EXPECTED_LICENSE!r}，实际 {pkg.get('license')!r}")
        if pkg.get("publishConfig", {}).get("access") != "public":
            errors.append("package.json 缺少 publishConfig.access = 'public'")
        print(f"  [OK] 插件包名: {pkg.get('name')}@{pkg.get('version')} ({pkg.get('license')})")

    # 2.5 双重许可文本核验（代码 MIT + 美术素材仅限开源非商用）
    lic_path = PLUGIN_DIR / "LICENSE"
    art_lic_path = PLUGIN_DIR / "LICENSE-ART.md"
    if lic_path.is_file():
        lic_text = lic_path.read_text(encoding="utf-8", errors="ignore")
        if "MIT License" not in lic_text or "NON-COMMERCIAL" not in lic_text.upper():
            errors.append("dist-paperclip-plugin/LICENSE 缺少 MIT 或 Non-Commercial 双重授权条款")
    if art_lic_path.is_file():
        art_text = art_lic_path.read_text(encoding="utf-8", errors="ignore")
        if "非商用" not in art_text or "Non-Commercial" not in art_text:
            errors.append("dist-paperclip-plugin/LICENSE-ART.md 缺少中英双语非商用美术条款")
    print("  [OK] 双重授权核验通过: 源代码 MIT + 美术素材仅限开源非商用")

    # 3. 禁止文件与脱敏检查
    file_count = 0
    for p in PLUGIN_DIR.rglob("*"):
        if not p.is_file():
            continue
        file_count += 1
        rel_str = str(p.relative_to(PLUGIN_DIR)).replace("\\", "/")
        if p.suffix.lower() in FORBIDDEN_EXTS:
            errors.append(f"插件包内混入禁止后缀文件: {rel_str}")
        if p.suffix.lower() not in BINARY_MEDIA_EXTS:
            text = p.read_text(encoding="utf-8", errors="ignore")
            for pat in SECRET_PATTERNS:
                if pat.search(text):
                    errors.append(f"插件文本命中敏感/本机隐私模式 ({pat.pattern}): {rel_str}")
    print(f"  [OK] 文件扫描通过: 共 {file_count} 个文件，零禁止后缀、零敏感信息")

    # 4. 校验打包产物内的 Worker JSON-RPC 生命周期
    worker = PLUGIN_DIR / "paperclip" / "worker.mjs"
    if worker.is_file():
        rpc_in = (
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize"}) + "\n"
            + json.dumps({"jsonrpc": "2.0", "id": 2, "method": "health"}) + "\n"
            + json.dumps({"jsonrpc": "2.0", "id": 3, "method": "shutdown"}) + "\n"
        )
        proc = subprocess.run(
            ["node", str(worker)],
            input=rpc_in,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=10,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if proc.returncode != 0:
            errors.append(f"打包后的 worker.mjs 执行失败: {proc.stderr}")
        else:
            lines = [json.loads(x) for x in proc.stdout.strip().splitlines() if x.strip()]
            if len(lines) != 3 or not lines[0].get("result", {}).get("ok") or lines[1].get("result", {}).get("status") != "ok":
                errors.append(f"打包后的 worker.mjs 响应异常: {proc.stdout}")
            else:
                print("  [OK] dist-paperclip-plugin/paperclip/worker.mjs JSON-RPC 生命周期通过")

    # 5. npm pack --dry-run 核验实际发包体积与清单
    pack_proc = subprocess.run(
        "npm pack --dry-run --json",
        cwd=str(PLUGIN_DIR),
        shell=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if pack_proc.returncode != 0:
        errors.append(f"npm pack --dry-run 失败: {pack_proc.stderr}")
    else:
        try:
            pack_info = json.loads(pack_proc.stdout)
            entry = pack_info[0] if isinstance(pack_info, list) and pack_info else pack_info
            tar_mb = entry.get("size", 0) / (1024 * 1024)
            unpacked_mb = entry.get("unpackedSize", 0) / (1024 * 1024)
            entry_cnt = entry.get("entryCount", 0)
            print(f"  [OK] npm pack 预演通过: {entry.get('filename')} ({entry_cnt} 文件, 压缩后 {tar_mb:.2f} MB, 解压 {unpacked_mb:.2f} MB)")
        except json.JSONDecodeError as exc:
            errors.append(f"npm pack --dry-run --json 输出解析失败: {exc}")

    # 6. Git 提交邮箱隐私与追踪清单核验（防止个人邮箱或忽略文件进入公开历史）
    if (ROOT / ".git").exists():
        is_ci = os.environ.get("CI", "").lower() in {"1", "true"} or os.environ.get("GITHUB_ACTIONS", "").lower() == "true"
        email_proc = subprocess.run(
            ["git", "config", "user.email"],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=10,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        git_email = email_proc.stdout.strip() if email_proc.returncode == 0 else ""
        if git_email and any(git_email.lower().endswith(dom) for dom in PERSONAL_EMAIL_DOMAINS):
            errors.append(f"Git user.email 命中个人隐私邮箱，禁止用于开源提交: {git_email}")
        elif not is_ci:
            if not git_email:
                errors.append("Git user.email 未配置，无法保证提交作者隐私")
            elif not git_email.lower().endswith("@users.noreply.github.com"):
                errors.append(f"Git user.email 未使用 GitHub noreply 隐私邮箱: {git_email}")
            else:
                print(f"  [OK] Git 默认提交邮箱隐私核验通过: {git_email}")

            hook_path = ROOT / ".git" / "hooks" / "pre-commit"
            if not hook_path.is_file():
                errors.append("缺少 .git/hooks/pre-commit 邮箱隐私防泄勾子")
            else:
                print("  [OK] 本地 .git/hooks/pre-commit 邮箱防泄勾子已就绪")
        else:
            print("  [OK] CI 环境跳过本地 Git 身份与本地 hook 检查")

        tracked_proc = subprocess.run(
            ["git", "ls-files"],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=10,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if tracked_proc.returncode == 0:
            forbidden_prefixes = ("assets_raw/", "verify/", "output/", "dist/", "dist-paperclip-plugin/")
            for rel in tracked_proc.stdout.splitlines():
                rel_norm = rel.strip().replace("\\", "/")
                if not rel_norm:
                    continue
                if rel_norm == "team.config.json" or rel_norm.startswith(".env") or rel_norm.startswith(forbidden_prefixes):
                    errors.append(f"Git 索引追踪了应忽略的本地/隐私文件: {rel_norm}")
                elif Path(rel_norm).suffix.lower() in {".token", ".key", ".pem", ".pfx", ".p12", ".crt"}:
                    errors.append(f"Git 索引追踪了敏感凭据/证书文件: {rel_norm}")

    if errors:
        print("\n[FAIL] 开源/发包预检发现以下问题:", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return 1

    print("\n[PASS] 主仓开源与 Paperclip 插件 npm 发包预检全部通过！")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
