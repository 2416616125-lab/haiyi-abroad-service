"""后台人员信息（员工 / 学生）查询与维护数据结构。"""

from pydantic import BaseModel, Field

ENROLLMENT_STATUSES = ("ACTIVE", "GRADUATED", "SUSPENDED")
EMPLOYMENT_STATUSES = ("ACTIVE", "LEFT")


class EmployeeRecord(BaseModel):
    """员工信息行：账号、姓名、岗位、部门、角色与状态。"""
    user_id: int
    username: str
    real_name: str
    job_title: str | None
    department_id: int | None
    department_name: str | None
    roles: list[str] = []
    employment_status: str
    account_status: str
    is_deleted: bool = False


class StudentRecord(BaseModel):
    """学生信息行：学号、班主任、入学状态与账号状态。"""
    student_profile_id: int
    user_id: int
    username: str
    real_name: str
    student_number: str | None
    department_id: int | None
    department_name: str | None
    enrollment_status: str
    account_status: str
    class_teachers: list[str] = []
    class_teacher_ids: list[int] = []
    contact_phone: str | None = None
    contact_email: str | None = None
    is_deleted: bool = False


class EmployeeUpdate(BaseModel):
    """更新员工档案：岗位、部门与在职状态。"""
    job_title: str | None = Field(default=None, max_length=100)
    department_id: int | None = Field(default=None, gt=0)
    employment_status: str | None = Field(default=None, max_length=20)


class StudentUpdate(BaseModel):
    """更新学生档案：学号、部门、入学状态与联系方式（电话/邮箱存在账号上）。"""
    student_number: str | None = Field(default=None, max_length=80)
    department_id: int | None = Field(default=None, gt=0)
    enrollment_status: str | None = Field(default=None, max_length=20)
    contact_phone: str | None = Field(default=None, max_length=40)
    contact_email: str | None = Field(default=None, max_length=120)
