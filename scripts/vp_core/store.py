"""SQLite WAL 索引存储、UI 偏好持久化与知识/停车位 CRUD 逻辑。"""

from __future__ import annotations

import datetime as dt
import sqlite3
import time
import uuid
from typing import Any

from . import obsidian, state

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

# 进程级已初始化库缓存：避免每次工具调用重复执行建表 DDL 与 WAL 模式探测
_INITIALIZED_DBS: set[str] = set()


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def connect(*, enable_wal: bool = False) -> sqlite3.Connection:
    p = state.db_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(p, timeout=10.0)
    conn.row_factory = sqlite3.Row
    if enable_wal:
        conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA busy_timeout=5000;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    return conn


def init_db() -> None:
    p = state.db_path()
    key = str(p.resolve())
    if key in _INITIALIZED_DBS and p.exists():
        return
    with connect(enable_wal=True) as conn:
        conn.executescript(SCHEMA_SQL)
        cnt = conn.execute("SELECT COUNT(*) AS c FROM items").fetchone()["c"]
    _INITIALIZED_DBS.add(key)
    if cnt == 0 and state.vault_exists():
        sync_obsidian(force=True)


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {k: row[k] for k in row.keys()}


def sync_obsidian(*, force: bool = False) -> dict[str, Any]:
    vd = state.vault_dir()
    if vd is None or not vd.exists():
        raise ValueError("尚未配置 Obsidian Vault 目录，可在 settings.json 中设置 vault_dir")

    fingerprint = obsidian.vault_fingerprint()
    revision = obsidian.parking_revision()

    # 非强制同步时，若 Vault 文件元数据指纹未变且库中已有同步记录，直接零写盘短路返回
    if not force and fingerprint:
        with connect() as conn:
            fp_row = conn.execute("SELECT value FROM meta WHERE key='last_sync_fingerprint'").fetchone()
            if fp_row and str(fp_row["value"]) == fingerprint:
                total = int(conn.execute("SELECT COUNT(*) AS c FROM items").fetchone()["c"])
                if total > 0:
                    ts_row = conn.execute("SELECT value FROM meta WHERE key='last_synced_at'").fetchone()
                    open_parking_ids = [
                        str(r["id"])
                        for r in conn.execute(
                            "SELECT id FROM items WHERE kind='parking' AND status!='done' ORDER BY code ASC"
                        ).fetchall()
                    ]
                    return {
                        "imported": 0,
                        "total": total,
                        "synced_at": str(ts_row["value"]) if ts_row else "",
                        "revision": revision,
                        "open_parking_ids": open_parking_ids,
                        "skipped": True,
                    }

    seed = obsidian.load_obsidian_seed()
    now_str = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    seed_ids = {it["id"] for it in seed}
    with connect() as conn:
        # 停车位同步时保留面板内指定的分类(category)与关联链接(url)，避免重开自动同步误覆盖
        conn.executemany(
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
            [
                (
                    it["id"], it["code"], it["kind"], it["title"], it["subtitle"],
                    it["status"], it["priority"], it["category"], it["summary"],
                    it["url"], it["source_note"], it["updated_at"],
                )
                for it in seed
            ],
        )
        existing_sourced = [
            r["id"]
            for r in conn.execute("SELECT id FROM items WHERE source_note IS NOT NULL").fetchall()
        ]
        stale_ids = [sid for sid in existing_sourced if sid not in seed_ids]
        if stale_ids:
            ph = ",".join("?" for _ in stale_ids)
            conn.execute(f"DELETE FROM items WHERE id IN ({ph})", stale_ids)
        conn.executemany(
            "INSERT INTO meta(key, value) VALUES(?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [
                ("last_synced_at", now_str),
                ("last_sync_fingerprint", fingerprint),
            ],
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
        "skipped": False,
    }


def get_ui_prefs() -> dict[str, str]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT key, value FROM meta WHERE key IN ('ui:scene_theme', 'ui:color_theme')"
        ).fetchall()
    kv = {str(r["key"]): str(r["value"]) for r in rows}
    scene = kv.get("ui:scene_theme", "garage")
    color = kv.get("ui:color_theme", "")
    return {
        "scene_theme": scene if scene in state.VALID_SCENE_THEMES else "garage",
        "color_theme": color if color in state.VALID_COLOR_THEMES else "",
    }


