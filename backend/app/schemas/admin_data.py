"""管理员业务明细查询的分页响应结构。"""

from datetime import datetime

from pydantic import BaseModel, Field


class PageInfo(BaseModel):
    """分页元数据：匹配总数、当前偏移量和每页条数。"""
    total: int
    offset: int
    limit: int


class AdminLeadRow(BaseModel):
    """后台 CRM 线索列表行；用于展示客户、负责人和线索状态。"""
    id: int
    customer_name: str
    contact_phone: str | None
    contact_email: str | None
    status: str
    background_info: str | None = None
    owner_employee_id: int | None
    owner_employee_name: str | None
    department_id: int | None
    is_deleted: bool = False
    created_at: datetime


class AdminScoreRow(BaseModel):
    """后台成绩列表行；包含学生姓名、课程、分数和录入信息。"""
    id: int
    student_id: int
    student_name: str
    course_name: str
    score: float
    semester: str | None
    entered_by: int | None
    is_deleted: bool = False
    created_at: datetime


class AdminFeedbackRow(BaseModel):
    """后台反馈列表行；包含学生、处理方案、通知状态和负责人信息。"""
    id: int
    student_id: int
    student_name: str
    content: str
    status: str
    solution: str | None
    is_notified: bool
    assigned_employee_id: int | None
    is_deleted: bool = False
    created_at: datetime


class AdminRegistrationRow(BaseModel):
    """后台活动报名列表行；包含活动名称和报名联系信息。"""
    id: int
    event_id: int
    event_name: str
    customer_name: str
    contact_phone: str
    status: str
    is_deleted: bool = False
    created_at: datetime


class AdminPsychAlertSummary(BaseModel):
    """心理预警统计响应；只返回数量，不暴露任何学生个案文本。"""
    open_count: int
    following_up_count: int
    resolved_count: int
    high_risk_count: int


class AdminLeadUpdate(BaseModel):
    """管理员编辑线索的请求体；只提交需要改动的字段。"""
    customer_name: str | None = Field(default=None, max_length=150)
    contact_phone: str | None = Field(default=None, max_length=25)
    contact_email: str | None = Field(default=None, max_length=200)
    background_info: str | None = Field(default=None, max_length=5000)
    status: str | None = Field(default=None, max_length=20)
    owner_employee_id: int | None = Field(default=None, gt=0)


class AdminScoreUpdate(BaseModel):
    """管理员编辑成绩的请求体。"""
    student_id: int | None = Field(default=None, gt=0)
    course_name: str | None = Field(default=None, max_length=200)
    score: float | None = None
    semester: str | None = Field(default=None, max_length=50)


class AdminFeedbackUpdate(BaseModel):
    """管理员编辑反馈工单的请求体。"""
    content: str | None = Field(default=None, max_length=5000)
    status: str | None = Field(default=None, max_length=20)
    solution: str | None = Field(default=None, max_length=5000)
    is_notified: bool | None = None


class AdminRegistrationUpdate(BaseModel):
    """管理员编辑活动报名的请求体。"""
    customer_name: str | None = Field(default=None, max_length=150)
    contact_phone: str | None = Field(default=None, max_length=25)
    status: str | None = Field(default=None, max_length=20)
