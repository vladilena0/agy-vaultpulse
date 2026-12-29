#!/usr/bin/env python3
"""Self-contained E2E regression tests for VaultPulse MCP App server.

Zero host-specific dependencies: uses the bundled `examples/sample-vault/` fixture
and isolated temporary directories so tests run identically locally and in CI.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SERVER_PY = ROOT / "scripts" / "server.py"
SAMPLE_VAULT = ROOT / "examples" / "sample-vault"


class VaultPulseServerE2ETest(unittest.TestCase):
    def _spawn(
        self,
        data_dir: Path,
        config_dir: Path,
        vault_dir: Path | None = None,
    ) -> tuple[subprocess.Popen[str], list[int]]:
        cmd = [
            "python3", "-B", "-X", "utf8", str(SERVER_PY),
            "--data-dir", str(data_dir),
            "--config-dir", str(config_dir),
        ]
        if vault_dir is not None:
            cmd.extend(["--vault-dir", str(vault_dir)])
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        rid = [0]
        self._rpc(proc, rid, "initialize", {
            "protocolVersion": "2025-11-25",
            "capabilities": {},
            "clientInfo": {"name": "unittest", "version": "1"},
        })
        return proc, rid

    def _close(self, proc: subprocess.Popen[str]) -> None:
        if proc.stdin:
            proc.stdin.close()
        proc.wait(timeout=5)
        if proc.stdout:
            proc.stdout.close()
        if proc.stderr:
            proc.stderr.close()

    def _rpc(
        self,
        proc: subprocess.Popen[str],
        rid: list[int],
        method: str,
        params: dict | None = None,
    ) -> dict:
        assert proc.stdin and proc.stdout
        rid[0] += 1
        req: dict = {"jsonrpc": "2.0", "id": rid[0], "method": method}
        if params is not None:
            req["params"] = params
        proc.stdin.write(json.dumps(req, ensure_ascii=False) + "\n")
        proc.stdin.flush()
        resp = json.loads(proc.stdout.readline())
        self.assertNotIn("error", resp, f"RPC error on {method}: {resp}")
        return resp["result"]

    def _call(
        self,
        proc: subprocess.Popen[str],
        rid: list[int],
        name: str,
        args: dict | None = None,
    ) -> dict:
        return self._rpc(proc, rid, "tools/call", {"name": name, "arguments": args or {}})

    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="vp-oss-test-"))
        self.data_dir = self.tmp / "data"
        self.vault_dir = self.tmp / "vault"
        self.config_dir = self.tmp / "config"
        self.config_dir.mkdir(parents=True, exist_ok=True)
        shutil.copytree(SAMPLE_VAULT, self.vault_dir)

        (self.config_dir / "skills" / "tdd-loop").mkdir(parents=True)
        (self.config_dir / "skills" / "tdd-loop" / "SKILL.md").write_text(
            "---\nname: tdd-loop\ndescription: Red-green-refactor TDD workflow\n---\n",
            encoding="utf-8",
        )
        for kid, sk in (("kit-frontend", "frontend-studio"), ("kit-backend", "rust-pro")):
            pdir = self.config_dir / "plugins" / kid
            (pdir / "skills" / sk).mkdir(parents=True)
            (pdir / "plugin.json").write_text(
                json.dumps({"name": kid, "description": f"{kid} bundle", "disabled": True}),
                encoding="utf-8",
            )
            (pdir / "skills" / sk / "SKILL.md").write_text(
                f"---\nname: {sk}\ndescription: {sk} skill\n---\n",
                encoding="utf-8",
            )
        (self.config_dir / "config.json").write_text(json.dumps({
            "plugins": {
                "vaultpulse": {"enabled": True},
                "context7": {"enabled": False, "installedFrom": {"id": "official/context7"}},
                "stitch": {"enabled": False},
            },
            "userSettings": {"fontSize": 16},
        }), encoding="utf-8")
        (self.config_dir / "mcp_config.json").write_text(json.dumps({
            "mcpServers": {
                "chrome-devtools": {"command": "npx", "args": ["-y", "chrome-devtools-mcp@latest"]},
                "custom-user-mcp": {"command": "echo"},
            }
        }), encoding="utf-8")

        self.proc, self.rid = self._spawn(self.data_dir, self.config_dir, self.vault_dir)

    def tearDown(self) -> None:
        self._close(self.proc)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_visibility_and_entrypoints(self) -> None:
        tools = self._rpc(self.proc, self.rid, "tools/list")["tools"]
        model_tools = [
            t["name"]
            for t in tools
            if t.get("_meta", {}).get("ui", {}).get("visibility") != ["app"]
        ]
        self.assertEqual(model_tools, ["open_vaultpulse"])
        open_tool = next(t for t in tools if t["name"] == "open_vaultpulse")
        eps = {ep["type"]: ep for ep in open_tool["_meta"]["com.google.antigravity/ui"]["entrypoints"]}
        self.assertIn("aux_pane", eps)
        self.assertIn("global", eps)
        self.assertTrue(eps["aux_pane"].get("hideFloatingComposer"))

    def test_standalone_sqlite_mode_without_obsidian(self) -> None:
        solo_data = self.tmp / "solo-data"
        proc, rid = self._spawn(solo_data, self.config_dir, vault_dir=None)
        try:
            hl = self._call(proc, rid, "vp_health")["structuredContent"]
            self.assertTrue(hl["ok"])
            self.assertFalse(hl["obsidian_connected"])

            created = self._call(proc, rid, "vp_create_item", {
                "kind": "parking",
                "title": "Standalone task without Obsidian",
                "category": "前端设计",
            })["structuredContent"]
            self.assertIsNone(created["source_note"])

            res = self._call(proc, rid, "vp_create_item", {
                "kind": "resource",
                "title": "Tailwind CSS",
                "category": "UI",
                "url": "https://tailwindcss.com",
            })["structuredContent"]
            self.assertEqual(res["kind"], "resource")

            ov = self._call(proc, rid, "vp_overview")["structuredContent"]
            self.assertEqual(ov["open_parking"], 1)
            self.assertEqual(ov["by_kind"]["resource"], 1)
        finally:
            self._close(proc)

    def test_bidirectional_parking_lifecycle_and_readonly_guard(self) -> None:
        pk_md = self.vault_dir / "00-Dashboard/Parking-Lot.md"
        res_dir = self.vault_dir / "Toolbox/Resources"
        before_res = {p.name: p.read_text(encoding="utf-8") for p in res_dir.glob("*.md")}

        # Sample vault imports cleanly on cold start
        open_res = self._call(self.proc, self.rid, "open_vaultpulse")["structuredContent"]
        self.assertEqual(open_res["overview"]["open_parking"], 4)
        self.assertGreaterEqual(open_res["overview"]["by_kind"]["resource"], 1)
        self.assertGreaterEqual(open_res["overview"]["by_kind"]["blacklist"], 1)
        self.assertGreaterEqual(open_res["overview"]["by_kind"]["pitfall"], 1)

        created = self._call(self.proc, self.rid, "vp_create_item", {
            "kind": "parking",
            "title": "Verify bidirectional parking sync",
            "summary": "Write through to Markdown",
            "category": "前端设计",
        })["structuredContent"]
        num = created["code"].split("-")[1]
        self.assertIn(f"- [ ] **#{num}**", pk_md.read_text(encoding="utf-8"))

        self._call(self.proc, self.rid, "vp_patch_item", {"id": created["id"], "status": "done"})
        md_done = pk_md.read_text(encoding="utf-8")
        self.assertIn(f"- [x] **#{num}**", md_done)
        self.assertLess(md_done.index("## 已消化归档"), md_done.index(f"**#{num}**"))

        self._call(self.proc, self.rid, "vp_patch_item", {"id": created["id"], "status": "open"})
        md_open = pk_md.read_text(encoding="utf-8")
        self.assertIn(f"- [ ] **#{num}**", md_open)
        self.assertLess(md_open.index(f"**#{num}**"), md_open.index("## 已消化归档"))

        self._call(self.proc, self.rid, "vp_delete_item", {"id": created["id"]})
        self.assertNotIn(f"**#{num}**", pk_md.read_text(encoding="utf-8"))

        # Knowledge notes remain read-only
        after_res = {p.name: p.read_text(encoding="utf-8") for p in res_dir.glob("*.md")}
        self.assertEqual(before_res, after_res)

    def test_input_validation_blocks_xss_and_short_titles(self) -> None:
        r1 = self._call(self.proc, self.rid, "vp_create_item", {
            "kind": "parking", "title": "Valid title", "url": "javascript:alert(1)",
        })
        self.assertTrue(r1.get("isError"))
        r2 = self._call(self.proc, self.rid, "vp_create_item", {"kind": "parking", "title": "a"})
        self.assertTrue(r2.get("isError"))

    def test_dynamic_workbench_discovery_and_mcp_vault(self) -> None:
        st0 = self._call(self.proc, self.rid, "vp_workbench_state")["structuredContent"]
        kit_ids = [k["id"] for k in st0["kits"]]
        self.assertEqual(kit_ids, ["core", "kit-backend", "kit-frontend"])
        self.assertGreaterEqual(len(st0["recipes"]), 3)

        # Switch to minimal: disables kits, plugins, archives MCP servers cleanly into 0600 mcp_vault.json
        st_min = self._call(self.proc, self.rid, "vp_apply_mode", {"mode": "minimal"})["structuredContent"]
        self.assertEqual(st_min["active_mode"], "minimal")
        cfg = json.loads((self.config_dir / "config.json").read_text(encoding="utf-8"))
        mcp = json.loads((self.config_dir / "mcp_config.json").read_text(encoding="utf-8"))
        vault = json.loads((self.config_dir / "mcp_vault.json").read_text(encoding="utf-8"))
        self.assertEqual(cfg["userSettings"]["fontSize"], 16)
        self.assertEqual(cfg["plugins"]["context7"]["installedFrom"]["id"], "official/context7")
        self.assertFalse(cfg["plugins"]["kit-frontend"]["enabled"])
        self.assertNotIn("chrome-devtools", mcp["mcpServers"])
        self.assertIn("chrome-devtools", vault["mcpServers"])
        self.assertEqual((self.config_dir / "mcp_vault.json").stat().st_mode & 0o777, 0o600)

        # Restore chrome-devtools lossless from vault
        st_mcp = self._call(self.proc, self.rid, "vp_toggle_unit", {
            "id": "chrome-devtools", "kind": "mcp", "enabled": True,
        })["structuredContent"]
        self.assertEqual(st_mcp["active_mode"], "custom")
        mcp2 = json.loads((self.config_dir / "mcp_config.json").read_text(encoding="utf-8"))
        self.assertEqual(mcp2["mcpServers"]["chrome-devtools"]["args"], ["-y", "chrome-devtools-mcp@latest"])

        # Protected plugin cannot be disabled
        err = self._call(self.proc, self.rid, "vp_toggle_unit", {
            "id": "vaultpulse", "kind": "plugin", "enabled": False,
        })
        self.assertTrue(err.get("isError"))

    def test_custom_settings_still_discovers_disabled_extra_plugins_and_skills(self) -> None:
        custom_data = self.tmp / "custom-wb-data"
        custom_data.mkdir(parents=True, exist_ok=True)
        (custom_data / "settings.json").write_text(json.dumps({
            "workbench": {
                "protected_plugins": ["vaultpulse"],
                "kits": [{"id": "kit-frontend", "label": "Frontend", "domain": "frontend", "summary": "UI"}],
                "units": [],
                "modes": [{"id": "daily", "label": "Minimal", "summary": "Base", "kits": [], "plugins": [], "mcps": []}],
            }
        }), encoding="utf-8")

        extra_skill = self.config_dir / "plugins" / "disabled-figma" / "skills" / "figma-sync" / "SKILL.md"
        extra_skill.parent.mkdir(parents=True, exist_ok=True)
        extra_skill.write_text("---\nname: figma-sync\ndescription: >-\n  Sync Figma frames to CSS tokens.\n---\n", encoding="utf-8")
        (self.config_dir / "plugins" / "disabled-figma" / "plugin.json").write_text(
            json.dumps({"name": "disabled-figma", "displayName": "Figma Bridge", "description": "Design sync"}),
            encoding="utf-8",
        )
        cfg = json.loads((self.config_dir / "config.json").read_text(encoding="utf-8"))
        cfg.setdefault("plugins", {})["disabled-figma"] = {"enabled": False}
        (self.config_dir / "config.json").write_text(json.dumps(cfg), encoding="utf-8")

        proc, rid = self._spawn(custom_data, self.config_dir, vault_dir=None)
        try:
            st = self._call(proc, rid, "vp_workbench_state")["structuredContent"]
            extra_u = next((u for u in st["units"] if u["id"] == "disabled-figma"), None)
            self.assertIsNotNone(extra_u)
            self.assertEqual(extra_u["domain"], "extra")
            self.assertFalse(extra_u["enabled"])

            extra_kit = next((k for k in st["kits"] if k["id"] == "extra-skills"), None)
            self.assertIsNotNone(extra_kit)
            sk = next((s for s in extra_kit["skills"] if "figma-sync" in s["name"]), None)
            self.assertIsNotNone(sk)
            self.assertIn("Sync Figma frames", sk["summary"])

            st2 = self._call(proc, rid, "vp_toggle_unit", {
                "id": "disabled-figma", "kind": "plugin", "enabled": True,
            })["structuredContent"]
            self.assertTrue(any(u["id"] == "disabled-figma" and u["enabled"] for u in st2["units"]))
        finally:
            self._close(proc)

    def test_ui_prefs_persist_across_restarts(self) -> None:
        pref_data = self.tmp / "prefs-data"
        proc1, rid1 = self._spawn(pref_data, self.config_dir, vault_dir=None)
        try:
            hl0 = self._call(proc1, rid1, "vp_health")["structuredContent"]
            self.assertEqual(hl0["scene_theme"], "garage")
            self.assertEqual(hl0["color_theme"], "")

            saved = self._call(proc1, rid1, "vp_set_prefs", {
                "scene_theme": "postoffice",
                "color_theme": "dark",
            })["structuredContent"]
            self.assertEqual(saved["scene_theme"], "postoffice")
            self.assertEqual(saved["color_theme"], "dark")

            bad = self._call(proc1, rid1, "vp_set_prefs", {"scene_theme": "invalid"})
            self.assertTrue(bad.get("isError"))
        finally:
            self._close(proc1)

        # 模拟关闭重开 MCP App / 新进程启动：验证从 SQLite 稳定回读已选主题
        proc2, rid2 = self._spawn(pref_data, self.config_dir, vault_dir=None)
        try:
            hl1 = self._call(proc2, rid2, "vp_health")["structuredContent"]
            self.assertEqual(hl1["scene_theme"], "postoffice")
            self.assertEqual(hl1["color_theme"], "dark")
            op1 = self._call(proc2, rid2, "open_vaultpulse")["structuredContent"]
            self.assertEqual(op1["scene_theme"], "postoffice")
            self.assertEqual(op1["color_theme"], "dark")
        finally:
            self._close(proc2)

    def test_config_permissions_0600_and_markdown_mode_preserved(self) -> None:
        cfg_p = self.config_dir / "config.json"
        mcp_p = self.config_dir / "mcp_config.json"
        pk_p = self.vault_dir / "00-Dashboard/Parking-Lot.md"
        cfg_p.chmod(0o644)
        mcp_p.chmod(0o644)
        pk_p.chmod(0o644)

        self._call(self.proc, self.rid, "vp_apply_mode", {"mode": "minimal"})
        self._call(self.proc, self.rid, "vp_create_item", {
            "kind": "parking",
            "title": "Check markdown permission preserved",
            "category": "后端基建",
        })

        self.assertEqual(cfg_p.stat().st_mode & 0o777, 0o600)
        self.assertEqual(mcp_p.stat().st_mode & 0o777, 0o600)
        self.assertEqual((self.config_dir / "mcp_vault.json").stat().st_mode & 0o777, 0o600)
        self.assertEqual(pk_p.stat().st_mode & 0o777, 0o644)
        # 锁文件须收敛于 data_dir/locks，不得污染用户 Vault 或 config 目录
        self.assertEqual(list(self.vault_dir.rglob("*.vp.lock")), [])
        self.assertEqual(list(self.config_dir.rglob("*.vp.lock")), [])

    def test_apply_mode_respects_explicit_chrome_devtools_plugin(self) -> None:
        custom_data = self.tmp / "cdp-mode-data"
        custom_data.mkdir(parents=True, exist_ok=True)
        (custom_data / "settings.json").write_text(json.dumps({
            "workbench": {
                "protected_plugins": ["vaultpulse"],
                "kits": [],
                "units": [
                    {"id": "chrome-devtools-plugin", "label": "DevTools 技能", "domain": "frontend", "kind": "plugin", "summary": "7 skills"},
                ],
                "modes": [
                    {"id": "fe", "label": "前端", "summary": "FE", "kits": [], "plugins": ["chrome-devtools-plugin"], "mcps": []},
                ],
            }
        }), encoding="utf-8")
        cfg = json.loads((self.config_dir / "config.json").read_text(encoding="utf-8"))
        cfg.setdefault("plugins", {})["chrome-devtools-plugin"] = {"enabled": False}
        (self.config_dir / "config.json").write_text(json.dumps(cfg), encoding="utf-8")

        proc, rid = self._spawn(custom_data, self.config_dir, vault_dir=None)
        try:
            st = self._call(proc, rid, "vp_apply_mode", {"mode": "fe"})["structuredContent"]
            self.assertEqual(st["active_mode"], "fe")
            cfg_after = json.loads((self.config_dir / "config.json").read_text(encoding="utf-8"))
            self.assertTrue(cfg_after["plugins"]["chrome-devtools-plugin"]["enabled"])
        finally:
            self._close(proc)

    def test_batch_delete_parking_syncs_to_obsidian(self) -> None:
        pk_md = self.vault_dir / "00-Dashboard/Parking-Lot.md"
        a = self._call(self.proc, self.rid, "vp_create_item", {"kind": "parking", "title": "Batch del A"})["structuredContent"]
        b = self._call(self.proc, self.rid, "vp_create_item", {"kind": "parking", "title": "Batch del B"})["structuredContent"]
        num_a, num_b = a["code"].split("-")[1], b["code"].split("-")[1]
        self.assertIn(f"**#{num_a}**", pk_md.read_text(encoding="utf-8"))
        self.assertIn(f"**#{num_b}**", pk_md.read_text(encoding="utf-8"))

        res = self._call(self.proc, self.rid, "vp_batch", {"ids": [a["id"], b["id"]], "action": "delete"})["structuredContent"]
        self.assertEqual(res["affected"], 2)
        after_md = pk_md.read_text(encoding="utf-8")
        self.assertNotIn(f"**#{num_a}**", after_md)
        self.assertNotIn(f"**#{num_b}**", after_md)

    def test_obsidian_sync_fingerprint_short_circuit_and_force(self) -> None:
        pk_md = self.vault_dir / "00-Dashboard/Parking-Lot.md"
        # 冷启动 open_vaultpulse 已同步并写入指纹
        self._call(self.proc, self.rid, "open_vaultpulse")

        # 文件未变动：默认 sync 应走指纹短路
        s1 = self._call(self.proc, self.rid, "vp_sync_obsidian")["structuredContent"]
        self.assertTrue(s1["skipped"])
        self.assertEqual(s1["imported"], 0)

        # 手动强刷 force=True 必须执行全量解析
        s2 = self._call(self.proc, self.rid, "vp_sync_obsidian", {"force": True})["structuredContent"]
        self.assertFalse(s2["skipped"])
        self.assertGreater(s2["imported"], 0)

        # 外部修改 Markdown 文件后，无需 force 自动感知并增量解析
        orig = pk_md.read_text(encoding="utf-8")
        pk_md.write_text(orig + "\n- [ ] **#99** 外部新增待办条目\n", encoding="utf-8")
        s3 = self._call(self.proc, self.rid, "vp_sync_obsidian")["structuredContent"]
        self.assertFalse(s3["skipped"])
        self.assertIn("seed-pk-99", s3["open_parking_ids"])

    def test_batch_status_updates_parking_subtitle_and_syncs_obsidian(self) -> None:
        pk_md = self.vault_dir / "00-Dashboard/Parking-Lot.md"
        a = self._call(self.proc, self.rid, "vp_create_item", {"kind": "parking", "title": "Batch status A"})["structuredContent"]
        b = self._call(self.proc, self.rid, "vp_create_item", {"kind": "parking", "title": "Batch status B"})["structuredContent"]
        num_a, num_b = a["code"].split("-")[1], b["code"].split("-")[1]

        res = self._call(self.proc, self.rid, "vp_batch", {"ids": [a["id"], b["id"]], "action": "mark_done"})["structuredContent"]
        self.assertEqual(res["affected"], 2)
        items = self._call(self.proc, self.rid, "vp_list_items", {"kind": "parking", "status": "done"})["structuredContent"]["items"]
        by_id = {it["id"]: it for it in items}
        self.assertEqual(by_id[a["id"]]["subtitle"], "已归档")
        self.assertEqual(by_id[b["id"]]["subtitle"], "已归档")
        md_done = pk_md.read_text(encoding="utf-8")
        self.assertIn(f"- [x] **#{num_a}**", md_done)
        self.assertIn(f"- [x] **#{num_b}**", md_done)

        self._call(self.proc, self.rid, "vp_batch", {"ids": [a["id"]], "action": "mark_open"})
        reopened = self._call(self.proc, self.rid, "vp_list_items", {"kind": "parking", "status": "open"})["structuredContent"]["items"]
        a_open = next(it for it in reopened if it["id"] == a["id"])
        self.assertEqual(a_open["subtitle"], "待推进支线")
        self.assertIn(f"- [ ] **#{num_a}**", pk_md.read_text(encoding="utf-8"))

    def test_list_items_escapes_sql_like_wildcards(self) -> None:
        self._call(self.proc, self.rid, "vp_create_item", {
            "kind": "resource",
            "title": "100% Pure CSS_Grid",
            "category": "UI",
        })
        self._call(self.proc, self.rid, "vp_create_item", {
            "kind": "resource",
            "title": "Plain Flexbox Guide",
            "category": "UI",
        })
        by_pct = self._call(self.proc, self.rid, "vp_list_items", {"kind": "resource", "q": "%"})["structuredContent"]["items"]
        self.assertEqual([it["title"] for it in by_pct], ["100% Pure CSS_Grid"])
        by_under = self._call(self.proc, self.rid, "vp_list_items", {"kind": "resource", "q": "_Grid"})["structuredContent"]["items"]
        self.assertEqual([it["title"] for it in by_under], ["100% Pure CSS_Grid"])


if __name__ == "__main__":
    unittest.main()
