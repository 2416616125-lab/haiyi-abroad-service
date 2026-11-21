"""管理员查看业务明细和安全汇总的接口。"""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.auth import User
from app.schemas.admin_data import (
    AdminFeedbackRow,
    AdminFeedbackUpdate,
    AdminLeadRow,
    AdminLeadUpdate,
    AdminPsychAlertSummary,
    AdminRegistrationRow,
    AdminRegistrationUpdate,
    AdminScoreRow,
    AdminScoreUpdate,
    PageInfo,
)
from app.services import admin_edit_service, admin_service, event_service

router = APIRouter(prefix="/api/admin/data", tags=["后台业务数据"])


@router.get("/leads", response_model=dict)
def list_all_leads(
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=100),
    status_filter: str | None = Query(default=None, alias="status", pattern="^(NEW|FOLLOWING_UP|SIGNED|LOST)$"),
    keyword: str | None = Query(default=None, max_length=150),
    only_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """GET /api/admin/data/leads：分页查询后台 CRM 线索，返回 items 和 page 元数据。"""
    total, rows = admin_service.query_leads(
        db, offset=offset, limit=limit, status_filter=status_filter, keyword=keyword,
        only_deleted=only_deleted,
    )
    return {
        "items": [
            AdminLeadRow(
                id=lead.id,
                customer_name=lead.customer_name,
                contact_phone=lead.contact_phone,
                contact_email=lead.contact_email,
                status=lead.status,
                background_info=lead.background_info,
                owner_employee_id=lead.owner_employee_id,
                owner_employee_name=owner_name,
                department_id=lead.department_id,
                created_at=lead.created_at,
                is_deleted=lead.is_deleted,
            )
            for lead, owner_name in rows
        ],
        "page": PageInfo(total=total, offset=offset, limit=limit),
    }


@router.get("/scores", response_model=dict)
def list_all_scores(
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=100),
    student_id: int | None = Query(default=None, gt=0),
    student_name: str | None = Query(default=None, max_length=100),
    course_name: str | None = Query(default=None, max_length=200),
    semester: str | None = Query(default=None, max_length=50),
    min_score: float | None = Query(default=None, ge=0),
    max_score: float | None = Query(default=None, ge=0),
    only_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """GET /api/admin/data/scores：分页查询成绩，返回 {items, page}；支持学生/课程/学期模糊匹配与分数区间筛选。"""
    if min_score is not None and max_score is not None and min_score > max_score:
        raise HTTPException(status_code=400, detail="分数下限不能大于上限")
    total, rows = admin_service.query_scores(
        db,
        offset=offset,
        limit=limit,
        student_id=student_id,
        student_name=student_name,
        course_name=course_name,
        semester=semester,
        min_score=min_score,
        max_score=max_score,
        only_deleted=only_deleted,
    )
    return {
        "items": [
            AdminScoreRow(
                id=score.id,
                student_id=score.student_id,
                student_name=student_name,
                course_name=score.course_name,
                score=score.score,
                semester=score.semester,
                entered_by=score.entered_by,
                created_at=score.created_at,
                is_deleted=score.is_deleted,
            )
            for score, student_name in rows
        ],
        "page": PageInfo(total=total, offset=offset, limit=limit),
    }


@router.get("/feedback-tickets", response_model=dict)
def list_all_feedback_tickets(
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=100),
    status_filter: str | None = Query(default=None, alias="status", pattern="^(PENDING|PROCESSING|RESOLVED)$"),
    student_name: str | None = Query(default=None, max_length=100),
    question: str | None = Query(default=None, max_length=200),
    solution: str | None = Query(default=None, max_length=200),
    submitted_date: date | None = Query(default=None),
    only_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """GET /api/admin/data/feedback-tickets：分页查询工单；支持学生/问题/处理方案模糊匹配、状态与提交日期筛选。"""
    total, rows = admin_service.query_feedback_tickets(
        db,
        offset=offset,
        limit=limit,
        status_filter=status_filter,
        student_name=student_name,
        question=question,
        solution=solution,
        submitted_date=submitted_date,
        only_deleted=only_deleted,
    )
    return {
        "items": [
            AdminFeedbackRow(
                id=ticket.id,
                student_id=ticket.student_id,
                student_name=student_name,
                content=ticket.content,
                status=ticket.status,
                solution=ticket.solution,
                is_notified=ticket.is_notified,
                assigned_employee_id=ticket.assigned_employee_id,
                created_at=ticket.created_at,
                is_deleted=ticket.is_deleted,
            )
            for ticket, student_name in rows
        ],
        "page": PageInfo(total=total, offset=offset, limit=limit),
    }


