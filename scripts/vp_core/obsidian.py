"""Obsidian Vault 解析与停车位双向原子写回（知识库三类保持严格只读）。"""

from __future__ import annotations

import datetime as dt
import hashlib
import re
import sqlite3
from typing import Any

from . import state

PARKING_ACTIVE_HEADER = "## 本机工程与技术支线"
PARKING_DONE_HEADER = "## 已消化归档"
PARKING_LINE_RE = re.compile(r"^(\s*-\s+\[)( |x|X)(\]\s+\*\*#(\d+)\*\*\s+)(.+)$")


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


def extract_pk_num(item: dict[str, Any]) -> str | None:
    for field in (item.get("code") or "", item.get("id") or ""):
        m = re.search(r"(\d+)$", str(field))
        if m:
            return m.group(1).zfill(2)
    return None


def _format_parking_line(
    num: str,
    done: bool,
    title: str,
    summary: str,
    preserve_body: str | None = None,
) -> str:
    box = "x" if done else " "
    if preserve_body is not None:
        return f"- [{box}] **#{num}** {preserve_body}"
    body = f"{title}：{summary}" if summary else title
    return f"- [{box}] **#{num}** {body}"


def _insert_under_section(lines: list[str], header: str, new_line: str) -> list[str]:
    out = list(lines)
    sec_idx = None
    for i, ln in enumerate(out):
        if ln.strip() == header:
            sec_idx = i
            break
    if sec_idx is None:
        if out and out[-1].strip():
            out.append("")
        out.extend([header, "", new_line])
        return out

    end_idx = len(out)
    for i in range(sec_idx + 1, len(out)):
        if out[i].startswith("## "):
            end_idx = i
            break

    last_item = None
    for i in range(sec_idx + 1, end_idx):
        if out[i].lstrip().startswith("- "):
            last_item = i
    if last_item is not None:
        out.insert(last_item + 1, new_line)
    else:
        insert_at = sec_idx + 1
        while insert_at < end_idx and not out[insert_at].strip():
            insert_at += 1
        out.insert(insert_at, new_line)
    return out


def next_parking_num(conn: sqlite3.Connection) -> str:
    nums = [0]
    for row in conn.execute("SELECT code FROM items WHERE kind='parking'").fetchall():
        m = re.search(r"(\d+)$", str(row["code"]))
        if m:
            nums.append(int(m.group(1)))
    pk_file = state.parking_file()
    if pk_file and pk_file.exists():
        for line in pk_file.read_text(encoding="utf-8").splitlines():
            m = PARKING_LINE_RE.match(line)
            if m:
                nums.append(int(m.group(4)))
    return f"{max(nums) + 1:02d}"


def _apply_parking_upsert_lines(
    lines: list[str],
    item: dict[str, Any],
    content_changed: bool,
) -> list[str]:
    num = extract_pk_num(item)
    if not num:
        return lines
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

    out = list(lines)
    if existing_idx is not None:
        if existing_section == target_header:
            out[existing_idx] = new_line
        else:
            out.pop(existing_idx)
            out = _insert_under_section(out, target_header, new_line)
    else:
        out = _insert_under_section(out, target_header, new_line)
    return out


def upsert_parking_in_obsidian_unlocked(item: dict[str, Any], content_changed: bool) -> bool:
    """要求调用方已持有 `state.file_lock(pk_file)`；用于新建条目时与编号分配共享临界区。"""
    pk_file = state.parking_file()
    if not pk_file or not pk_file.exists():
        return False
    if not extract_pk_num(item):
        return False
    raw = pk_file.read_text(encoding="utf-8")
    had_trailing_nl = raw.endswith("\n")
    lines = _apply_parking_upsert_lines(raw.splitlines(), item, content_changed)
    lines = _update_frontmatter_date(lines, dt.date.today().isoformat())
    rendered = "\n".join(lines) + ("\n" if had_trailing_nl else "")
    state.atomic_write_text(pk_file, rendered)
    return True


def batch_upsert_parking_in_obsidian(items: list[dict[str, Any]], content_changed: bool = False) -> bool:
    """将多条停车位变更合并为单次加锁、单次解析与单次原子 fsync 写回 Obsidian。"""
    pk_file = state.parking_file()
    if not items or not pk_file or not pk_file.exists():
        return False
    valid = [it for it in items if extract_pk_num(it)]
    if not valid:
        return False
    with state.file_lock(pk_file):
        raw = pk_file.read_text(encoding="utf-8")
        had_trailing_nl = raw.endswith("\n")
        lines = raw.splitlines()
        for it in valid:
            lines = _apply_parking_upsert_lines(lines, it, content_changed)
        lines = _update_frontmatter_date(lines, dt.date.today().isoformat())
        rendered = "\n".join(lines) + ("\n" if had_trailing_nl else "")
        state.atomic_write_text(pk_file, rendered)
        return True


