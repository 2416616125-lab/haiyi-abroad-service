"""后台人员信息（员工 / 学生）查询与维护路由。

删除为软删除：档案标记 is_deleted 并停用账号，可恢复；不能删除自己或管理员账号。
"""

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.admin import AuditLog
from app.models.auth import Department, EmployeeProfile, Role, StudentProfile, User, UserRole
from app.schemas.admin_people import (
    EmployeeRecord,
    EmployeeUpdate,
    StudentRecord,
    StudentUpdate,
)
from app.services import admin_service

router = APIRouter(prefix="/api/admin", tags=["后台人员信息"])


class PersonIdList(BaseModel):
    """批量操作请求体。"""

    ids: list[int] = Field(min_length=1, max_length=200)


def _departments(db: Session) -> dict[int, str]:
    return {row.id: row.name for row in db.scalars(select(Department)).all()}


def _call_teachers(db: Session, student_ids: list[int]):
    return admin_service.class_teacher_map(db, student_ids)


@router.get("/employees", response_model=list[EmployeeRecord])
def list_employees(
    keyword: str | None = Query(default=None, max_length=100),
    job_title: str | None = Query(default=None, max_length=100),
    department_id: int | None = Query(default=None, gt=0),
    role: str | None = Query(default=None, max_length=50),
    account_status: str | None = Query(default=None, pattern="^(ACTIVE|DISABLED)$"),
    only_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
) -> list[EmployeeRecord]:
    """GET /api/admin/employees：员工信息列表，支持姓名/岗位/部门/角色/状态筛选。"""
    rows = admin_service.list_employees(
        db,
        keyword=keyword,
        job_title=job_title,
        department_id=department_id,
        role_code=role,
        account_status=account_status,
        only_deleted=only_deleted,
    )
    roles = admin_service._role_map(db, [user.id for _, user, _ in rows])
    return [
        EmployeeRecord(
            user_id=user.id,
            username=user.username,
            real_name=user.real_name,
            job_title=profile.job_title,
            department_id=profile.department_id,
            department_name=department.name if department else None,
            roles=roles.get(user.id, []),
            employment_status=profile.employment_status,
            account_status=user.status,
            is_deleted=profile.is_deleted,
        )
        for profile, user, department in rows
    ]


