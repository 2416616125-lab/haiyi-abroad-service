"""管理员后台业务查询服务。

此层负责查询规则、筛选和关联数据；API 路由只负责参数与 HTTP 响应。
心理预警只提供汇总，不向普通管理员返回个案原文。
"""

import json
from datetime import datetime, time, timedelta

from fastapi import HTTPException
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import Session, aliased, selectinload

from app.core.security import hash_password
from app.models.admin import AuditLog
from app.models.auth import (
    Department, EmployeeProfile, Role, StudentProfile, User, UserRole,
)
from app.models.course import CourseProject
from app.models.crm import CrmLead
from app.models.event import EventLecture, EventRegistration
from app.models.student import StudentFeedbackTicket, StudentPsychAlert, StudentScore


def query_leads(
    db: Session, *, offset: int, limit: int, status_filter: str | None, keyword: str | None,
    only_deleted: bool = False,
):
    """按状态/关键词分页查线索，返回 (匹配总数, 当前页的线索与负责人姓名行)。"""
    statement = (
        select(CrmLead, User.real_name)
        .outerjoin(User, User.id == CrmLead.owner_employee_id)
    )
    count_statement = select(func.count(CrmLead.id))
    if only_deleted:
        statement = statement.where(CrmLead.is_deleted.is_(True))
        count_statement = count_statement.where(CrmLead.is_deleted.is_(True))
    else:
        statement = statement.where(CrmLead.is_deleted.is_(False))
        count_statement = count_statement.where(CrmLead.is_deleted.is_(False))
    if status_filter:
        statement = statement.where(CrmLead.status == status_filter)
        count_statement = count_statement.where(CrmLead.status == status_filter)
    if keyword:
        condition = or_(
            CrmLead.customer_name.contains(keyword),
            CrmLead.contact_phone.contains(keyword),
            CrmLead.contact_email.contains(keyword),
            CrmLead.background_info.contains(keyword),
        )
        statement = statement.where(condition)
        count_statement = count_statement.where(condition)
    total = int(db.scalar(count_statement) or 0)
    rows = db.execute(
        statement.order_by(CrmLead.updated_at.desc(), CrmLead.id.desc())
        .offset(offset).limit(limit)
    ).all()
    return total, rows


def query_scores(
    db: Session,
    *,
    offset: int,
    limit: int,
    student_id: int | None = None,
    student_name: str | None = None,
    course_name: str | None = None,
    semester: str | None = None,
    min_score: float | None = None,
    max_score: float | None = None,
    only_deleted: bool = False,
):
    """按学生/课程/学期模糊匹配与分数区间分页查成绩，返回 (匹配总数, 当前页的成绩与学生姓名行)。"""
    statement = (
        select(StudentScore, User.real_name)
        .join(StudentProfile, StudentProfile.id == StudentScore.student_id)
        .join(User, User.id == StudentProfile.user_id)
    )
    count_statement = (
        select(func.count(StudentScore.id))
        .select_from(StudentScore)
        .join(StudentProfile, StudentProfile.id == StudentScore.student_id)
        .join(User, User.id == StudentProfile.user_id)
    )

    conditions = [StudentScore.is_deleted.is_(True) if only_deleted else StudentScore.is_deleted.is_(False)]
    if student_id is not None:
        conditions.append(StudentScore.student_id == student_id)
    if student_name:
        conditions.append(User.real_name.contains(student_name))
    if course_name:
        conditions.append(StudentScore.course_name.contains(course_name))
    if semester:
        conditions.append(StudentScore.semester.contains(semester))
    if min_score is not None:
        conditions.append(StudentScore.score >= min_score)
    if max_score is not None:
        conditions.append(StudentScore.score <= max_score)

    for condition in conditions:
        statement = statement.where(condition)
        count_statement = count_statement.where(condition)

    total = int(db.scalar(count_statement) or 0)
    rows = db.execute(
        statement.order_by(StudentScore.created_at.desc(), StudentScore.id.desc())
        .offset(offset).limit(limit)
    ).all()
    return total, rows


