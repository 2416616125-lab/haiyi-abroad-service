"""管理员维护业务数据（线索 / 成绩 / 反馈工单 / 活动报名）的服务层。

四类数据在员工端各自有受限的操作接口，这里提供给管理员的全量编辑能力：
逐字段白名单校验、关联对象存在性校验、必要时同步派生字段（如负责人所属部门、
活动已报名人数），并统一写入审计记录。
"""

from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.auth import EmployeeProfile, StudentProfile, User
from app.models.crm import CrmLead
from app.models.event import EventLecture, EventRegistration
from app.models.student import StudentFeedbackTicket, StudentScore
from app.services.admin_service import _write_audit
from app.services.crm_service import LEAD_STATUSES

# 报名状态：已报名 / 已参加 / 已取消；已报名与已参加都占用活动名额。
REGISTRATION_STATUSES = ("REGISTERED", "ATTENDED", "CANCELLED")
ACTIVE_REGISTRATION_STATUSES = ("REGISTERED", "ATTENDED")
TICKET_STATUSES = ("PENDING", "PROCESSING", "RESOLVED")

LEAD_FIELDS = ("customer_name", "contact_phone", "contact_email", "background_info", "status", "owner_employee_id")
SCORE_FIELDS = ("student_id", "course_name", "score", "semester")
TICKET_FIELDS = ("content", "status", "solution", "is_notified")
REGISTRATION_FIELDS = ("customer_name", "contact_phone", "status")


def _require(changes: dict, allowed: tuple[str, ...]) -> None:
    """拒绝不含任何可改字段的请求，避免空 PATCH 静默成功。"""
    if not changes:
        raise HTTPException(status_code=422, detail="请至少提供一个需要更新的字段")
    unknown = set(changes) - set(allowed)
    if unknown:
        raise HTTPException(status_code=422, detail=f"不支持修改字段：{'、'.join(sorted(unknown))}")


def _normalize_phone(raw: str) -> str:
    """保留数字与加号，并校验至少 6 位数字。"""
    normalized = "".join(char for char in raw if char.isdigit() or char == "+")
    if sum(char.isdigit() for char in normalized) < 6:
        raise HTTPException(status_code=422, detail="请填写有效的联系电话")
    return normalized


def _active_user(db: Session, user_id: int) -> User:
    """取一个在职员工账号，用于校验负责人/教师关联。"""
    user = db.get(User, user_id)
    if user is None or user.user_type != "EMPLOYEE" or user.status != "ACTIVE":
        raise HTTPException(status_code=404, detail="负责人不存在或已停用")
    return user


def update_lead(db: Session, actor: User, lead_id: int, changes: dict) -> CrmLead:
    """管理员编辑线索资料、状态与负责人，返回更新后的线索。"""
    _require(changes, LEAD_FIELDS)
    lead = db.get(CrmLead, lead_id)
    if lead is None or lead.is_deleted:
        raise HTTPException(status_code=404, detail="客户线索不存在或已删除")

    if "customer_name" in changes:
        name = (changes["customer_name"] or "").strip()
        if not name:
            raise HTTPException(status_code=422, detail="客户姓名不能为空")
        changes["customer_name"] = name
    if "contact_phone" in changes and changes["contact_phone"]:
        changes["contact_phone"] = _normalize_phone(changes["contact_phone"])
    if "status" in changes and changes["status"] not in LEAD_STATUSES:
        raise HTTPException(status_code=400, detail="客户状态只能是 新线索 / 跟进中 / 已签约 / 已流失")
    if "owner_employee_id" in changes:
        owner_id = changes["owner_employee_id"]
        if owner_id is None:
            changes["department_id"] = None
        else:
            owner = _active_user(db, owner_id)
            profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == owner.id))
            # 部门随负责人一起同步，避免出现「负责人 A、部门 B」的错配
            changes["department_id"] = profile.department_id if profile else None

    before = {"status": lead.status, "owner_employee_id": lead.owner_employee_id}
    for field, value in changes.items():
        setattr(lead, field, value)
    lead.updated_at = datetime.utcnow()
    _write_audit(db, actor, "ADMIN_UPDATE_CRM_LEAD", "crm_lead", lead.id, "管理员编辑客户线索", {
        "before": before,
        "fields": sorted(changes),
        "after": {key: changes[key] for key in ("status", "owner_employee_id") if key in changes},
    })
    db.commit()
    db.refresh(lead)
    return lead


