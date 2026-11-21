"""管理员账号和后台概览 HTTP 路由。"""

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.auth import User
from app.schemas.admin import AdminOverview, AdminUserCreate, AdminUserList, AdminUserStatusUpdate
from app.schemas.auth import UserSummary
from app.services import admin_service

router = APIRouter(prefix="/api/admin", tags=["管理后台"])


@router.get("/overview", response_model=AdminOverview)
def get_overview(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
) -> AdminOverview:
    """GET /api/admin/overview：返回后台首页用的业务统计概览。"""
    return AdminOverview(**admin_service.query_overview(db))


@router.get("/users", response_model=AdminUserList)
def list_users(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=100),
    keyword: str | None = Query(default=None, max_length=100),
    user_type: str | None = Query(default=None, pattern="^(STUDENT|EMPLOYEE)$"),
    account_status: str | None = Query(default=None, alias="status", pattern="^(ACTIVE|DISABLED)$"),
) -> AdminUserList:
    """GET /api/admin/users：按条件分页查用户，返回 items 和总数等分页信息。"""
    total, users = admin_service.query_users(
        db,
        offset=offset,
        limit=limit,
        keyword=keyword,
        user_type=user_type,
        account_status=account_status,
    )
    return AdminUserList(
        items=[UserSummary(**admin_service.user_summary(user)) for user in users],
        offset=offset,
        limit=limit,
        total=total,
    )


@router.post("/users", response_model=UserSummary, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: AdminUserCreate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_roles("ADMIN")),
) -> UserSummary:
    """POST /api/admin/users：创建学生或员工账号，返回新账号摘要（不含密码）。"""
    user = admin_service.create_user(db, actor, payload)
    return UserSummary(**admin_service.user_summary(user))


@router.patch("/users/{user_id}/status", response_model=UserSummary)
def update_user_status(
    user_id: int,
    payload: AdminUserStatusUpdate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_roles("ADMIN")),
) -> UserSummary:
    """PATCH /api/admin/users/{user_id}/status：启用或停用账号，返回更新后的账号摘要。"""
    user = admin_service.set_user_status(db, actor, user_id, payload.status, payload.reason)
    return UserSummary(**admin_service.user_summary(user))
