"""登录、注册、注销和会话生命周期业务逻辑。"""

from datetime import datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import SESSION_TTL_HOURS
from app.core.security import (
    create_session_token, hash_password, hash_session_token, verify_password,
)
from app.models.admin import AuditLog
from app.models.auth import Role, StudentProfile, User, UserRole, UserSession


class InvalidCredentialsError(Exception):
    """账号不存在、密码错误或账号不可用时统一抛出。"""


class UsernameTakenError(Exception):
    """注册时登录名已被占用。"""


class DeactivateNotAllowedError(Exception):
    """当前账号类型不支持自助注销。"""


class RegistrationUnavailableError(Exception):
    """学生角色缺失，注册链路不可用。"""


def login(db: Session, username: str, password: str) -> tuple[User, str, int]:
    """核对账号并创建服务器端会话，返回用户、一次性明文令牌和有效秒数。"""
    user = db.scalar(select(User).where(User.username == username))
    # 对不存在账号也执行一次哈希计算，降低通过响应时间枚举账号的风险。
    if user is None:
        verify_password(password, "pbkdf2_sha256$600000$00000000000000000000000000000000$" + "0" * 64)
        raise InvalidCredentialsError
    if user.status != "ACTIVE" or not verify_password(password, user.password_hash):
        raise InvalidCredentialsError

    # 公开客户咨询不需要账号；只允许学生和员工账号登录。
    if user.user_type not in {"STUDENT", "EMPLOYEE"}:
        raise InvalidCredentialsError

    roles = db.scalars(
        select(Role)
        .join(UserRole, UserRole.role_id == Role.id)
        .where(UserRole.user_id == user.id, Role.is_active.is_(True))
    ).all()
    if not roles:
        raise InvalidCredentialsError

    token = create_session_token()
    expires_at = datetime.utcnow() + timedelta(hours=SESSION_TTL_HOURS)
    db.add(UserSession(user_id=user.id, token_hash=hash_session_token(token), expires_at=expires_at))
    user.last_login_at = datetime.utcnow()
    db.commit()
    return user, token, SESSION_TTL_HOURS * 3600


def logout(db: Session, token: str) -> None:
    """撤销客户端当前持有的登录会话。

    找到有效会话时写入撤销时间并提交；令牌不存在或已撤销时不做更改。
    本函数返回 ``None``，成功响应由 API 层映射为 HTTP 204（无响应正文）。
    """
    session = db.scalar(
        select(UserSession).where(UserSession.token_hash == hash_session_token(token))
    )
    if session is not None and session.revoked_at is None:
        session.revoked_at = datetime.utcnow()
        db.commit()


def _next_student_number(db: Session) -> str:
    """按现有最大编号顺延生成学号，格式形如 S0006。"""
    numbers = db.scalars(select(StudentProfile.student_number)).all()
    largest = 0
    for value in numbers:
        text = (value or "").strip().upper()
        if text.startswith("S") and text[1:].isdigit():
            largest = max(largest, int(text[1:]))
    return f"S{largest + 1:04d}"


def register_student(db: Session, payload) -> tuple[User, str, int]:
    """创建学员账号、档案与角色关系，并直接签发登录会话。

    返回 ``(user, token, expires_in)``；登录名重复时抛 ``UsernameTakenError``。
    自助注册只开放学员账号，员工账号仍由管理员创建。
    """
    username = payload.username.strip()
    if db.scalar(select(User.id).where(User.username == username)) is not None:
        raise UsernameTakenError
    role = db.scalar(
        select(Role).where(Role.role_code == "STUDENT", Role.is_active.is_(True))
    )
    if role is None:
        raise RegistrationUnavailableError

    user = User(
        username=username,
        password_hash=hash_password(payload.password),
        real_name=payload.real_name.strip(),
        user_type="STUDENT",
        contact_phone=(payload.contact_phone or "").strip() or None,
        contact_email=(payload.contact_email or "").strip() or None,
        status="ACTIVE",
    )
    db.add(user)
    db.flush()
    db.add(UserRole(user_id=user.id, role_id=role.id, granted_by=None))
    db.add(StudentProfile(user_id=user.id, student_number=_next_student_number(db)))
    db.commit()
    db.refresh(user)
    return login(db, username, payload.password)


def deactivate_account(db: Session, user: User, password: str) -> None:
    """注销当前学员账号：账号置为停用（DISABLED）并撤销全部会话。

    数据库对 ``status`` 只有 ACTIVE / DISABLED 两种取值，因此自助注销复用停用状态，
    并写一条 ``SELF_DEACTIVATE`` 审计记录便于与管理员停用区分。
    不物理删除用户与档案，成绩、请假、反馈等历史记录仍可追溯；
    密码不正确时抛 ``InvalidCredentialsError``，员工账号抛 ``DeactivateNotAllowedError``。
    """
    if user.user_type != "STUDENT":
        raise DeactivateNotAllowedError
    if not verify_password(password, user.password_hash):
        raise InvalidCredentialsError
    user.status = "DISABLED"
    db.add(AuditLog(
        actor_user_id=user.id,
        action="SELF_DEACTIVATE",
        resource_type="sys_user",
        resource_id=str(user.id),
        reason="学员自助注销账号",
    ))
    db.execute(
        update(UserSession)
        .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=datetime.utcnow())
    )
    db.commit()
