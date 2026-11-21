"""为学生档案补充「请假/反馈已读时间」（幂等）。

用法：在 backend 目录执行 `python3 scripts/migrate_apps_viewed.py`
- 只在 student_profile 上追加 leaves_viewed_at / feedback_viewed_at 两列；
- 已有数据不动，NULL 表示学员从未查看过，历史进度会算作「新进度」；
- 重复执行不会报错。
"""

import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "yuejiao_service.db"

TABLE = "student_profile"
COLUMNS = ("leaves_viewed_at", "feedback_viewed_at")


def columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}


def main() -> None:
    conn = sqlite3.connect(DB_PATH)
    try:
        existing = columns(conn, TABLE)
        if not existing:
            print(f"跳过 {TABLE}：表不存在")
            return
        added = []
        for column in COLUMNS:
            if column not in existing:
                conn.execute(f"ALTER TABLE {TABLE} ADD COLUMN {column} TEXT")
                added.append(column)
        conn.commit()
        print(f"{TABLE}: {'新增 ' + ', '.join(added) if added else '已存在，无需变更'}")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
