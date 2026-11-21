"""管理员组织、角色和负责关系管理数据结构。"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class DepartmentCreate(BaseModel):
    """创建部门请求体：部门名称及可选的上级部门编号。"""
    name: str = Field(min_length=1, max_length=150)
    parent_id: int | None = Field(default=None, gt=0)


class DepartmentUpdate(BaseModel):
    """更新部门请求体：只提交需要修改的名称、上级部门或状态字段。"""
    name: str | None = Field(default=None, min_length=1, max_length=150)
    parent_id: int | None = Field(default=None, gt=0)
    status: Literal["ACTIVE", "INACTIVE"] | None = None


class DepartmentRecord(BaseModel):
    """部门响应结构：部门编号、名称、层级关系和状态。"""
    id: int
    name: str
    parent_id: int | None
    status: str

    model_config = {"from_attributes": True}


class UserRolesUpdate(BaseModel):
    """设置账号角色请求体：role_codes 是要替换成的完整角色代码列表。"""
    role_codes: list[str] = Field(min_length=1, max_length=10)


class UserDepartmentUpdate(BaseModel):
    """设置用户部门请求体；department_id 为空表示清除部门归属。"""
    department_id: int | None = Field(default=None, gt=0)


class StudentAssignmentCreate(BaseModel):
    """创建负责关系请求体：指定员工、学生档案和关系类型。"""
    employee_id: int = Field(gt=0, description="员工账号 ID（sys_user.id）")
    student_id: int = Field(gt=0, description="学生档案 ID（student_profile.id）")
    assignment_type: Literal["CLASS_TEACHER", "SUPPORT"] = "CLASS_TEACHER"


class StudentAssignmentUpdate(BaseModel):
    """负责关系状态更新请求体：is_active 为 false 表示结束关系。"""
    is_active: bool


class StudentAssignmentRecord(BaseModel):
    """负责关系响应结构：编号、双方姓名、关系类型、有效状态及审计时间。"""
    id: int
    employee_id: int
    employee_name: str
    student_id: int
    student_name: str
    assignment_type: str
    is_active: bool
    assigned_by: int | None
    assigned_at: datetime
    ended_at: datetime | None
