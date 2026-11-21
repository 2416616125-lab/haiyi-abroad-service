"""员工业务服务。"""

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.employee import EmployeeDailyReport


def save_daily_report(
    db: Session,
    employee_id: int,
    report_date: date,
    content: str,
) -> tuple[EmployeeDailyReport, bool]:
    """保存员工日报；同一员工同一天仅保留一份，重复提交时更新内容。

    返回第二项表示是否为新建记录。数据库唯一约束仍负责防止并发重复插入。
    """
    report = db.scalar(
        select(EmployeeDailyReport).where(
            EmployeeDailyReport.employee_id == employee_id,
            EmployeeDailyReport.report_date == report_date,
        )
    )
    created = report is None
    if report is None:
        report = EmployeeDailyReport(
            employee_id=employee_id,
            report_date=report_date,
            content=content,
        )
        db.add(report)
    else:
        report.content = content
    db.flush()
    return report, created


def decide_leave(db: Session, teacher, leave_id: int, approved: bool, approval_note: str | None):
    """审批班主任负责学生的一条请假申请。

    成功时返回更新后的请假 ORM 记录；只允许处理仍待审批的记录，避免重复或并发审批。
    申请不存在或不在负责范围时按服务规则抛出 HTTP 错误。
    """
    import json
    from datetime import datetime

    from fastapi import HTTPException
    from sqlalchemy import update

    from app.core.permissions import can_access_student
    from app.models.admin import AuditLog
    from app.models.student import StudentAdminService

    # 先取记录，再检查“记录类型 + 数据范围”；查不到或无权查看时统一返回 404。
    record = db.get(StudentAdminService, leave_id)
    if record is None or record.service_type != "LEAVE" or not can_access_student(db, teacher, record.student_id):
        raise HTTPException(status_code=404, detail="请假申请不存在")
    if record.status != "PENDING":
        raise HTTPException(status_code=409, detail="该申请已处理，不能重复审批")
    now = datetime.utcnow()
    new_status = "APPROVED" if approved else "REJECTED"
    # 更新条件再次要求状态仍为 PENDING，防止两位员工同时审批同一申请。
    result = db.execute(
        update(StudentAdminService)
        .where(StudentAdminService.id == leave_id, StudentAdminService.status == "PENDING")
        .values(
            status=new_status,
            approver_id=teacher.id,
            approval_note=approval_note,
            approved_at=now,
            updated_at=now,
        )
    )
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="该申请已处理，不能重复审批")
    db.add(AuditLog(
        actor_user_id=teacher.id,
        action="DECIDE_STUDENT_LEAVE",
        resource_type="student_admin_service",
        resource_id=str(leave_id),
        reason=approval_note or "班主任审批请假申请",
        details_json=json.dumps({"new_status": new_status}, ensure_ascii=False),
    ))
    db.commit()
    db.refresh(record)
    return record


def resolve_feedback(db: Session, teacher, ticket_id: int, solution: str):
    """填写处理方案并解决负责范围内的一条反馈工单。

    返回更新后的反馈工单 ORM 记录；是否已通知学生由另一接口单独记录。
    """
    from datetime import datetime

    from fastapi import HTTPException

    from app.core.permissions import can_access_student
    from app.models.admin import AuditLog
    from app.models.student import StudentFeedbackTicket

    ticket = db.get(StudentFeedbackTicket, ticket_id)
    if ticket is None or not can_access_student(db, teacher, ticket.student_id):
        raise HTTPException(status_code=404, detail="反馈工单不存在")
    if ticket.status == "RESOLVED":
        raise HTTPException(status_code=409, detail="该工单已解决")
    ticket.status = "RESOLVED"
    ticket.assigned_employee_id = teacher.id
    ticket.solution = solution
    # 需求 FR-014：解决后即标记已通知学生；仍保留手动「再次通知」接口用于补发。
    ticket.is_notified = True
    ticket.updated_at = datetime.utcnow()
    db.add(AuditLog(
        actor_user_id=teacher.id,
        action="RESOLVE_FEEDBACK_TICKET",
        resource_type="student_feedback_ticket",
        resource_id=str(ticket_id),
        reason="班主任解决反馈工单",
    ))
    db.commit()
    db.refresh(ticket)
    return ticket


