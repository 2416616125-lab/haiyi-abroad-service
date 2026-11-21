"""身份认证和角色/数据范围依赖，供 FastAPI 路由复用。"""

from datetime import datetime
from typing import Callable

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.core.security import hash_session_token
from app.database.connection import get_db
from app.models.auth import (
    EmployeeProfile,
    EmployeeStudentAssignment,
    StudentProfile,
    User,
    UserSession,
)

_bearer = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
) -> User:
    """验证请求中的 Bearer 会话并返回当前用户对象。

    成功时返回 SQLAlchemy ``User`` 数据库对象，供路由读取用户编号、角色等信息；
    缺少令牌、令牌过期/撤销或账号停用时抛出 HTTP 401。
    """
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="登录已失效或凭证无效，请重新登录",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise unauthorized

    # 客户端持有原始令牌；数据库只保存其哈希值，避免数据库泄露时直接暴露可用令牌。
    now = datetime.utcnow()
    session = db.scalar(
        select(UserSession).where(
            UserSession.token_hash == hash_session_token(credentials.credentials),
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
        )
    )
    if session is None:
        raise unauthorized
    user = db.get(User, session.user_id)
    if user is None or user.status != "ACTIVE":
        raise unauthorized
    return user


def has_role(user: User, role_code: str) -> bool:
    """判断用户是否拥有指定的启用角色。

    返回 ``True`` 表示匹配到有效角色，``False`` 表示没有；不访问数据库之外的业务数据。
    """
    return any(role.role_code == role_code and role.is_active for role in user.roles)


def require_roles(*allowed_roles: str) -> Callable:
    """创建可挂到路由上的 FastAPI 角色权限依赖。

    返回一个依赖函数：当前用户拥有任一 ``allowed_roles`` 中的角色时返回 ``User``；
    否则在请求阶段抛出 HTTP 403，路由业务代码不会继续执行。
    """
    def dependency(user: User = Depends(get_current_user)) -> User:
        """角色匹配时返回当前用户；否则抛出 403，阻止路由继续执行。"""
        if not any(has_role(user, role_code) for role_code in allowed_roles):
            raise HTTPException(status_code=403, detail="当前账号没有执行此操作的权限")
        return user
    return dependency


def can_access_student(db: Session, user: User, student_profile_id: int) -> bool:
    """判断用户是否能访问指定学生档案，返回 ``True`` 或 ``False``。

    学生仅访问本人；班主任仅访问有效负责关系中的学生。

    管理员不因角色本身自动获得心理等敏感个案权限；一般业务管理权限
    应在对应路由中另行定义，避免把所有数据权限混为一谈。
    """
    student = db.get(StudentProfile, student_profile_id)
    if student is None:
        return False
    if user.user_type == "STUDENT":
        # 学生身份只能对应自己的档案，不能通过改请求参数读取其他学生。
        return student.user_id == user.id
    if not has_role(user, "CLASS_TEACHER"):
        return False
    # 班主任只在管理员配置的有效负责关系内访问学生，不因“员工”身份获得全量权限。
    return bool(db.scalar(select(exists().where(
        EmployeeStudentAssignment.employee_id == user.id,
        EmployeeStudentAssignment.student_id == student_profile_id,
        EmployeeStudentAssignment.is_active.is_(True),
    ))))


def can_access_lead(db: Session, user: User, lead_owner_id: int | None, lead_department_id: int | None) -> bool:
    """按顾问、部门负责人或管理员的数据范围判断能否访问 CRM 线索。

    返回 ``True`` 表示角色和线索归属/部门范围匹配，``False`` 表示不在可访问范围内。
    """
    if has_role(user, "ADMIN"):
        return True
    if has_role(user, "ADVISOR") and lead_owner_id == user.id:
        return True
    if has_role(user, "LEADER") and lead_department_id is not None:
        profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == user.id))
        return profile is not None and profile.department_id == lead_department_id
    return False
