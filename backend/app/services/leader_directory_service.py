"""部门负责人维护本部门员工与学员。

与 ``/api/admin/*`` 的区别：数据范围强制收窄到当前领导所属部门，
不能授予管理员 / 领导角色，不能删除自己，也不会跨部门读写。
所有写操作都会写审计，删除为软删除（停用账号，可恢复）。
"""

from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, aliased

from app.core.security import hash_password
from app.models.admin import AuditLog
from app.models.auth import (
    Department,
    EmployeeProfile,
    EmployeeStudentAssignment,
    Role,
    StudentProfile,
    User,
    UserRole,
)
from app.services import admin_service

TEAM_ROLE_CODES = ("ADVISOR", "CLASS_TEACHER")
ENROLLMENT_STATUSES = ("ACTIVE", "GRADUATED", "WITHDRAWN")
EMPLOYMENT_STATUSES = ("ACTIVE", "INACTIVE")


def department_id_of(db: Session, user: User) -> int:
    """取当前领导所属部门；没有部门时拒绝操作，避免退化成全量权限。"""
    profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == user.id))
    if profile is None or profile.department_id is None:
        raise HTTPException(status_code=400, detail="你的账号还没有归属部门，请联系管理员设置")
    return profile.department_id


def _dept_user_ids(db: Session, department_id: int) -> list[int]:
    """返回部门内员工账号（不含已删除档案）。"""
    return list(db.scalars(
        select(EmployeeProfile.user_id).where(
            EmployeeProfile.department_id == department_id,
            EmployeeProfile.is_deleted.is_(False),
        )
    ).all())


def _guard_roles(db: Session, codes: list[str]) -> list[Role]:
    """校验可分配角色：只允许顾问 / 班主任，且必须存在并启用。"""
    unique = list(dict.fromkeys(codes or []))
    if not unique:
        raise HTTPException(status_code=422, detail="请至少选择一个角色")
    if set(unique) - set(TEAM_ROLE_CODES):
        raise HTTPException(status_code=422, detail="部门负责人只能分配顾问或班主任角色")
    roles = db.scalars(select(Role).where(Role.role_code.in_(unique), Role.is_active.is_(True))).all()
    if {role.role_code for role in roles} != set(unique):
        raise HTTPException(status_code=422, detail="角色代码不存在或已停用")
    return list(roles)


def _sync_roles(db: Session, actor: User, user_id: int, roles: list[Role]) -> None:
    """把员工的团队角色调整为给定集合，保留其他角色（如 ADMIN）不动。"""
    current = db.execute(
        select(UserRole, Role).join(Role, Role.id == UserRole.role_id).where(UserRole.user_id == user_id)
    ).all()
    wanted = {role.role_code: role.id for role in roles}
    for link, role in current:
        if role.role_code in TEAM_ROLE_CODES and role.role_code not in wanted:
            db.delete(link)
    existing = {role.role_code for _, role in current}
    for code, role_id in wanted.items():
        if code not in existing:
            db.add(UserRole(user_id=user_id, role_id=role_id, granted_by=actor.id))
    db.flush()


def _audit(db: Session, actor: User, action: str, table: str, resource_id, reason: str, details=None) -> None:
    """写入审计记录（不单独提交）。"""
    import json

    db.add(AuditLog(
        actor_user_id=actor.id,
        action=action,
        resource_type=table,
        resource_id=str(resource_id)[:200],
        reason=reason,
        details_json=json.dumps(details, ensure_ascii=False) if details else None,
    ))


# ------------------------------------------------------------------ 员工

def list_employees(
    db: Session,
    *,
    department_id: int,
    keyword: str | None = None,
    job_title: str | None = None,
    role_code: str | None = None,
    account_status: str | None = None,
    only_deleted: bool = False,
):
    """按部门列出员工档案（可选只看回收站），排除管理员账号。

    管理员由平台管理员维护，部门负责人既看不到、也改不了。
    """
    rows = admin_service.list_employees(
        db,
        keyword=keyword,
        job_title=job_title,
        department_id=department_id,
        role_code=role_code,
        account_status=account_status,
        only_deleted=only_deleted,
    )
    admin_ids = set(db.scalars(
        select(UserRole.user_id).join(Role, Role.id == UserRole.role_id).where(Role.role_code == "ADMIN")
    ).all())
    return [row for row in rows if row[1].id not in admin_ids]