def update_score(db: Session, actor: User, score_id: int, changes: dict) -> StudentScore:
    """管理员编辑成绩（学生、课程、分数、学期），返回更新后的成绩。"""
    _require(changes, SCORE_FIELDS)
    score = db.get(StudentScore, score_id)
    if score is None or score.is_deleted:
        raise HTTPException(status_code=404, detail="成绩记录不存在或已删除")

    if "student_id" in changes:
        student = db.get(StudentProfile, changes["student_id"])
        if student is None or student.is_deleted:
            raise HTTPException(status_code=404, detail="学生档案不存在或已删除")
    if "course_name" in changes:
        course = (changes["course_name"] or "").strip()
        if not course:
            raise HTTPException(status_code=422, detail="课程名称不能为空")
        changes["course_name"] = course
    if "score" in changes:
        value = changes["score"]
        # 库内同时存在百分制与雅思 0–9 分，统一限制在 0–150 以免录入异常值
        if value is None or not 0 <= float(value) <= 150:
            raise HTTPException(status_code=422, detail="分数需在 0–150 之间")
    if "semester" in changes and changes["semester"] == "":
        changes["semester"] = None

    before = {"student_id": score.student_id, "course_name": score.course_name, "score": score.score}
    for field, value in changes.items():
        setattr(score, field, value)
    score.updated_at = datetime.utcnow()
    _write_audit(db, actor, "ADMIN_UPDATE_STUDENT_SCORE", "student_score", score.id, "管理员编辑成绩记录", {
        "before": before,
        "fields": sorted(changes),
    })
    db.commit()
    db.refresh(score)
    return score


def update_ticket(db: Session, actor: User, ticket_id: int, changes: dict) -> StudentFeedbackTicket:
    """管理员编辑工单内容、状态与处理方案，返回更新后的工单。"""
    _require(changes, TICKET_FIELDS)
    ticket = db.get(StudentFeedbackTicket, ticket_id)
    if ticket is None or ticket.is_deleted:
        raise HTTPException(status_code=404, detail="反馈工单不存在或已删除")

    if "content" in changes:
        content = (changes["content"] or "").strip()
        if not content:
            raise HTTPException(status_code=422, detail="问题描述不能为空")
        changes["content"] = content
    if "status" in changes and changes["status"] not in TICKET_STATUSES:
        raise HTTPException(status_code=400, detail="工单状态只能是 待处理 / 处理中 / 已解决")

    solution = changes.get("solution", ticket.solution)
    if changes.get("status") == "RESOLVED":
        if not (solution or "").strip():
            raise HTTPException(status_code=400, detail="标记为已解决前请填写处理方案")
        # 与员工端一致：解决即视为已通知学生（需求 FR-014）
        ticket.is_notified = True
    elif "solution" in changes and changes["solution"] == "":
        changes["solution"] = None

    before = {"status": ticket.status, "solution": ticket.solution}
    for field, value in changes.items():
        setattr(ticket, field, value)
    ticket.updated_at = datetime.utcnow()
    _write_audit(db, actor, "ADMIN_UPDATE_FEEDBACK_TICKET", "student_feedback_ticket", ticket.id,
                 "管理员编辑反馈工单", {"before": before, "fields": sorted(changes)})
    db.commit()
    db.refresh(ticket)
    return ticket


def update_registration(db: Session, actor: User, registration_id: int, changes: dict) -> EventRegistration:
    """管理员编辑报名人信息与状态，并同步活动已报名人数。"""
    _require(changes, REGISTRATION_FIELDS)
    registration = db.get(EventRegistration, registration_id)
    if registration is None or registration.is_deleted:
        raise HTTPException(status_code=404, detail="报名记录不存在或已删除")

    if "customer_name" in changes:
        name = (changes["customer_name"] or "").strip()
        if not name:
            raise HTTPException(status_code=422, detail="报名人姓名不能为空")
        changes["customer_name"] = name
    if "contact_phone" in changes:
        changes["contact_phone"] = _normalize_phone(changes["contact_phone"])
        duplicated = db.scalar(select(EventRegistration.id).where(
            EventRegistration.event_id == registration.event_id,
            EventRegistration.contact_phone == changes["contact_phone"],
            EventRegistration.id != registration.id,
            EventRegistration.is_deleted.is_(False),
        ))
        if duplicated is not None:
            raise HTTPException(status_code=409, detail="该联系电话已报名此活动")
    if "status" in changes and changes["status"] not in REGISTRATION_STATUSES:
        raise HTTPException(status_code=400, detail="报名状态只能是 已报名 / 已参加 / 已取消")

    event = db.get(EventLecture, registration.event_id)
    old_active = registration.status in ACTIVE_REGISTRATION_STATUSES
    new_status = changes.get("status", registration.status)
    new_active = new_status in ACTIVE_REGISTRATION_STATUSES
    if event is not None and old_active != new_active:
        if new_active:
            if event.max_participants and event.current_participants >= event.max_participants:
                raise HTTPException(status_code=400, detail="活动名额已满，无法恢复为已报名")
            event.current_participants += 1
        else:
            event.current_participants = max(event.current_participants - 1, 0)

    before = {"status": registration.status, "contact_phone": registration.contact_phone}
    for field, value in changes.items():
        setattr(registration, field, value)
    registration.updated_at = datetime.utcnow()
    _write_audit(db, actor, "ADMIN_UPDATE_EVENT_REGISTRATION", "event_registration", registration.id,
                 "管理员编辑活动报名", {"before": before, "fields": sorted(changes)})
    db.commit()
    db.refresh(registration)
    return registration
