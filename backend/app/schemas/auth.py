"""登录相关的 API 请求和响应结构。"""

from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    """登录请求体：由调用方提交用户名和密码。"""
    username: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=200)


class RegisterRequest(BaseModel):
    """学员自助注册请求体；登录名只允许字母、数字与下划线。"""
    real_name: str = Field(min_length=1, max_length=50)
    username: str = Field(min_length=3, max_length=50, pattern=r"^[A-Za-z0-9_]+$")
    password: str = Field(min_length=8, max_length=128)
    contact_phone: str | None = Field(default=None, max_length=25)
    contact_email: str | None = Field(default=None, max_length=100)


class DeactivateRequest(BaseModel):
    """注销账号请求体：需要再次输入密码确认。"""
    password: str = Field(min_length=1, max_length=200)


class UserSummary(BaseModel):
    """用户摘要响应：只包含前端展示账号和角色所需的非敏感字段。"""
    id: int
    username: str
    real_name: str
    user_type: str
    roles: list[str]
    # 账号状态决定后台「启用 / 停用」按钮的当前值，不属于敏感信息。
    status: str = "ACTIVE"
    # 员工端菜单按部门业务决定：市场部（有顾问）看客户线索，教学部（有班主任）看员工与学员。
    department_id: int | None = None
    department_name: str | None = None
    dept_roles: list[str] = []


class LoginResponse(BaseModel):
    """登录成功响应：包含访问令牌、有效秒数和当前用户摘要。"""
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserSummary
