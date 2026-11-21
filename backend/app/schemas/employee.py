"""员工日报接口数据结构。"""

from datetime import date, datetime

from pydantic import BaseModel, Field


class DailyReportCreate(BaseModel):
    """日报写入请求体：日期可省略，省略时由接口使用当天日期。"""
    report_date: date | None = None
    content: str = Field(min_length=1, max_length=10000)


class DailyReportRecord(BaseModel):
    """日报响应结构：日报编号、员工、日期、正文和创建时间。"""
    id: int
    employee_id: int
    employee_name: str
    report_date: date
    content: str
    created_at: datetime
