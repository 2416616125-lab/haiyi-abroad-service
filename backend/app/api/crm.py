"""CRM 线索 HTTP 路由。"""

from datetime import date

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.auth import User
from app.models.crm import CrmLead
from app.schemas.crm import (
    FollowUpCreate,
    LeadCreate,
    LeadDetail,
    LeadRecord,
    LeadStatusUpdate,
    LeadUpdate,
)
from app.services import crm_service, soft_delete

router = APIRouter(prefix="/api/employee/crm/leads", tags=["CRM 线索"])


@router.post("", response_model=LeadRecord, status_code=status.HTTP_201_CREATED)
def create_lead(
    payload: LeadCreate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_roles(*crm_service.CRM_ROLES)),
) -> CrmLead:
    """POST /api/employee/crm/leads：创建 CRM 线索，返回线索摘要；负责人由服务层按角色决定。"""
    return crm_service.create_lead(db, actor, payload)


@router.get("", response_model=list[LeadRecord])
def list_leads(
    status_filter: str | None = Query(default=None, alias="status", pattern="^(NEW|FOLLOWING_UP|SIGNED|LOST)$"),
    keyword: str | None = Query(default=None, max_length=150),
    owner_employee_id: int | None = Query(default=None, gt=0),
    created_date: date | None = Query(default=None),
    db: Session = Depends(get_db),
    actor: User = Depends(require_roles(*crm_service.CRM_ROLES)),
) -> list[CrmLead]:
    """GET /api/employee/crm/leads：筛选当前账号可见线索，返回 CRM 线索摘要数组。"""
    return crm_service.list_leads(
        db, actor, status_filter=status_filter, keyword=keyword,
        owner_id=owner_employee_id, created_date=created_date,
    )


@router.get("/{lead_id}", response_model=LeadDetail)
def get_lead(
    lead_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_roles(*crm_service.CRM_ROLES)),
) -> CrmLead:
    """GET /api/employee/crm/leads/{lead_id}：返回一条有权访问的线索及其跟进记录。"""
    return crm_service.get_lead(db, actor, lead_id)


@router.patch("/{lead_id}", response_model=LeadRecord)
def update_lead(
    lead_id: int,
    payload: LeadUpdate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_roles(*crm_service.CRM_ROLES)),
) -> CrmLead:
    """PATCH /api/employee/crm/leads/{lead_id}：更新线索基本资料，返回更新后的线索。"""
    return crm_service.update_lead(db, actor, lead_id, payload.model_dump(exclude_unset=True))


@router.post("/{lead_id}/follow-ups", response_model=LeadDetail, status_code=status.HTTP_201_CREATED)
def add_follow_up(
    lead_id: int,
    payload: FollowUpCreate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_roles(*crm_service.CRM_ROLES)),
) -> CrmLead:
    """POST /api/employee/crm/leads/{lead_id}/follow-ups：追加跟进记录，返回含跟进历史的线索。"""
    return crm_service.add_follow_up(db, actor, lead_id, payload)


@router.patch("/{lead_id}/status", response_model=LeadRecord)
def update_lead_status(
    lead_id: int,
    payload: LeadStatusUpdate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_roles(*crm_service.CRM_ROLES)),
) -> CrmLead:
    """PATCH /api/employee/crm/leads/{lead_id}/status：变更线索状态并记录原因，返回更新后的线索。"""
    return crm_service.update_lead_status(db, actor, lead_id, payload.status, payload.reason)


@router.delete("/{lead_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_lead(
    lead_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_roles("LEADER", "ADMIN")),
) -> None:
    """DELETE /api/employee/crm/leads/{lead_id}：领导 / 管理员软删除线索（可恢复，写审计）。"""
    lead = crm_service.get_lead(db, actor, lead_id)
    soft_delete.soft_delete(db, actor, "leads", [lead.id])
