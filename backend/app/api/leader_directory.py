"""部门负责人（LEADER）维护本部门员工与学员的路由。

数据范围由服务层按「当前领导所属部门」强制收窄：不能跨部门读写，
不能授予管理员 / 领导角色，删除为软删除并可恢复。
"""

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.auth import Department, StudentProfile, User
from app.schemas.admin_people import EmployeeRecord, StudentRecord
from app.schemas.leader_directory import (
    IdList,
    TeamEmployeeCreate,
    TeamEmployeeUpdate,
    TeamStudentCreate,
    TeamStudentUpdate,
)
from app.services import admin_service, leader_directory_service

router = APIRouter(prefix="/api/leader/directory", tags=["领导-部门人员"])

_LEADER_ROLES = ("LEADER", "ADMIN")


def _employee_record(db: Session, profile) -> EmployeeRecord:
    """把员工档案 + 账号 + 部门拼成前端使用的记录。"""
    user = db.get(User, profile.user_id)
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


def _student_record(db: Session, profile: StudentProfile) -> StudentRecord:
    """把学员档案拼成前端使用的记录，附带班主任姓名与编号。"""
    user = db.get(User, profile.user_id)
    department = db.get(Department, profile.department_id) if profile.department_id else None
    teachers = admin_service.class_teacher_map(db, [profile.id]).get(profile.id, [])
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
        is_deleted=profile.is_deleted,
    )


# ------------------------------------------------------------------ 员工

@router.get("/employees", response_model=list[EmployeeRecord])
def list_department_employees(
    keyword: str | None = Query(default=None, max_length=100),
    job_title: str | None = Query(default=None, max_length=100),
    role: str | None = Query(default=None, max_length=50),
    account_status: str | None = Query(default=None, pattern="^(ACTIVE|DISABLED)$"),
    only_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
    leader: User = Depends(require_roles(*_LEADER_ROLES)),
) -> list[EmployeeRecord]:
    """GET /api/leader/directory/employees：本部门员工，支持姓名/岗位/角色/状态筛选。"""
    department_id = leader_directory_service.department_id_of(db, leader)
    rows = leader_directory_service.list_employees(
        db,
        department_id=department_id,
        keyword=keyword,
        job_title=job_title,
        role_code=role,
        account_status=account_status,
        only_deleted=only_deleted,
    )
    return [_employee_record(db, profile) for profile, _, _ in rows]


@router.post("/employees", response_model=EmployeeRecord, status_code=status.HTTP_201_CREATED)
def create_department_employee(
    payload: TeamEmployeeCreate,
    db: Session = Depends(get_db),
    leader: User = Depends(require_roles(*_LEADER_ROLES)),
) -> EmployeeRecord:
    """POST /api/leader/directory/employees：在本部门新建员工账号。"""
    profile = leader_directory_service.create_employee(
        db,
        leader,
        username=payload.username,
        password=payload.password,
        real_name=payload.real_name,
        job_title=payload.job_title,
        roles=payload.roles,
    )
    return _employee_record(db, profile)


@router.patch("/employees/{user_id}", response_model=EmployeeRecord)
def update_department_employee(
    user_id: int,
    payload: TeamEmployeeUpdate,
    db: Session = Depends(get_db),
    leader: User = Depends(require_roles(*_LEADER_ROLES)),
) -> EmployeeRecord:
    """PATCH /api/leader/directory/employees/{user_id}：编辑本部门员工资料与角色。"""
    profile = leader_directory_service.update_employee(
        db, leader, user_id, payload.model_dump(exclude_unset=True)
    )
    return _employee_record(db, profile)


# ------------------------------------------------------------------ 学员

@router.get("/students", response_model=list[StudentRecord])
def list_department_students(
    keyword: str | None = Query(default=None, max_length=100),
    student_number: str | None = Query(default=None, max_length=80),
    teacher_name: str | None = Query(default=None, max_length=100),
    enrollment_status: str | None = Query(default=None, max_length=20),
    account_status: str | None = Query(default=None, pattern="^(ACTIVE|DISABLED)$"),
    only_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
    leader: User = Depends(require_roles(*_LEADER_ROLES)),
) -> list[StudentRecord]:
    """GET /api/leader/directory/students：本部门学员，支持姓名/学号/班主任/状态筛选。"""
    department_id = leader_directory_service.department_id_of(db, leader)
    rows = leader_directory_service.list_students(
        db,
        department_id=department_id,
        keyword=keyword,
        student_number=student_number,
        teacher_name=teacher_name,
        enrollment_status=enrollment_status,
        account_status=account_status,
        only_deleted=only_deleted,
    )
    return [_student_record(db, profile) for profile, _, _ in rows]


@router.post("/students", response_model=StudentRecord, status_code=status.HTTP_201_CREATED)
def create_department_student(
    payload: TeamStudentCreate,
    db: Session = Depends(get_db),
    leader: User = Depends(require_roles(*_LEADER_ROLES)),
) -> StudentRecord:
    """POST /api/leader/directory/students：新建学员账号并指定班主任。"""
    profile = leader_directory_service.create_student(
        db,
        leader,
        username=payload.username,
        password=payload.password,
        real_name=payload.real_name,
        student_number=payload.student_number,
        class_teacher_ids=payload.class_teacher_ids,
    )
    return _student_record(db, profile)


@router.patch("/students/{profile_id}", response_model=StudentRecord)
def update_department_student(
    profile_id: int,
    payload: TeamStudentUpdate,
    db: Session = Depends(get_db),
    leader: User = Depends(require_roles(*_LEADER_ROLES)),
) -> StudentRecord:
    """PATCH /api/leader/directory/students/{profile_id}：编辑学员资料与班主任。"""
    profile = leader_directory_service.update_student(
        db, leader, profile_id, payload.model_dump(exclude_unset=True)
    )
    return _student_record(db, profile)