def query_feedback_tickets(
    db: Session,
    *,
    offset: int,
    limit: int,
    status_filter: str | None = None,
    student_name: str | None = None,
    question: str | None = None,
    solution: str | None = None,
    submitted_date=None,
    only_deleted: bool = False,
):
    """按学生/问题/状态/处理方案/提交日期分页查反馈工单，返回 (匹配总数, 当前页的工单与学生姓名行)。"""
    statement = (
        select(StudentFeedbackTicket, User.real_name)
        .join(StudentProfile, StudentProfile.id == StudentFeedbackTicket.student_id)
        .join(User, User.id == StudentProfile.user_id)
    )
    count_statement = (
        select(func.count(StudentFeedbackTicket.id))
        .select_from(StudentFeedbackTicket)
        .join(StudentProfile, StudentProfile.id == StudentFeedbackTicket.student_id)
        .join(User, User.id == StudentProfile.user_id)
    )

    conditions = [StudentFeedbackTicket.is_deleted.is_(True) if only_deleted else StudentFeedbackTicket.is_deleted.is_(False)]
    if status_filter:
        conditions.append(StudentFeedbackTicket.status == status_filter)
    if student_name:
        conditions.append(User.real_name.contains(student_name))
    if question:
        conditions.append(StudentFeedbackTicket.content.contains(question))
    if solution:
        conditions.append(StudentFeedbackTicket.solution.contains(solution))
    if submitted_date is not None:
        day_start = datetime.combine(submitted_date, time.min)
        conditions.append(StudentFeedbackTicket.created_at >= day_start)
        conditions.append(StudentFeedbackTicket.created_at < day_start + timedelta(days=1))

    for condition in conditions:
        statement = statement.where(condition)
        count_statement = count_statement.where(condition)

    total = int(db.scalar(count_statement) or 0)
    rows = db.execute(
        statement.order_by(StudentFeedbackTicket.created_at.desc(), StudentFeedbackTicket.id.desc())
        .offset(offset).limit(limit)
    ).all()
    return total, rows


def query_event_registrations(
    db: Session,
    *,
    offset: int,
    limit: int,
    event_id: int | None = None,
    event_name: str | None = None,
    customer_name: str | None = None,
    contact_phone: str | None = None,
    status_filter: str | None = None,
    only_deleted: bool = False,
):
    """按活动/报名人/联系电话/状态筛选报名记录，返回 (匹配总数, 当前页的报名记录与活动名称行)。"""
    statement = (
        select(EventRegistration, EventLecture.event_name)
        .join(EventLecture, EventLecture.id == EventRegistration.event_id)
    )
    count_statement = (
        select(func.count(EventRegistration.id))
        .select_from(EventRegistration)
        .join(EventLecture, EventLecture.id == EventRegistration.event_id)
    )

    conditions = [EventRegistration.is_deleted.is_(True) if only_deleted else EventRegistration.is_deleted.is_(False)]
    if event_id is not None:
        conditions.append(EventRegistration.event_id == event_id)
    if event_name:
        conditions.append(EventLecture.event_name.contains(event_name))
    if customer_name:
        conditions.append(EventRegistration.customer_name.contains(customer_name))
    if contact_phone:
        conditions.append(EventRegistration.contact_phone.contains(contact_phone))
    if status_filter:
        conditions.append(EventRegistration.status == status_filter)

    for condition in conditions:
        statement = statement.where(condition)
        count_statement = count_statement.where(condition)

    total = int(db.scalar(count_statement) or 0)
    rows = db.execute(
        statement.order_by(EventRegistration.created_at.desc(), EventRegistration.id.desc())
        .offset(offset).limit(limit)
    ).all()
    return total, rows


def summarize_psych_alerts(db: Session) -> dict[str, int]:
    """统计心理预警数量，避免后台概览暴露敏感个案内容。

    返回包含待处理、跟进中、已解决和未解决高危数量的字典；每个值都是整数。
    """
    statuses = {
        "open_count": "OPEN",
        "following_up_count": "FOLLOWING_UP",
        "resolved_count": "RESOLVED",
    }
    summary = {
        key: int(db.scalar(select(func.count(StudentPsychAlert.id)).where(
            StudentPsychAlert.status == value
        )) or 0)
        for key, value in statuses.items()
    }
    summary["high_risk_count"] = int(db.scalar(select(func.count(StudentPsychAlert.id)).where(
        StudentPsychAlert.risk_level == "HIGH",
        StudentPsychAlert.status != "RESOLVED",
    )) or 0)
    return summary

