#!/usr/bin/env python3
"""VaultPulse Antigravity MCP App server (纯 Python 3 标准库，零外部依赖，极速冷启).

- 仅向模型暴露 1 个工具 `open_vaultpulse`（支持 aux_pane 侧栏 + global 左侧全屏栏），保持全局上下文零膨胀。
- 所有 CRUD / 批处理 / Obsidian 同步工具均标记 visibility=["app"]，仅由前端 iframe 经 JSON-RPC 调用。
- 同步边界：
  - 「灵感停车位」(kind=parking) 与 `00-总控看板/灵感停车位.md` 原子双向同步（新建、切换状态、修改、删除自动写回）。
  - 工具库 / 避雷红线 / 踩坑记录对 Obsidian 保持严格单向只读，避免误改知识库原文。
"""

from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import json
import os
import re
import sqlite3
import stat
import sys
import tempfile
import time
import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

try:
    import fcntl
except ImportError:  # Windows 无 fcntl 时平滑降级
    fcntl = None  # type: ignore[assignment]

ROOT = Path(__file__).resolve().parent.parent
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
PARKING_ACTIVE_HEADER = "## 本机工程与技术支线"
PARKING_DONE_HEADER = "## 已消化归档"
PARKING_LINE_RE = re.compile(r"^(\s*-\s+\[)( |x|X)(\]\s+\*\*#(\d+)\*\*\s+)(.+)$")

VALID_KINDS = ("parking", "resource", "blacklist", "pitfall")
VALID_STATUSES = ("open", "active", "done", "guarded")
VALID_PRIORITIES = ("P0", "P1", "P2")
VALID_BATCH_ACTIONS = ("mark_done", "mark_open", "delete")

CODE_PREFIX = {
    "parking": "PK",
    "resource": "RES",
    "blacklist": "BL",
    "pitfall": "PF",
}

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'P1',
  category TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  url TEXT,
  source_note TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_kind_status ON items(kind, status);
CREATE INDEX IF NOT EXISTS idx_items_updated ON items(updated_at DESC);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
"""


def tool_def(
    name: str,
    description: str,
    props: dict[str, Any] | None = None,
    required: tuple[str, ...] = (),
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    entry: dict[str, Any] = {
        "name": name,
        "description": description,
        "inputSchema": {
            "type": "object",
            "properties": props or {},
            "required": list(required),
            "additionalProperties": False,
        },
    }
    if meta:
        entry["_meta"] = meta
    return entry


PANEL_META = {
    "ui": {"resourceUri": APP_URI},
    "com.google.antigravity/ui": {
        "entrypoints": [
            {"type": "aux_pane", "title": "VaultPulse", "hideFloatingComposer": True},
            {"type": "global", "title": "VaultPulse"},
        ]
    },
}
APP_ONLY = {"ui": {"visibility": ["app"]}}
STR = {"type": "string"}
STR_OR_NULL = {"type": ["string", "null"]}

TOOLS = [
    tool_def(
        "open_vaultpulse",
        "打开 VaultPulse 个人知识库与灵感停车位指挥台（查看/筛选/管理 Obsidian 工具、避雷红线、踩坑记录与停车位待办，支持停车位双向同步与一键附入对话）。",
        props={"kind": STR, "q": STR},
        meta=PANEL_META,
    ),
    tool_def("vp_health", "获取本地索引库与 Obsidian 连通状态", meta=APP_ONLY),
    tool_def("vp_overview", "获取各分类汇总指标", meta=APP_ONLY),
    tool_def(
        "vp_list_items",
        "按分类、状态、关键词与排序检索条目",
        props={"kind": STR, "status": STR, "q": STR, "sort": STR, "simulate": STR},
        meta=APP_ONLY,
    ),
    tool_def(
        "vp_create_item",
        "新建一条知识或停车位条目（停车位自动双向写入 Obsidian）",
        props={
            "kind": STR,
            "title": STR,
            "subtitle": STR,
            "status": STR,
            "priority": STR,
            "category": STR,
            "summary": STR,
            "url": STR_OR_NULL,
        },
        required=("kind", "title"),
        meta=APP_ONLY,
    ),
    tool_def(
        "vp_patch_item",
        "局部更新条目字段（停车位自动双向同步回 Obsidian）",
        props={
            "id": STR,
            "title": STR,
            "subtitle": STR,
            "status": STR,
            "priority": STR,
            "category": STR,
            "summary": STR,
            "url": STR_OR_NULL,
        },
        required=("id",),
        meta=APP_ONLY,
    ),
    tool_def("vp_delete_item", "永久删除指定条目（停车位同步从 Obsidian 移除）", props={"id": STR}, required=("id",), meta=APP_ONLY),
    tool_def(
        "vp_batch",
        "批量完成、重开或删除多条记录（停车位自动同步回 Obsidian）",
        props={"ids": {"type": "array", "items": STR}, "action": STR},
        required=("ids", "action"),
        meta=APP_ONLY,
    ),
    tool_def("vp_sync_obsidian", "从本机 Obsidian Vault 刷新知识索引条目", meta=APP_ONLY),
    tool_def("vp_workbench_state", "读取当前工程模式、分类型 Skill 套件与插件/MCP 实时开关状态", meta=APP_ONLY),
    tool_def(
        "vp_apply_mode",
        "一键切换工程模式（成组启停对应 Kit 技能包、插件与手动 MCP，避免重复工具冲突）",
        props={"mode": STR},
        required=("mode",),
        meta=APP_ONLY,
    ),
    tool_def(
        "vp_toggle_unit",
        "单独开启或休眠指定 Kit 技能包、插件或手动 MCP",
        props={"id": STR, "kind": STR, "enabled": {"type": "boolean"}},
        required=("id", "kind", "enabled"),
        meta=APP_ONLY,
    ),
    tool_def(
        "vp_set_prefs",
        "持久化保存当前场景主题（车场/邮局）与昼夜偏好至本地 SQLite",
        props={
            "scene_theme": {"type": "string", "enum": ["garage", "postoffice"]},
            "color_theme": {"type": "string", "enum": ["", "light", "dark"]},
        },
        meta=APP_ONLY,
    ),
]


def _db_path() -> Path:
    return DATA_DIR / "vaultpulse.db"


def _settings_path() -> Path:
    return DATA_DIR / "settings.json"


def _load_user_settings() -> dict[str, Any]:
    p = _settings_path()
    if not p.exists():
        return {}
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        return raw if isinstance(raw, dict) else {}
    except Exception:
        return {}


def _vault_dir() -> Path | None:
    if VAULT_DIR_OVERRIDE is not None:
        return VAULT_DIR_OVERRIDE
    raw = _load_user_settings().get("vault_dir")
    if isinstance(raw, str) and raw.strip():
        return Path(raw.strip()).expanduser()
    return None


def _vault_exists() -> bool:
    vd = _vault_dir()
    return vd is not None and vd.exists()


def _vault_paths() -> dict[str, str]:
    paths = dict(DEFAULT_VAULT_PATHS)
    custom = _load_user_settings().get("paths")
    if isinstance(custom, dict):
        for k in DEFAULT_VAULT_PATHS:
            v = custom.get(k)
            if isinstance(v, str) and v.strip():
                paths[k] = v.strip()
    elif _vault_exists():
        vd = _vault_dir()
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


def _parking_rel_path() -> str:
    return _vault_paths()["parking"]


def _parking_file() -> Path | None:
    vd = _vault_dir()
    if vd is None:
        return None
    return vd / _parking_rel_path()


def _connect() -> sqlite3.Connection:
    p = _db_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(p, timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA busy_timeout=5000;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    return conn


def _init_db() -> None:
    with _connect() as conn:
        conn.executescript(SCHEMA_SQL)
        cnt = conn.execute("SELECT COUNT(*) AS c FROM items").fetchone()["c"]
    if cnt == 0 and _vault_exists():
        sync_obsidian()


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {k: row[k] for k in row.keys()}


def _strip_md_code(text: str) -> str:
    clean = re.sub(r"`([^`]+)`", r"\1", text)
    clean = re.sub(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]", lambda m: m.group(2) or m.group(1), clean)
    return clean.strip()


def _parse_frontmatter(raw: str) -> tuple[dict[str, str], str]:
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


def _clean_url(raw: Any) -> str | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    if not (s.startswith("http://") or s.startswith("https://")):
        raise ValueError("链接须以 http:// 或 https:// 开头")
    return s


@contextlib.contextmanager
def _file_lock(path: Path) -> Iterator[None]:
    """对同路径的读-改-写临界区加进程级互斥文件锁，防止多会话并发覆写配置或笔记。"""
    if fcntl is None:
        yield
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = path.parent / f".{path.name}.vp.lock"
    fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        finally:
            os.close(fd)


def _atomic_write_text(path: Path, text: str, mode: int | None = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    target_mode = mode
    if target_mode is None:
        if path.exists():
            target_mode = stat.S_IMODE(path.stat().st_mode)
        else:
            # 遵循常规可读权限，避免 mkstemp 默认 0600 意外锁死普通 Markdown 文件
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


def _update_frontmatter_date(lines: list[str], today: str) -> list[str]:
    if not lines or lines[0].strip() != "---":
        return lines
    out = list(lines)
    for i in range(1, len(out)):
        if out[i].strip() == "---":
            break
        if out[i].startswith("updated:"):
            out[i] = f"updated: {today}"
            break
    return out


def _extract_pk_num(item: dict[str, Any]) -> str | None:
    for field in (item.get("code") or "", item.get("id") or ""):
        m = re.search(r"(\d+)$", str(field))
        if m:
            return m.group(1).zfill(2)
    return None


def _format_parking_line(num: str, done: bool, title: str, summary: str, preserve_body: str | None = None) -> str:
    mark = "x" if done else " "
    if preserve_body is not None:
        return f"- [{mark}] **#{num}** {preserve_body}"
    clean_title = title.strip()
    clean_summary = summary.strip()
    if clean_summary and clean_summary not in ("已归档完成", "待从灵感停车位拉出推进") and clean_summary != clean_title:
        body = f"{clean_title}：{clean_summary}"
    else:
        body = clean_title
    return f"- [{mark}] **#{num}** {body}"


def _insert_under_section(lines: list[str], header: str, new_line: str) -> list[str]:
    out = list(lines)
    start_idx = next((i for i, ln in enumerate(out) if ln.strip() == header), None)
    if start_idx is None:
        if out and out[-1].strip() != "":
            out.append("")
        out.extend([header, "", new_line])
        return out

    end_idx = len(out)
    for i in range(start_idx + 1, len(out)):
        if out[i].startswith("## "):
            end_idx = i
            break

    # 定位该二级标题下最后一条非空内容行，紧跟其后插入，保持标题前后的空行整洁
    insert_at = start_idx + 1
    while insert_at < end_idx and out[insert_at].strip() == "":
        insert_at += 1
    last_content = None
    for i in range(start_idx + 1, end_idx):
        if out[i].strip():
            last_content = i

    if last_content is None:
        if start_idx + 1 >= len(out) or out[start_idx + 1].strip() != "":
            out.insert(start_idx + 1, "")
            out.insert(start_idx + 2, new_line)
        else:
            out.insert(start_idx + 2, new_line)
    else:
        out.insert(last_content + 1, new_line)
    return out


def _next_parking_num(conn: sqlite3.Connection) -> str:
    max_num = 0
    for row in conn.execute("SELECT code, id FROM items WHERE kind='parking'").fetchall():
        for raw in (row["code"], row["id"]):
            m = re.search(r"(\d+)$", str(raw or ""))
            if m:
                max_num = max(max_num, int(m.group(1)))
    pk_file = _parking_file()
    if pk_file and pk_file.exists():
        for line in pk_file.read_text(encoding="utf-8").splitlines():
            m = PARKING_LINE_RE.match(line)
            if m:
                max_num = max(max_num, int(m.group(4)))
    return f"{max_num + 1:02d}"


def _upsert_parking_in_obsidian(item: dict[str, Any], content_changed: bool) -> bool:
    """将单条停车位变更原子写回 Obsidian 停车位 Markdown；仅状态变更时完整保留原行反引号与措辞。"""
    pk_file = _parking_file()
    if not pk_file or not pk_file.exists():
        return False
    num = _extract_pk_num(item)
    if not num:
        return False

    with _file_lock(pk_file):
        raw = pk_file.read_text(encoding="utf-8")
        had_trailing_nl = raw.endswith("\n")
        lines = raw.splitlines()
        done = item.get("status") == "done"
        active_header = PARKING_ACTIVE_HEADER
        for ln in lines:
            s = ln.strip()
            if s.startswith("## ") and s != PARKING_DONE_HEADER and not s.lower().startswith("## archived"):
                active_header = s
                break
        target_header = PARKING_DONE_HEADER if done else active_header

        existing_idx = None
        existing_body = None
        existing_section = None
        cur_section = None
        for i, line in enumerate(lines):
            if line.startswith("## "):
                cur_section = line.strip()
            m = PARKING_LINE_RE.match(line)
            if m and m.group(4).zfill(2) == num:
                existing_idx = i
                existing_body = m.group(5)
                existing_section = cur_section
                break

        preserve_body = existing_body if (existing_body is not None and not content_changed) else None
        new_line = _format_parking_line(
            num,
            done,
            str(item.get("title") or ""),
            str(item.get("summary") or ""),
            preserve_body=preserve_body,
        )

        if existing_idx is not None:
            if existing_section == target_header:
                lines[existing_idx] = new_line
            else:
                lines.pop(existing_idx)
                lines = _insert_under_section(lines, target_header, new_line)
        else:
            lines = _insert_under_section(lines, target_header, new_line)

        lines = _update_frontmatter_date(lines, dt.date.today().isoformat())
        rendered = "\n".join(lines) + ("\n" if had_trailing_nl else "")
        _atomic_write_text(pk_file, rendered)
        return True


def _delete_parking_from_obsidian(nums: list[str]) -> bool:
    pk_file = _parking_file()
    if not nums or not pk_file or not pk_file.exists():
        return False
    num_set = {n.zfill(2) for n in nums if n}
    with _file_lock(pk_file):
        raw = pk_file.read_text(encoding="utf-8")
        had_trailing_nl = raw.endswith("\n")
        lines = raw.splitlines()
        kept: list[str] = []
        removed = False
        for line in lines:
            m = PARKING_LINE_RE.match(line)
            if m and m.group(4).zfill(2) in num_set:
                removed = True
                continue
            kept.append(line)
        if not removed:
            return False
        kept = _update_frontmatter_date(kept, dt.date.today().isoformat())
        rendered = "\n".join(kept) + ("\n" if had_trailing_nl else "")
        _atomic_write_text(pk_file, rendered)
        return True


def _split_parking_title_summary(raw_text: str, done: bool) -> tuple[str, str]:
    """稳健拆分停车位标题与备注：正确处理多组括号与尾部归档日期，杜绝截断或错配半边括号。"""
    text = raw_text.strip()
    date_note = ""
    dm = re.search(r"\s*[（(](\d{4}-\d{2}-\d{2})[）)]\s*$", text)
    if dm:
        date_note = dm.group(1)
        text = text[: dm.start()].strip()

    # 若文本末尾有一对完整平衡括号（非嵌套截断），拆出括号内为备注
    if text and text[-1] in ("）", ")"):
        close_ch = text[-1]
        open_ch = "（" if close_ch == "）" else "("
        depth = 0
        match_idx = -1
        for i in range(len(text) - 1, -1, -1):
            ch = text[i]
            if ch == close_ch:
                depth += 1
            elif ch == open_ch:
                depth -= 1
                if depth == 0:
                    match_idx = i
                    break
        if match_idx > 0:
            head = text[:match_idx].strip()
            tail = text[match_idx + 1 : -1].strip()
            if "：" in head:
                t, rest = [seg.strip() for seg in head.split("：", 1)]
                return t, f"{rest}（{tail}）" if rest else tail
            return head, tail

    if "：" in text:
        t, s = [seg.strip() for seg in text.split("：", 1)]
        return t, s

    return text, (date_note or ("已归档完成" if done else ""))


def _first_body_excerpt(body: str) -> str:
    for ln in body.splitlines():
        s = ln.strip()
        if s and not s.startswith("#") and not s.startswith("---"):
            return _strip_md_code(s)[:180]
    return ""


def _load_obsidian_seed() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    vd = _vault_dir()
    if vd is None or not vd.exists():
        return items
    paths = _vault_paths()
    today = dt.date.today().isoformat()

    pk_rel = paths["parking"]
    pk_file = vd / pk_rel
    if pk_file.exists():
        fm, body = _parse_frontmatter(pk_file.read_text(encoding="utf-8"))
        updated = fm.get("updated") or today
        for line in body.splitlines():
            m = PARKING_LINE_RE.match(line)
            if not m:
                continue
            done = m.group(2).lower() == "x"
            num = m.group(4).zfill(2)
            raw_text = _strip_md_code(m.group(5))
            title, summary = _split_parking_title_summary(raw_text, done)
            items.append(
                {
                    "id": f"seed-pk-{num}",
                    "code": f"PK-{num}",
                    "kind": "parking",
                    "title": title[:110],
                    "subtitle": "已归档" if done else "待推进支线",
                    "status": "done" if done else "open",
                    "priority": "P0" if not done and num in ("01", "02") else "P1",
                    "category": "灵感停车位",
                    "summary": summary,
                    "url": None,
                    "source_note": pk_rel,
                    "updated_at": updated,
                }
            )

    bl_rel = paths["blacklist"]
    bl_dir = vd / bl_rel
    if bl_dir.exists():
        for idx, p in enumerate(sorted(bl_dir.glob("*.md"), key=lambda x: x.name.lower()), 1):
            fm, body = _parse_frontmatter(p.read_text(encoding="utf-8"))
            if fm.get("type") and fm.get("type") != "blacklist":
                continue
            alt_url = fm.get("alt_url") or fm.get("url") or ""
            detail = f"{fm.get('detail', '')} 免费替代：{fm.get('alternative', '')}".strip() if fm.get("detail") else _first_body_excerpt(body)
            items.append(
                {
                    "id": f"seed-bl-{fm.get('id') or idx}",
                    "code": f"BL-{idx:02d}",
                    "kind": "blacklist",
                    "title": fm.get("name") or fm.get("title") or p.stem,
                    "subtitle": fm.get("price_or_risk") or fm.get("severity") or fm.get("category") or "避雷红线",
                    "status": "guarded",
                    "priority": fm.get("priority") if fm.get("priority") in VALID_PRIORITIES else "P0",
                    "category": fm.get("severity") or fm.get("category") or "避雷红线",
                    "summary": detail,
                    "url": alt_url if alt_url.startswith(("http://", "https://")) else None,
                    "source_note": f"{bl_rel}/{p.name}",
                    "updated_at": fm.get("updated") or today,
                }
            )

    pf_rel = paths["pitfalls"]
    pf_dir = vd / pf_rel
    if pf_dir.exists():
        for idx, p in enumerate(sorted(pf_dir.glob("*.md"), key=lambda x: x.name.lower()), 1):
            fm, body = _parse_frontmatter(p.read_text(encoding="utf-8"))
            if fm.get("type") and fm.get("type") != "pitfall":
                continue
            raw_status = fm.get("status", "resolved").lower()
            mapped = "guarded" if raw_status == "guarded" else ("done" if raw_status == "resolved" else "open")
            summary = (
                f"根因：{fm.get('root_cause', '')}｜护栏：{fm.get('guardrail', '')}".strip("｜")
                if (fm.get("root_cause") or fm.get("guardrail"))
                else _first_body_excerpt(body)
            )
            items.append(
                {
                    "id": f"seed-pf-{idx:02d}",
                    "code": f"PF-{idx:02d}",
                    "kind": "pitfall",
                    "title": fm.get("title") or p.stem,
                    "subtitle": fm.get("domain") or "工程踩坑",
                    "status": mapped,
                    "priority": fm.get("priority") if fm.get("priority") in VALID_PRIORITIES else "P1",
                    "category": fm.get("domain") or "踩坑记录",
                    "summary": summary,
                    "url": None,
                    "source_note": f"{pf_rel}/{p.name}",
                    "updated_at": fm.get("updated") or today,
                }
            )

    res_rel = paths["resources"]
    res_dir = vd / res_rel
    if res_dir.exists():
        for idx, p in enumerate(sorted(res_dir.glob("*.md"), key=lambda x: x.name.lower()), 1):
            fm, body = _parse_frontmatter(p.read_text(encoding="utf-8"))
            if fm.get("type") and fm.get("type") != "resource":
                continue
            featured = fm.get("featured", "").lower() == "true"
            u = fm.get("url") or ""
            prio = fm.get("priority") if fm.get("priority") in VALID_PRIORITIES else ("P1" if featured else "P2")
            items.append(
                {
                    "id": f"seed-res-{fm.get('id') or idx}",
                    "code": f"RES-{idx:02d}",
                    "kind": "resource",
                    "title": fm.get("name") or fm.get("title") or p.stem,
                    "subtitle": fm.get("mode") or fm.get("tag") or fm.get("category") or "开源工具",
                    "status": "active",
                    "priority": prio,
                    "category": fm.get("cat_label") or fm.get("cat") or fm.get("category") or "工具",
                    "summary": fm.get("desc") or fm.get("prompt") or _first_body_excerpt(body),
                    "url": u if u.startswith(("http://", "https://")) else None,
                    "source_note": f"{res_rel}/{p.name}",
                    "updated_at": fm.get("updated") or today,
                }
            )

    return items


def _parking_revision() -> str:
    p = _parking_file()
    if not p or not p.exists():
        return ""
    st = p.stat()
    return f"{st.st_mtime_ns}:{st.st_size}"


def sync_obsidian() -> dict[str, Any]:
    vd = _vault_dir()
    if vd is None or not vd.exists():
        raise ValueError("尚未配置 Obsidian Vault 目录，可在 settings.json 中设置 vault_dir")
    seed = _load_obsidian_seed()
    now_str = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    seed_ids = {it["id"] for it in seed}
    revision = _parking_revision()
    with _connect() as conn:
        for it in seed:
            # 停车位同步时保留用户在面板内指定的车型分类(category)与关联链接(url)，避免重开自动同步误覆盖
            conn.execute(
                """
                INSERT INTO items (id, code, kind, title, subtitle, status, priority, category, summary, url, source_note, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  code=excluded.code,
                  title=excluded.title,
                  subtitle=excluded.subtitle,
                  status=excluded.status,
                  category=CASE
                    WHEN items.kind='parking' AND items.category NOT IN ('', '灵感停车位') THEN items.category
                    ELSE excluded.category
                  END,
                  summary=excluded.summary,
                  url=CASE
                    WHEN items.kind='parking' AND excluded.url IS NULL THEN items.url
                    ELSE excluded.url
                  END,
                  source_note=excluded.source_note,
                  updated_at=excluded.updated_at
                """,
                (
                    it["id"], it["code"], it["kind"], it["title"], it["subtitle"],
                    it["status"], it["priority"], it["category"], it["summary"],
                    it["url"], it["source_note"], it["updated_at"],
                ),
            )
        # 清理全部 4 类中已在 Obsidian 移除的过期镜像记录（用户面板自建 source_note IS NULL 条目不受影响）
        existing_sourced = [
            r["id"]
            for r in conn.execute("SELECT id FROM items WHERE source_note IS NOT NULL").fetchall()
        ]
        stale_ids = [sid for sid in existing_sourced if sid not in seed_ids]
        if stale_ids:
            ph = ",".join("?" for _ in stale_ids)
            conn.execute(f"DELETE FROM items WHERE id IN ({ph})", stale_ids)
        conn.execute(
            "INSERT INTO meta(key, value) VALUES('last_synced_at', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (now_str,),
        )
        total = int(conn.execute("SELECT COUNT(*) AS c FROM items").fetchone()["c"])
        open_parking_ids = [
            str(r["id"])
            for r in conn.execute(
                "SELECT id FROM items WHERE kind='parking' AND status!='done' ORDER BY code ASC"
            ).fetchall()
        ]
    return {
        "imported": len(seed),
        "total": total,
        "synced_at": now_str,
        "revision": revision,
        "open_parking_ids": open_parking_ids,
    }


VALID_SCENE_THEMES = ("garage", "postoffice")
VALID_COLOR_THEMES = ("", "light", "dark")


def get_ui_prefs() -> dict[str, str]:
    with _connect() as conn:
        rows = conn.execute(
            "SELECT key, value FROM meta WHERE key IN ('ui:scene_theme', 'ui:color_theme')"
        ).fetchall()
    kv = {str(r["key"]): str(r["value"]) for r in rows}
    scene = kv.get("ui:scene_theme", "garage")
    color = kv.get("ui:color_theme", "")
    return {
        "scene_theme": scene if scene in VALID_SCENE_THEMES else "garage",
        "color_theme": color if color in VALID_COLOR_THEMES else "",
    }


def set_ui_prefs(args: dict[str, Any]) -> dict[str, str]:
    updates: list[tuple[str, str]] = []
    if "scene_theme" in args and args["scene_theme"] is not None:
        scene = str(args["scene_theme"]).strip()
        if scene not in VALID_SCENE_THEMES:
            raise ValueError(f"非法场景主题: {scene}")
        updates.append(("ui:scene_theme", scene))
    if "color_theme" in args and args["color_theme"] is not None:
        color = str(args["color_theme"]).strip()
        if color not in VALID_COLOR_THEMES:
            raise ValueError(f"非法昼夜主题: {color}")
        updates.append(("ui:color_theme", color))
    if updates:
        with _connect() as conn:
            for k, v in updates:
                conn.execute(
                    "INSERT INTO meta(key, value) VALUES(?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                    (k, v),
                )
    return get_ui_prefs()


def get_health() -> dict[str, Any]:
    with _connect() as conn:
        total = int(conn.execute("SELECT COUNT(*) AS c FROM items").fetchone()["c"])
    vd = _vault_dir()
    prefs = get_ui_prefs()
    return {
        "ok": True,
        "db_path": str(_db_path()),
        "total_items": total,
        "obsidian_connected": _vault_exists(),
        "vault_dir": str(vd) if vd else "",
        "settings_path": str(_settings_path()),
        "scene_theme": prefs["scene_theme"],
        "color_theme": prefs["color_theme"],
    }


def get_overview() -> dict[str, Any]:
    with _connect() as conn:
        rows = conn.execute("SELECT kind, COUNT(*) AS c FROM items GROUP BY kind").fetchall()
        counts = {r["kind"]: int(r["c"]) for r in rows}
        open_pk = int(
            conn.execute("SELECT COUNT(*) AS c FROM items WHERE kind='parking' AND status!='done'").fetchone()["c"]
        )
        guarded_pf = int(
            conn.execute(
                "SELECT COUNT(*) AS c FROM items WHERE kind='pitfall' AND status IN ('guarded','done')"
            ).fetchone()["c"]
        )
        meta_row = conn.execute("SELECT value FROM meta WHERE key='last_synced_at'").fetchone()
    by_kind = {k: counts.get(k, 0) for k in VALID_KINDS}
    return {
        "total": sum(by_kind.values()),
        "by_kind": by_kind,
        "open_parking": open_pk,
        "guarded_pitfalls": guarded_pf,
        "last_synced_at": str(meta_row["value"]) if meta_row else "尚未同步",
    }


def list_items(args: dict[str, Any]) -> dict[str, Any]:
    simulate = str(args.get("simulate") or "none")
    if simulate == "slow":
        time.sleep(1.0)
    elif simulate == "error":
        raise ValueError("后端模拟维护中（HTTP 503），请点击重试恢复连接。")
    elif simulate == "empty":
        return {"items": [], "total": 0}

    kind = str(args.get("kind") or "all")
    status = str(args.get("status") or "all")
    q = str(args.get("q") or "").strip()
    sort = str(args.get("sort") or "priority_asc")

    clauses: list[str] = []
    params: list[Any] = []
    if kind != "all":
        clauses.append("kind = ?")
        params.append(kind)
    if status != "all":
        clauses.append("status = ?")
        params.append(status)
    if q:
        like = f"%{q}%"
        clauses.append("(title LIKE ? OR subtitle LIKE ? OR category LIKE ? OR summary LIKE ? OR code LIKE ?)")
        params.extend([like, like, like, like, like])

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    order_map = {
        "priority_asc": (
            "CASE status WHEN 'open' THEN 0 WHEN 'active' THEN 1 WHEN 'guarded' THEN 2 ELSE 3 END, "
            "CASE priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 ELSE 2 END, updated_at DESC, code ASC"
        ),
        "updated_desc": "updated_at DESC, code ASC",
        "title_asc": "title COLLATE NOCASE ASC",
    }
    order_sql = order_map.get(sort, order_map["priority_asc"])
    with _connect() as conn:
        rows = conn.execute(f"SELECT * FROM items {where} ORDER BY {order_sql}", params).fetchall()
    items = [_row_to_dict(r) for r in rows]
    return {"items": items, "total": len(items)}


def create_item(args: dict[str, Any]) -> dict[str, Any]:
    kind = str(args.get("kind") or "")
    if kind not in VALID_KINDS:
        raise ValueError(f"非法类型: {kind}")
    title = str(args.get("title") or "").strip()
    if len(title) < 2 or len(title) > 120:
        raise ValueError("标题需在 2~120 字之间")
    status = str(args.get("status") or "open")
    if status not in VALID_STATUSES:
        raise ValueError(f"非法状态: {status}")
    priority = str(args.get("priority") or "P1")
    if priority not in VALID_PRIORITIES:
        raise ValueError(f"非法优先级: {priority}")
    category = str(args.get("category") or "灵感停车位").strip()[:40]
    subtitle = str(args.get("subtitle") or ("已归档" if kind == "parking" and status == "done" else category)).strip()[:80]
    summary = str(args.get("summary") or "").strip()[:600]
    url = _clean_url(args.get("url"))
    today = dt.date.today().isoformat()

    with _connect() as conn:
        pk_file = _parking_file()
        if kind == "parking" and pk_file and pk_file.exists():
            num = _next_parking_num(conn)
            item = {
                "id": f"seed-pk-{num}",
                "code": f"PK-{num}",
                "kind": "parking",
                "title": title,
                "subtitle": "已归档" if status == "done" else "待推进支线",
                "status": status,
                "priority": priority,
                "category": category or "灵感停车位",
                "summary": summary,
                "url": url,
                "source_note": _parking_rel_path(),
                "updated_at": today,
            }
            _upsert_parking_in_obsidian(item, content_changed=True)
        else:
            seq = int(conn.execute("SELECT COUNT(*) AS c FROM items WHERE kind=?", (kind,)).fetchone()["c"]) + 1
            item = {
                "id": f"{kind}-{uuid.uuid4().hex[:8]}",
                "code": f"{CODE_PREFIX[kind]}-{seq:02d}",
                "kind": kind,
                "title": title,
                "subtitle": subtitle,
                "status": status,
                "priority": priority,
                "category": category,
                "summary": summary,
                "url": url,
                "source_note": None,
                "updated_at": today,
            }
        conn.execute(
            """
            INSERT INTO items (id, code, kind, title, subtitle, status, priority, category, summary, url, source_note, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item["id"], item["code"], item["kind"], item["title"], item["subtitle"],
                item["status"], item["priority"], item["category"], item["summary"],
                item["url"], item["source_note"], item["updated_at"],
            ),
        )
    return item


def patch_item(args: dict[str, Any]) -> dict[str, Any]:
    item_id = str(args.get("id") or "").strip()
    if not item_id:
        raise ValueError("缺少条目 id")
    updates: dict[str, Any] = {}
    if "title" in args and args["title"] is not None:
        t = str(args["title"]).strip()
        if len(t) < 2 or len(t) > 120:
            raise ValueError("标题需在 2~120 字之间")
        updates["title"] = t
    if "subtitle" in args and args["subtitle"] is not None:
        updates["subtitle"] = str(args["subtitle"]).strip()[:80]
    if "status" in args and args["status"] is not None:
        if args["status"] not in VALID_STATUSES:
            raise ValueError(f"非法状态: {args['status']}")
        updates["status"] = args["status"]
    if "priority" in args and args["priority"] is not None:
        if args["priority"] not in VALID_PRIORITIES:
            raise ValueError(f"非法优先级: {args['priority']}")
        updates["priority"] = args["priority"]
    if "category" in args and args["category"] is not None:
        updates["category"] = str(args["category"]).strip()[:40]
    if "summary" in args and args["summary"] is not None:
        updates["summary"] = str(args["summary"]).strip()[:600]
    if "url" in args:
        updates["url"] = _clean_url(args["url"])

    with _connect() as conn:
        exists_row = conn.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone()
        if not exists_row:
            raise ValueError(f"未找到条目: {item_id}")
        before = _row_to_dict(exists_row)
        if updates:
            updates["updated_at"] = dt.date.today().isoformat()
            if before["kind"] == "parking" and "status" in updates and "subtitle" not in updates:
                updates["subtitle"] = "已归档" if updates["status"] == "done" else "待推进支线"
            set_sql = ", ".join(f"{k}=?" for k in updates)
            conn.execute(f"UPDATE items SET {set_sql} WHERE id=?", [*updates.values(), item_id])
        row = conn.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone()
        after = _row_to_dict(row)

    if after["kind"] == "parking" and after.get("source_note") == _parking_rel_path():
        content_changed = (
            after["title"] != before["title"] or after["summary"] != before["summary"]
        )
        if content_changed or after["status"] != before["status"]:
            _upsert_parking_in_obsidian(after, content_changed=content_changed)
    return after


