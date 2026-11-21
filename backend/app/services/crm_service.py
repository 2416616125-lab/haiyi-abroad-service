"""CRM 线索业务服务：数据范围、负责人、跟进和状态规则。"""

import json
import re
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.core.permissions import can_access_lead, has_role
from app.models.admin import AuditLog
from app.models.auth import EmployeeProfile, Role, User, UserRole
from app.models.crm import CrmFollowUp, CrmLead


CRM_ROLES = ("ADVISOR", "LEADER", "ADMIN")
LEAD_STATUSES = {
    "NEW": "新增意向",
    "FOLLOWING_UP": "跟进中",
    "SIGNED": "已签约",
    "LOST": "已流失",
}


def _employee_profile(db: Session, user: User) -> EmployeeProfile:
    """读取账号关联的员工档案；找不到时抛 403，成功时返回档案对象。"""
    profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == user.id))
    if profile is None:
        raise HTTPException(status_code=403, detail="当前员工账号尚未关联员工档案")
    return profile


def visible_lead_query(db: Session, user: User):
    """按当前用户角色生成 CRM 线索列表查询条件。

    返回 SQLAlchemy ``Select`` 查询语句：管理员可查全部，部门负责人仅查本部门，
    顾问仅查本人负责的线索；无 CRM 角色时抛 HTTP 403。
    """
    statement = select(CrmLead).where(CrmLead.is_deleted.is_(False))
    if has_role(user, "LEADER") and not has_role(user, "ADMIN"):
        # 客户线索属于销售侧：部门里没有顾问的负责人（如教学部）不开放该模块
        profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == user.id))
        has_advisor = profile is not None and profile.department_id is not None and bool(db.scalar(
            select(func.count())
            .select_from(UserRole)
            .join(Role, Role.id == UserRole.role_id)
            .join(EmployeeProfile, EmployeeProfile.user_id == UserRole.user_id)
            .where(
                EmployeeProfile.department_id == profile.department_id,
                EmployeeProfile.is_deleted.is_(False),
                Role.role_code == "ADVISOR",
                Role.is_active.is_(True),
            )
        ))
        if not has_advisor:
            raise HTTPException(status_code=403, detail="当前部门没有客户线索权限")
    if has_role(user, "ADMIN"):
        return statement
    if has_role(user, "LEADER"):
        profile = _employee_profile(db, user)
        if profile.department_id is None:
            return statement.where(CrmLead.id == -1)
        return statement.where(CrmLead.department_id == profile.department_id)
    if has_role(user, "ADVISOR"):
        return statement.where(CrmLead.owner_employee_id == user.id)
    raise HTTPException(status_code=403, detail="当前账号没有 CRM 权限")


def _audit(db: Session, actor: User, action: str, lead_id: int, reason: str, details=None) -> None:
    """把 CRM 审计信息加入当前事务，不在此处单独提交。

    无返回值；线索修改和审计记录由调用方在同一个事务中提交。
    """
    db.add(AuditLog(
        actor_user_id=actor.id,
        action=action,
        resource_type="crm_lead",
        resource_id=str(lead_id),
        reason=reason,
        details_json=json.dumps(details, ensure_ascii=False) if details else None,
    ))


def _pick_advisor(db: Session) -> User | None:
    """按轮询给官网留资分配接洽顾问：以历史留资次数取模，两位顾问交替承接。"""
    advisors = list(db.scalars(
        select(User).join(EmployeeProfile, EmployeeProfile.user_id == User.id).where(
            User.user_type == "EMPLOYEE",
            User.status == "ACTIVE",
            User.id.in_(
                select(EmployeeProfile.user_id).join(
                    UserRole, UserRole.user_id == EmployeeProfile.user_id
                ).join(Role, Role.id == UserRole.role_id).where(Role.role_code == "ADVISOR")
            ),
        ).order_by(User.id)
    ).all())
    if not advisors:
        return None
    handed_out = int(db.scalar(
        select(func.count(AuditLog.id)).where(AuditLog.action == "PUBLIC_LEAD_INTAKE")
    ) or 0)
    return advisors[handed_out % len(advisors)]