def set_ui_prefs(args: dict[str, Any]) -> dict[str, str]:
    updates: list[tuple[str, str]] = []
    if "scene_theme" in args and args["scene_theme"] is not None:
        scene = str(args["scene_theme"]).strip()
        if scene not in state.VALID_SCENE_THEMES:
            raise ValueError(f"非法场景主题: {scene}")
        updates.append(("ui:scene_theme", scene))
    if "color_theme" in args and args["color_theme"] is not None:
        color = str(args["color_theme"]).strip()
        if color not in state.VALID_COLOR_THEMES:
            raise ValueError(f"非法昼夜主题: {color}")
        updates.append(("ui:color_theme", color))
    if updates:
        with connect() as conn:
            for k, v in updates:
                conn.execute(
                    "INSERT INTO meta(key, value) VALUES(?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                    (k, v),
                )
    return get_ui_prefs()


def get_health() -> dict[str, Any]:
    with connect() as conn:
        total = int(conn.execute("SELECT COUNT(*) AS c FROM items").fetchone()["c"])
    vd = state.vault_dir()
    prefs = get_ui_prefs()
    return {
        "ok": True,
        "db_path": str(state.db_path()),
        "total_items": total,
        "obsidian_connected": state.vault_exists(),
        "vault_dir": str(vd) if vd else "",
        "settings_path": str(state.settings_path()),
        "scene_theme": prefs["scene_theme"],
        "color_theme": prefs["color_theme"],
    }


def get_overview() -> dict[str, Any]:
    with connect() as conn:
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
    by_kind = {k: counts.get(k, 0) for k in state.VALID_KINDS}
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
        like = f"%{_escape_like(q)}%"
        clauses.append(
            "(title LIKE ? ESCAPE '\\' OR subtitle LIKE ? ESCAPE '\\' "
            "OR category LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\')"
        )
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
    with connect() as conn:
        rows = conn.execute(f"SELECT * FROM items {where} ORDER BY {order_sql}", params).fetchall()
    items = [_row_to_dict(r) for r in rows]
    return {"items": items, "total": len(items)}


def _refresh_vault_fingerprint(conn: sqlite3.Connection) -> None:
    """本端主动写回 Obsidian 后同步刷新指纹，防止随后的增量轮询误判为外部变动。"""
    fp = obsidian.vault_fingerprint()
    if fp:
        conn.execute(
            "INSERT INTO meta(key, value) VALUES('last_sync_fingerprint', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (fp,),
        )


