"""后台账号管理接口的数据结构。"""

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.auth import UserSummary


class AdminUserCreate(BaseModel):
    """管理员创建账号请求体；员工/学生档案与角色由后台服务同步建立。"""
    username: str = Field(min_length=3, max_length=100)
    password: str = Field(min_length=12, max_length=200)
    real_name: str = Field(min_length=1, max_length=100)
    user_type: Literal["STUDENT", "EMPLOYEE"]
    roles: list[str] = Field(min_length=1)
    contact_phone: str | None = Field(default=None, max_length=40)
    contact_email: str | None = Field(default=None, max_length=254)
    department_id: int | None = Field(default=None, gt=0)
    student_number: str | None = Field(default=None, max_length=80)
    job_title: str | None = Field(default=None, max_length=100)


class AdminUserStatusUpdate(BaseModel):
    """账号状态更新请求体：目标状态和必须填写的操作原因。"""
    status: Literal["ACTIVE", "DISABLED"]
    reason: str = Field(min_length=3, max_length=500)


class AdminOverview(BaseModel):
    """后台首页统计响应：各业务对象数量，不包含学生个案内容。"""
    user_count: int
    student_count: int
    employee_count: int
    active_lead_count: int
    open_alert_count: int
    open_ticket_count: int
    published_event_count: int
    registration_count: int
    registration_recent_count: int


class AdminUserList(BaseModel):
    """管理员用户分页响应：当前页账号摘要、偏移量、页长和匹配总数。"""
    items: list[UserSummary]
    offset: int
    limit: int
    total: int