def create_employee(
    db: Session,
    actor: User,
    *,
    username: str,
    password: str,
    real_name: str,
    job_title: str | None,
    roles: list[str],
) -> EmployeeProfile:
    """在本部门新建员工账号与档案，返回档案对象。"""
    department_id = department_id_of(db, actor)
    if db.scalar(select(User.id).where(User.username == username)) is not None:
        raise HTTPException(status_code=409, detail="登录名已存在")
    role_rows = _guard_roles(db, roles)

    user = User(
        username=username,
        password_hash=hash_password(password),
        real_name=real_name.strip(),
        user_type="EMPLOYEE",
        status="ACTIVE",
    )
    db.add(user)
    db.flush()
    for role in role_rows:
        db.add(UserRole(user_id=user.id, role_id=role.id, granted_by=actor.id))
    profile = EmployeeProfile(
        user_id=user.id,
        department_id=department_id,
        job_title=(job_title or None),
        employment_status="ACTIVE",
    )
    db.add(profile)
    db.flush()
    _audit(db, actor, "LEADER_CREATE_EMPLOYEE", "employee_profile", profile.id,
           "部门负责人新增员工账号", {"roles": [role.role_code for role in role_rows]})
    db.commit()
    db.refresh(profile)
    return profile


def _dept_employee(db: Session, actor: User, user_id: int) -> tuple[EmployeeProfile, User]:
    """取本部门内的员工档案；跨部门或已删除一律 404。"""
    department_id = department_id_of(db, actor)
    profile = db.scalar(select(EmployeeProfile).where(
        EmployeeProfile.user_id == user_id,
        EmployeeProfile.department_id == department_id,
        EmployeeProfile.is_deleted.is_(False),
    ))
    user = db.get(User, user_id)
    if profile is None or user is None:
        raise HTTPException(status_code=404, detail="本部门没有这位员工")
    if any(role.role_code == "ADMIN" for role in user.roles):
        raise HTTPException(status_code=400, detail="管理员账号请由平台管理员维护")
    return profile, user


def update_employee(db: Session, actor: User, user_id: int, changes: dict) -> EmployeeProfile:
    """更新本部门员工的姓名、岗位、在职状态与团队角色。"""
    if not changes:
        raise HTTPException(status_code=422, detail="请至少提供一个需要更新的字段")
    profile, user = _dept_employee(db, actor, user_id)

    if "real_name" in changes:
        name = (changes["real_name"] or "").strip()
        if not name:
            raise HTTPException(status_code=422, detail="姓名不能为空")
        user.real_name = name
    if "job_title" in changes:
        profile.job_title = changes["job_title"] or None
    if "employment_status" in changes:
        if changes["employment_status"] not in EMPLOYMENT_STATUSES:
            raise HTTPException(status_code=422, detail="在职状态只能是 ACTIVE 或 INACTIVE")
        profile.employment_status = changes["employment_status"]
    if "roles" in changes and changes["roles"] is not None:
        _sync_roles(db, actor, user_id, _guard_roles(db, changes["roles"]))

    _audit(db, actor, "LEADER_UPDATE_EMPLOYEE", "employee_profile", profile.id,
           "部门负责人更新员工信息", {"fields": sorted(changes)})
    db.commit()
    db.refresh(profile)
    return profile


# ------------------------------------------------------------------ 学员

def _student_scope(db: Session, department_id: int):
    """学员范围：档案属于本部门，或班主任属于本部门。"""
    teachers = select(EmployeeProfile.user_id).where(
        EmployeeProfile.department_id == department_id,
        EmployeeProfile.is_deleted.is_(False),
    )
    assigned = select(EmployeeStudentAssignment.student_id).where(
        EmployeeStudentAssignment.employee_id.in_(teachers),
        EmployeeStudentAssignment.is_active.is_(True),
    )
    return or_(StudentProfile.department_id == department_id, StudentProfile.id.in_(assigned))


def student_scope(db: Session, department_id: int):
    """公开的部门学员范围条件（档案属本部门，或班主任属本部门），供看板统计复用。"""
    return _student_scope(db, department_id)