def mark_feedback_notified(db: Session, teacher, ticket_id: int):
    """记录员工已把反馈处理结果通知学生。

    返回更新后的反馈工单 ORM 记录；未完成处理或无权访问时按服务规则抛出 HTTP 错误。
    """
    from datetime import datetime

    from fastapi import HTTPException

    from app.core.permissions import can_access_student
    from app.models.admin import AuditLog
    from app.models.student import StudentFeedbackTicket

    ticket = db.get(StudentFeedbackTicket, ticket_id)
    if ticket is None or not can_access_student(db, teacher, ticket.student_id):
        raise HTTPException(status_code=404, detail="反馈工单不存在")
    if ticket.status != "RESOLVED":
        raise HTTPException(status_code=409, detail="请先解决工单，再记录通知状态")
    if not ticket.is_notified:
        ticket.is_notified = True
        ticket.updated_at = datetime.utcnow()
        db.add(AuditLog(
            actor_user_id=teacher.id,
            action="MARK_FEEDBACK_NOTIFIED",
            resource_type="student_feedback_ticket",
            resource_id=str(ticket_id),
            reason="员工确认已通知学生",
        ))
        db.commit()
        db.refresh(ticket)
    return ticket


def enter_score(db: Session, teacher, student_id: int, course_name: str, score_value: float, semester: str | None):
    """为负责学生录入一条成绩并写入审计记录。

    成功时返回新建的 ``StudentScore`` ORM 对象；学生不在员工负责范围内时拒绝操作。
    """
    from fastapi import HTTPException

    from app.core.permissions import can_access_student
    from app.models.admin import AuditLog
    from app.models.auth import StudentProfile
    from app.models.student import StudentScore

    # 先确认学生存在，再按负责关系授权；不接受客户端传来的“员工可看全部学生”假设。
    if db.get(StudentProfile, student_id) is None or not can_access_student(db, teacher, student_id):
        raise HTTPException(status_code=404, detail="学生档案不存在")
    score = StudentScore(
        student_id=student_id,
        course_name=course_name,
        score=score_value,
        semester=semester,
        entered_by=teacher.id,
    )
    db.add(score)
    db.flush()
    db.add(AuditLog(
        actor_user_id=teacher.id,
        action="CREATE_STUDENT_SCORE",
        resource_type="student_score",
        resource_id=str(score.id),
        reason="班主任录入学生成绩",
    ))
    db.commit()
    db.refresh(score)
    return score


def update_psych_alert(db: Session, teacher, alert_id: int, target_status: str, note: str | None):
    """更新负责学生心理预警的跟进状态和备注。

    返回更新后的 ``StudentPsychAlert`` ORM 对象；只允许负责班主任处理负责范围内的预警。
    """
    import json
    from datetime import datetime

    from fastapi import HTTPException

    from app.core.permissions import can_access_student
    from app.models.admin import AuditLog
    from app.models.student import StudentPsychAlert

    alert = db.get(StudentPsychAlert, alert_id)
    # 可见范围以「负责关系」为准（与列表查询完全一致）。一名学生可能同时有两位
    # 班主任，若再用 assigned_teacher_id 卡归属，另一位班主任在列表里看得到预警、
    # 点「开始跟进」却报 404；因此只要在负责关系内即可介入，介入后归属改为本人。
    if alert is None or not can_access_student(db, teacher, alert.student_id):
        raise HTTPException(status_code=404, detail="心理预警不存在")
    if alert.status == "RESOLVED":
        raise HTTPException(status_code=409, detail="该预警已解除")
    if target_status == "RESOLVED" and not note:
        raise HTTPException(status_code=422, detail="解除预警时必须填写处置说明")
    old_status = alert.status
    alert.status = target_status
    alert.assigned_teacher_id = teacher.id
    alert.resolution_note = note
    alert.resolved_at = datetime.utcnow() if target_status == "RESOLVED" else None
    alert.updated_at = datetime.utcnow()
    db.add(AuditLog(
        actor_user_id=teacher.id,
        action="UPDATE_STUDENT_PSYCH_ALERT",
        resource_type="student_psych_alert",
        resource_id=str(alert.id),
        reason=note or "班主任开始跟进心理预警",
        details_json=json.dumps({"old_status": old_status, "new_status": target_status}, ensure_ascii=False),
    ))
    db.commit()
    db.refresh(alert)
    return alert


