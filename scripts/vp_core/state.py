"""运行时路径配置、并发文件锁、原子写入与基础解析工具。"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import re
import stat
import tempfile
from collections.abc import Iterator
from pathlib import Path
from typing import Any

try:
    import fcntl
except ImportError:  # Windows 无 fcntl 时平滑降级
    fcntl = None  # type: ignore[assignment]

ROOT = Path(__file__).resolve().parent.parent.parent
APP_URI = "ui://vaultpulse/app.html"
MIME = "text/html;profile=mcp-app"

DATA_DIR = ROOT / "data"
VAULT_DIR_OVERRIDE: Path | None = (
    Path(os.environ["VAULTPULSE_VAULT"]).expanduser()
    if os.environ.get("VAULTPULSE_VAULT")
    else None
)
CONFIG_DIR = Path(os.environ.get("VAULTPULSE_CONFIG_DIR", str(Path.home() / ".gemini/config")))

DEFAULT_VAULT_PATHS: dict[str, str] = {
    "parking": "00-Dashboard/Parking-Lot.md",
    "resources": "Toolbox/Resources",
    "blacklist": "Toolbox/Blacklist",
    "pitfalls": "Pitfalls",
}

VALID_KINDS = ("parking", "resource", "blacklist", "pitfall")
VALID_STATUSES = ("open", "active", "done", "guarded")
VALID_PRIORITIES = ("P0", "P1", "P2")
VALID_BATCH_ACTIONS = ("mark_done", "mark_open", "delete")
VALID_SCENE_THEMES = ("garage", "postoffice")
VALID_COLOR_THEMES = ("", "light", "dark")

CODE_PREFIX = {
    "parking": "PK",
    "resource": "RES",
    "blacklist": "BL",
    "pitfall": "PF",
}


def configure(
    *,
    data_dir: Path | None = None,
    vault_dir: Path | None = None,
    config_dir: Path | None = None,
) -> None:
    """供 CLI 入口或测试覆盖运行时目录，所有子模块统一从此模块读取。"""
    global DATA_DIR, VAULT_DIR_OVERRIDE, CONFIG_DIR
    if data_dir is not None:
        DATA_DIR = data_dir
    if vault_dir is not None:
        VAULT_DIR_OVERRIDE = vault_dir
    if config_dir is not None:
        CONFIG_DIR = config_dir


def db_path() -> Path:
    return DATA_DIR / "vaultpulse.db"


def settings_path() -> Path:
    return DATA_DIR / "settings.json"


def mcp_vault_path() -> Path:
    return CONFIG_DIR / "mcp_vault.json"


def read_json_safe(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def load_user_settings() -> dict[str, Any]:
    return read_json_safe(settings_path())


def vault_dir() -> Path | None:
    if VAULT_DIR_OVERRIDE is not None:
        return VAULT_DIR_OVERRIDE
    raw = load_user_settings().get("vault_dir")
    if isinstance(raw, str) and raw.strip():
        return Path(raw.strip()).expanduser()
    return None


def vault_exists() -> bool:
    vd = vault_dir()
    return vd is not None and vd.exists()


def vault_paths() -> dict[str, str]:
    paths = dict(DEFAULT_VAULT_PATHS)
    custom = load_user_settings().get("paths")
    if isinstance(custom, dict):
        for k in DEFAULT_VAULT_PATHS:
            v = custom.get(k)
            if isinstance(v, str) and v.strip():
                paths[k] = v.strip()
    elif vault_exists():
        vd = vault_dir()
        assert vd is not None
        if (vd / "00-总控看板/灵感停车位.md").exists():
            paths["parking"] = "00-总控看板/灵感停车位.md"
        if (vd / "工具箱/资源").exists():
            paths["resources"] = "工具箱/资源"
        if (vd / "工具箱/避雷").exists():
            paths["blacklist"] = "工具箱/避雷"
        if (vd / "踩坑").exists():
            paths["pitfalls"] = "踩坑"
    return paths


def parking_rel_path() -> str:
    return vault_paths()["parking"]


def parking_file() -> Path | None:
    vd = vault_dir()
    if vd is None:
        return None
    return vd / parking_rel_path()


def strip_md_code(text: str) -> str:
    clean = re.sub(r"`([^`]+)`", r"\1", text)
    clean = re.sub(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]", lambda m: m.group(2) or m.group(1), clean)
    return clean.strip()


def parse_frontmatter(raw: str) -> tuple[dict[str, str], str]:
    m = re.match(r"^---\r?\n([\s\S]*?)\r?\n---\r?\n?", raw)
    if not m:
        return {}, raw
    fm: dict[str, str] = {}
    lines = m.group(1).splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        s = line.strip()
        i += 1
        if not s or s.startswith("#") or ":" not in s or s.startswith("- "):
            continue
        k, v = s.split(":", 1)
        key = k.strip()
        val = v.strip()
        # 兼容 YAML 折叠/保留多行标量（如 description: >-）
        if val in (">-", ">", "|-", "|"):
            parts: list[str] = []
            while i < len(lines) and (lines[i].startswith(" ") or lines[i].startswith("\t") or not lines[i].strip()):
                t = lines[i].strip()
                if t:
                    parts.append(t)
                i += 1
            fm[key] = " ".join(parts).strip('"').strip("'")
        else:
            fm[key] = val.strip('"').strip("'")
    return fm, raw[m.end() :]


def clean_url(raw: Any) -> str | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    if not (s.startswith("http://") or s.startswith("https://")):
        raise ValueError("链接须以 http:// 或 https:// 开头")
    return s


@contextlib.contextmanager
def file_lock(path: Path) -> Iterator[None]:
    """对同路径的读-改-写临界区加进程级互斥文件锁；锁文件统一放在 DATA_DIR/locks 下，避免污染用户 Git 仓库。"""
    if fcntl is None:
        yield
        return
    locks_dir = DATA_DIR / "locks"
    locks_dir.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(str(path.resolve()).encode("utf-8")).hexdigest()[:16]
    lock_path = locks_dir / f"{digest}.lock"
    fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        finally:
            os.close(fd)


def atomic_write_text(path: Path, text: str, mode: int | None = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    target_mode = mode
    if target_mode is None:
        if path.exists():
            target_mode = stat.S_IMODE(path.stat().st_mode)
        else:
            target_mode = 0o644
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=".vp-sync-", suffix=".tmp")
    try:
        os.fchmod(fd, target_mode)
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, path)
    except Exception:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise
