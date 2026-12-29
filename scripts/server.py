#!/usr/bin/env python3
"""VaultPulse Antigravity MCP App server 入口（纯 Python 3 标准库，零外部依赖）。

核心业务逻辑已拆分至同级 `vp_core/` 模块包：
- `vp_core.state`: 运行时路径、配置读取、进程级文件锁与原子写入
- `vp_core.obsidian`: Obsidian 知识库只读解析与停车位双向写回
- `vp_core.store`: SQLite WAL 索引库、UI 偏好持久化与 CRUD/批处理
- `vp_core.workbench`: 动态插件/Skill/MCP 发现、模式切换与休眠归档
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

# 确保以脚本方式直接启动时可导入同级 vp_core 包
_SCRIPTS_DIR = Path(__file__).resolve().parent
if str(_SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS_DIR))

from vp_core import state, store, workbench  # noqa: E402
from vp_core.state import APP_URI, MIME, ROOT, VALID_KINDS  # noqa: E402
from vp_core.workbench import (  # noqa: E402,F401
    apply_engineering_mode,
    get_workbench_state,
    toggle_workbench_unit,
)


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
    tool_def(
        "vp_sync_obsidian",
        "从本机 Obsidian Vault 刷新知识索引条目（默认走文件指纹增量短路，传 force=true 强制全量解析）",
        props={"force": {"type": "boolean"}},
        meta=APP_ONLY,
    ),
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


def invoke(name: str, args: dict[str, Any]) -> dict[str, Any]:
    store.init_db()
    if name == "open_vaultpulse":
        if state.vault_exists():
            store.sync_obsidian()
        ov = store.get_overview()
        initial_kind = str(args.get("kind") or "parking")
        if initial_kind not in ("all", *VALID_KINDS):
            initial_kind = "parking"
        vd = state.vault_dir()
        prefs = store.get_ui_prefs()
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
        return store.get_health()
    if name == "vp_overview":
        return store.get_overview()
    if name == "vp_list_items":
        return store.list_items(args)
    if name == "vp_create_item":
        return store.create_item(args)
    if name == "vp_patch_item":
        return store.patch_item(args)
    if name == "vp_delete_item":
        return store.delete_item(args)
    if name == "vp_batch":
        return store.batch_items(args)
    if name == "vp_sync_obsidian":
        return store.sync_obsidian(force=bool(args.get("force", False)))
    if name == "vp_workbench_state":
        return workbench.get_workbench_state()
    if name == "vp_apply_mode":
        return workbench.apply_engineering_mode(str(args.get("mode") or ""))
    if name == "vp_toggle_unit":
        return workbench.toggle_workbench_unit(
            str(args.get("id") or ""),
            str(args.get("kind") or ""),
            bool(args.get("enabled")),
        )
    if name == "vp_set_prefs":
        return store.set_ui_prefs(args)
    raise ValueError(f"未知工具: {name}")


_HTML_CACHE: tuple[str, int, int, str] | None = None


def _read_app_html() -> str:
    """按 (路径, mtime_ns, size) 进程内缓存单文件 HTML，热更立即失效，重复开窗零磁盘读取。"""
    global _HTML_CACHE
    html_path = Path(os.environ.get("VAULTPULSE_APP_HTML", str(ROOT / "scripts/app.html")))
    resolved = str(html_path.resolve())
    st = html_path.stat()
    if (
        _HTML_CACHE is not None
        and _HTML_CACHE[0] == resolved
        and _HTML_CACHE[1] == st.st_mtime_ns
        and _HTML_CACHE[2] == st.st_size
    ):
        return _HTML_CACHE[3]
    html = html_path.read_text(encoding="utf-8")
    _HTML_CACHE = (resolved, st.st_mtime_ns, st.st_size, html)
    return html


def dispatch(req: dict[str, Any]) -> dict[str, Any]:
    method = req.get("method", "")
    params = req.get("params") or {}

    if method == "initialize":
        supported = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
        ver = params.get("protocolVersion")
        return {
            "protocolVersion": ver if ver in supported else supported[0],
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": {"name": "vaultpulse", "version": "0.4.0"},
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
        html = _read_app_html()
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
    parser = argparse.ArgumentParser(description="VaultPulse MCP App server")
    parser.add_argument("--data-dir", type=Path, default=None)
    parser.add_argument("--vault-dir", type=Path, default=None)
    parser.add_argument("--config-dir", type=Path, default=None)
    args, _ = parser.parse_known_args()
    state.configure(
        data_dir=args.data_dir,
        vault_dir=args.vault_dir,
        config_dir=args.config_dir,
    )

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
