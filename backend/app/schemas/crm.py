"""CRM 接口请求和响应数据结构。"""

from datetime import datetime

from pydantic import BaseModel, Field


class LeadCreate(BaseModel):
    """新建 CRM 线索请求体；负责人能否指定由员工角色和部门规则决定。"""
    customer_name: str = Field(min_length=1, max_length=150)
    contact_phone: str | None = Field(default=None, max_length=40)
    contact_email: str | None = Field(default=None, max_length=254)
    background_info: str | None = Field(default=None, max_length=5000)
    # 普通顾问不能将线索分配给别人；领导可分配给本部门员工；管理员可跨部门分配。
    owner_employee_id: int | None = Field(default=None, gt=0)


class LeadUpdate(BaseModel):
    """更新 CRM 线索资料的请求体；只提交要修改的字段。

    负责人只允许领导 / 管理员调整，普通顾问提交会被服务层拒绝。
    """
    customer_name: str | None = Field(default=None, min_length=1, max_length=150)
    contact_phone: str | None = Field(default=None, max_length=40)
    contact_email: str | None = Field(default=None, max_length=254)
    background_info: str | None = Field(default=None, max_length=5000)
    owner_employee_id: int | None = Field(default=None, gt=0)


class LeadStatusUpdate(BaseModel):
    """CRM 状态变更请求体：目标状态及本次变更原因。"""
    # 状态合法性由服务层判定，非法值返回 400（需求 FR-018 / ACC-010 要求 400，而非 422）。
    status: str = Field(min_length=1, max_length=40)
    reason: str = Field(min_length=2, max_length=500)


class FollowUpCreate(BaseModel):
    """新增客户跟进请求体：跟进内容及可选的下次行动时间。"""
    content: str = Field(min_length=2, max_length=5000)
    next_action_at: datetime | None = None


class PublicInquiryCreate(BaseModel):
    """官网免费评估后的留资请求体：孩子姓名、联系电话与评估摘要。"""
    customer_name: str = Field(min_length=1, max_length=150, description="孩子姓名")
    contact_phone: str = Field(min_length=6, max_length=25, description="家长联系电话")
    background_info: str | None = Field(default=None, max_length=2000)


class PublicInquiryReceipt(BaseModel):
    """留资回执：线索编号、是否新建、接洽顾问与提示文案。"""
    lead_id: int
    created: bool
    owner_name: str | None
    message: str


class FollowUpRecord(BaseModel):
    """客户跟进记录响应：线索、执行员工、内容及跟进时间。"""
    id: int
    lead_id: int
    employee_id: int
    content: str
    follow_up_at: datetime
    next_action_at: datetime | None

    model_config = {"from_attributes": True}


class LeadRecord(BaseModel):
    """CRM 线索响应摘要：客户资料、负责人、部门、状态和时间戳。"""
    id: int
    customer_name: str
    contact_phone: str | None
    contact_email: str | None
    background_info: str | None
    status: str
    owner_employee_id: int | None
    department_id: int | None
    created_by: int | None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class LeadDetail(LeadRecord):
    """CRM 线索详情响应：在线索摘要基础上附加跟进记录列表。"""
    follow_ups: list[FollowUpRecord] = Field(default_factory=list)