# 管理员账号和课程项目的业务流程也集中在服务层。
def _write_audit(db: Session, actor: User, action: str, resource: str, resource_id: int, reason: str, details=None):
    """把审计记录加入当前数据库事务，不单独提交。

    无返回值；调用方稍后统一提交业务修改和审计记录，确保两者同时成功或失败。
    """
    db.add(AuditLog(
        actor_user_id=actor.id,
        action=action,
        resource_type=resource,
        resource_id=str(resource_id),
        reason=reason,
        details_json=json.dumps(details, ensure_ascii=False) if details else None,
    ))


def user_summary(user: User) -> dict:
    """生成可返回给前端的用户摘要字典，排除密码哈希、会话令牌等敏感字段。"""
    return {
        "id": user.id,
        "username": user.username,
        "real_name": user.real_name,
        "user_type": user.user_type,
        "roles": [role.role_code for role in user.roles if role.is_active],
        "status": user.status,
    }


def query_overview(db: Session) -> dict[str, int]:
    """统计后台首页卡片所需数量，返回字段名到整数计数的字典。"""
    statements = {
        "user_count": "SELECT COUNT(*) FROM sys_user",
        "student_count": "SELECT COUNT(*) FROM student_profile",
        "employee_count": "SELECT COUNT(*) FROM employee_profile",
        "active_lead_count": "SELECT COUNT(*) FROM crm_lead WHERE status IN ('NEW', 'FOLLOWING_UP')",
        "open_alert_count": "SELECT COUNT(*) FROM student_psych_alert WHERE status IN ('OPEN', 'FOLLOWING_UP')",
        "open_ticket_count": "SELECT COUNT(*) FROM student_feedback_ticket WHERE status IN ('PENDING', 'PROCESSING')",
        "published_event_count": "SELECT COUNT(*) FROM event_lecture WHERE status = 'PUBLISHED'",
        # 活动报名的总量与近 7 天增量：客户在官网或客户助手里报名后，后台要能看见。
        "registration_count": "SELECT COUNT(*) FROM event_registration WHERE is_deleted = 0",
        "registration_recent_count": (
            "SELECT COUNT(*) FROM event_registration "
            "WHERE is_deleted = 0 AND date(created_at) >= date('now', '-6 day')"
        ),
    }
    return {key: int(db.execute(text(sql)).scalar_one()) for key, sql in statements.items()}


def query_users(
    db: Session, *, offset: int, limit: int, keyword: str | None,
    user_type: str | None, account_status: str | None,
):
    """按关键词、用户类型和状态分页查询账号，返回 (总数, User 对象列表)。"""
    statement = select(User).options(selectinload(User.roles))
    count_statement = select(func.count(User.id))
    if keyword:
        condition = (User.username.contains(keyword)) | (User.real_name.contains(keyword))
        statement = statement.where(condition)
        count_statement = count_statement.where(condition)
    if user_type:
        statement = statement.where(User.user_type == user_type)
        count_statement = count_statement.where(User.user_type == user_type)
    if account_status:
        statement = statement.where(User.status == account_status)
        count_statement = count_statement.where(User.status == account_status)
    total = int(db.scalar(count_statement) or 0)
    users = db.scalars(statement.order_by(User.id).offset(offset).limit(limit)).all()
    return total, users


