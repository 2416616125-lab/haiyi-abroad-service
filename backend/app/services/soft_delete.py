"""后台记录软删除服务。

删除只置 is_deleted / deleted_at，列表默认过滤、可恢复；每次操作写审计。
"""

import json
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.admin import AuditLog
from app.models.auth import User
from app.models.course import CourseProject
from app.models.crm import CrmLead
from app.models.event import EventLecture, EventRegistration
from app.models.student import StudentFeedbackTicket, StudentScore

# 资源名 → 模型；前端 URL 用这些短名，避免暴露表名
RESOURCES = {
    "leads": CrmLead,
    "scores": StudentScore,
    "tickets": StudentFeedbackTicket,
    "registrations": EventRegistration,
    "events": EventLecture,
    "courses": CourseProject,
}

RESOURCE_LABELS = {
    "leads": "意向客户",
    "scores": "成绩记录",
    "tickets": "反馈工单",
    "registrations": "活动报名",
    "events": "活动",
    "courses": "课程项目",
}


def _model(resource: str):
    model = RESOURCES.get(resource)
    if model is None:
        raise HTTPException(status_code=404, detail=f"不支持的资源类型：{resource}")
    return model


def _audit(db: Session, actor: User, action: str, resource: str, ids: list[int]) -> None:
    db.add(AuditLog(
        actor_user_id=actor.id,
        action=action,
        resource_type=resource,
        resource_id=",".join(str(item) for item in ids)[:200],
        reason=f"{RESOURCE_LABELS.get(resource, resource)}批量操作",
        details_json=json.dumps({"ids": ids}, ensure_ascii=False),
    ))


def soft_delete(db: Session, actor: User, resource: str, ids: list[int]) -> dict:
    """把指定记录标记为已删除；已删除的会被跳过，返回处理结果。"""
    model = _model(resource)
    rows = list(db.scalars(select(model).where(model.id.in_(ids))).all())
    if not rows:
        raise HTTPException(status_code=404, detail="没有找到可删除的记录")

    changed = []
    for row in rows:
        if row.is_deleted:
            continue
        row.is_deleted = True
        row.deleted_at = datetime.utcnow()
        changed.append(row.id)
        if resource == "registrations":
            _release_slot(db, row)

    if not changed:
        raise HTTPException(status_code=400, detail="所选记录已经删除")

    _audit(db, actor, "SOFT_DELETE", resource, changed)
    db.commit()
    return {"deleted": len(changed), "ids": changed, "skipped": len(ids) - len(changed)}


def restore(db: Session, actor: User, resource: str, ids: list[int]) -> dict:
    """恢复已删除记录；未删除的会被跳过，返回处理结果。"""
    model = _model(resource)
    rows = list(db.scalars(select(model).where(model.id.in_(ids))).all())
    if not rows:
        raise HTTPException(status_code=404, detail="没有找到可恢复的记录")

    changed = []
    for row in rows:
        if not row.is_deleted:
            continue
        row.is_deleted = False
        row.deleted_at = None
        changed.append(row.id)
        if resource == "registrations":
            _occupy_slot(db, row)

    if not changed:
        raise HTTPException(status_code=400, detail="所选记录未被删除")

    _audit(db, actor, "SOFT_RESTORE", resource, changed)
    db.commit()
    return {"restored": len(changed), "ids": changed, "skipped": len(ids) - len(changed)}


def _release_slot(db: Session, registration: EventRegistration) -> None:
    """删除报名时释放名额，避免活动报名人数虚高。"""
    event = db.get(EventLecture, registration.event_id)
    if event is not None and event.current_participants > 0:
        event.current_participants -= 1


def _occupy_slot(db: Session, registration: EventRegistration) -> None:
    """恢复报名时重新占用名额。"""
    event = db.get(EventLecture, registration.event_id)
    if event is not None:
        event.current_participants += 1