def list_assigned_students(
    db: Session,
    teacher,
    *,
    keyword: str | None = None,
    student_number: str | None = None,
    enrollment_status: str | None = None,
    contact_phone: str | None = None,
    contact_email: str | None = None,
):
    """返回班主任有效负责关系内的学生名单，可按姓名/学号/入学状态/手机/邮箱筛选。

    前端录入成绩、显示请假与工单申请人时需要“档案编号 + 姓名”的对照；
    「学生信息」页还需要联系方式与同班其他班主任，方便直接联系与协同。
    联系方式与姓名一样按模糊匹配，便于只记得号码后几位时也能查到人。
    这里只返回负责关系内的学生，不提供任何跨班主任查询能力。
    """
    from sqlalchemy import select
    from app.models.auth import EmployeeStudentAssignment, StudentProfile, User

    conditions = [
        EmployeeStudentAssignment.employee_id == teacher.id,
        EmployeeStudentAssignment.is_active.is_(True),
    ]
    if keyword:
        conditions.append(User.real_name.contains(keyword))
    if student_number:
        conditions.append(StudentProfile.student_number.contains(student_number))
    if enrollment_status:
        conditions.append(StudentProfile.enrollment_status == enrollment_status)
    if contact_phone:
        conditions.append(User.contact_phone.contains(contact_phone))
    if contact_email:
        conditions.append(User.contact_email.contains(contact_email))

    rows = db.execute(
        select(
            StudentProfile.id,
            StudentProfile.student_number,
            StudentProfile.enrollment_status,
            User.real_name,
            EmployeeStudentAssignment.assignment_type,
            User.contact_phone,
            User.contact_email,
        )
        .join(User, User.id == StudentProfile.user_id)
        .join(EmployeeStudentAssignment, EmployeeStudentAssignment.student_id == StudentProfile.id)
        .where(*conditions)
        .order_by(User.real_name)
    ).all()

    # 同一学生可能有多条生效关系（预留其它关系类型），按档案编号去重，
    # 班主任关系优先，避免「学生信息」里出现重复行。
    merged: dict[int, dict] = {}
    for student_id, student_number_value, enrollment, real_name, assignment_type, phone, email in rows:
        current = merged.get(student_id)
        if current is None:
            merged[student_id] = {
                "student_id": student_id,
                "real_name": real_name,
                "student_number": student_number_value,
                "enrollment_status": enrollment,
                "assignment_type": assignment_type,
                "contact_phone": phone,
                "contact_email": email,
            }
        elif assignment_type == "CLASS_TEACHER":
            current["assignment_type"] = assignment_type

    from app.services.admin_service import class_teacher_map

    teachers = class_teacher_map(db, list(merged))
    for student_id, row in merged.items():
        row["class_teachers"] = [name for _, name in teachers.get(student_id, [])]
    return list(merged.values())


def list_assigned_leaves(db: Session, teacher_id: int, student_id: int | None, status_filter: str | None):
    """查询班主任有效负责关系内的请假记录，按提交时间正序（旧→新）排列。

    班主任按「先到先处理」的顺序审批，因此最新提交的排在最后，
    与工单列表保持一致；同一时刻提交的按编号升序保证顺序稳定。
    """
    from sqlalchemy import and_, select
    from app.models.auth import EmployeeStudentAssignment, StudentProfile
    from app.models.student import StudentAdminService

    statement = (
        select(StudentAdminService)
        .join(StudentProfile, StudentProfile.id == StudentAdminService.student_id)
        .join(EmployeeStudentAssignment, and_(
            EmployeeStudentAssignment.student_id == StudentProfile.id,
            EmployeeStudentAssignment.employee_id == teacher_id,
            EmployeeStudentAssignment.is_active.is_(True),
        ))
        .where(StudentAdminService.service_type == "LEAVE")
        .distinct()
    )
    if student_id is not None:
        statement = statement.where(StudentAdminService.student_id == student_id)
    if status_filter:
        statement = statement.where(StudentAdminService.status == status_filter)
    return list(db.scalars(
        statement.order_by(StudentAdminService.created_at.asc(), StudentAdminService.id.asc())
    ).all())


