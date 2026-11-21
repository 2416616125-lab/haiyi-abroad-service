"""后台记录软删除 HTTP 路由。

统一入口，按 resource 区分表；删除与恢复都需要管理员权限，并写入审计。
"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.auth import User
from app.services import soft_delete as soft_delete_service

router = APIRouter(prefix="/api/admin/records", tags=["后台记录删除"])


class RecordIdList(BaseModel):
    """批量操作请求体：一支或多支记录编号。"""

    ids: list[int] = Field(min_length=1, max_length=200)


@router.post("/{resource}/delete")
def delete_records(
    resource: str,
    payload: RecordIdList,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """POST /api/admin/records/{resource}/delete：软删除记录，返回处理条数。"""
    return soft_delete_service.soft_delete(db, admin, resource, payload.ids)


@router.post("/{resource}/restore")
def restore_records(
    resource: str,
    payload: RecordIdList,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """POST /api/admin/records/{resource}/restore：恢复已删除记录，返回处理条数。"""
    return soft_delete_service.restore(db, admin, resource, payload.ids)