@router.patch("/employees/{user_id}", response_model=EmployeeRecord)
def update_employee(
    user_id: int,
    payload: EmployeeUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> EmployeeRecord:
    """PATCH /api/admin/employees/{user_id}：更新岗位、部门与在职状态。"""
    profile = admin_service.update_employee(db, admin, user_id, payload.model_dump(exclude_unset=True))
    user = db.get(User, user_id)
    department = db.get(Department, profile.department_id) if profile.department_id else None
    return EmployeeRecord(
        user_id=user.id,
        username=user.username,
        real_name=user.real_name,
        job_title=profile.job_title,
        department_id=profile.department_id,
        department_name=department.name if department else None,
        roles=admin_service._role_map(db, [user.id]).get(user.id, []),
        employment_status=profile.employment_status,
        account_status=user.status,
        is_deleted=profile.is_deleted,
    )


@router.get("/students", response_model=list[StudentRecord])
def list_students(
    keyword: str | None = Query(default=None, max_length=100),
    student_number: str | None = Query(default=None, max_length=80),
    teacher_id: int | None = Query(default=None, gt=0),
    teacher_name: str | None = Query(default=None, max_length=100),
    enrollment_status: str | None = Query(default=None, max_length=20),
    account_status: str | None = Query(default=None, pattern="^(ACTIVE|DISABLED)$"),
    only_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
) -> list[StudentRecord]:
    """GET /api/admin/students：学生信息列表，支持姓名/学号/班主任/入学状态筛选。"""
    rows = admin_service.list_students(
        db,
        keyword=keyword,
        student_number=student_number,
        teacher_id=teacher_id,
        teacher_name=teacher_name,
        enrollment_status=enrollment_status,
        account_status=account_status,
        only_deleted=only_deleted,
    )
    teachers = _call_teachers(db, [profile.id for profile, _, _ in rows])
    return [
        StudentRecord(
            student_profile_id=profile.id,
            user_id=user.id,
            username=user.username,
            real_name=user.real_name,
            student_number=profile.student_number,
            department_id=profile.department_id,
            department_name=department.name if department else None,
            enrollment_status=profile.enrollment_status,
            account_status=user.status,
            class_teachers=[name for _, name in teachers.get(profile.id, [])],
            class_teacher_ids=[employee_id for employee_id, _ in teachers.get(profile.id, [])],
            contact_phone=user.contact_phone,
            contact_email=user.contact_email,
            is_deleted=profile.is_deleted,
        )
        for profile, user, department in rows
    ]


@router.patch("/students/{profile_id}", response_model=StudentRecord)
def update_student(
    profile_id: int,
    payload: StudentUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> StudentRecord:
    """PATCH /api/admin/students/{profile_id}：更新学号、部门与入学状态。"""
    profile = admin_service.update_student(db, admin, profile_id, payload.model_dump(exclude_unset=True))
    user = db.get(User, profile.user_id)
    department = db.get(Department, profile.department_id) if profile.department_id else None
    teachers = _call_teachers(db, [profile.id]).get(profile.id, [])
    return StudentRecord(
        student_profile_id=profile.id,
        user_id=user.id,
        username=user.username,
        real_name=user.real_name,
        student_number=profile.student_number,
        department_id=profile.department_id,
        department_name=department.name if department else None,
        enrollment_status=profile.enrollment_status,
        account_status=user.status,
        class_teachers=[name for _, name in teachers],
        class_teacher_ids=[employee_id for employee_id, _ in teachers],
        contact_phone=user.contact_phone,
        contact_email=user.contact_email,
        is_deleted=profile.is_deleted,
    )


def _guard_employee(db: Session, actor: User, ids: list[int]) -> None:
    """禁止删除自己或管理员账号，避免把平台锁死。"""
    if actor.id in ids:
        raise HTTPException(status_code=400, detail="不能删除当前登录的管理员账号")
    admin_ids = set(db.scalars(
        select(UserRole.user_id).join(Role, Role.id == UserRole.role_id).where(Role.role_code == "ADMIN")
    ).all())
    blocked = [item for item in ids if item in admin_ids]
    if blocked:
        raise HTTPException(status_code=400, detail="管理员账号不能删除，请先调整其角色")


def _set_people_deleted(db: Session, actor: User, kind: str, ids: list[int], deleted: bool) -> dict:
    """批量软删除或恢复员工/学生，并同步账号启用状态。"""
    if kind == "employees":
        if deleted:
            _guard_employee(db, actor, ids)
        rows = list(db.scalars(select(EmployeeProfile).where(EmployeeProfile.user_id.in_(ids))).all())
        key_of = lambda row: row.user_id  # noqa: E731
        label, table = "员工", "employee_profile"
    else:
        rows = list(db.scalars(select(StudentProfile).where(StudentProfile.id.in_(ids))).all())
        key_of = lambda row: row.id  # noqa: E731
        label, table = "学生", "student_profile"

    changed = []
    for row in rows:
        if bool(row.is_deleted) == deleted:
            continue
        row.is_deleted = deleted
        row.deleted_at = datetime_now() if deleted else None
        user = db.get(User, row.user_id)
        if user is not None:
            user.status = "DISABLED" if deleted else "ACTIVE"
        changed.append(key_of(row))

    if not changed:
        raise HTTPException(status_code=400, detail=f"所选{label}已经是目标状态")

    db.add(AuditLog(
        actor_user_id=actor.id,
        action="SOFT_DELETE" if deleted else "SOFT_RESTORE",
        resource_type=table,
        resource_id=",".join(str(item) for item in changed)[:200],
        reason=f"批量{'删除' if deleted else '恢复'}{label}信息",
    ))
    db.commit()
    return {"changed": len(changed), "ids": changed}


def datetime_now():
    """统一取当前时间，便于替换为可注入时钟。"""
    from datetime import datetime

    return datetime.utcnow()


@router.post("/employees/batch-delete")
def delete_employees(
    payload: PersonIdList,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """POST /api/admin/employees/batch-delete：软删除员工（同时停用账号）。"""
    return _set_people_deleted(db, admin, "employees", payload.ids, True)


@router.post("/employees/batch-restore")
def restore_employees(
    payload: PersonIdList,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """POST /api/admin/employees/batch-restore：恢复员工并重新启用账号。"""
    return _set_people_deleted(db, admin, "employees", payload.ids, False)


@router.post("/students/batch-delete")
def delete_students(
    payload: PersonIdList,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """POST /api/admin/students/batch-delete：软删除学生（同时停用账号）。"""
    return _set_people_deleted(db, admin, "students", payload.ids, True)


@router.post("/students/batch-restore")
def restore_students(
    payload: PersonIdList,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> dict:
    """POST /api/admin/students/batch-restore：恢复学生并重新启用账号。"""
    return _set_people_deleted(db, admin, "students", payload.ids, False)