def list_assigned_feedback(db: Session, teacher_id: int, student_id: int | None, status_filter: str | None):
    """查询负责学生的反馈工单，可选按学生编号和工单状态过滤。

    返回按提交时间正序（旧→新）排列的工单，便于按学生先后反映的顺序逐条处理；
    只包含当前班主任负责关系中的学生。
    """
    from sqlalchemy import and_, select
    from app.models.auth import EmployeeStudentAssignment, StudentProfile
    from app.models.student import StudentFeedbackTicket

    statement = (
        select(StudentFeedbackTicket)
        .join(StudentProfile, StudentProfile.id == StudentFeedbackTicket.student_id)
        .join(EmployeeStudentAssignment, and_(
            EmployeeStudentAssignment.student_id == StudentProfile.id,
            EmployeeStudentAssignment.employee_id == teacher_id,
            EmployeeStudentAssignment.is_active.is_(True),
        ))
        .distinct()
        .where(StudentFeedbackTicket.is_deleted.is_(False))
    )
    if student_id is not None:
        statement = statement.where(StudentFeedbackTicket.student_id == student_id)
    if status_filter:
        statement = statement.where(StudentFeedbackTicket.status == status_filter)
    return list(db.scalars(
        statement.order_by(StudentFeedbackTicket.created_at.asc(), StudentFeedbackTicket.id.asc())
    ).all())


def list_assigned_scores(db: Session, teacher, student_id: int, course_name: str | None):
    """校验班主任对学生的访问权限后返回成绩列表，可选按课程名过滤。"""
    from fastapi import HTTPException
    from sqlalchemy import select
    from app.core.permissions import can_access_student
    from app.models.student import StudentScore

    if not can_access_student(db, teacher, student_id):
        raise HTTPException(status_code=404, detail="学生档案不存在")
    statement = select(StudentScore).where(StudentScore.student_id == student_id)
    if course_name:
        statement = statement.where(StudentScore.course_name.contains(course_name))
    return list(db.scalars(statement.order_by(StudentScore.created_at.desc())).all())


def list_assigned_psych_alerts(
    db: Session, teacher_id: int, status_filter: str | None, risk_level: str | None = None
):
    """查询班主任负责学生的心理预警，返回预警对象列表。

    可见范围以「负责关系」为准，而不是只看 ``assigned_teacher_id``：
    一名学生可能有两位班主任，若只按指派人过滤，另一位班主任会误以为没有预警。
    """
    from sqlalchemy import and_, select
    from app.models.auth import EmployeeStudentAssignment
    from app.models.student import StudentPsychAlert

    statement = (
        select(StudentPsychAlert)
        .join(EmployeeStudentAssignment, and_(
            EmployeeStudentAssignment.student_id == StudentPsychAlert.student_id,
            EmployeeStudentAssignment.employee_id == teacher_id,
            EmployeeStudentAssignment.is_active.is_(True),
            EmployeeStudentAssignment.assignment_type == "CLASS_TEACHER",
        ))
        .distinct()
    )
    if status_filter:
        statement = statement.where(StudentPsychAlert.status == status_filter)
    if risk_level:
        statement = statement.where(StudentPsychAlert.risk_level == risk_level)
    return list(db.scalars(statement.order_by(StudentPsychAlert.created_at.desc())).all())


def department_members(db: Session, viewer) -> tuple[str | None, list[tuple[int, str]] | None]:
    """返回查看者所在部门的名称与在册成员 ``[(员工编号, 姓名)]``。

    管理员返回 ``(None, None)`` 表示不按部门限制；领导未归属部门时返回 ``(None, [])``。
    """
    from app.core.permissions import has_role
    from app.models.auth import Department, EmployeeProfile, User
    from app.services.team_scope import admin_user_ids

    if has_role(viewer, "ADMIN"):
        return None, None
    profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == viewer.id))
    if profile is None or profile.department_id is None:
        return None, []
    department = db.get(Department, profile.department_id)
    rows = db.execute(
        select(User.id, User.real_name)
        .join(EmployeeProfile, EmployeeProfile.user_id == User.id)
        .where(
            EmployeeProfile.department_id == profile.department_id,
            EmployeeProfile.is_deleted.is_(False),
            # 与「部门员工」页保持一致：管理员不算部门成员。
            User.id.notin_(admin_user_ids()),
        )
    ).all()
    return (department.name if department else None), [(row[0], row[1]) for row in rows]


