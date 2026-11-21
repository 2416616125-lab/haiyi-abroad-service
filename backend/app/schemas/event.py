"""活动查询、活动维护和报名接口的数据结构。"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

# 活动类型统一为三类，后台与 Agent 都按此取值，避免出现「线下讲座/线上直播」这类冗余分类。
EVENT_TYPE_VALUES = ("说明会", "讲座", "工作坊")
EventType = Literal["说明会", "讲座", "工作坊"]


class EventCreate(BaseModel):
    """后台创建活动请求体；活动可先保存为草稿，再发布给客户查询。"""
    event_name: str = Field(min_length=1, max_length=200)
    event_type: EventType | None = None
    description: str | None = Field(default=None, max_length=5000)
    start_time: datetime
    location: str | None = Field(default=None, max_length=500)
    max_participants: int | None = Field(default=None, ge=1)
    status: Literal["DRAFT", "PUBLISHED", "CANCELLED", "FINISHED"] = "DRAFT"


class EventUpdate(BaseModel):
    """后台更新活动请求体；只提交需要修改的活动字段。"""
    event_name: str | None = Field(default=None, min_length=1, max_length=200)
    event_type: EventType | None = None
    description: str | None = Field(default=None, max_length=5000)
    start_time: datetime | None = None
    location: str | None = Field(default=None, max_length=500)
    max_participants: int | None = Field(default=None, ge=1)
    status: Literal["DRAFT", "PUBLISHED", "CANCELLED", "FINISHED"] | None = None


class EventRecord(BaseModel):
    """活动响应结构：活动详情、发布状态、名额上限和当前报名人数。"""
    id: int
    event_name: str
    event_type: str | None
    description: str | None
    start_time: datetime
    location: str | None
    max_participants: int | None
    current_participants: int
    status: str
    is_deleted: bool = False

    model_config = {"from_attributes": True}


class RegistrationCreate(BaseModel):
    """客户活动报名请求体：报名人姓名和联系电话。"""
    customer_name: str = Field(min_length=1, max_length=150)
    contact_phone: str = Field(min_length=6, max_length=25)



class RegistrationReceipt(BaseModel):
    """报名成功回执：报名编号、活动信息、报名人和创建时间。"""
    registration_id: int
    event_id: int
    event_name: str
    customer_name: str
    status: str
    created_at: datetime


class RegistrationRecord(BaseModel):
    """后台报名记录结构：活动编号、联系方式、报名状态和创建时间。"""
    id: int
    event_id: int
    customer_name: str
    contact_phone: str
    status: str
    created_at: datetime

    model_config = {"from_attributes": True}