@router.get("/event-registrations", response_model=dict)
def list_all_event_registrations(
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=100),
    event_id: int | None = Query(default=None, gt=0),
    event_name: str | None = Query(default=None, max_length=200),
    customer_name: str | None = Query(default=None, max_length=150),
    contact_phone: str | None = Query(default=None, max_length=25),
    status_filter: str | None = Query(default=None, alias="status", pattern="^(REGISTERED|ATTENDED|CANCELLED)$"),
    only_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """GET /api/admin/data/event-registrations：分页查询报名；支持活动/报名人/电话模糊匹配与状态筛选。"""
    total, rows = admin_service.query_event_registrations(
        db,
        offset=offset,
        limit=limit,
        event_id=event_id,
        event_name=event_name,
        customer_name=customer_name,
        contact_phone=contact_phone,
        status_filter=status_filter,
        only_deleted=only_deleted,
    )
    return {
        "items": [
            AdminRegistrationRow(
                id=registration.id,
                event_id=registration.event_id,
                event_name=event_name,
                customer_name=registration.customer_name,
                contact_phone=registration.contact_phone,
                status=registration.status,
                created_at=registration.created_at,
                is_deleted=registration.is_deleted,
            )
            for registration, event_name in rows
        ],
        "page": PageInfo(total=total, offset=offset, limit=limit),
    }


@router.get("/psych-alerts/summary", response_model=AdminPsychAlertSummary)
def get_psych_alert_summary(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
) -> AdminPsychAlertSummary:
    """管理员查看预警汇总，不返回学生个案内容。"""
    return AdminPsychAlertSummary(**admin_service.summarize_psych_alerts(db))


@router.patch("/leads/{lead_id}", response_model=dict)
def update_lead_record(
    lead_id: int,
    payload: AdminLeadUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """PATCH /api/admin/data/leads/{id}：管理员编辑客户资料、状态与负责人。"""
    lead = admin_edit_service.update_lead(db, admin, lead_id, payload.model_dump(exclude_unset=True))
    return {"id": lead.id, "message": "客户线索已更新"}


@router.patch("/scores/{score_id}", response_model=dict)
def update_score_record(
    score_id: int,
    payload: AdminScoreUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """PATCH /api/admin/data/scores/{id}：管理员编辑学生、课程、分数与学期。"""
    score = admin_edit_service.update_score(db, admin, score_id, payload.model_dump(exclude_unset=True))
    return {"id": score.id, "message": "成绩记录已更新"}


@router.patch("/feedback-tickets/{ticket_id}", response_model=dict)
def update_feedback_ticket(
    ticket_id: int,
    payload: AdminFeedbackUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """PATCH /api/admin/data/feedback-tickets/{id}：管理员编辑工单状态与处理方案。"""
    ticket = admin_edit_service.update_ticket(db, admin, ticket_id, payload.model_dump(exclude_unset=True))
    return {"id": ticket.id, "message": "反馈工单已更新"}


@router.patch("/event-registrations/{registration_id}", response_model=dict)
def update_registration_record(
    registration_id: int,
    payload: AdminRegistrationUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """PATCH /api/admin/data/event-registrations/{id}：管理员编辑报名人信息与报名状态。"""
    registration = admin_edit_service.update_registration(
        db, admin, registration_id, payload.model_dump(exclude_unset=True)
    )
    return {"id": registration.id, "message": "报名记录已更新"}