def upsert_parking_in_obsidian(item: dict[str, Any], content_changed: bool) -> bool:
    """将单条停车位变更原子写回 Obsidian 停车位 Markdown；仅状态变更时完整保留原行反引号与措辞。"""
    return batch_upsert_parking_in_obsidian([item], content_changed=content_changed)


def delete_parking_from_obsidian(nums: list[str]) -> bool:
    pk_file = state.parking_file()
    if not nums or not pk_file or not pk_file.exists():
        return False
    num_set = {n.zfill(2) for n in nums if n}
    with state.file_lock(pk_file):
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
        state.atomic_write_text(pk_file, rendered)
        return True


def _split_parking_title_summary(raw_text: str, done: bool) -> tuple[str, str]:
    """稳健拆分停车位标题与备注：正确处理多组括号与尾部归档日期，杜绝截断或错配半边括号。"""
    text = raw_text.strip()
    date_note = ""
    dm = re.search(r"\s*[（(](\d{4}-\d{2}-\d{2})[）)]\s*$", text)
    if dm:
        date_note = dm.group(1)
        text = text[: dm.start()].strip()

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
            return state.strip_md_code(s)[:180]
    return ""


def load_obsidian_seed() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    vd = state.vault_dir()
    if vd is None or not vd.exists():
        return items
    paths = state.vault_paths()
    today = dt.date.today().isoformat()

    pk_rel = paths["parking"]
    pk_file = vd / pk_rel
    if pk_file.exists():
        fm, body = state.parse_frontmatter(pk_file.read_text(encoding="utf-8"))
        updated = fm.get("updated") or today
        for line in body.splitlines():
            m = PARKING_LINE_RE.match(line)
            if not m:
                continue
            done = m.group(2).lower() == "x"
            num = m.group(4).zfill(2)
            raw_text = state.strip_md_code(m.group(5))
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
            fm, body = state.parse_frontmatter(p.read_text(encoding="utf-8"))
            if fm.get("type") and fm.get("type") != "blacklist":
                continue
            alt_url = fm.get("alt_url") or fm.get("url") or ""
            detail = (
                f"{fm.get('detail', '')} 免费替代：{fm.get('alternative', '')}".strip()
                if fm.get("detail")
                else _first_body_excerpt(body)
            )
            items.append(
                {
                    "id": f"seed-bl-{fm.get('id') or idx}",
                    "code": f"BL-{idx:02d}",
                    "kind": "blacklist",
                    "title": fm.get("name") or fm.get("title") or p.stem,
                    "subtitle": fm.get("price_or_risk") or fm.get("severity") or fm.get("category") or "避雷红线",
                    "status": "guarded",
                    "priority": fm.get("priority") if fm.get("priority") in state.VALID_PRIORITIES else "P0",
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
            fm, body = state.parse_frontmatter(p.read_text(encoding="utf-8"))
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
                    "priority": fm.get("priority") if fm.get("priority") in state.VALID_PRIORITIES else "P1",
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
            fm, body = state.parse_frontmatter(p.read_text(encoding="utf-8"))
            if fm.get("type") and fm.get("type") != "resource":
                continue
            featured = fm.get("featured", "").lower() == "true"
            u = fm.get("url") or ""
            prio = fm.get("priority") if fm.get("priority") in state.VALID_PRIORITIES else ("P1" if featured else "P2")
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


def parking_revision() -> str:
    p = state.parking_file()
    if not p or not p.exists():
        return ""
    st = p.stat()
    return f"{st.st_mtime_ns}:{st.st_size}"


def vault_fingerprint() -> str:
    """仅通过 stat() 计算受管 Obsidian 路径的元数据指纹（零文件内容读盘），供增量同步快速短路。"""
    vd = state.vault_dir()
    if vd is None or not vd.exists():
        return ""
    paths = state.vault_paths()
    h = hashlib.sha256()
    pk_file = vd / paths["parking"]
    if pk_file.exists():
        st = pk_file.stat()
        h.update(f"pk:{paths['parking']}:{st.st_mtime_ns}:{st.st_size}\n".encode("utf-8"))
    for key in ("blacklist", "pitfalls", "resources"):
        rel = paths[key]
        d = vd / rel
        if not d.exists():
            continue
        for p in sorted(d.glob("*.md"), key=lambda x: x.name.lower()):
            st = p.stat()
            h.update(f"{key}:{rel}/{p.name}:{st.st_mtime_ns}:{st.st_size}\n".encode("utf-8"))
    return h.hexdigest()[:24]
