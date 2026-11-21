"""SQLAlchemy 数据库连接和请求级 Session 管理。"""

from collections.abc import Generator
from pathlib import Path

from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import DATABASE_DIR, DATABASE_URL

# SQLite 使用 check_same_thread=False，以便和 FastAPI 的同步依赖配合。
connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
if DATABASE_URL.startswith("sqlite"):
    Path(DATABASE_DIR).mkdir(parents=True, exist_ok=True)

engine = create_engine(DATABASE_URL, connect_args=connect_args, pool_pre_ping=True)


if DATABASE_URL.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def enable_sqlite_foreign_keys(dbapi_connection, _connection_record) -> None:
        """为新建的 SQLite 连接启用外键约束；无业务返回值。"""
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys = ON")
        cursor.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    """向 FastAPI 请求提供数据库 Session，并在请求结束后关闭。

    这是一个生成器依赖： ``yield`` 输出当前请求专用的 SQLAlchemy ``Session``；
    ``finally`` 确保请求成功或失败时都会关闭它。本函数没有业务响应值。
    """
    db = SessionLocal()
    try:
        # FastAPI 会把这个 Session 注入路由及其调用的服务函数。
        yield db
    finally:
        # 无论请求成功还是异常都关闭连接，避免连接长期占用。
        db.close()