def create_user(db: Session, actor: User, payload) -> User:
    """校验并创建账号、档案和角色关系，写审计日志后返回新 User 对象。"""
    if db.scalar(select(User.id).where(User.username == payload.username)) is not None:
        raise HTTPException(status_code=409, detail="用户名已存在")
    if payload.user_type == "STUDENT" and payload.roles != ["STUDENT"]:
        raise HTTPException(status_code=422, detail="学生账号只能分配 STUDENT 角色")
    if payload.user_type == "EMPLOYEE" and "STUDENT" in payload.roles:
        raise HTTPException(status_code=422, detail="员工账号不能分配 STUDENT 角色")
    if len(set(payload.roles)) != len(payload.roles):
        raise HTTPException(status_code=422, detail="角色列表中存在重复项")
    roles = db.scalars(select(Role).where(
        Role.role_code.in_(payload.roles), Role.is_active.is_(True)
    )).all()
    if {role.role_code for role in roles} != set(payload.roles):
        raise HTTPException(status_code=422, detail="角色代码不存在或已停用")
    if payload.department_id is not None and db.get(Department, payload.department_id) is None:
        raise HTTPException(status_code=404, detail="部门不存在")

    user = User(
        username=payload.username,
        password_hash=hash_password(payload.password),
        real_name=payload.real_name,
        user_type=payload.user_type,
        contact_phone=payload.contact_phone,
        contact_email=payload.contact_email,
        status="ACTIVE",
    )
    db.add(user)
    db.flush()
    for role in roles:
        db.add(UserRole(user_id=user.id, role_id=role.id, granted_by=actor.id))
    if payload.user_type == "STUDENT":
        from app.services.auth_service import _next_student_number

        db.add(StudentProfile(
            user_id=user.id,
            # 未填学号时按现有最大编号顺延，避免出现空学号
            student_number=payload.student_number or _next_student_number(db),
            department_id=payload.department_id,
        ))
    else:
        db.add(EmployeeProfile(
            user_id=user.id,
            department_id=payload.department_id,
            job_title=getattr(payload, "job_title", None),
        ))
    _write_audit(db, actor, "CREATE_USER", "sys_user", user.id, "管理员创建账号", {
        "user_type": payload.user_type,
        "roles": payload.roles,
    })
    db.commit()
    db.refresh(user)
    return user


def set_user_status(db: Session, actor: User, user_id: int, new_status: str, reason: str) -> User:
    """变更账号启用状态并审计；保护当前管理员和最后一个有效管理员，返回更新后的 User。"""
    user = db.scalar(select(User).options(selectinload(User.roles)).where(User.id == user_id))
    if user is None:
        raise HTTPException(status_code=404, detail="账号不存在")
    if user.id == actor.id and new_status == "DISABLED":
        raise HTTPException(status_code=400, detail="不能停用当前登录的管理员账号")
    is_admin = any(role.role_code == "ADMIN" for role in user.roles)
    if is_admin and new_status == "DISABLED" and user.status == "ACTIVE":
        active_admin_count = db.scalar(
            select(func.count(User.id))
            .join(UserRole, UserRole.user_id == User.id)
            .join(Role, Role.id == UserRole.role_id)
            .where(User.status == "ACTIVE", Role.role_code == "ADMIN")
        ) or 0
        if active_admin_count <= 1:
            raise HTTPException(status_code=400, detail="不能停用最后一个可用管理员")
    old_status = user.status
    user.status = new_status
    user.updated_at = datetime.utcnow()
    _write_audit(db, actor, "UPDATE_USER_STATUS", "sys_user", user.id, reason, {
        "old_status": old_status,
        "new_status": new_status,
    })
    db.commit()
    db.refresh(user)
    return user


def list_course_projects(db: Session, *, only_deleted: bool = False):
    """按编号升序返回课程/项目目录：默认只看未删除，only_deleted 时只看回收站。"""
    statement = select(CourseProject)
    statement = statement.where(
        CourseProject.is_deleted.is_(True) if only_deleted else CourseProject.is_deleted.is_(False)
    )
    return list(db.scalars(statement.order_by(CourseProject.id)).all())


def create_course_project(db: Session, actor: User, values: dict) -> CourseProject:
    """写入课程/项目目录并记录审计日志，返回新建的目录对象。"""
    project = CourseProject(**values)
    db.add(project)
    db.flush()
    _write_audit(db, actor, "CREATE_COURSE_PROJECT", "course_project", project.id, "管理员创建课程项目")
    db.commit()
    db.refresh(project)
    return project


def update_course_project(db: Session, actor: User, project_id: int, changes: dict) -> CourseProject:
    """更新课程/项目字段并记录修改字段，返回更新后的目录对象。"""
    project = db.get(CourseProject, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="课程项目不存在")
    if not changes:
        raise HTTPException(status_code=422, detail="请至少提供一个需要更新的字段")
    for key, value in changes.items():
        setattr(project, key, value)
    project.updated_at = datetime.utcnow()
    _write_audit(db, actor, "UPDATE_COURSE_PROJECT", "course_project", project.id, "管理员更新课程项目", {
        "fields": list(changes),
    })
    db.commit()
    db.refresh(project)
    return project