def delete_item(args: dict[str, Any]) -> dict[str, Any]:
    item_id = str(args.get("id") or "").strip()
    with _connect() as conn:
        row = conn.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone()
        if not row:
            raise ValueError(f"未找到条目: {item_id}")
        item = _row_to_dict(row)
        conn.execute("DELETE FROM items WHERE id=?", (item_id,))
    if item["kind"] == "parking" and item.get("source_note") == _parking_rel_path():
        num = _extract_pk_num(item)
        if num:
            _delete_parking_from_obsidian([num])
    return {"deleted": True, "id": item_id}


def batch_items(args: dict[str, Any]) -> dict[str, Any]:
    ids = [str(x) for x in (args.get("ids") or []) if str(x).strip()]
    action = str(args.get("action") or "")
    if not ids or action not in VALID_BATCH_ACTIONS:
        raise ValueError("批处理参数非法")
    placeholders = ",".join("?" for _ in ids)
    today = dt.date.today().isoformat()
    with _connect() as conn:
        before_rows = [
            _row_to_dict(r)
            for r in conn.execute(f"SELECT * FROM items WHERE id IN ({placeholders})", ids).fetchall()
        ]
        if action == "delete":
            cur = conn.execute(f"DELETE FROM items WHERE id IN ({placeholders})", ids)
            affected = cur.rowcount
            after_rows: list[dict[str, Any]] = []
        else:
            st = "done" if action == "mark_done" else "open"
            cur = conn.execute(
                f"UPDATE items SET status=?, updated_at=? WHERE id IN ({placeholders})",
                [st, today, *ids],
            )
            affected = cur.rowcount
            after_rows = [
                _row_to_dict(r)
                for r in conn.execute(f"SELECT * FROM items WHERE id IN ({placeholders})", ids).fetchall()
            ]

    if action == "delete":
        pk_nums = [
            n
            for it in before_rows
            if it["kind"] == "parking" and it.get("source_note") == PARKING_REL_PATH
            for n in [_extract_pk_num(it)]
            if n
        ]
        if pk_nums:
            _delete_parking_from_obsidian(pk_nums)
    else:
        for it in after_rows:
            if it["kind"] == "parking" and it.get("source_note") == _parking_rel_path():
                _upsert_parking_in_obsidian(it, content_changed=False)
    return {"affected": affected}


