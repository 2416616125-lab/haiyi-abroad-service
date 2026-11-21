"""侧栏待办徽标接口。

前端每次进入工作台都会拉一次，数量随之刷新；权限与可见范围沿用各业务模块的规则，
这里只做只读聚合，不缓存，避免出现「点了处理但红点还在」。
"""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.permissions import get_current_user
from app.database.connection import get_db
from app.models.auth import User
from app.services import badge_service

router = APIRouter(prefix="/api/workspace", tags=["工作台"])


@router.get("/badges")
def list_workspace_badges(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict:
    """GET /api/workspace/badges：返回当前身份各菜单的待办数量。

    响应形如 ``{"items": {"/employee/alerts": {"count": 3, "title": "..."}}}``，
    没有待办的菜单不会出现，前端据此隐藏空徽标。
    """
    return {"items": badge_service.workspace_badges(db, user)}
