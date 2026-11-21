"""管理员组织、角色和负责关系 HTTP 路由。"""

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.auth import EmployeeStudentAssignment, StudentProfile, User
from app.schemas.admin_access import (
    DepartmentCreate,
    DepartmentRecord,
    DepartmentUpdate,
    StudentAssignmentCreate,
    StudentAssignmentRecord,
    StudentAssignmentUpdate,
    UserDepartmentUpdate,
    UserRolesUpdate,
)
from app.services import admin_service

router = APIRouter(prefix="/api/admin", tags=["后台组织与权限管理"])


def _assignment_response(db: Session, assignment: EmployeeStudentAssignment) -> StudentAssignmentRecord:
    """把负责关系记录补上双方姓名，返回前端使用的 StudentAssignmentRecord。"""
    employee = db.get(User, assignment.employee_id)
    student = db.get(StudentProfile, assignment.student_id)
    student_user = db.get(User, student.user_id) if student else None
    return StudentAssignmentRecord(
        id=assignment.id,
        employee_id=assignment.employee_id,
        employee_name=employee.real_name if employee else "（账号已删除）",
        student_id=assignment.student_id,
        student_name=student_user.real_name if student_user else "（档案不存在）",
        assignment_type=assignment.assignment_type,
        is_active=assignment.is_active,
        assigned_by=assignment.assigned_by,
        assigned_at=assignment.assigned_at,
        ended_at=assignment.ended_at,
    )


@router.get("/departments", response_model=list[DepartmentRecord])
def list_departments(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
):
    """GET /api/admin/departments：返回全部部门记录，供后台组织页面展示。"""
    return admin_service.list_departments(db)


@router.post("/departments", response_model=DepartmentRecord, status_code=status.HTTP_201_CREATED)
def create_department(
    payload: DepartmentCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
):
    """POST /api/admin/departments：创建部门，返回包含新部门编号的部门记录。"""
    return admin_service.create_department(db, admin, payload.name, payload.parent_id)


@router.patch("/departments/{department_id}", response_model=DepartmentRecord)
def update_department(
    department_id: int,
    payload: DepartmentUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
):
    """PATCH /api/admin/departments/{department_id}：修改部门字段，返回更新后的记录。"""
    return admin_service.update_department(
        db, admin, department_id, payload.model_dump(exclude_unset=True)
    )


@router.patch("/users/{user_id}/roles")
def set_user_roles(
    user_id: int,
    payload: UserRolesUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
):
    """PATCH /api/admin/users/{user_id}/roles：替换用户角色，返回本次角色设置结果。"""
    return admin_service.set_user_roles(db, admin, user_id, payload.role_codes)


@router.patch("/users/{user_id}/department")
def set_user_department(
    user_id: int,
    payload: UserDepartmentUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
):
    """PATCH /api/admin/users/{user_id}/department：设置员工所属部门，返回更新结果。"""
    return admin_service.set_user_department(db, admin, user_id, payload.department_id)


@router.get("/student-assignments", response_model=list[StudentAssignmentRecord])
def list_student_assignments(
    employee_id: int | None = Query(default=None, gt=0),
    student_id: int | None = Query(default=None, gt=0),
    active_only: bool = True,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
):
    """GET /api/admin/student-assignments：筛选员工与学生的负责关系并返回姓名化记录列表。"""
    assignments = admin_service.list_student_assignments(
        db, employee_id=employee_id, student_id=student_id, active_only=active_only
    )
    return [_assignment_response(db, row) for row in assignments]


@router.post(
    "/student-assignments",
    response_model=StudentAssignmentRecord,
    status_code=status.HTTP_201_CREATED,
)
def create_student_assignment(
    payload: StudentAssignmentCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
):
    """POST /api/admin/student-assignments：建立员工负责学生的关系，返回关系详情。"""
    assignment = admin_service.create_student_assignment(
        db,
        admin,
        payload.employee_id,
        payload.student_id,
        payload.assignment_type,
    )
    return _assignment_response(db, assignment)


@router.patch("/student-assignments/{assignment_id}")
def update_student_assignment(
    assignment_id: int,
    payload: StudentAssignmentUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
):
    """PATCH /api/admin/student-assignments/{assignment_id}：启用或结束负责关系，返回更新结果。"""
    return admin_service.set_student_assignment_active(
        db, admin, assignment_id, payload.is_active
    )
