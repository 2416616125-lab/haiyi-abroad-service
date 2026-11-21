"""管理后台“人员目录”的响应结构。

后台在做角色分配与负责关系配置时，需要学生档案号与员工账号的对应关系；
现有 ``/api/admin/users`` 只返回账号摘要，因此这里补一个只读目录接口，
不改变已有接口的返回结构。
"""

from pydantic import BaseModel, Field


class DirectoryStudent(BaseModel):
    """学生目录行：连接登录账号与业务档案编号。"""
    student_profile_id: int = Field(description="学生档案编号，配置负责关系时使用")
    user_id: int = Field(description="登录账号编号")
    real_name: str
    student_number: str | None = None
    department_id: int | None = None
    enrollment_status: str
    account_status: str


class DirectoryEmployee(BaseModel):
    """员工目录行：包含部门、岗位与有效角色。"""
    user_id: int
    real_name: str
    job_title: str | None = None
    department_id: int | None = None
    department_name: str | None = None
    roles: list[str] = Field(default_factory=list)
    account_status: str
