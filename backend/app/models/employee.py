"""员工日报 ORM 模型。"""

from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, Integer, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.auth import Base


class EmployeeDailyReport(Base):
    """员工日报表；唯一约束确保同一员工同一天最多一条日报。"""
    __tablename__ = "employee_daily_report"
    __table_args__ = (
        UniqueConstraint("employee_id", "report_date", name="uq_employee_daily_report_date"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    employee_id: Mapped[int] = mapped_column(ForeignKey("sys_user.id", ondelete="RESTRICT"), nullable=False, index=True)
    report_date: Mapped[date] = mapped_column(Date, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.current_timestamp())