def daily_report_summary(db: Session, viewer, report_date: date) -> dict:
    """统计某一天部门（或本人）的日报提交情况。

    返回 {"scope", "expected_count", "submitted_count", "missing": [...]}，
    用于“团队日报提交情况”这类问题：既要看到谁交了，也要看到谁没交。
    """
    from sqlalchemy import select

    from app.models.employee import EmployeeDailyReport

    scope, members = department_members(db, viewer)
    if members is None:
        return {"scope": "全公司", "expected_count": None, "submitted_count": None, "missing": []}
    statement = select(EmployeeDailyReport.employee_id).where(
        EmployeeDailyReport.report_date == report_date,
        EmployeeDailyReport.employee_id.in_([emp_id for emp_id, _ in members] or [0]),
    )
    submitted = set(db.scalars(statement).all())
    missing = [
        {"employee_id": emp_id, "employee_name": name}
        for emp_id, name in members if emp_id not in submitted
    ]
    return {
        "scope": f"{scope}（共 {len(members)} 人）" if scope else f"共 {len(members)} 人",
        "expected_count": len(members),
        "submitted_count": len(submitted),
        "missing": missing,
    }


def list_daily_reports(
    db: Session, viewer, *, employee_id: int | None, report_date: date | None
):
    """按角色限制可见员工范围，返回 (日报对象, 员工姓名) 的数据库结果行列表。"""
    from fastapi import HTTPException
    from sqlalchemy import select
    from app.core.permissions import has_role
    from app.models.auth import EmployeeProfile, User

    statement = select(EmployeeDailyReport, User.real_name).join(
        User, User.id == EmployeeDailyReport.employee_id
    )
    if has_role(viewer, "ADMIN"):
        pass
    elif has_role(viewer, "LEADER"):
        from app.services.team_scope import admin_user_ids

        profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == viewer.id))
        if profile is None or profile.department_id is None:
            return []
        statement = statement.join(EmployeeProfile, EmployeeProfile.user_id == User.id).where(
            EmployeeProfile.department_id == profile.department_id,
            EmployeeProfile.is_deleted.is_(False),
            # 部门负责人不需要看平台管理员的日报。
            User.id.notin_(admin_user_ids()),
        )
    else:
        if employee_id is not None and employee_id != viewer.id:
            raise HTTPException(status_code=404, detail="没有查看该员工日报的权限")
        statement = statement.where(EmployeeDailyReport.employee_id == viewer.id)
    if employee_id is not None:
        statement = statement.where(EmployeeDailyReport.employee_id == employee_id)
    if report_date is not None:
        statement = statement.where(EmployeeDailyReport.report_date == report_date)
    return db.execute(statement.order_by(
        EmployeeDailyReport.report_date.desc(), EmployeeDailyReport.id.desc()
    )).all()


def create_or_update_daily_report(db: Session, employee, report_date: date, content: str):
    """新增或更新当前员工指定日期的日报，并保存审计记录。

    返回写入后的 ``EmployeeDailyReport`` ORM 对象；同一员工同一天重复提交时更新原记录。
    """
    from app.models.admin import AuditLog

    report, created = save_daily_report(db, employee.id, report_date, content)
    db.add(AuditLog(
        actor_user_id=employee.id,
        action="CREATE_DAILY_REPORT" if created else "UPDATE_DAILY_REPORT",
        resource_type="employee_daily_report",
        resource_id=str(report.id),
        reason="员工提交日报" if created else "员工更新当日日报",
    ))
    db.commit()
    db.refresh(report)
    return report