def list_students(
    db: Session,
    *,
    department_id: int,
    keyword: str | None = None,
    student_number: str | None = None,
    teacher_name: str | None = None,
    enrollment_status: str | None = None,
    account_status: str | None = None,
    only_deleted: bool = False,
):
    """按部门范围列出学员，支持姓名 / 学号 / 班主任 / 入学状态 / 账号状态筛选。"""
    conditions = [
        _student_scope(db, department_id),
        StudentProfile.is_deleted.is_(True) if only_deleted else StudentProfile.is_deleted.is_(False),
    ]
    if keyword:
        conditions.append(User.real_name.contains(keyword))
    if student_number:
        conditions.append(StudentProfile.student_number.contains(student_number))
    if enrollment_status:
        conditions.append(StudentProfile.enrollment_status == enrollment_status)
    if account_status:
        conditions.append(User.status == account_status)
    if teacher_name:
        teacher = aliased(User)
        teacher_ids = select(EmployeeStudentAssignment.student_id).join(
            teacher, teacher.id == EmployeeStudentAssignment.employee_id
        ).where(
            EmployeeStudentAssignment.is_active.is_(True),
            teacher.real_name.contains(teacher_name),
        )
        conditions.append(StudentProfile.id.in_(teacher_ids))
    statement = (
        select(StudentProfile, User, Department)
        .join(User, User.id == StudentProfile.user_id)
        .outerjoin(Department, Department.id == StudentProfile.department_id)
        .where(*conditions)
        .order_by(User.real_name)
    )
    return db.execute(statement).all()


def _dept_teachers(db: Session, department_id: int) -> dict[int, str]:
    """本部门可担任班主任的员工；用于校验与回填。"""
    rows = db.execute(
        select(User.id, User.real_name)
        .join(EmployeeProfile, EmployeeProfile.user_id == User.id)
        .join(UserRole, UserRole.user_id == User.id)
        .join(Role, Role.id == UserRole.role_id)
        .where(
            EmployeeProfile.department_id == department_id,
            EmployeeProfile.is_deleted.is_(False),
            EmployeeProfile.employment_status == "ACTIVE",
            User.status == "ACTIVE",
            Role.role_code == "CLASS_TEACHER",
            Role.is_active.is_(True),
        )
    ).all()
    return {user_id: name for user_id, name in rows}


def _set_class_teachers(db: Session, actor: User, student_id: int, teacher_ids: list[int], department_id: int) -> None:
    """按差量建立 / 结束班主任关系；只接受本部门班主任。"""
    allowed = _dept_teachers(db, department_id)
    wanted = list(dict.fromkeys(teacher_ids or []))
    invalid = [tid for tid in wanted if tid not in allowed]
    if invalid:
        raise HTTPException(status_code=422, detail="只能指定本部门的班主任")

    existing = db.scalars(select(EmployeeStudentAssignment).where(
        EmployeeStudentAssignment.student_id == student_id,
        EmployeeStudentAssignment.assignment_type == "CLASS_TEACHER",
    )).all()
    by_teacher = {row.employee_id: row for row in existing}
    for row in existing:
        if row.is_active and row.employee_id not in wanted:
            row.is_active = False
            row.ended_at = datetime.utcnow()
    for teacher_id in wanted:
        row = by_teacher.get(teacher_id)
        if row is None:
            db.add(EmployeeStudentAssignment(
                employee_id=teacher_id,
                student_id=student_id,
                assignment_type="CLASS_TEACHER",
                assigned_by=actor.id,
                is_active=True,
            ))
        elif not row.is_active:
            # 唯一约束不允许重复建关系，重新启用历史记录即可
            row.is_active = True
            row.ended_at = None
            row.assigned_by = actor.id


def create_student(
    db: Session,
    actor: User,
    *,
    username: str,
    password: str,
    real_name: str,
    student_number: str | None,
    class_teacher_ids: list[int],
) -> StudentProfile:
    """在本部门新建学员账号与档案，并按需指定班主任。"""
    from app.services.auth_service import _next_student_number

    department_id = department_id_of(db, actor)
    if db.scalar(select(User.id).where(User.username == username)) is not None:
        raise HTTPException(status_code=409, detail="登录名已存在")
    if student_number and db.scalar(select(StudentProfile.id).where(
        StudentProfile.student_number == student_number
    )) is not None:
        raise HTTPException(status_code=409, detail="学号已被其他学生使用")
    role = db.scalar(select(Role).where(Role.role_code == "STUDENT", Role.is_active.is_(True)))
    if role is None:
        raise HTTPException(status_code=503, detail="学员角色未配置")

    user = User(
        username=username,
        password_hash=hash_password(password),
        real_name=real_name.strip(),
        user_type="STUDENT",
        status="ACTIVE",
    )
    db.add(user)
    db.flush()
    db.add(UserRole(user_id=user.id, role_id=role.id, granted_by=actor.id))
    profile = StudentProfile(
        user_id=user.id,
        student_number=student_number or _next_student_number(db),
        department_id=department_id,
        enrollment_status="ACTIVE",
    )
    db.add(profile)
    db.flush()
    _set_class_teachers(db, actor, profile.id, class_teacher_ids, department_id)
    _audit(db, actor, "LEADER_CREATE_STUDENT", "student_profile", profile.id,
           "部门负责人新增学员", {"class_teacher_ids": list(class_teacher_ids or [])})
    db.commit()
    db.refresh(profile)
    return profile


