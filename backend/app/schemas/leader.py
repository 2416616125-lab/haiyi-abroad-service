"""领导视图（团队看板）的只读响应结构。"""

from datetime import date

from pydantic import BaseModel, Field


class LeadTrendPoint(BaseModel):
    """一日的新增线索与跟进条数，用于团队趋势折线。"""
    stat_date: date
    new_leads: int
    follow_ups: int


class LeaderOverview(BaseModel):
    """部门负责人的看板概览：只做聚合统计，不返回学生个案文本。"""
    department_id: int | None = Field(default=None, description="当前领导所属部门编号")
    department_name: str | None = Field(default=None, description="部门名称")
    job_title: str | None = Field(default=None, description="岗位名称")
    team_size: int = Field(default=0, description="部门在职员工数")
    reported_today: int = Field(default=0, description="今日已提交日报的人数")
    reports_missing_today: int = Field(default=0, description="今日尚未提交日报的人数")
    lead_total: int = Field(default=0, description="部门线索总数")
    lead_new: int = Field(default=0, description="待跟进线索数")
    lead_following_up: int = Field(default=0, description="跟进中线索数")
    lead_signed: int = Field(default=0, description="已签约线索数")
    lead_lost: int = Field(default=0, description="已流失线索数")
    signed_rate: float = Field(default=0.0, description="签约率，保留一位小数的百分比")
    pending_actions: int = Field(default=0, description="已到期但未完成的跟进事项数")
    lead_trend: list[LeadTrendPoint] = Field(default_factory=list, description="最近 7 天线索趋势")


class LeaderTeamMember(BaseModel):
    """部门成员一行的绩效快照。"""
    employee_id: int
    real_name: str
    job_title: str | None = None
    roles: list[str] = Field(default_factory=list)
    reported_today: bool = Field(default=False, description="今日是否已提交日报")
    lead_count: int = Field(default=0, description="名下线索数")
    signed_count: int = Field(default=0, description="名下已签约线索数")
    last_report_date: date | None = Field(default=None, description="最近一次提交日报的日期")


class LeaderTeamResponse(BaseModel):
    """部门成员列表响应。"""
    department_id: int | None = None
    department_name: str | None = None
    items: list[LeaderTeamMember] = Field(default_factory=list)