def list_departments(db: Session):
    """按部门名称排序返回部门 ORM 对象列表。"""
    return list(db.scalars(select(Department).order_by(Department.name)).all())


def create_department(db: Session, actor: User, name: str, parent_id: int | None):
    """校验部门名称和上级部门后创建部门，审计并返回新部门对象。"""
    name = name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="部门名称不能为空")
    if db.scalar(select(Department.id).where(Department.name == name)) is not None:
        raise HTTPException(status_code=409, detail="部门名称已存在")
    if parent_id is not None and db.get(Department, parent_id) is None:
        raise HTTPException(status_code=404, detail="上级部门不存在")
    department = Department(name=name, parent_id=parent_id, status="ACTIVE")
    db.add(department)
    db.flush()
    _write_audit(db, actor, "CREATE_DEPARTMENT", "department", department.id, "创建部门", {
        "name": name, "parent_id": parent_id,
    })
    db.commit()
    db.refresh(department)
    return department


def update_department(db: Session, actor: User, department_id: int, changes: dict):
    """更新部门资料并校验名称唯一及上级关系，审计后返回更新后的部门对象。"""
    department = db.get(Department, department_id)
    if department is None:
        raise HTTPException(status_code=404, detail="部门不存在")
    if not changes:
        raise HTTPException(status_code=422, detail="请至少提供一个需要更新的字段")
    if changes.get("name") is not None:
        changes["name"] = changes["name"].strip()
        if not changes["name"]:
            raise HTTPException(status_code=422, detail="部门名称不能为空")
        duplicate = db.scalar(select(Department.id).where(
            Department.name == changes["name"], Department.id != department_id
        ))
        if duplicate is not None:
            raise HTTPException(status_code=409, detail="部门名称已存在")
    if "parent_id" in changes and changes["parent_id"] is not None:
        if changes["parent_id"] == department_id:
            raise HTTPException(status_code=400, detail="部门不能将自身设为上级部门")
        if db.get(Department, changes["parent_id"]) is None:
            raise HTTPException(status_code=404, detail="上级部门不存在")
    for key, value in changes.items():
        setattr(department, key, value)
    _write_audit(db, actor, "UPDATE_DEPARTMENT", "department", department.id, "更新部门信息", changes)
    db.commit()
    db.refresh(department)
    return department


def set_user_roles(db: Session, actor: User, user_id: int, role_codes: list[str]) -> dict:
    """整体替换用户角色并保护最后一个有效管理员，返回 {user_id, roles}。"""
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="账号不存在")
    role_codes = [code.strip().upper() for code in role_codes]
    if len(set(role_codes)) != len(role_codes):
        raise HTTPException(status_code=422, detail="角色列表中存在重复项")
    if user.user_type == "STUDENT" and role_codes != ["STUDENT"]:
        raise HTTPException(status_code=422, detail="学生账号只能拥有 STUDENT 角色")
    if user.user_type == "EMPLOYEE" and "STUDENT" in role_codes:
        raise HTTPException(status_code=422, detail="员工账号不能拥有 STUDENT 角色")
    roles = db.scalars(select(Role).where(Role.role_code.in_(role_codes), Role.is_active.is_(True))).all()
    if {role.role_code for role in roles} != set(role_codes):
        raise HTTPException(status_code=422, detail="角色代码不存在或已停用")
    previous = db.scalars(select(Role.role_code).join(UserRole, UserRole.role_id == Role.id).where(
        UserRole.user_id == user.id
    )).all()
    if "ADMIN" in previous and "ADMIN" not in role_codes and user.status == "ACTIVE":
        count = db.scalar(
            select(func.count(User.id)).join(UserRole, UserRole.user_id == User.id)
            .join(Role, Role.id == UserRole.role_id)
            .where(User.status == "ACTIVE", Role.role_code == "ADMIN")
        ) or 0
        if count <= 1:
            raise HTTPException(status_code=400, detail="不能移除最后一个可用管理员的 ADMIN 角色")
    db.query(UserRole).filter(UserRole.user_id == user.id).delete(synchronize_session=False)
    db.flush()
    for role in roles:
        db.add(UserRole(user_id=user.id, role_id=role.id, granted_by=actor.id))
    _write_audit(db, actor, "SET_USER_ROLES", "sys_user", user.id, "设置账号角色", {
        "old_roles": list(previous), "new_roles": role_codes,
    })
    db.commit()
    return {"user_id": user.id, "roles": role_codes}