def _dept_student(db: Session, actor: User, profile_id: int) -> tuple[StudentProfile, User]:
    """取本部门范围内的学员档案；范围外或已删除一律 404。"""
    department_id = department_id_of(db, actor)
    profile = db.scalar(select(StudentProfile).where(
        StudentProfile.id == profile_id,
        StudentProfile.is_deleted.is_(False),
        _student_scope(db, department_id),
    ))
    user = db.get(User, profile.user_id) if profile is not None else None
    if profile is None or user is None:
        raise HTTPException(status_code=404, detail="本部门没有这位学员")
    return profile, user


def update_student(db: Session, actor: User, profile_id: int, changes: dict) -> StudentProfile:
    """更新学员姓名、学号、入学状态与班主任。"""
    if not changes:
        raise HTTPException(status_code=422, detail="请至少提供一个需要更新的字段")
    department_id = department_id_of(db, actor)
    profile, user = _dept_student(db, actor, profile_id)

    if "real_name" in changes:
        name = (changes["real_name"] or "").strip()
        if not name:
            raise HTTPException(status_code=422, detail="姓名不能为空")
        user.real_name = name
    if "student_number" in changes:
        number = (changes["student_number"] or "").strip()
        if number and db.scalar(select(StudentProfile.id).where(
            StudentProfile.student_number == number, StudentProfile.id != profile.id
        )) is not None:
            raise HTTPException(status_code=409, detail="学号已被其他学生使用")
        profile.student_number = number or profile.student_number
    if "enrollment_status" in changes:
        if changes["enrollment_status"] not in ENROLLMENT_STATUSES:
            raise HTTPException(status_code=422, detail="入学状态只能是 ACTIVE / GRADUATED / WITHDRAWN")
        profile.enrollment_status = changes["enrollment_status"]
    if changes.get("class_teacher_ids") is not None:
        _set_class_teachers(db, actor, profile.id, changes["class_teacher_ids"], department_id)

    _audit(db, actor, "LEADER_UPDATE_STUDENT", "student_profile", profile.id,
           "部门负责人更新学员信息", {"fields": sorted(changes)})
    db.commit()
    db.refresh(profile)
    return profile


# ------------------------------------------------------------------ 软删除 / 恢复

def set_people_deleted(db: Session, actor: User, kind: str, ids: list[int], deleted: bool) -> dict:
    """批量软删除或恢复本部门员工 / 学员，并同步账号启用状态。"""
    department_id = department_id_of(db, actor)
    if kind == "employees":
        if deleted and actor.id in ids:
            raise HTTPException(status_code=400, detail="不能停用自己的账号")
        if deleted:
            admin_ids = set(db.scalars(
                select(UserRole.user_id).join(Role, Role.id == UserRole.role_id).where(
                    Role.role_code == "ADMIN", UserRole.user_id.in_(ids)
                )
            ).all())
            if admin_ids:
                raise HTTPException(status_code=400, detail="管理员账号不能停用，请联系平台管理员")
        rows = list(db.scalars(select(EmployeeProfile).where(
            EmployeeProfile.user_id.in_(ids),
            EmployeeProfile.department_id == department_id,
        )).all())
        key_of = lambda row: row.user_id  # noqa: E731
        label, table = "员工", "employee_profile"
    else:
        rows = list(db.scalars(select(StudentProfile).where(
            StudentProfile.id.in_(ids),
            _student_scope(db, department_id),
        )).all())
        key_of = lambda row: row.id  # noqa: E731
        label, table = "学员", "student_profile"

    if len(rows) != len(set(ids)):
        raise HTTPException(status_code=404, detail=f"部分{label}不在你的部门范围内")

    changed = []
    for row in rows:
        if bool(row.is_deleted) == deleted:
            continue
        row.is_deleted = deleted
        row.deleted_at = datetime.utcnow() if deleted else None
        user = db.get(User, row.user_id)
        if user is not None and user.id != actor.id:
            user.status = "DISABLED" if deleted else "ACTIVE"
        changed.append(key_of(row))

    if not changed:
        raise HTTPException(status_code=400, detail=f"所选{label}已经是目标状态")

    _audit(db, actor, "SOFT_DELETE" if deleted else "SOFT_RESTORE", table, ",".join(map(str, changed)),
           f"部门负责人{'删除' if deleted else '恢复'}{label}")
    db.commit()
    return {"changed": len(changed), "ids": changed}
