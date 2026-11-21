"""把请假状态约束扩展到 CANCELLED（幂等）。

用法：在 backend 目录执行 `python3 scripts/migrate_leave_cancelled.py`

SQLite 不支持直接修改 CHECK 约束，这里按官方推荐的「新建表 → 搬数据 → 换名」方式重建，
并保留索引与自增 id。已经包含 CANCELLED 时直接跳过，重复执行不会报错。
"""

import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "yuejiao_service.db"

CREATE_SQL = """
CREATE TABLE student_admin_service_new (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id      INTEGER NOT NULL,
    service_type    TEXT NOT NULL CHECK (service_type IN ('LEAVE', 'OTHER')),
    start_time      TEXT,
    end_time        TEXT,
    reason          TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    approver_id     INTEGER,
    approval_note   TEXT,
    approved_at     TEXT,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (start_time IS NULL OR end_time IS NULL OR start_time <= end_time),
    FOREIGN KEY (student_id) REFERENCES student_profile(id) ON DELETE RESTRICT,
    FOREIGN KEY (approver_id) REFERENCES sys_user(id) ON DELETE SET NULL
)
"""

COLUMNS = (
    "id, student_id, service_type, start_time, end_time, reason, status, "
    "approver_id, approval_note, approved_at, created_at, updated_at"
)


def main() -> None:
    conn = sqlite3.connect(DB_PATH)
    try:
        ddl = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='student_admin_service'"
        ).fetchone()
        if ddl is None:
            print("跳过：student_admin_service 表不存在")
            return
        if "CANCELLED" in (ddl[0] or ""):
            print("已经是新版约束，无需迁移")
            return

        conn.execute("PRAGMA foreign_keys=OFF")
        conn.execute("BEGIN")
        conn.execute(CREATE_SQL)
        conn.execute(
            f"INSERT INTO student_admin_service_new ({COLUMNS}) "
            f"SELECT {COLUMNS} FROM student_admin_service"
        )
        conn.execute("DROP TABLE student_admin_service")
        conn.execute("ALTER TABLE student_admin_service_new RENAME TO student_admin_service")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_leave_student_status "
            "ON student_admin_service(student_id, status)"
        )
        conn.commit()
        print("迁移完成：请假状态已支持 CANCELLED")
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.close()


if __name__ == "__main__":
    main()