def set_user_department(db: Session, actor: User, user_id: int, department_id: int | None) -> dict:
    """设置用户档案所属部门并审计，返回 {user_id, department_id}。"""
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="账号不存在")
    if department_id is not None and db.get(Department, department_id) is None:
        raise HTTPException(status_code=404, detail="部门不存在")
    profile_model = StudentProfile if user.user_type == "STUDENT" else EmployeeProfile
    profile = db.scalar(select(profile_model).where(profile_model.user_id == user.id))
    if profile is None:
        raise HTTPException(status_code=409, detail="账号缺少对应的学生或员工档案")
    old_id = profile.department_id
    profile.department_id = department_id
    _write_audit(db, actor, "SET_USER_DEPARTMENT", "sys_user", user.id, "设置账号所属部门", {
        "old_department_id": old_id, "new_department_id": department_id,
    })
    db.commit()
    return {"user_id": user.id, "department_id": department_id}


def list_student_assignments(db: Session, *, employee_id: int | None, student_id: int | None, active_only: bool):
    """按员工/学生/有效状态筛选负责关系，返回关系对象列表。"""
    from app.models.auth import EmployeeStudentAssignment

    statement = select(EmployeeStudentAssignment)
    if employee_id is not None:
        statement = statement.where(EmployeeStudentAssignment.employee_id == employee_id)
    if student_id is not None:
        statement = statement.where(EmployeeStudentAssignment.student_id == student_id)
    if active_only:
        statement = statement.where(EmployeeStudentAssignment.is_active.is_(True))
    return list(db.scalars(statement.order_by(EmployeeStudentAssignment.id)).all())


def create_student_assignment(db: Session, actor: User, employee_id: int, student_id: int, assignment_type: str):
    """验证员工角色和学生档案后创建或重新启用负责关系，审计并返回关系对象。"""
    from app.models.auth import EmployeeStudentAssignment

    employee = db.get(User, employee_id)
    student = db.get(StudentProfile, student_id)
    if employee is None or employee.user_type != "EMPLOYEE" or employee.status != "ACTIVE":
        raise HTTPException(status_code=404, detail="有效员工账号不存在")
    if student is None:
        raise HTTPException(status_code=404, detail="学生档案不存在")
    if assignment_type == "CLASS_TEACHER":
        teacher_role = db.scalar(select(UserRole.user_id).join(Role, Role.id == UserRole.role_id).where(
            UserRole.user_id == employee.id, Role.role_code == "CLASS_TEACHER", Role.is_active.is_(True)
        ))
        if teacher_role is None:
            raise HTTPException(status_code=422, detail="该员工尚未分配 CLASS_TEACHER 角色")
    assignment = db.scalar(select(EmployeeStudentAssignment).where(
        EmployeeStudentAssignment.employee_id == employee.id,
        EmployeeStudentAssignment.student_id == student.id,
        EmployeeStudentAssignment.assignment_type == assignment_type,
    ))
    if assignment is not None:
        if assignment.is_active:
            raise HTTPException(status_code=409, detail="该负责关系已存在")
        assignment.is_active = True
        assignment.assigned_by = actor.id
        assignment.assigned_at = datetime.utcnow()
        assignment.ended_at = None
    else:
        assignment = EmployeeStudentAssignment(
            employee_id=employee.id,
            student_id=student.id,
            assignment_type=assignment_type,
            is_active=True,
            assigned_by=actor.id,
        )
        db.add(assignment)
    db.flush()
    _write_audit(db, actor, "CREATE_STUDENT_ASSIGNMENT", "employee_student_assignment", assignment.id,
                 "配置学生负责关系", {
                     "employee_id": employee.id, "student_id": student.id,
                     "assignment_type": assignment_type,
                 })
    db.commit()
    db.refresh(assignment)
    return assignment