# ---------------- 工程模式与动态 Skill / 插件 / MCP 工坊管理 ----------------

DEFAULT_PROTECTED_PLUGINS: tuple[str, ...] = ("vaultpulse",)

DEFAULT_WORKFLOW_RECIPES: tuple[dict[str, str], ...] = (
    {
        "id": "wf-tdd",
        "title": "TDD",
        "tag": "开发",
        "domain": "backend",
        "summary": "先写失败用例（红-绿-重构），再最小化实现功能或修 Bug",
        "prompt": "Please follow a strict Test-Driven Development (red-green-refactor) loop for the upcoming task: write a failing test first, implement the minimal fix/feature, and verify all tests pass. Ask me what feature or bug we are tackling first:",
    },
    {
        "id": "wf-debug",
        "title": "排障",
        "tag": "开发",
        "domain": "core",
        "summary": "先定位真实根因与复现路径，再给出最小安全修复与回归护栏",
        "prompt": "Help me perform systematic root-cause debugging for the upcoming issue: reproduce first, isolate the exact root cause before editing, apply the minimal fix, and state how we verify it. Ask me for the failing test, error log, or unexpected behavior:",
    },
    {
        "id": "wf-review",
        "title": "审查",
        "tag": "开发",
        "domain": "frontend",
        "summary": "从正确性、边界条件、性能与安全四个维度审阅改动或 Diff",
        "prompt": "Conduct a concise multi-axis code review (correctness, edge cases, security, performance, maintainability) for the upcoming diff or module, categorizing real findings by severity. Ask me which files, commit, or diff to review:",
    },
)


