"""管理员活动维护 HTTP 路由。"""

from datetime import date

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.auth import User
from app.models.event import EventLecture
from app.schemas.event import EventCreate, EventRecord, EventUpdate
from app.services import event_service

router = APIRouter(prefix="/api/admin", tags=["后台活动管理"])


@router.get("/events", response_model=list[EventRecord])
def list_all_events(
    event_name: str | None = Query(default=None, max_length=200),
    event_type: str | None = Query(default=None, max_length=80),
    start_date: date | None = Query(default=None),
    location: str | None = Query(default=None, max_length=100),
    status_filter: str | None = Query(default=None, alias="status", pattern="^(DRAFT|PUBLISHED|CANCELLED|FINISHED)$"),
    only_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
) -> list[EventLecture]:
    """GET /api/admin/events：返回全部状态的活动，可按名称/类型/开始日期/地点/状态筛选。"""
    return event_service.list_all_events(
        db,
        event_name=event_name,
        event_type=event_type,
        start_date=start_date,
        location=location,
        status=status_filter,
        only_deleted=only_deleted,
    )


@router.post("/events", response_model=EventRecord, status_code=status.HTTP_201_CREATED)
def create_event(
    payload: EventCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> EventLecture:
    """POST /api/admin/events：创建活动，返回活动记录（初始报名人数为零）。"""
    return event_service.create_event(db, admin, payload.model_dump())


@router.patch("/events/{event_id}", response_model=EventRecord)
def update_event(
    event_id: int,
    payload: EventUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> EventLecture:
    """PATCH /api/admin/events/{event_id}：更新活动信息，返回更新后的活动记录。"""
    return event_service.update_event(db, admin, event_id, payload.model_dump(exclude_unset=True))
