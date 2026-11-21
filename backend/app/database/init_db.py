"""从项目根目录的 schema.sql 创建首版 SQLite 数据库结构。"""

import sqlite3
from pathlib import Path

from app.core.config import DATABASE_DIR, DATABASE_URL

PROJECT_ROOT = Path(__file__).resolve().parents[3]
SCHEMA_FILE = PROJECT_ROOT / "schema.sql"


def _sqlite_file_path() -> Path:
    """从 SQLite 连接 URL 提取数据库文件路径。

    返回 ``Path`` 路径对象；如果配置的不是 SQLite URL，则抛出 ``RuntimeError``。
    """
    if not DATABASE_URL.startswith("sqlite:///"):
        raise RuntimeError("当前初始化脚本只支持 SQLite 数据库。")
    return Path(DATABASE_URL.removeprefix("sqlite:///"))


def initialize_database() -> None:
    """执行 ``schema.sql`` 创建数据库表结构。

    这是一个初始化副作用函数，没有返回值；表结构脚本按幂等方式执行，不删除已有数据。
    找不到结构文件时抛出 ``FileNotFoundError``。
    """
    if not SCHEMA_FILE.is_file():
        raise FileNotFoundError(f"找不到数据库结构文件：{SCHEMA_FILE}")

    DATABASE_DIR.mkdir(parents=True, exist_ok=True)
    database_path = _sqlite_file_path()
    database_path.parent.mkdir(parents=True, exist_ok=True)
    schema_sql = SCHEMA_FILE.read_text(encoding="utf-8")

    connection = sqlite3.connect(database_path)
    try:
        connection.execute("PRAGMA foreign_keys = ON")
        connection.executescript(schema_sql)
        connection.commit()
    finally:
        connection.close()


if __name__ == "__main__":
    initialize_database()
    print("数据库结构初始化完成。")
