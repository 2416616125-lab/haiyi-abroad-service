"""首次管理员创建工具：密码仅通过终端隐藏输入，不接受命令行密码参数。"""

import getpass
import sys
from pathlib import Path

# 允许从 backend 目录执行 `python scripts/create_admin.py`。
BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select

from app.core.security import hash_password
from app.database.connection import SessionLocal
from app.models.auth import EmployeeProfile, Role, User, UserRole


def main() -> None:
    """交互式创建系统的第一个管理员账号。

    从终端读取登录名、姓名和两次密码输入，创建员工档案及 ADMIN 角色关系；
    成功时打印完成提示并返回 ``None``，失败时回滚事务并以错误信息终止脚本。
    """
    if not sys.stdin.isatty():
        raise SystemExit("请在交互式终端中运行此脚本。")

    db = SessionLocal()
    try:
        admin_role = db.scalar(select(Role).where(Role.role_code == "ADMIN"))
        if admin_role is None:
            raise SystemExit("未找到 ADMIN 角色。请先运行数据库初始化命令。")
        existing_admin = db.scalar(
            select(User.id)
            .join(UserRole, UserRole.user_id == User.id)
            .where(UserRole.role_id == admin_role.id)
            .limit(1)
        )
        if existing_admin is not None:
            raise SystemExit("系统中已经存在管理员账号；此工具只用于首次创建。")

        username = input("管理员登录名：").strip()
        real_name = input("管理员姓名：").strip()
        if len(username) < 3 or len(username) > 100:
            raise SystemExit("登录名长度需为 3 到 100 个字符。")
        if not real_name:
            raise SystemExit("姓名不能为空。")
        if db.scalar(select(User.id).where(User.username == username)) is not None:
            raise SystemExit("该登录名已被使用。")

        password = getpass.getpass("管理员密码（至少 12 个字符）：")
        confirmation = getpass.getpass("再次输入密码：")
        if len(password) < 12:
            raise SystemExit("密码至少需要 12 个字符。")
        if password != confirmation:
            raise SystemExit("两次输入的密码不一致。")

        user = User(
            username=username,
            password_hash=hash_password(password),
            real_name=real_name,
            user_type="EMPLOYEE",
            status="ACTIVE",
        )
        db.add(user)
        db.flush()
        db.add(EmployeeProfile(user_id=user.id))
        db.add(UserRole(user_id=user.id, role_id=admin_role.id))
        db.commit()
        print(f"管理员账号 {username} 创建完成。")
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