def list_teacher_scores(
    db: Session,
    teacher,
    *,
    student_name: str | None = None,
    course_name: str | None = None,
    semester: str | None = None,
    min_score: float | None = None,
    max_score: float | None = None,
):
    """按负责关系查询成绩，支持学生姓名 / 课程 / 学期 / 分数区间筛选。"""
    from sqlalchemy import select

    from app.models.auth import EmployeeStudentAssignment, StudentProfile, User
    from app.models.student import StudentScore

    assigned = select(EmployeeStudentAssignment.student_id).where(
        EmployeeStudentAssignment.employee_id == teacher.id,
        EmployeeStudentAssignment.is_active.is_(True),
    )
    conditions = [StudentScore.student_id.in_(assigned), StudentScore.is_deleted.is_(False)]
    if student_name:
        matched = select(StudentProfile.id).join(User, User.id == StudentProfile.user_id).where(
            User.real_name.contains(student_name)
        )
        conditions.append(StudentScore.student_id.in_(matched))
    if course_name:
        conditions.append(StudentScore.course_name.contains(course_name))
    if semester:
        conditions.append(StudentScore.semester.contains(semester))
    if min_score is not None:
        conditions.append(StudentScore.score >= min_score)
    if max_score is not None:
        conditions.append(StudentScore.score <= max_score)

    statement = (
        select(StudentScore).where(*conditions)
        .order_by(StudentScore.created_at.desc(), StudentScore.id.desc())
    )
    return list(db.scalars(statement).all())


def update_score(db: Session, teacher, score_id: int, changes: dict):
    """修改负责学生的一条成绩并写审计，返回更新后的成绩对象。"""
    from datetime import datetime

    from fastapi import HTTPException

    from app.core.permissions import can_access_student
    from app.models.admin import AuditLog
    from app.models.auth import StudentProfile
    from app.models.student import StudentScore

    allowed = {"student_id", "course_name", "score", "semester"}
    if not changes:
        raise HTTPException(status_code=422, detail="请至少提供一个需要更新的字段")
    unknown = set(changes) - allowed
    if unknown:
        raise HTTPException(status_code=422, detail=f"不支持修改字段：{'、'.join(sorted(unknown))}")

    score = db.get(StudentScore, score_id)
    if score is None or score.is_deleted or not can_access_student(db, teacher, score.student_id):
        raise HTTPException(status_code=404, detail="成绩记录不存在")
    if "student_id" in changes:
        target = db.get(StudentProfile, changes["student_id"])
        if target is None or target.is_deleted or not can_access_student(db, teacher, target.id):
            raise HTTPException(status_code=404, detail="学生档案不在你的负责范围内")
    if "course_name" in changes:
        course = (changes["course_name"] or "").strip()
        if not course:
            raise HTTPException(status_code=422, detail="课程名称不能为空")
        changes["course_name"] = course
    if "score" in changes:
        value = changes["score"]
        if value is None or not 0 <= float(value) <= 150:
            raise HTTPException(status_code=422, detail="分数需在 0–150 之间")
    if "semester" in changes and changes["semester"] == "":
        changes["semester"] = None

    before = {"student_id": score.student_id, "course_name": score.course_name, "score": score.score}
    for field, value in changes.items():
        setattr(score, field, value)
    score.updated_at = datetime.utcnow()
    db.add(AuditLog(
        actor_user_id=teacher.id,
        action="UPDATE_STUDENT_SCORE",
        resource_type="student_score",
        resource_id=str(score.id),
        reason="班主任修改学生成绩",
        details_json=__import__("json").dumps({"before": before, "fields": sorted(changes)}, ensure_ascii=False),
    ))
    db.commit()
    db.refresh(score)
    return score


def delete_score(db: Session, teacher, score_id: int) -> None:
    """软删除负责学生的一条成绩（可恢复，写审计）。"""
    from fastapi import HTTPException

    from app.core.permissions import can_access_student
    from app.models.student import StudentScore
    from app.services import soft_delete

    score = db.get(StudentScore, score_id)
    if score is None or score.is_deleted or not can_access_student(db, teacher, score.student_id):
        raise HTTPException(status_code=404, detail="成绩记录不存在")
    soft_delete.soft_delete(db, teacher, "scores", [score.id])
