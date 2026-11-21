"""登录、角色和员工/学生数据范围对应的 SQLAlchemy ORM 模型。"""

from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Table,
    Column,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from app.models.mixins import SoftDeleteMixin


class Base(DeclarativeBase):
    """所有 ORM 模型的共同基类。"""


# 角色关联表保留授权人和授权时间，支持追踪角色授予记录。
user_role_table = Table(
    "sys_user_role",
    Base.metadata,
    Column("user_id", ForeignKey("sys_user.id", ondelete="CASCADE"), primary_key=True),
    Column("role_id", ForeignKey("sys_role.id", ondelete="RESTRICT"), primary_key=True),
    Column("granted_by", ForeignKey("sys_user.id", ondelete="SET NULL")),
    Column("granted_at", DateTime, nullable=False, server_default=func.current_timestamp()),
)


class Department(Base):
    """组织部门表；parent_id 可指向上级部门，支持部门层级结构。"""
    __tablename__ = "department"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String, unique=True, nullable=False)
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("department.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(String, nullable=False, default="ACTIVE")


class Role(Base):
    """角色定义表；role_code 是权限判断使用的稳定代码。"""
    __tablename__ = "sys_role"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    role_code: Mapped[str] = mapped_column(String, unique=True, nullable=False)
    role_name: Mapped[str] = mapped_column(String, nullable=False)
    description: Mapped[str | None] = mapped_column(String)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class User(Base):
    """系统账号表，保存登录名、密码哈希、账号状态及用户类型。"""
    __tablename__ = "sys_user"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String, unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String, nullable=False)
    real_name: Mapped[str] = mapped_column(String, nullable=False)
    user_type: Mapped[str] = mapped_column(String, nullable=False)
    contact_phone: Mapped[str | None] = mapped_column(String)
    contact_email: Mapped[str | None] = mapped_column(String)
    status: Mapped[str] = mapped_column(String, nullable=False, default="ACTIVE")
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.current_timestamp())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.current_timestamp(), onupdate=func.current_timestamp()
    )

    # sys_user_role 里 user_id 和 granted_by 都指向 sys_user；显式指定
    # 角色关系只沿 user_id -> role_id 连接，避免 SQLAlchemy 无法判断关联路径。
    roles: Mapped[list[Role]] = relationship(
        secondary=user_role_table,
        primaryjoin=lambda: User.id == user_role_table.c.user_id,
        secondaryjoin=lambda: Role.id == user_role_table.c.role_id,
        lazy="selectin",
    )
    student_profile: Mapped["StudentProfile | None"] = relationship(back_populates="user", uselist=False)
    employee_profile: Mapped["EmployeeProfile | None"] = relationship(back_populates="user", uselist=False)


class UserRole(Base):
    """角色授予记录模型，用于新增/撤销角色时记录授权信息。"""
    __table__ = user_role_table


class StudentProfile(SoftDeleteMixin, Base):
    """学生档案表；通过 user_id 关联登录账号，业务记录使用档案 id 作为学生编号。"""
    __tablename__ = "student_profile"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("sys_user.id", ondelete="RESTRICT"), unique=True)
    student_number: Mapped[str | None] = mapped_column(String, unique=True)
    department_id: Mapped[int | None] = mapped_column(ForeignKey("department.id", ondelete="SET NULL"))
    enrollment_status: Mapped[str] = mapped_column(String, nullable=False, default="ACTIVE")
    # 学员上次查看「请假申请 / 反馈工单」的时间，用于统计「有新进度的申请」数量。
    # 审批动作会刷新记录的 updated_at，晚于这里的时间即视为学员还没看过的新进度。
    leaves_viewed_at: Mapped[datetime | None] = mapped_column(DateTime)
    feedback_viewed_at: Mapped[datetime | None] = mapped_column(DateTime)

    user: Mapped[User] = relationship(back_populates="student_profile")


class EmployeeProfile(SoftDeleteMixin, Base):
    """员工档案表；关联员工账号、所属部门和岗位信息。"""
    __tablename__ = "employee_profile"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("sys_user.id", ondelete="RESTRICT"), unique=True)
    department_id: Mapped[int | None] = mapped_column(ForeignKey("department.id", ondelete="SET NULL"))
    job_title: Mapped[str | None] = mapped_column(String)
    employment_status: Mapped[str] = mapped_column(String, nullable=False, default="ACTIVE")

    user: Mapped[User] = relationship(back_populates="employee_profile")


class EmployeeStudentAssignment(Base):
    """员工与学生的负责关系表，决定班主任可访问的学生数据范围。"""
    __tablename__ = "employee_student_assignment"
    __table_args__ = (
        UniqueConstraint("employee_id", "student_id", "assignment_type"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    employee_id: Mapped[int] = mapped_column(ForeignKey("sys_user.id", ondelete="RESTRICT"))
    student_id: Mapped[int] = mapped_column(ForeignKey("student_profile.id", ondelete="RESTRICT"))
    assignment_type: Mapped[str] = mapped_column(String, nullable=False, default="CLASS_TEACHER")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    assigned_by: Mapped[int | None] = mapped_column(ForeignKey("sys_user.id", ondelete="SET NULL"))
    assigned_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.current_timestamp())
    ended_at: Mapped[datetime | None] = mapped_column(DateTime)


class UserSession(Base):
    """登录会话表；只保存令牌哈希，并记录有效期和撤销时间。"""
    __tablename__ = "user_session"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("sys_user.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String, unique=True, nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, index=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.current_timestamp())
