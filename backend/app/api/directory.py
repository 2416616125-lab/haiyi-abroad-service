"""后台人员目录接口：学生档案号与员工账号的只读对照表。

只读、仅管理员可访问。角色、部门、负责关系的写入仍走 ``/api/admin`` 下的既有接口，
避免出现第二套权限规则。
"""

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.auth import Department, EmployeeProfile, Role, StudentProfile, User, UserRole
from app.schemas.directory import DirectoryEmployee, DirectoryStudent

router = APIRouter(prefix="/api/admin/directory", tags=["后台人员目录"])


@router.get("/students", response_model=list[DirectoryStudent])
def list_students(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
) -> list[DirectoryStudent]:
    """GET /api/admin/directory/students：返回全部学生账号与档案编号。"""
    rows = db.execute(
        select(StudentProfile, User)
        .join(User, User.id == StudentProfile.user_id)
        .order_by(User.real_name)
    ).all()
    return [
        DirectoryStudent(
            student_profile_id=profile.id,
            user_id=user.id,
            real_name=user.real_name,
            student_number=profile.student_number,
            department_id=profile.department_id,
            enrollment_status=profile.enrollment_status,
            account_status=user.status,
        )
        for profile, user in rows
    ]


@router.get("/employees", response_model=list[DirectoryEmployee])
def list_employees(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
) -> list[DirectoryEmployee]:
    """GET /api/admin/directory/employees：返回全部员工账号、部门、岗位和角色。"""
    rows = db.execute(
        select(EmployeeProfile, User, Department)
        .join(User, User.id == EmployeeProfile.user_id)
        .outerjoin(Department, Department.id == EmployeeProfile.department_id)
        .order_by(User.real_name)
    ).all()

    role_map: dict[int, list[str]] = {}
    for user_id, role_code in db.execute(
        select(UserRole.user_id, Role.role_code)
        .join(Role, Role.id == UserRole.role_id)
        .where(Role.is_active.is_(True))
    ).all():
        role_map.setdefault(user_id, []).append(role_code)

    return [
        DirectoryEmployee(
            user_id=user.id,
            real_name=user.real_name,
            job_title=profile.job_title,
            department_id=profile.department_id,
            department_name=department.name if department is not None else None,
            roles=sorted(role_map.get(user.id, [])),
            account_status=user.status,
        )
        for profile, user, department in rows
    ]