def _resolve_workbench_config() -> dict[str, Any]:
    """优先加载 ${DATA_DIR}/settings.json 的个人工坊配置；未配置时自动发现本机已安装的插件、技能与 MCP。"""
    wb = _load_user_settings().get("workbench")
    cfg = _read_json_safe(CONFIG_DIR / "config.json")
    mcp_cfg = _read_json_safe(CONFIG_DIR / "mcp_config.json")
    vault_cfg = _read_json_safe(_mcp_vault_path())

    if isinstance(wb, dict) and wb.get("modes"):
        protected = set(str(x) for x in (wb.get("protected_plugins") or DEFAULT_PROTECTED_PLUGINS)) | {"vaultpulse"}
        kits = [dict(k) for k in (wb.get("kits") or []) if isinstance(k, dict) and k.get("id")]
        units = [dict(u) for u in (wb.get("units") or []) if isinstance(u, dict) and u.get("id")]
        modes = [dict(m) for m in (wb.get("modes") or []) if isinstance(m, dict) and m.get("id")]
        recipes = [dict(r) for r in (wb.get("recipes") or []) if isinstance(r, dict) and r.get("id")]

        # 在保留个人白名单置顶顺序的同时，自动补全扫描其余全部已安装/已禁用插件与新增 MCP
        known_pids = protected | {k["id"] for k in kits} | {u["id"] for u in units if u.get("kind") == "plugin"}
        plugins_root = CONFIG_DIR / "plugins"
        if plugins_root.exists():
            for pdir in sorted(plugins_root.iterdir()):
                if not pdir.is_dir() or pdir.name.startswith(".") or pdir.name in known_pids:
                    continue
                pid = pdir.name
                meta = _read_json_safe(pdir / "plugin.json")
                label = str(meta.get("displayName") or meta.get("name") or pid)
                desc = str(meta.get("description") or "")[:64]
                units.append({
                    "id": pid,
                    "label": label,
                    "domain": "extra",
                    "kind": "plugin",
                    "summary": desc or "已安装插件",
                })
                known_pids.add(pid)

        for pid in sorted((cfg.get("plugins") or {}).keys()):
            if pid in known_pids:
                continue
            units.append({
                "id": pid,
                "label": pid,
                "domain": "extra",
                "kind": "plugin",
                "summary": "已配置插件",
            })
            known_pids.add(pid)

        known_mcps = {"vaultpulse"} | {u["id"] for u in units if u.get("kind") == "mcp"}
        has_stitch_plugin = any(u.get("id") == "stitch" and u.get("kind") == "plugin" for u in units)
        all_mcps = sorted(
            set((mcp_cfg.get("mcpServers") or {}).keys())
            | set((vault_cfg.get("mcpServers") or {}).keys())
        )
        for mid in all_mcps:
            if mid in known_mcps or (mid == "stitch" and has_stitch_plugin):
                continue
            units.append({
                "id": mid,
                "label": mid,
                "domain": "extra",
                "kind": "mcp",
                "summary": "MCP 服务",
            })
            known_mcps.add(mid)

        return {
            "protected": protected,
            "kits": kits,
            "units": units,
            "modes": modes,
            "recipes": recipes or list(DEFAULT_WORKFLOW_RECIPES),
            "custom": True,
        }

    # 开源默认模式：零硬编码，动态发现当前用户本机已装的 Skill 插件、普通插件与 MCP
    protected = set(DEFAULT_PROTECTED_PLUGINS)
    discovered_kits: list[dict[str, str]] = []
    discovered_units: list[dict[str, str]] = []
    kit_ids: set[str] = set()

    plugins_root = CONFIG_DIR / "plugins"
    if plugins_root.exists():
        for pdir in sorted(plugins_root.iterdir()):
            if not pdir.is_dir() or pdir.name.startswith(".") or pdir.name in protected:
                continue
            pid = pdir.name
            meta = _read_json_safe(pdir / "plugin.json")
            label = str(meta.get("name") or pid)
            desc = str(meta.get("description") or "")[:64]
            skills_dir = pdir / "skills"
            has_skills = skills_dir.exists() and any((d / "SKILL.md").exists() for d in skills_dir.iterdir() if d.is_dir())
            if has_skills:
                kit_ids.add(pid)
                domain = (
                    "frontend" if "front" in pid or "ui" in pid
                    else "backend" if "back" in pid or "rust" in pid or "go" in pid
                    else "research" if "research" in pid or "doc" in pid
                    else "shared"
                )
                discovered_kits.append({
                    "id": pid,
                    "label": label,
                    "domain": domain,
                    "summary": desc or "Skill plugin bundle",
                })
            else:
                discovered_units.append({
                    "id": pid,
                    "label": label,
                    "domain": "shared",
                    "kind": "plugin",
                    "summary": desc or "Antigravity plugin",
                })

    # 补充 config.json 中记录但尚未在本地目录扫描到的非受保护插件
    known_pids = protected | kit_ids | {u["id"] for u in discovered_units}
    for pid in sorted((cfg.get("plugins") or {}).keys()):
        if pid in known_pids:
            continue
        discovered_units.append({
            "id": pid,
            "label": pid,
            "domain": "shared",
            "kind": "plugin",
            "summary": "Installed Antigravity plugin",
        })

    # 扫描 mcp_config.json 与 mcp_vault.json 中的 MCP 服务
    all_mcps = sorted(
        set((mcp_cfg.get("mcpServers") or {}).keys())
        | set((vault_cfg.get("mcpServers") or {}).keys())
    )
    for mid in all_mcps:
        if mid == "vaultpulse":
            continue
        discovered_units.append({
            "id": mid,
            "label": mid,
            "domain": "shared",
            "kind": "mcp",
            "summary": "MCP server",
        })

    all_plugin_ids = [u["id"] for u in discovered_units if u["kind"] == "plugin"]
    all_mcp_ids = [u["id"] for u in discovered_units if u["kind"] == "mcp"]
    modes = [
        {
            "id": "minimal",
            "label": "极简",
            "summary": "仅保留全局底座与 VaultPulse，释放最大上下文窗口",
            "kits": [],
            "plugins": [],
            "mcps": [],
        },
        {
            "id": "all",
            "label": "全开",
            "summary": "开启本机发现的全部技能插件与受管插件/MCP",
            "kits": [k["id"] for k in discovered_kits],
            "plugins": all_plugin_ids,
            "mcps": all_mcp_ids,
        },
    ]
    return {
        "protected": protected,
        "kits": discovered_kits,
        "units": discovered_units,
        "modes": modes,
        "recipes": list(DEFAULT_WORKFLOW_RECIPES),
        "custom": False,
    }


