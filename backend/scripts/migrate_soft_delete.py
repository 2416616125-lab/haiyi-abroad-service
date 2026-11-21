"""为业务表补充软删除字段（幂等）。

用法：在 backend 目录执行 `python3 scripts/migrate_soft_delete.py`
- 已存在的表只追加 is_deleted / deleted_at 两列，不改动原有数据；
- 重复执行不会报错。
"""

import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "yuejiao_service.db"

TABLES = (
    "crm_lead",
    "student_score",
    "student_feedback_ticket",
    "event_registration",
    "event_lecture",
    "course_project",
    "employee_profile",
    "student_profile",
)


def columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}


def main() -> None:
    conn = sqlite3.connect(DB_PATH)
    try:
        for table in TABLES:
            existing = columns(conn, table)
            if not existing:
                print(f"跳过 {table}：表不存在")
                continue
            added = []
            if "is_deleted" not in existing:
                conn.execute(
                    f"ALTER TABLE {table} ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0"
                )
                added.append("is_deleted")
            if "deleted_at" not in existing:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN deleted_at TEXT")
                added.append("deleted_at")
            if added:
                conn.execute(
                    f"CREATE INDEX IF NOT EXISTS idx_{table}_deleted ON {table}(is_deleted)"
                )
            print(f"{table}: {'新增 ' + ', '.join(added) if added else '已存在，无需变更'}")
        conn.commit()
        print("迁移完成")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
