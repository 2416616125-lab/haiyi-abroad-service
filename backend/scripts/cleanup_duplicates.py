"""清理重复提交产生的数据。

三类重复：

1. 心理预警：同一学生、同一风险等级的待介入预警只保留一条。
   同一句话反复提交（或助手重试）会各开一条，导致看板条数虚高。
   保最早的一条，原因/分数/时间更新为最近一次，其余删除。
2. 反馈工单：同一学生、内容完全相同且都未处理的，保留最早一条，其余软删除。
3. 客户线索：同一手机号的重复留资，保留进展最靠后的一条，其余软删除。

默认只打印计划，加 ``--apply`` 才真正写库；执行前自动备份数据库到 data/backups/。

用法::

    cd backend
    python3 scripts/cleanup_duplicates.py            # 预览
    python3 scripts/cleanup_duplicates.py --apply    # 执行

"""

from __future__ import annotations

import argparse
import shutil
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "yuejiao_service.db"
BACKUP_DIR = DB_PATH.parent / "backups"

_LEVEL_WEIGHT = {"LOW": 1, "MEDIUM": 2, "HIGH": 3}


def _backup() -> Path:
    BACKUP_DIR.mkdir(exist_ok=True)
    target = BACKUP_DIR / f"yuejiao_service_{datetime.now():%Y%m%d_%H%M%S}.db"
    shutil.copy2(DB_PATH, target)
    return target


def _plan_psych_alerts(conn: sqlite3.Connection) -> list[dict]:
    """按学生合并待介入预警：保留最早一条，其余删除。"""
    rows = conn.execute(
        "SELECT id, student_id, risk_level, risk_score, status, created_at, "
        "       assigned_teacher_id, trigger_reason "
        "FROM student_psych_alert WHERE status = 'OPEN' ORDER BY student_id, created_at, id"
    ).fetchall()
    groups: dict[int, list[sqlite3.Row]] = {}
    for row in rows:
        groups.setdefault(row["student_id"], []).append(row)

    plan = []
    for student_id, items in groups.items():
        if len(items) < 2:
            continue
        keep = items[0]
        latest = max(items, key=lambda r: (r["created_at"] or "", r["id"]))
        worst = max(items, key=lambda r: _LEVEL_WEIGHT.get(r["risk_level"], 0))
        drop = [r["id"] for r in items if r["id"] != keep["id"]]
        plan.append({
            "student_id": student_id,
            "keep": keep["id"],
            "drop": drop,
            "reason": latest["trigger_reason"],
            "score": max(r["risk_score"] for r in items),
            "level": worst["risk_level"],
            "updated_at": latest["created_at"],
            "teacher": next((r["assigned_teacher_id"] for r in reversed(items) if r["assigned_teacher_id"]), None),
        })
    return plan


def _plan_tickets(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute(
        "SELECT id, student_id, content, status, is_deleted, created_at "
        "FROM student_feedback_ticket WHERE is_deleted = 0 ORDER BY created_at, id"
    ).fetchall()
    groups: dict[tuple[int, str], list[sqlite3.Row]] = {}
    for row in rows:
        key = (row["student_id"], (row["content"] or "").strip())
        groups.setdefault(key, []).append(row)

    plan = []
    for (student_id, content), items in groups.items():
        if len(items) < 2:
            continue
        # 已经处理过的保留下来，避免把有回复的工单删掉。
        keep = next((r for r in items if r["status"] != "PENDING"), items[0])
        plan.append({
            "student_id": student_id,
            "keep": keep["id"],
            "drop": [r["id"] for r in items if r["id"] != keep["id"]],
            "content": content[:24],
        })
    return plan


def _plan_leads(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute(
        "SELECT id, customer_name, contact_phone, status, created_at, updated_at "
        "FROM crm_lead WHERE is_deleted = 0 AND contact_phone IS NOT NULL "
        "ORDER BY created_at, id"
    ).fetchall()
    groups: dict[str, list[sqlite3.Row]] = {}
    for row in rows:
        phone = (row["contact_phone"] or "").strip()
        if phone:
            groups.setdefault(phone, []).append(row)

    order = {"SIGNED": 3, "FOLLOWING_UP": 2, "NEW": 1, "LOST": 0}
    plan = []
    for phone, items in groups.items():
        if len(items) < 2:
            continue
        keep = max(items, key=lambda r: (order.get(r["status"], 0), r["updated_at"] or ""))
        plan.append({
            "phone": phone,
            "customer": keep["customer_name"],
            "keep": keep["id"],
            "drop": [r["id"] for r in items if r["id"] != keep["id"]],
        })
    return plan


def main() -> None:
    parser = argparse.ArgumentParser(description="清理重复提交数据")
    parser.add_argument("--apply", action="store_true", help="真正写库（默认只预览）")
    args = parser.parse_args()

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row

    alerts = _plan_psych_alerts(conn)
    tickets = _plan_tickets(conn)
    leads = _plan_leads(conn)

    print("== 心理预警 ==")
    for item in alerts:
        print(f"  学生 {item['student_id']}：保留 #{item['keep']}，删除 {item['drop']}"
              f"（原因更新为「{item['reason'][:20]}」，{item['score']} 分 {item['level']}）")
    print("== 反馈工单 ==")
    for item in tickets:
        print(f"  学生 {item['student_id']}「{item['content']}」：保留 #{item['keep']}，软删除 {item['drop']}")
    print("== 客户线索 ==")
    for item in leads:
        print(f"  {item['customer']} {item['phone']}：保留 #{item['keep']}，软删除 {item['drop']}")

    total = sum(len(i["drop"]) for i in alerts) + sum(len(i["drop"]) for i in tickets) + sum(len(i["drop"]) for i in leads)
    if not total:
        print("没有需要清理的重复数据")
        return
    if not args.apply:
        print(f"\n预览模式：共 {total} 条待处理，加 --apply 执行")
        return

    backup = _backup()
    print(f"\n已备份到 {backup}")
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S.%f")
    with conn:
        for item in alerts:
            conn.execute(
                "UPDATE student_psych_alert SET trigger_reason = ?, risk_score = ?, risk_level = ?, "
                "updated_at = ?, assigned_teacher_id = COALESCE(assigned_teacher_id, ?) WHERE id = ?",
                (item["reason"], item["score"], item["level"], item["updated_at"], item["teacher"], item["keep"]),
            )
            conn.executemany("DELETE FROM student_psych_alert WHERE id = ?", [(i,) for i in item["drop"]])
        for item in tickets:
            conn.executemany(
                "UPDATE student_feedback_ticket SET is_deleted = 1, deleted_at = ? WHERE id = ?",
                [(now, i) for i in item["drop"]],
            )
        for item in leads:
            conn.executemany(
                "UPDATE crm_lead SET is_deleted = 1, deleted_at = ? WHERE id = ?",
                [(now, i) for i in item["drop"]],
            )
    print(f"已清理 {total} 条重复数据")

    counts = conn.execute(
        "SELECT (SELECT COUNT(*) FROM student_psych_alert WHERE status='OPEN') AS alerts,"
        "       (SELECT COUNT(*) FROM student_feedback_ticket WHERE is_deleted=0) AS tickets,"
        "       (SELECT COUNT(*) FROM crm_lead WHERE is_deleted=0) AS leads"
    ).fetchone()
    print(f"剩余：待介入预警 {counts['alerts']} 条、工单 {counts['tickets']} 条、线索 {counts['leads']} 条")
    conn.close()


if __name__ == "__main__":
    main()