def set_student_assignment_active(db: Session, actor: User, assignment_id: int, is_active: bool) -> dict:
    """启用或结束一条负责关系并审计，返回 {assignment_id, is_active}。"""
    from app.models.auth import EmployeeStudentAssignment

    assignment = db.get(EmployeeStudentAssignment, assignment_id)
    if assignment is None:
        raise HTTPException(status_code=404, detail="负责关系不存在")
    old_status = assignment.is_active
    assignment.is_active = is_active
    assignment.ended_at = None if is_active else datetime.utcnow()
    _write_audit(db, actor, "UPDATE_STUDENT_ASSIGNMENT", "employee_student_assignment", assignment.id,
                 "更新学生负责关系状态", {
                     "old_is_active": old_status, "new_is_active": is_active,
                 })
    db.commit()
    return {"assignment_id": assignment.id, "is_active": assignment.is_active}


# ------------------------------------------------------------------ 人员信息（员工 / 学生）

def _role_map(db: Session, user_ids: list[int]) -> dict[int, list[str]]:
    """批量取用户的角色代码，避免逐行查询。"""
    if not user_ids:
        return {}
    rows = db.execute(
        select(UserRole.user_id, Role.role_code)
        .join(Role, Role.id == UserRole.role_id)
        .where(Role.is_active.is_(True), UserRole.user_id.in_(user_ids))
    ).all()
    result: dict[int, list[str]] = {}
    for user_id, code in rows:
        result.setdefault(user_id, []).append(code)
    return {key: sorted(value) for key, value in result.items()}


def list_employees(
    db: Session,
    *,
    keyword: str | None = None,
    job_title: str | None = None,
    department_id: int | None = None,
    role_code: str | None = None,
    account_status: str | None = None,
    only_deleted: bool = False,
):
    """按姓名/岗位/部门/角色/账号状态筛选员工，返回 (档案, 账号, 部门) 行列表。"""
    conditions = [
        User.user_type == "EMPLOYEE",
        EmployeeProfile.is_deleted.is_(True) if only_deleted else EmployeeProfile.is_deleted.is_(False),
    ]
    if keyword:
        conditions.append(User.real_name.contains(keyword))
    if job_title:
        conditions.append(EmployeeProfile.job_title.contains(job_title))
    if department_id is not None:
        conditions.append(EmployeeProfile.department_id == department_id)
    if account_status:
        conditions.append(User.status == account_status)
    if role_code:
        conditions.append(User.id.in_(
            select(UserRole.user_id).join(Role, Role.id == UserRole.role_id).where(
                Role.role_code == role_code, Role.is_active.is_(True)
            )
        ))
    statement = (
        select(EmployeeProfile, User, Department)
        .join(User, User.id == EmployeeProfile.user_id)
        .outerjoin(Department, Department.id == EmployeeProfile.department_id)
        .where(*conditions)
        .order_by(User.real_name)
    )
    return db.execute(statement).all()


def list_students(
    db: Session,
    *,
    keyword: str | None = None,
    student_number: str | None = None,
    teacher_id: int | None = None,
    teacher_name: str | None = None,
    enrollment_status: str | None = None,
    account_status: str | None = None,
    only_deleted: bool = False,
):
    """按姓名/学号/班主任/入学状态/账号状态筛选学生，返回 (档案, 账号, 部门) 行列表。"""
    from app.models.auth import EmployeeStudentAssignment

    conditions = [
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
    if teacher_id is not None:
        conditions.append(StudentProfile.id.in_(
            select(EmployeeStudentAssignment.student_id).where(
                EmployeeStudentAssignment.employee_id == teacher_id,
                EmployeeStudentAssignment.is_active.is_(True),
                EmployeeStudentAssignment.assignment_type == "CLASS_TEACHER",
            )
        ))
    if teacher_name:
        # 班主任姓名模糊匹配：按生效中的班主任关系联到员工账号
        teacher_user = aliased(User)
        conditions.append(StudentProfile.id.in_(
            select(EmployeeStudentAssignment.student_id)
            .join(teacher_user, teacher_user.id == EmployeeStudentAssignment.employee_id)
            .where(
                EmployeeStudentAssignment.is_active.is_(True),
                EmployeeStudentAssignment.assignment_type == "CLASS_TEACHER",
                teacher_user.real_name.contains(teacher_name),
            )
        ))
    statement = (
        select(StudentProfile, User, Department)
        .join(User, User.id == StudentProfile.user_id)
        .outerjoin(Department, Department.id == StudentProfile.department_id)
        .where(*conditions)
        .order_by(User.real_name)
    )
    return db.execute(statement).all()


def class_teacher_map(db: Session, student_ids: list[int]) -> dict[int, list[tuple[int, str]]]:
    """批量取学生当前生效的班主任，返回 {学生档案编号: [(员工编号, 姓名)]}。"""
    from app.models.auth import EmployeeStudentAssignment

    if not student_ids:
        return {}
    rows = db.execute(
        select(EmployeeStudentAssignment.student_id, User.id, User.real_name)
        .join(User, User.id == EmployeeStudentAssignment.employee_id)
        .where(
            EmployeeStudentAssignment.student_id.in_(student_ids),
            EmployeeStudentAssignment.is_active.is_(True),
            EmployeeStudentAssignment.assignment_type == "CLASS_TEACHER",
        )
        .order_by(User.real_name)
    ).all()
    result: dict[int, list[tuple[int, str]]] = {}
    for student_id, employee_id, real_name in rows:
        result.setdefault(student_id, []).append((employee_id, real_name))
    return result


def update_employee(db: Session, actor: User, user_id: int, changes: dict) -> EmployeeProfile:
    """更新员工档案字段并写审计，返回更新后的档案。"""
    profile = db.scalar(select(EmployeeProfile).where(
        EmployeeProfile.user_id == user_id, EmployeeProfile.is_deleted.is_(False)
    ))
    if profile is None:
        raise HTTPException(status_code=404, detail="员工信息不存在或已删除")
    if not changes:
        raise HTTPException(status_code=422, detail="请至少提供一个需要更新的字段")
    if "department_id" in changes and changes["department_id"] is not None:
        if db.get(Department, changes["department_id"]) is None:
            raise HTTPException(status_code=404, detail="部门不存在")
    for key, value in changes.items():
        setattr(profile, key, value)
    _write_audit(db, actor, "UPDATE_EMPLOYEE", "employee_profile", profile.id, "管理员更新员工信息", {
        "fields": list(changes),
    })
    db.commit()
    db.refresh(profile)
    return profile


def update_student(db: Session, actor: User, profile_id: int, changes: dict) -> StudentProfile:
    """更新学生档案字段并写审计，返回更新后的档案。"""
    profile = db.scalar(select(StudentProfile).where(
        StudentProfile.id == profile_id, StudentProfile.is_deleted.is_(False)
    ))
    if profile is None:
        raise HTTPException(status_code=404, detail="学生信息不存在或已删除")
    if not changes:
        raise HTTPException(status_code=422, detail="请至少提供一个需要更新的字段")
    if changes.get("student_number"):
        duplicated = db.scalar(select(StudentProfile.id).where(
            StudentProfile.student_number == changes["student_number"],
            StudentProfile.id != profile.id,
        ))
        if duplicated is not None:
            raise HTTPException(status_code=409, detail="学号已被其他学生使用")
    if "department_id" in changes and changes["department_id"] is not None:
        if db.get(Department, changes["department_id"]) is None:
            raise HTTPException(status_code=404, detail="部门不存在")
    # 手机号与邮箱存放在账号表（sys_user）上，档案表没有这两列，
    # 先摘出来单独更新，避免 setattr 到 StudentProfile 报错。
    account_changes = {}
    for key in ("contact_phone", "contact_email"):
        if key in changes:
            value = changes.pop(key)
            account_changes[key] = (value or "").strip() or None
    for key, value in changes.items():
        setattr(profile, key, value)
    if account_changes:
        account = db.get(User, profile.user_id)
        if account is not None:
            for key, value in account_changes.items():
                setattr(account, key, value)
    _write_audit(db, actor, "UPDATE_STUDENT", "student_profile", profile.id, "管理员更新学生信息", {
        "fields": list(changes) + list(account_changes),
    })
    db.commit()
    db.refresh(profile)
    return profile