def intake_public_inquiry(
    db: Session,
    *,
    customer_name: str,
    contact_phone: str,
    background_info: str | None,
    channel: str = "官网留资",
    owner_username: str | None = None,
):
    """接收公开渠道留资（官网免费评估、对话助手）：同号码合并到既有线索，否则新建并自动分配顾问。

    ``channel`` 只影响备注前缀与审计原因，便于后台区分线索来源；
    ``owner_username`` 是正在对话的顾问工号，命中在职员工时线索直接归他，
    否则按轮询分配（官网访客没有身份）。
    """
    name = customer_name.strip()
    phone = contact_phone.strip()
    if not name:
        raise HTTPException(status_code=422, detail="请填写孩子姓名")
    if not re.fullmatch(r"[0-9+\-\s]{6,25}", phone):
        raise HTTPException(status_code=422, detail="请填写有效的联系电话")

    existing = db.scalar(
        select(CrmLead).where(
            CrmLead.contact_phone == phone,
            CrmLead.status != "LOST",
        ).order_by(CrmLead.id.desc())
    )
    if existing is not None:
        note = f"[{channel}] {datetime.now():%Y-%m-%d %H:%M} {background_info or ''}".strip()
        existing.background_info = "\n".join(
            part for part in [existing.background_info, note] if part
        )
        existing.updated_at = datetime.now()
        db.add(AuditLog(
            actor_user_id=None,
            action="PUBLIC_LEAD_MERGE",
            resource_type="crm_lead",
            resource_id=str(existing.id),
            reason=f"{channel}（同号码合并）",
        ))
        db.commit()
        owner = db.get(User, existing.owner_employee_id) if existing.owner_employee_id else None
        return existing, False, (owner.real_name if owner else None)

    advisor = None
    if owner_username:
        # 顾问在后台跟客户聊时留下的线索，直接归这位顾问，否则他在「本人线索」里看不到。
        advisor = db.scalar(select(User).where(
            User.username == owner_username,
            User.user_type == "EMPLOYEE",
            User.status == "ACTIVE",
        ))
    advisor = advisor or _pick_advisor(db)
    profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == advisor.id)) if advisor else None
    lead = CrmLead(
        customer_name=name,
        contact_phone=phone,
        background_info=background_info,
        status="NEW",
        owner_employee_id=advisor.id if advisor else None,
        department_id=profile.department_id if profile else None,
        created_by=None,
    )
    db.add(lead)
    db.flush()
    db.add(AuditLog(
        actor_user_id=None,
        action="PUBLIC_LEAD_INTAKE",
        resource_type="crm_lead",
        resource_id=str(lead.id),
        reason=f"{channel}",
        details_json=json.dumps({"owner_employee_id": lead.owner_employee_id}, ensure_ascii=False),
    ))
    db.commit()
    db.refresh(lead)
    return lead, True, (advisor.real_name if advisor else None)


def _assign_owner(db: Session, actor: User, requested_owner_id: int | None) -> tuple[int, int | None]:
    """按顾问/领导/管理员规则选择负责人，返回 (负责人用户编号, 所属部门编号)。"""
    actor_profile = _employee_profile(db, actor)
    owner_id = requested_owner_id or actor.id
    if owner_id != actor.id:
        if has_role(actor, "ADMIN"):
            pass
        elif has_role(actor, "LEADER"):
            if actor_profile.department_id is None:
                raise HTTPException(status_code=403, detail="领导账号未配置所属部门，不能转派线索")
        else:
            raise HTTPException(status_code=403, detail="顾问只能创建并负责自己的线索")

    owner = db.scalar(
        select(User).options(selectinload(User.employee_profile)).where(
            User.id == owner_id,
            User.user_type == "EMPLOYEE",
            User.status == "ACTIVE",
        )
    )
    if owner is None or owner.employee_profile is None:
        raise HTTPException(status_code=404, detail="目标员工账号或员工档案不存在")
    department_id = owner.employee_profile.department_id
    if owner_id != actor.id and has_role(actor, "LEADER"):
        if department_id != actor_profile.department_id:
            raise HTTPException(status_code=403, detail="领导只能将线索分配给本部门员工")
    return owner_id, department_id


def create_lead(db: Session, actor: User, payload) -> CrmLead:
    """校验负责人权限后创建线索并写审计日志，返回新建的线索对象。"""
    owner_id, department_id = _assign_owner(db, actor, payload.owner_employee_id)
    lead = CrmLead(
        customer_name=payload.customer_name,
        contact_phone=payload.contact_phone,
        contact_email=payload.contact_email,
        background_info=payload.background_info,
        status="NEW",
        owner_employee_id=owner_id,
        department_id=department_id,
        created_by=actor.id,
    )
    db.add(lead)
    db.flush()
    _audit(db, actor, "CREATE_CRM_LEAD", lead.id, "创建客户线索")
    db.commit()
    db.refresh(lead)
    return lead


