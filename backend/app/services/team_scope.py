"""部门成员的统一口径。

平台管理员挂在部门下只是为了有个归属，但「部门成员」的统计、日报汇总与团队看板
不应该把他算进来：管理员由平台侧维护，部门负责人既不管理他，也不该催他交日报。
这里把这条规则收敛成一个函数，避免各处各写一遍导致口径漂移。
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.auth import EmployeeProfile, Role, UserRole


def admin_user_ids():
    """返回拥有启用中 ADMIN 角色的账号编号子查询，供 ``notin_`` 使用。"""
    return (
        select(UserRole.user_id)
        .join(Role, Role.id == UserRole.role_id)
        .where(Role.role_code == "ADMIN", Role.is_active.is_(True))
    )


def department_member_ids(db: Session, department_id: int) -> list[int]:
    """返回部门内应纳入管理的员工账号编号（排除管理员与已删除档案）。"""
    return list(db.scalars(
        select(EmployeeProfile.user_id).where(
            EmployeeProfile.department_id == department_id,
            EmployeeProfile.is_deleted.is_(False),
            EmployeeProfile.user_id.notin_(admin_user_ids()),
        )
    ))
