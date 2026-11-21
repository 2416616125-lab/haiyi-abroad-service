"""部门负责人维护本部门员工与学员的数据结构。"""

from pydantic import BaseModel, Field


class TeamEmployeeCreate(BaseModel):
    """新增部门员工：账号、初始密码、姓名、岗位与角色（只允许顾问 / 班主任）。"""
    username: str = Field(min_length=3, max_length=50, pattern=r"^[A-Za-z0-9_.-]+$")
    password: str = Field(min_length=8, max_length=64)
    real_name: str = Field(min_length=1, max_length=50)
    job_title: str | None = Field(default=None, max_length=100)
    roles: list[str] = Field(default_factory=lambda: ["CLASS_TEACHER"], max_length=2)


class TeamEmployeeUpdate(BaseModel):
    """编辑部门员工：姓名、岗位、在职状态与角色。"""
    real_name: str | None = Field(default=None, max_length=50)
    job_title: str | None = Field(default=None, max_length=100)
    employment_status: str | None = Field(default=None, max_length=20)
    roles: list[str] | None = Field(default=None, max_length=2)


class TeamStudentCreate(BaseModel):
    """新增学员：账号、初始密码、姓名、学号（留空自动生成）与班主任。"""
    username: str = Field(min_length=3, max_length=50, pattern=r"^[A-Za-z0-9_.-]+$")
    password: str = Field(min_length=8, max_length=64)
    real_name: str = Field(min_length=1, max_length=50)
    student_number: str | None = Field(default=None, max_length=80)
    class_teacher_ids: list[int] = Field(default_factory=list, max_length=10)


class TeamStudentUpdate(BaseModel):
    """编辑学员：姓名、学号、入学状态与班主任（传空数组表示解除全部）。"""
    real_name: str | None = Field(default=None, max_length=50)
    student_number: str | None = Field(default=None, max_length=80)
    enrollment_status: str | None = Field(default=None, max_length=20)
    class_teacher_ids: list[int] | None = Field(default=None, max_length=10)


class IdList(BaseModel):
    """批量删除 / 恢复的编号列表。"""
    ids: list[int] = Field(min_length=1, max_length=100)