def _read_json_safe(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _plugin_enabled(cfg: dict[str, Any], plugin_id: str) -> bool:
    plugins_map = cfg.get("plugins") or {}
    entry = plugins_map.get(plugin_id)
    if isinstance(entry, dict) and "enabled" in entry:
        return bool(entry["enabled"])
    pj = CONFIG_DIR / "plugins" / plugin_id / "plugin.json"
    if pj.exists():
        meta = _read_json_safe(pj)
        if "disabled" in meta:
            return not bool(meta["disabled"])
    return (CONFIG_DIR / "plugins" / plugin_id).exists()


def _mcp_enabled(mcp_cfg: dict[str, Any], mcp_id: str) -> bool:
    servers = mcp_cfg.get("mcpServers") or {}
    entry = servers.get(mcp_id)
    if not isinstance(entry, dict):
        return False
    return not bool(entry.get("disabled", False))


def _scan_skills_in_dir(skills_root: Path, domain: str, kit_id: str) -> list[dict[str, Any]]:
    if not skills_root.exists():
        return []
    out: list[dict[str, Any]] = []
    # 兼容直接放在 skills/SKILL.md 的单根技能结构（如 android-cli-plugin）
    root_sm = skills_root / "SKILL.md"
    if root_sm.exists():
        fm, _ = _parse_frontmatter(root_sm.read_text(encoding="utf-8", errors="ignore"))
        sid = fm.get("name") or skills_root.parent.name
        summary = (fm.get("description") or sid)[:72]
        out.append({
            "id": sid,
            "name": sid,
            "domain": domain,
            "kit_id": kit_id,
            "skill_path": str(root_sm),
            "summary": summary,
        })
    for d in sorted(skills_root.iterdir()):
        if not d.is_dir() or d.name.startswith("."):
            continue
        sm = d / "SKILL.md"
        if not sm.exists():
            continue
        sid = d.name
        fm, _ = _parse_frontmatter(sm.read_text(encoding="utf-8", errors="ignore"))
        summary = (fm.get("description") or sid)[:72]
        out.append({
            "id": sid,
            "name": sid,
            "domain": domain,
            "kit_id": kit_id,
            "skill_path": str(sm),
            "summary": summary,
        })
    return out


def get_workbench_state() -> dict[str, Any]:
    cfg = _read_json_safe(CONFIG_DIR / "config.json")
    mcp_cfg = _read_json_safe(CONFIG_DIR / "mcp_config.json")
    wb_cfg = _resolve_workbench_config()
    kit_specs = wb_cfg["kits"]
    unit_specs = wb_cfg["units"]
    modes = wb_cfg["modes"]

    core_skills = _scan_skills_in_dir(CONFIG_DIR / "skills", "core", "core")
    kits_out: list[dict[str, Any]] = [
        {
            "id": "core",
            "label": "全局",
            "domain": "core",
            "summary": f"常驻全局技能目录（当前 {len(core_skills)} 个）",
            "enabled": True,
            "locked": True,
            "skills": core_skills,
        }
    ]
    active_kits: set[str] = set()
    for ks in kit_specs:
        kid = ks["id"]
        en = _plugin_enabled(cfg, kid)
        if en:
            active_kits.add(kid)
        kits_out.append({
            "id": kid,
            "label": ks["label"],
            "domain": ks.get("domain", "shared"),
            "summary": ks.get("summary", ""),
            "enabled": en,
            "locked": False,
            "skills": _scan_skills_in_dir(CONFIG_DIR / "plugins" / kid / "skills", ks.get("domain", "shared"), kid),
        })

    units_out: list[dict[str, Any]] = []
    active_plugins: set[str] = set()
    active_mcps: set[str] = set()
    extra_plugin_skills: list[dict[str, Any]] = []
    for ps in unit_specs:
        pid = ps["id"]
        if ps["kind"] == "plugin":
            en = _plugin_enabled(cfg, pid)
            if en:
                active_plugins.add(pid)
            # 顺带汇总所有普通/已禁用插件内自带的 Skill，供用户无需开启整包即可定点单唤
            for sk in _scan_skills_in_dir(CONFIG_DIR / "plugins" / pid / "skills", ps.get("domain", "extra"), "extra-skills"):
                sk["id"] = f"{pid}:{sk['id']}"
                if sk["name"] != pid:
                    sk["name"] = f"{pid} / {sk['name']}"
                extra_plugin_skills.append(sk)
        else:
            en = _mcp_enabled(mcp_cfg, pid)
            if en:
                active_mcps.add(pid)
        units_out.append({**ps, "enabled": en})

    if extra_plugin_skills:
        kits_out.append({
            "id": "extra-skills",
            "label": "其他",
            "domain": "extra",
            "summary": f"其余已装/已禁用插件自带 Skill（共 {len(extra_plugin_skills)} 个，可直接单唤）",
            "enabled": False,
            "locked": True,
            "skills": extra_plugin_skills,
        })

    active_mode = "custom"
    managed_plugin_ids = {p["id"] for p in unit_specs if p["kind"] == "plugin"}
    managed_mcp_ids = {p["id"] for p in unit_specs if p["kind"] == "mcp"}
    for m in modes:
        if (
            active_kits == set(m.get("kits") or [])
            and (active_plugins & managed_plugin_ids) == set(m.get("plugins") or [])
            and (active_mcps & managed_mcp_ids) == set(m.get("mcps") or [])
        ):
            active_mode = m["id"]
            break

    return {
        "active_mode": active_mode,
        "modes": list(modes),
        "kits": kits_out,
        "units": units_out,
        "recipes": wb_cfg["recipes"],
        "config_dir": str(CONFIG_DIR),
        "settings_path": str(_settings_path()),
    }


def _set_plugin_flag(cfg: dict[str, Any], plugin_id: str, enabled: bool) -> bool:
    plugins_map = cfg.setdefault("plugins", {})
    cur = plugins_map.get(plugin_id)
    prev = cur.get("enabled") if isinstance(cur, dict) and "enabled" in cur else None
    if not isinstance(cur, dict):
        cur = {}
        plugins_map[plugin_id] = cur
    cur["enabled"] = enabled
    return prev is not enabled


def _mcp_vault_path() -> Path:
    return CONFIG_DIR / "mcp_vault.json"


def _clean_mcp_entry(entry: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in entry.items() if k != "disabled"}


def _sync_mcp_servers(
    target_on: set[str],
    managed_ids: set[str],
    force_off: set[str] = frozenset(),
) -> list[str]:
    """将休眠的受管 MCP 完整配置归档到 mcp_vault.json(0600) 并移出 mcp_config.json，消除宿主空壳占位。"""
    mcp_path = CONFIG_DIR / "mcp_config.json"
    vault_path = _mcp_vault_path()
    if not mcp_path.exists() and not vault_path.exists():
        return []

    with _file_lock(mcp_path):
        mcp_cfg = _read_json_safe(mcp_path)
        vault_cfg = _read_json_safe(vault_path)
        servers = mcp_cfg.setdefault("mcpServers", {})
        vault_servers = vault_cfg.setdefault("mcpServers", {})

        changed: list[str] = []
        vault_dirty = False
        for mid in sorted(managed_ids | force_off):
            cur = servers.get(mid)
            if isinstance(cur, dict):
                cleaned = _clean_mcp_entry(cur)
                if vault_servers.get(mid) != cleaned:
                    vault_servers[mid] = cleaned
                    vault_dirty = True

            prev_on = isinstance(cur, dict) and not bool(cur.get("disabled", False))
            want_on = (mid in target_on) and (mid not in force_off)

            if want_on:
                stored = vault_servers.get(mid)
                if isinstance(stored, dict):
                    servers[mid] = _clean_mcp_entry(stored)
                    if not prev_on and mid in managed_ids:
                        changed.append(f"+mcp:{mid}")
            else:
                if mid in servers:
                    del servers[mid]
                    if prev_on and mid in managed_ids:
                        changed.append(f"-mcp:{mid}")

        if vault_dirty or (vault_servers and not vault_path.exists()):
            _atomic_write_text(
                vault_path,
                json.dumps(vault_cfg, ensure_ascii=False, indent=2) + "\n",
                mode=0o600,
            )
        if mcp_path.exists() or servers:
            _atomic_write_text(
                mcp_path,
                json.dumps(mcp_cfg, ensure_ascii=False, indent=2) + "\n",
                mode=0o600,
            )
        return changed


def apply_engineering_mode(mode_id: str) -> dict[str, Any]:
    wb_cfg = _resolve_workbench_config()
    target = next((m for m in wb_cfg["modes"] if m["id"] == mode_id), None)
    if not target:
        raise ValueError(f"未知工程模式: {mode_id}")

    cfg_path = CONFIG_DIR / "config.json"
    target_kits = set(target.get("kits") or [])
    target_plugins = set(target.get("plugins") or [])
    target_mcps = set(target.get("mcps") or [])

    changed: list[str] = []
    with _file_lock(cfg_path):
        cfg = _read_json_safe(cfg_path)

        for ks in wb_cfg["kits"]:
            kid = ks["id"]
            want = kid in target_kits
            if _set_plugin_flag(cfg, kid, want):
                changed.append(f"{'+' if want else '-'}{kid}")

        for ps in wb_cfg["units"]:
            if ps["kind"] != "plugin":
                continue
            pid = ps["id"]
            want = pid in target_plugins
            if _set_plugin_flag(cfg, pid, want):
                changed.append(f"{'+' if want else '-'}{pid}")

        # 仅当用户预设未显式包含时，才自动关闭常见重复浏览器插件，避免覆写用户的显式配置
        for dup in ("playwright-mcp", "chrome-devtools-plugin"):
            if dup not in target_plugins and dup in (cfg.get("plugins") or {}):
                _set_plugin_flag(cfg, dup, False)

        for daily_p in wb_cfg["protected"]:
            if daily_p in (cfg.get("plugins") or {}):
                _set_plugin_flag(cfg, daily_p, True)

        _atomic_write_text(
            cfg_path,
            json.dumps(cfg, ensure_ascii=False, indent=2) + "\n",
            mode=0o600,
        )

    managed_mcps = {p["id"] for p in wb_cfg["units"] if p["kind"] == "mcp"}
    force_off = {"stitch"} if any(p["id"] == "stitch" and p["kind"] == "plugin" for p in wb_cfg["units"]) else set()
    changed.extend(_sync_mcp_servers(target_mcps, managed_mcps, force_off=force_off))

    state = get_workbench_state()
    state["changed"] = changed
    state["message"] = f"已切换至「{target['label']}」模式（新开对话生效）"
    return state


def toggle_workbench_unit(unit_id: str, kind: str, enabled: bool) -> dict[str, Any]:
    wb_cfg = _resolve_workbench_config()
    if unit_id in wb_cfg["protected"] or unit_id in ("core", "extra-skills"):
        raise ValueError(f"{unit_id} 为受保护或只读汇总分组，不允许直接开关")
    allowed_kits = {k["id"] for k in wb_cfg["kits"]}
    allowed_plugins = {p["id"] for p in wb_cfg["units"] if p["kind"] == "plugin"}
    allowed_mcps = {p["id"] for p in wb_cfg["units"] if p["kind"] == "mcp"}

    if kind in ("kit", "plugin"):
        if unit_id not in (allowed_kits | allowed_plugins):
            raise ValueError(f"未受管插件: {unit_id}")
        cfg_path = CONFIG_DIR / "config.json"
        with _file_lock(cfg_path):
            cfg = _read_json_safe(cfg_path)
            _set_plugin_flag(cfg, unit_id, enabled)
            _atomic_write_text(
                cfg_path,
                json.dumps(cfg, ensure_ascii=False, indent=2) + "\n",
                mode=0o600,
            )
        if unit_id == "stitch" and enabled:
            _sync_mcp_servers(set(), set(), force_off={"stitch"})
    elif kind == "mcp":
        if unit_id not in allowed_mcps:
            raise ValueError(f"未受管 MCP: {unit_id}")
        mcp_path = CONFIG_DIR / "mcp_config.json"
        vault_path = _mcp_vault_path()
        with _file_lock(mcp_path):
            mcp_cfg = _read_json_safe(mcp_path)
            vault_cfg = _read_json_safe(vault_path)
            servers = mcp_cfg.setdefault("mcpServers", {})
            vault_servers = vault_cfg.setdefault("mcpServers", {})
            if unit_id not in servers and unit_id not in vault_servers:
                raise ValueError(f"mcp_config.json / mcp_vault.json 中未找到 {unit_id}")
            if enabled:
                entry = servers.get(unit_id) if isinstance(servers.get(unit_id), dict) else vault_servers.get(unit_id)
                assert isinstance(entry, dict)
                cleaned = _clean_mcp_entry(entry)
                servers[unit_id] = cleaned
                vault_servers[unit_id] = cleaned
            else:
                if isinstance(servers.get(unit_id), dict):
                    vault_servers[unit_id] = _clean_mcp_entry(servers[unit_id])
                    del servers[unit_id]
            _atomic_write_text(
                vault_path,
                json.dumps(vault_cfg, ensure_ascii=False, indent=2) + "\n",
                mode=0o600,
            )
            _atomic_write_text(
                mcp_path,
                json.dumps(mcp_cfg, ensure_ascii=False, indent=2) + "\n",
                mode=0o600,
            )
    else:
        raise ValueError(f"非法类型: {kind}")

    state = get_workbench_state()
    off_verb = "已休眠" if kind == "mcp" else "已禁用"
    state["message"] = f"{'已开启' if enabled else off_verb} {unit_id}（新开对话生效）"
    return state


def invoke(name: str, args: dict[str, Any]) -> dict[str, Any]:
    _init_db()
    if name == "open_vaultpulse":
        if _vault_exists():
            sync_obsidian()
        ov = get_overview()
        initial_kind = str(args.get("kind") or "parking")
        if initial_kind not in ("all", *VALID_KINDS):
            initial_kind = "parking"
        vd = _vault_dir()
        prefs = get_ui_prefs()
        return {
            "initialKind": initial_kind,
            "initialQuery": str(args.get("q") or ""),
            "vaultDir": str(vd) if vd else "",
            "scene_theme": prefs["scene_theme"],
            "color_theme": prefs["color_theme"],
            "overview": ov,
            "message": f"已打开 VaultPulse（在场 {ov['open_parking']} · 知识库 {ov['total']} 条）。",
        }
    if name == "vp_health":
        return get_health()
    if name == "vp_overview":
        return get_overview()
    if name == "vp_list_items":
        return list_items(args)
    if name == "vp_create_item":
        return create_item(args)
    if name == "vp_patch_item":
        return patch_item(args)
    if name == "vp_delete_item":
        return delete_item(args)
    if name == "vp_batch":
        return batch_items(args)
    if name == "vp_sync_obsidian":
        return sync_obsidian()
    if name == "vp_workbench_state":
        return get_workbench_state()
    if name == "vp_apply_mode":
        return apply_engineering_mode(str(args.get("mode") or ""))
    if name == "vp_toggle_unit":
        return toggle_workbench_unit(
            str(args.get("id") or ""),
            str(args.get("kind") or ""),
            bool(args.get("enabled")),
        )
    if name == "vp_set_prefs":
        return set_ui_prefs(args)
    raise ValueError(f"未知工具: {name}")


def dispatch(req: dict[str, Any]) -> dict[str, Any]:
    method = req.get("method", "")
    params = req.get("params") or {}

    if method == "initialize":
        supported = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
        ver = params.get("protocolVersion")
        return {
            "protocolVersion": ver if ver in supported else supported[0],
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": {"name": "vaultpulse", "version": "0.3.0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "resources/list":
        return {"resources": [{"uri": APP_URI, "name": "VaultPulse 知识指挥台", "mimeType": MIME}]}
    if method == "resources/templates/list":
        return {"resourceTemplates": []}
    if method == "resources/read" and params.get("uri") == APP_URI:
        html_path = Path(os.environ.get("VAULTPULSE_APP_HTML", str(ROOT / "scripts/app.html")))
        html = html_path.read_text(encoding="utf-8")
        return {
            "contents": [
                {
                    "uri": APP_URI,
                    "mimeType": MIME,
                    "text": html,
                    "_meta": {"ui": {"prefersBorder": False}},
                }
            ]
        }
    if method == "tools/call":
        try:
            data = invoke(params.get("name", ""), params.get("arguments") or {})
            summary = data.get("message") or json.dumps(data, ensure_ascii=False)
            return {
                "content": [{"type": "text", "text": summary}],
                "structuredContent": data,
            }
        except Exception as exc:
            return {"isError": True, "content": [{"type": "text", "text": str(exc)}]}
    raise KeyError(method)


def main() -> int:
    global DATA_DIR, VAULT_DIR_OVERRIDE, CONFIG_DIR
    parser = argparse.ArgumentParser(description="VaultPulse MCP App server")
    parser.add_argument("--data-dir", type=Path, default=None)
    parser.add_argument("--vault-dir", type=Path, default=None)
    parser.add_argument("--config-dir", type=Path, default=None)
    args, _ = parser.parse_known_args()
    if args.data_dir:
        DATA_DIR = args.data_dir
    if args.vault_dir:
        VAULT_DIR_OVERRIDE = args.vault_dir
    if args.config_dir:
        CONFIG_DIR = args.config_dir

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req: dict[str, Any] = {}
        try:
            req = json.loads(line)
            if "id" not in req:
                continue
            reply = {"result": dispatch(req)}
        except KeyError as exc:
            reply = {"error": {"code": -32601, "message": f"Method not found: {exc}"}}
        except Exception as exc:
            reply = {"error": {"code": -32603, "message": str(exc)}}
        sys.stdout.write(
            json.dumps({"jsonrpc": "2.0", "id": req.get("id"), **reply}, ensure_ascii=False)
            + "\n"
        )
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