def list_leads(
    db: Session,
    actor: User,
    *,
    status_filter: str | None,
    keyword: str | None,
    owner_id: int | None,
    created_date=None,
):
    """按角色可见范围和筛选条件查询线索，返回按最近更新排序的对象列表。"""
    statement = visible_lead_query(db, actor)
    if created_date is not None:
        # 按自然日筛选：当天 00:00 至次日 00:00
        from datetime import timedelta

        start = datetime.combine(created_date, datetime.min.time())
        statement = statement.where(CrmLead.created_at >= start, CrmLead.created_at < start + timedelta(days=1))
    if status_filter:
        statement = statement.where(CrmLead.status == status_filter)
    if keyword:
        statement = statement.where(or_(
            CrmLead.customer_name.contains(keyword),
            CrmLead.background_info.contains(keyword),
            CrmLead.contact_phone.contains(keyword),
            CrmLead.contact_email.contains(keyword),
        ))
    if owner_id is not None:
        statement = statement.where(CrmLead.owner_employee_id == owner_id)
    return list(db.scalars(statement.order_by(CrmLead.updated_at.desc(), CrmLead.id.desc())).all())


def get_lead(db: Session, actor: User, lead_id: int) -> CrmLead:
    """读取单条线索及跟进记录；无权限或不存在时统一返回 404。"""
    lead = db.scalar(
        select(CrmLead).options(selectinload(CrmLead.follow_ups)).where(
            CrmLead.id == lead_id,
            CrmLead.is_deleted.is_(False),
        )
    )
    if lead is None or not can_access_lead(db, actor, lead.owner_employee_id, lead.department_id):
        raise HTTPException(status_code=404, detail="客户线索不存在")
    return lead


def update_lead(db: Session, actor: User, lead_id: int, changes: dict) -> CrmLead:
    """更新有权访问的线索资料；改负责人时按角色校验归属，返回刷新后的线索。"""
    lead = db.get(CrmLead, lead_id)
    if lead is None or not can_access_lead(db, actor, lead.owner_employee_id, lead.department_id):
        raise HTTPException(status_code=404, detail="客户线索不存在")
    if not changes:
        raise HTTPException(status_code=422, detail="请至少提供一个需要更新的字段")
    if "owner_employee_id" in changes:
        owner_id, department_id = _assign_owner(db, actor, changes.pop("owner_employee_id"))
        lead.owner_employee_id = owner_id
        lead.department_id = department_id
        changes["department_id"] = department_id
    for field, value in changes.items():
        setattr(lead, field, value)
    lead.updated_at = datetime.utcnow()
    _audit(db, actor, "UPDATE_CRM_LEAD", lead.id, "更新客户线索资料", {"fields": list(changes)})
    db.commit()
    db.refresh(lead)
    return lead


def add_follow_up(db: Session, actor: User, lead_id: int, payload) -> CrmLead:
    """新增跟进记录；新线索自动转为跟进中，返回含完整跟进历史的线索对象。"""
    lead = get_lead(db, actor, lead_id)
    db.add(CrmFollowUp(
        lead_id=lead.id,
        employee_id=actor.id,
        content=payload.content,
        next_action_at=payload.next_action_at,
    ))
    lead.updated_at = datetime.utcnow()
    if lead.status == "NEW":
        lead.status = "FOLLOWING_UP"
    _audit(db, actor, "ADD_CRM_FOLLOW_UP", lead.id, "新增客户跟进记录")
    db.commit()
    return get_lead(db, actor, lead_id)


def update_lead_status(db: Session, actor: User, lead_id: int, target_status: str, reason: str) -> CrmLead:
    """变更线索状态并记录前后状态及原因，返回更新后的线索对象。"""
    if target_status not in LEAD_STATUSES:
        raise HTTPException(status_code=400, detail="客户状态只能是 新线索 / 跟进中 / 已签约 / 已流失")
    lead = db.get(CrmLead, lead_id)
    if lead is None or not can_access_lead(db, actor, lead.owner_employee_id, lead.department_id):
        raise HTTPException(status_code=404, detail="客户线索不存在")
    old_status = lead.status
    lead.status = target_status
    lead.updated_at = datetime.utcnow()
    _audit(db, actor, "UPDATE_CRM_STATUS", lead.id, reason, {
        "old_status": old_status,
        "new_status": target_status,
    })
    db.commit()
    db.refresh(lead)
    return lead
