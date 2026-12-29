"""工程模式与动态 Skill / 插件 / MCP 工坊管理。"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from . import state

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


def _discover_extra_units(
    protected: set[str],
    kits: list[dict[str, Any]],
    units: list[dict[str, Any]],
    cfg: dict[str, Any],
    mcp_cfg: dict[str, Any],
    vault_cfg: dict[str, Any],
) -> None:
    """保留白名单置顶顺序的同时，自动补全本机其余已安装/已禁用插件与 MCP。"""
    known_pids = protected | {k["id"] for k in kits} | {u["id"] for u in units if u.get("kind") == "plugin"}
    plugins_root = state.CONFIG_DIR / "plugins"
    if plugins_root.exists():
        for pdir in sorted(plugins_root.iterdir()):
            if not pdir.is_dir() or pdir.name.startswith(".") or pdir.name in known_pids:
                continue
            pid = pdir.name
            meta = state.read_json_safe(pdir / "plugin.json")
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


def _resolve_workbench_config(
    cfg: dict[str, Any] | None = None,
    mcp_cfg: dict[str, Any] | None = None,
    vault_cfg: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """优先加载 ${DATA_DIR}/settings.json 的个人工坊配置；未配置时自动发现本机已安装的插件、技能与 MCP。"""
    wb = state.load_user_settings().get("workbench")
    cfg = cfg if cfg is not None else state.read_json_safe(state.CONFIG_DIR / "config.json")
    mcp_cfg = mcp_cfg if mcp_cfg is not None else state.read_json_safe(state.CONFIG_DIR / "mcp_config.json")
    vault_cfg = vault_cfg if vault_cfg is not None else state.read_json_safe(state.mcp_vault_path())

    if isinstance(wb, dict) and wb.get("modes"):
        protected = set(str(x) for x in (wb.get("protected_plugins") or DEFAULT_PROTECTED_PLUGINS)) | {"vaultpulse"}
        kits = [dict(k) for k in (wb.get("kits") or []) if isinstance(k, dict) and k.get("id")]
        units = [dict(u) for u in (wb.get("units") or []) if isinstance(u, dict) and u.get("id")]
        modes = [dict(m) for m in (wb.get("modes") or []) if isinstance(m, dict) and m.get("id")]
        recipes = [dict(r) for r in (wb.get("recipes") or []) if isinstance(r, dict) and r.get("id")]
        _discover_extra_units(protected, kits, units, cfg, mcp_cfg, vault_cfg)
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

    plugins_root = state.CONFIG_DIR / "plugins"
    if plugins_root.exists():
        for pdir in sorted(plugins_root.iterdir()):
            if not pdir.is_dir() or pdir.name.startswith(".") or pdir.name in protected:
                continue
            pid = pdir.name
            meta = state.read_json_safe(pdir / "plugin.json")
            label = str(meta.get("name") or pid)
            desc = str(meta.get("description") or "")[:64]
            skills_dir = pdir / "skills"
            has_skills = skills_dir.exists() and (
                (skills_dir / "SKILL.md").exists()
                or any((d / "SKILL.md").exists() for d in skills_dir.iterdir() if d.is_dir())
            )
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


def _plugin_enabled(cfg: dict[str, Any], plugin_id: str) -> bool:
    plugins_map = cfg.get("plugins") or {}
    entry = plugins_map.get(plugin_id)
    if isinstance(entry, dict) and "enabled" in entry:
        return bool(entry["enabled"])
    pj = state.CONFIG_DIR / "plugins" / plugin_id / "plugin.json"
    if pj.exists():
        meta = state.read_json_safe(pj)
        if "disabled" in meta:
            return not bool(meta["disabled"])
    return (state.CONFIG_DIR / "plugins" / plugin_id).exists()


def _mcp_enabled(mcp_cfg: dict[str, Any], mcp_id: str) -> bool:
    servers = mcp_cfg.get("mcpServers") or {}
    entry = servers.get(mcp_id)
    if not isinstance(entry, dict):
        return False
    return not bool(entry.get("disabled", False))


def _read_frontmatter_head(path: Path, max_bytes: int = 4096) -> dict[str, str]:
    """仅读取 SKILL.md 头部字节提取 frontmatter，避免将大型技能正文整篇读入内存。"""
    try:
        with path.open("rb") as fh:
            raw = fh.read(max_bytes).decode("utf-8", errors="ignore")
    except OSError:
        return {}
    fm, _ = state.parse_frontmatter(raw)
    return fm


def _scan_skills_in_dir(skills_root: Path, domain: str, kit_id: str) -> list[dict[str, Any]]:
    if not skills_root.exists():
        return []
    out: list[dict[str, Any]] = []
    root_sm = skills_root / "SKILL.md"
    if root_sm.exists():
        fm = _read_frontmatter_head(root_sm)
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
        fm = _read_frontmatter_head(sm)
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
    cfg = state.read_json_safe(state.CONFIG_DIR / "config.json")
    mcp_cfg = state.read_json_safe(state.CONFIG_DIR / "mcp_config.json")
    wb_cfg = _resolve_workbench_config(cfg=cfg, mcp_cfg=mcp_cfg)
    kit_specs = wb_cfg["kits"]
    unit_specs = wb_cfg["units"]
    modes = wb_cfg["modes"]

    core_skills = _scan_skills_in_dir(state.CONFIG_DIR / "skills", "core", "core")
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
            "skills": _scan_skills_in_dir(state.CONFIG_DIR / "plugins" / kid / "skills", ks.get("domain", "shared"), kid),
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
            for sk in _scan_skills_in_dir(state.CONFIG_DIR / "plugins" / pid / "skills", ps.get("domain", "extra"), "extra-skills"):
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
        "config_dir": str(state.CONFIG_DIR),
        "settings_path": str(state.settings_path()),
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


def _clean_mcp_entry(entry: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in entry.items() if k != "disabled"}


def _sync_mcp_servers(
    target_on: set[str],
    managed_ids: set[str],
    force_off: set[str] = frozenset(),
) -> list[str]:
    """将休眠的受管 MCP 完整配置归档到 mcp_vault.json(0600) 并移出 mcp_config.json，消除宿主空壳占位。"""
    mcp_path = state.CONFIG_DIR / "mcp_config.json"
    vault_path = state.mcp_vault_path()
    if not mcp_path.exists() and not vault_path.exists():
        return []

    with state.file_lock(mcp_path):
        mcp_cfg = state.read_json_safe(mcp_path)
        vault_cfg = state.read_json_safe(vault_path)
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
            state.atomic_write_text(
                vault_path,
                json.dumps(vault_cfg, ensure_ascii=False, indent=2) + "\n",
                mode=0o600,
            )
        if mcp_path.exists() or servers:
            state.atomic_write_text(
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

    cfg_path = state.CONFIG_DIR / "config.json"
    target_kits = set(target.get("kits") or [])
    target_plugins = set(target.get("plugins") or [])
    target_mcps = set(target.get("mcps") or [])

    changed: list[str] = []
    with state.file_lock(cfg_path):
        cfg = state.read_json_safe(cfg_path)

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

        for dup in ("playwright-mcp", "chrome-devtools-plugin"):
            if dup not in target_plugins and dup in (cfg.get("plugins") or {}):
                _set_plugin_flag(cfg, dup, False)

        for daily_p in wb_cfg["protected"]:
            if daily_p in (cfg.get("plugins") or {}):
                _set_plugin_flag(cfg, daily_p, True)

        state.atomic_write_text(
            cfg_path,
            json.dumps(cfg, ensure_ascii=False, indent=2) + "\n",
            mode=0o600,
        )

    managed_mcps = {p["id"] for p in wb_cfg["units"] if p["kind"] == "mcp"}
    force_off = {"stitch"} if any(p["id"] == "stitch" and p["kind"] == "plugin" for p in wb_cfg["units"]) else set()
    changed.extend(_sync_mcp_servers(target_mcps, managed_mcps, force_off=force_off))

    out = get_workbench_state()
    out["changed"] = changed
    out["message"] = f"已切换至「{target['label']}」模式（新开对话生效）"
    return out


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
        cfg_path = state.CONFIG_DIR / "config.json"
        with state.file_lock(cfg_path):
            cfg = state.read_json_safe(cfg_path)
            _set_plugin_flag(cfg, unit_id, enabled)
            state.atomic_write_text(
                cfg_path,
                json.dumps(cfg, ensure_ascii=False, indent=2) + "\n",
                mode=0o600,
            )
        if unit_id == "stitch" and enabled:
            _sync_mcp_servers(set(), set(), force_off={"stitch"})
    elif kind == "mcp":
        if unit_id not in allowed_mcps:
            raise ValueError(f"未受管 MCP: {unit_id}")
        mcp_path = state.CONFIG_DIR / "mcp_config.json"
        vault_path = state.mcp_vault_path()
        with state.file_lock(mcp_path):
            mcp_cfg = state.read_json_safe(mcp_path)
            vault_cfg = state.read_json_safe(vault_path)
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
            state.atomic_write_text(
                vault_path,
                json.dumps(vault_cfg, ensure_ascii=False, indent=2) + "\n",
                mode=0o600,
            )
            state.atomic_write_text(
                mcp_path,
                json.dumps(mcp_cfg, ensure_ascii=False, indent=2) + "\n",
                mode=0o600,
            )
    else:
        raise ValueError(f"非法类型: {kind}")

    out = get_workbench_state()
    off_verb = "已休眠" if kind == "mcp" else "已禁用"
    out["message"] = f"{'已开启' if enabled else off_verb} {unit_id}（新开对话生效）"
    return out
