"""CRM 客户线索和跟进记录 ORM 模型。"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.auth import Base
from app.models.mixins import SoftDeleteMixin


class CrmLead(SoftDeleteMixin, Base):
    """CRM 客户线索表，保存客户联系信息、负责人、部门和跟进状态。"""
    __tablename__ = "crm_lead"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    customer_name: Mapped[str] = mapped_column(String, nullable=False)
    contact_phone: Mapped[str | None] = mapped_column(String)
    contact_email: Mapped[str | None] = mapped_column(String)
    background_info: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String, nullable=False, default="NEW", index=True)
    owner_employee_id: Mapped[int | None] = mapped_column(ForeignKey("sys_user.id", ondelete="SET NULL"), index=True)
    department_id: Mapped[int | None] = mapped_column(ForeignKey("department.id", ondelete="SET NULL"), index=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("sys_user.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.current_timestamp())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.current_timestamp(), onupdate=func.current_timestamp()
    )

    follow_ups: Mapped[list["CrmFollowUp"]] = relationship(
        back_populates="lead", order_by="CrmFollowUp.follow_up_at.desc()", cascade="all, delete-orphan"
    )


class CrmFollowUp(Base):
    """CRM 跟进记录表；每条记录关联一条线索和执行跟进的员工。"""
    __tablename__ = "crm_follow_up"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    lead_id: Mapped[int] = mapped_column(ForeignKey("crm_lead.id", ondelete="CASCADE"), nullable=False, index=True)
    employee_id: Mapped[int] = mapped_column(ForeignKey("sys_user.id", ondelete="RESTRICT"), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    follow_up_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.current_timestamp())
    next_action_at: Mapped[datetime | None] = mapped_column(DateTime)

    lead: Mapped[CrmLead] = relationship(back_populates="follow_ups")