def create_item(args: dict[str, Any]) -> dict[str, Any]:
    kind = str(args.get("kind") or "")
    if kind not in state.VALID_KINDS:
        raise ValueError(f"非法类型: {kind}")
    title = str(args.get("title") or "").strip()
    if len(title) < 2 or len(title) > 120:
        raise ValueError("标题需在 2~120 字之间")
    status = str(args.get("status") or "open")
    if status not in state.VALID_STATUSES:
        raise ValueError(f"非法状态: {status}")
    priority = str(args.get("priority") or "P1")
    if priority not in state.VALID_PRIORITIES:
        raise ValueError(f"非法优先级: {priority}")
    category = str(args.get("category") or "灵感停车位").strip()[:40]
    subtitle = str(args.get("subtitle") or ("已归档" if kind == "parking" and status == "done" else category)).strip()[:80]
    summary = str(args.get("summary") or "").strip()[:600]
    url = state.clean_url(args.get("url"))
    today = dt.date.today().isoformat()

    pk_file = state.parking_file()
    if kind == "parking" and pk_file and pk_file.exists():
        # 持锁分配编号 + 写 SQLite + 原子写 Obsidian：若写回失败则自动回滚 SQLite 事务，消除并发撞号与双写不一致
        with state.file_lock(pk_file):
            with connect() as conn:
                num = obsidian.next_parking_num(conn)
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
                    "source_note": state.parking_rel_path(),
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
                obsidian.upsert_parking_in_obsidian_unlocked(item, content_changed=True)
                _refresh_vault_fingerprint(conn)
        return item

    with connect() as conn:
        seq = int(conn.execute("SELECT COUNT(*) AS c FROM items WHERE kind=?", (kind,)).fetchone()["c"]) + 1
        item = {
            "id": f"{kind}-{uuid.uuid4().hex[:8]}",
            "code": f"{state.CODE_PREFIX[kind]}-{seq:02d}",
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
        if args["status"] not in state.VALID_STATUSES:
            raise ValueError(f"非法状态: {args['status']}")
        updates["status"] = args["status"]
    if "priority" in args and args["priority"] is not None:
        if args["priority"] not in state.VALID_PRIORITIES:
            raise ValueError(f"非法优先级: {args['priority']}")
        updates["priority"] = args["priority"]
    if "category" in args and args["category"] is not None:
        updates["category"] = str(args["category"]).strip()[:40]
    if "summary" in args and args["summary"] is not None:
        updates["summary"] = str(args["summary"]).strip()[:600]
    if "url" in args:
        updates["url"] = state.clean_url(args["url"])

    with connect() as conn:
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

    if after["kind"] == "parking" and after.get("source_note") == state.parking_rel_path():
        content_changed = (
            after["title"] != before["title"] or after["summary"] != before["summary"]
        )
        if content_changed or after["status"] != before["status"]:
            if obsidian.upsert_parking_in_obsidian(after, content_changed=content_changed):
                with connect() as conn:
                    _refresh_vault_fingerprint(conn)
    return after


def delete_item(args: dict[str, Any]) -> dict[str, Any]:
    item_id = str(args.get("id") or "").strip()
    with connect() as conn:
        row = conn.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone()
        if not row:
            raise ValueError(f"未找到条目: {item_id}")
        item = _row_to_dict(row)
        conn.execute("DELETE FROM items WHERE id=?", (item_id,))
    if item["kind"] == "parking" and item.get("source_note") == state.parking_rel_path():
        num = obsidian.extract_pk_num(item)
        if num and obsidian.delete_parking_from_obsidian([num]):
            with connect() as conn:
                _refresh_vault_fingerprint(conn)
    return {"deleted": True, "id": item_id}


def batch_items(args: dict[str, Any]) -> dict[str, Any]:
    ids = [str(x) for x in (args.get("ids") or []) if str(x).strip()]
    action = str(args.get("action") or "")
    if not ids or action not in state.VALID_BATCH_ACTIONS:
        raise ValueError("批处理参数非法")
    placeholders = ",".join("?" for _ in ids)
    today = dt.date.today().isoformat()
    with connect() as conn:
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
            pk_sub = "已归档" if st == "done" else "待推进支线"
            cur = conn.execute(
                f"UPDATE items SET status=?, updated_at=?, "
                f"subtitle=CASE WHEN kind='parking' THEN ? ELSE subtitle END "
                f"WHERE id IN ({placeholders})",
                [st, today, pk_sub, *ids],
            )
            affected = cur.rowcount
            after_rows = [
                _row_to_dict(r)
                for r in conn.execute(f"SELECT * FROM items WHERE id IN ({placeholders})", ids).fetchall()
            ]

    pk_rel = state.parking_rel_path()
    synced_obsidian = False
    if action == "delete":
        pk_nums = [
            n
            for it in before_rows
            if it["kind"] == "parking" and it.get("source_note") == pk_rel
            for n in [obsidian.extract_pk_num(it)]
            if n
        ]
        if pk_nums:
            synced_obsidian = obsidian.delete_parking_from_obsidian(pk_nums)
    else:
        parking_rows = [
            it for it in after_rows if it["kind"] == "parking" and it.get("source_note") == pk_rel
        ]
        if parking_rows:
            synced_obsidian = obsidian.batch_upsert_parking_in_obsidian(parking_rows, content_changed=False)
    if synced_obsidian:
        with connect() as conn:
            _refresh_vault_fingerprint(conn)
    return {"affected": affected}
