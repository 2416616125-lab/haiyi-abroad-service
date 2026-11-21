"""登录、退出和当前账号接口。"""

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.permissions import get_current_user
from app.database.connection import get_db
from app.models.auth import Department, EmployeeProfile, Role, User, UserRole
from app.schemas.auth import (
    DeactivateRequest, LoginRequest, LoginResponse, RegisterRequest, UserSummary,
)
from app.services.auth_service import (
    DeactivateNotAllowedError,
    InvalidCredentialsError,
    RegistrationUnavailableError,
    UsernameTakenError,
    deactivate_account,
    login,
    logout,
    register_student,
)

router = APIRouter(prefix="/api/auth", tags=["身份认证"])
_bearer = HTTPBearer(auto_error=False)


def _dept_context(db: Session, user: User) -> dict:
    """取员工所属部门及部门内实际在岗的角色，供前端决定菜单。

    非员工（学员/访客）或没有部门档案时返回空值，前端按基础菜单处理。
    """
    profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == user.id))
    if profile is None or profile.department_id is None:
        return {}
    department = db.get(Department, profile.department_id)
    codes = set(db.scalars(
        select(Role.role_code)
        .join(UserRole, UserRole.role_id == Role.id)
        .join(EmployeeProfile, EmployeeProfile.user_id == UserRole.user_id)
        .where(
            EmployeeProfile.department_id == profile.department_id,
            EmployeeProfile.is_deleted.is_(False),
            Role.is_active.is_(True),
        )
    ).all())
    return {
        "department_id": profile.department_id,
        "department_name": department.name if department else None,
        "dept_roles": sorted(codes),
    }


def _user_summary(user: User, extra: dict | None = None) -> UserSummary:
    """将数据库用户对象转成安全的 ``UserSummary`` 响应模型。

    返回用户编号、姓名、用户类型和有效角色等前端展示信息；不包含密码哈希或会话令牌。
    """
    return UserSummary(
        id=user.id,
        username=user.username,
        real_name=user.real_name,
        user_type=user.user_type,
        roles=[role.role_code for role in user.roles if role.is_active],
        status=user.status,
        **(extra or {}),
    )


@router.post("/login", response_model=LoginResponse)
def login_endpoint(payload: LoginRequest, db: Session = Depends(get_db)) -> LoginResponse:
    """POST /api/auth/login：校验账号密码，成功返回令牌、有效秒数和用户摘要。"""
    try:
        user, token, expires_in = login(db, payload.username, payload.password)
    except InvalidCredentialsError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="用户名或密码错误，或账号不可用",
            headers={"WWW-Authenticate": "Bearer"},
        ) from None
    return LoginResponse(
        access_token=token,
        expires_in=expires_in,
        # 登录后前端不再重新拉 /me，这里一并带上部门上下文，避免菜单按角色误判
        user=_user_summary(user, _dept_context(db, user)),
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout_endpoint(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
) -> None:
    """POST /api/auth/logout：撤销当前令牌，成功返回 HTTP 204 且无响应正文。"""
    if credentials is not None and credentials.scheme.lower() == "bearer":
        logout(db, credentials.credentials)


@router.post("/register", response_model=LoginResponse, status_code=status.HTTP_201_CREATED)
def register_endpoint(payload: RegisterRequest, db: Session = Depends(get_db)) -> LoginResponse:
    """POST /api/auth/register：学员自助注册，成功后直接返回登录令牌。"""
    try:
        user, token, expires_in = register_student(db, payload)
    except UsernameTakenError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="这个登录名已经被占用了，换一个试试",
        ) from None
    except RegistrationUnavailableError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="学生角色未配置，暂时无法注册，请联系管理员",
        ) from None
    return LoginResponse(
        access_token=token,
        expires_in=expires_in,
        user=_user_summary(user, _dept_context(db, user)),
    )


@router.post("/deactivate", status_code=status.HTTP_204_NO_CONTENT)
def deactivate_endpoint(
    payload: DeactivateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """POST /api/auth/deactivate：注销当前学员账号，保留历史业务数据。"""
    try:
        deactivate_account(db, user, payload.password)
    except DeactivateNotAllowedError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="员工账号不支持自助注销，请联系管理员停用",
        ) from None
    except InvalidCredentialsError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="密码不正确，账号没有注销",
        ) from None


@router.get("/me", response_model=UserSummary)
def current_user_endpoint(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserSummary:
    """返回当前登录账号、角色与部门上下文，前端据此显示对应工作台与菜单。"""
    return _user_summary(user, _dept_context(db, user))
