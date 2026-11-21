"""白名单式员工自然语言指令解析和业务操作。

本模块只识别明确支持的表达，再通过 SQLAlchemy ORM 访问固定业务表；
用户输入永远不会被当作 SQL、表名、字段名或代码执行。
"""

import re
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo
from typing import Any

from fastapi import HTTPException
from sqlalchemy import and_, or_, select, update
from sqlalchemy.orm import Session

from app.core.permissions import can_access_lead, can_access_student, has_role
from app.models.admin import AuditLog
from app.models.auth import (
    EmployeeProfile,
    EmployeeStudentAssignment,
    StudentProfile,
    User,
)
from app.models.crm import CrmFollowUp, CrmLead
from app.models.employee import EmployeeDailyReport
from app.models.student import StudentAdminService, StudentFeedbackTicket, StudentScore

SUPPORTED = (
    "查成绩 [学生姓名或学号] [课程关键词]",
    "查日报 [我的|员工姓名] [日期]",
    "查客户 [客户姓名或完整联系电话]",
    "查投诉 [工单编号]",
    "审批请假 [申请编号] [通过|驳回]",
    "更新客户状态 [客户编号] [新增意向|跟进中|已签约|已流失]",
    "更新投诉状态 [工单编号] [处理中|已解决 解决方案:内容]",
)


def _not_supported() -> HTTPException:
    """构造“指令不支持”的 HTTP 422 异常。

    返回的异常详情会列出当前支持的指令格式，供 API 层转换为错误响应。
    """
    return HTTPException(
        status_code=422,
        detail="未识别指令。支持：" + "；".join(SUPPORTED),
    )


def _student_by_exact_identity(db: Session, employee: User, identity: str) -> StudentProfile:
    """按学号或姓名精确查询学生，并执行班主任数据范围校验。

    返回唯一的 ``StudentProfile`` ORM 对象；无可访问对象时抛 404，同名时抛 409。
    """
    candidates = db.scalars(
        select(StudentProfile)
        .join(User, User.id == StudentProfile.user_id)
        .where(or_(StudentProfile.student_number == identity, User.real_name == identity))
    ).all()
    visible = [item for item in candidates if can_access_student(db, employee, item.id)]
    if not visible:
        raise HTTPException(status_code=404, detail="未找到你有权限查询的学生")
    if len(visible) > 1:
        raise HTTPException(status_code=409, detail="存在多个同名学生，请改用学号查询")
    return visible[0]


def _find_lead(db: Session, user: User, identity: str) -> CrmLead:
    """按完整客户姓名或完整联系电话查询 CRM 线索并校验可见范围。

    返回唯一的 ``CrmLead`` ORM 对象；查无可访问线索时抛 404，同名多条时抛 409。
    """
    phone_identity = "".join(char for char in identity if char.isdigit() or char == "+")
    exact_phone = phone_identity if sum(char.isdigit() for char in phone_identity) >= 6 else identity
    candidates = db.scalars(
        select(CrmLead)
        .where(or_(CrmLead.customer_name == identity, CrmLead.contact_phone == exact_phone))
        .order_by(CrmLead.id)
    ).all()
    visible = [
        lead for lead in candidates
        if can_access_lead(db, user, lead.owner_employee_id, lead.department_id)
    ]
    if not visible:
        raise HTTPException(status_code=404, detail="未找到你有权限查询的客户")
    if len(visible) > 1:
        raise HTTPException(status_code=409, detail="存在多个同名客户，请使用完整联系电话查询")
    return visible[0]


def _parse_date(raw: str | None) -> date:
    """将今天、昨天或 ``YYYY-MM-DD`` 文本解析为日期。

    返回 Python ``date`` 对象；空值按今天处理，其他无法识别的格式抛 HTTP 422。
    """
    today = datetime.now(ZoneInfo("Asia/Shanghai")).date()
    if not raw or raw.strip() in {"今天", "今日", "我的", "本人"}:
        return today
    value = raw.strip()
    if value == "昨天":
        return today - timedelta(days=1)
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise HTTPException(status_code=422, detail="日报日期请使用 YYYY-MM-DD、今天或昨天") from None


def _query_scores(db: Session, employee: User, body: str) -> dict[str, Any]:
    """解析成绩查询语句，返回学生编号、姓名和成绩明细列表。

    支持三种常见说法：``查成绩 李思远 雅思``、``查一下李思远的成绩``、``李思远成绩怎么样``；
    课程关键词可以省略，省略时返回该学生全部成绩。
    """
    identity = ""
    course = ""
    direct = re.fullmatch(r"(?:查|查询|查看)(?:一下)?\s*成绩\s+(.+)", body)
    if direct:
        query_text = direct.group(1).strip()
        if "课程" in query_text:
            identity, course = query_text.split("课程", 1)
        else:
            parts = query_text.split(maxsplit=1)
            identity = parts[0]
            course = parts[1] if len(parts) == 2 else ""
    else:
        possessive = re.fullmatch(
            r"(?:查|查询|查看)?\s*(?:一下)?\s*(?:学生|同学)?\s*(.+?)\s*的?\s*成绩"
            r"(?:怎么样|如何|是多少|呢)?",
            body,
        )
        if not possessive:
            raise HTTPException(status_code=422, detail="请提供学生姓名或学号，例如：查成绩 张同学 课程英语")
        identity = possessive.group(1).strip()
    identity = identity.strip()
    course = course.strip()
    if not identity:
        raise HTTPException(status_code=422, detail="请提供学生姓名或学号，例如：查成绩 张同学 课程英语")
    student = _student_by_exact_identity(db, employee, identity)
    statement = select(StudentScore).where(StudentScore.student_id == student.id)
    if course:
        statement = statement.where(StudentScore.course_name.contains(course))
    scores = db.scalars(statement.order_by(StudentScore.created_at.desc())).all()
    return {
        "student_id": student.id,
        "student_name": student.user.real_name,
        "scores": [
            {"course_name": row.course_name, "score": row.score, "semester": row.semester}
            for row in scores
        ],
    }


def _query_daily_report(db: Session, user: User, body: str) -> dict[str, Any]:
    """按自然语言中的员工和日期查日报，返回员工编号、日期及内容（无日报时内容为 None）。"""
    match = re.fullmatch(r"(?:查|查询|查看)(?:一下)?\s*(?:我的|本人的?)?\s*日报(?:\s+(.*))?", body)
    if not match:
        raise _not_supported()
    tail = (match.group(1) or "").strip()
    employee_id = user.id
    report_day = datetime.now(ZoneInfo("Asia/Shanghai")).date()

    if tail and tail not in {"我的", "本人", "我的日报", "本人日报"}:
        tokens = tail.split()
        if len(tokens) == 1 and (tokens[0] in {"今天", "今日", "昨天"} or re.fullmatch(r"\d{4}-\d{2}-\d{2}", tokens[0])):
            report_day = _parse_date(tokens[0])
        else:
            if not (has_role(user, "LEADER") or has_role(user, "ADMIN")):
                raise HTTPException(status_code=403, detail="只能查询本人日报")
            identity = tokens[0]
            employee_candidates = db.scalars(
                select(EmployeeProfile)
                .join(User, User.id == EmployeeProfile.user_id)
                .where(User.real_name == identity)
            ).all()
            if has_role(user, "LEADER"):
                own = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == user.id))
                employee_candidates = [
                    profile for profile in employee_candidates
                    if own and own.department_id is not None and profile.department_id == own.department_id
                ]
            if len(employee_candidates) == 0:
                raise HTTPException(status_code=404, detail="未找到管理范围内的员工")
            if len(employee_candidates) > 1:
                raise HTTPException(status_code=409, detail="存在多名同名员工，请补充唯一姓名")
            employee_id = employee_candidates[0].user_id
            if len(tokens) > 1:
                report_day = _parse_date(tokens[1])

    report = db.scalar(select(EmployeeDailyReport).where(
        EmployeeDailyReport.employee_id == employee_id,
        EmployeeDailyReport.report_date == report_day,
    ))
    if report is None:
        return {"employee_id": employee_id, "report_date": report_day.isoformat(), "content": None}
    return {
        "employee_id": employee_id,
        "report_date": report.report_date.isoformat(),
        "content": report.content,
    }


def _query_customer(db: Session, user: User, body: str) -> dict[str, Any]:
    """按客户姓名或完整电话查有权限的线索，返回客户摘要和最近跟进记录。"""
    match = re.fullmatch(r"(?:查|查询)(?:一下)?客户(?:档案|跟进记录)?\s+(.+)", body)
    if not match:
        raise HTTPException(status_code=422, detail="请提供客户姓名或完整联系电话")
    lead = _find_lead(db, user, match.group(1).strip())
    follow_ups = db.scalars(
        select(CrmFollowUp)
        .where(CrmFollowUp.lead_id == lead.id)
        .order_by(CrmFollowUp.follow_up_at.desc())
        .limit(20)
    ).all()
    return {
        "id": lead.id,
        "customer_name": lead.customer_name,
        "contact_phone": lead.contact_phone,
        "contact_email": lead.contact_email,
        "background_info": lead.background_info,
        "status": lead.status,
        "owner_employee_id": lead.owner_employee_id,
        "follow_ups": [
            {"content": item.content, "follow_up_at": item.follow_up_at.isoformat()}
            for item in follow_ups
        ],
    }


def _query_complaint(db: Session, user: User, body: str) -> dict[str, Any]:
    """按工单编号查当前员工有权查看的反馈，返回工单状态、处理方案和通知状态。"""
    match = re.fullmatch(r"(?:查|查询)(?:一下)?(?:投诉|反馈)(?:工单)?\s+(\d+)", body)
    if not match:
        raise HTTPException(status_code=422, detail="请提供反馈工单编号，例如：查投诉 12")
    ticket_id = int(match.group(1))
    ticket = db.get(StudentFeedbackTicket, ticket_id)
    if ticket is None or not can_access_student(db, user, ticket.student_id):
        raise HTTPException(status_code=404, detail="未找到你有权限查询的反馈工单")
    return {
        "id": ticket.id,
        "student_id": ticket.student_id,
        "content": ticket.content,
        "status": ticket.status,
        "solution": ticket.solution,
        "is_notified": ticket.is_notified,
    }


def _approve_leave(db: Session, user: User, body: str) -> dict[str, Any]:
    """解析并审批负责学生的请假，返回申请编号和新状态；仅班主任可执行。"""
    # 常见说法都要能落到同一个动作上：审批请假 3 通过 / 通过请假 3 / 请假 3 驳回。
    leave_id: int | None = None
    decision = ""
    patterns = (
        r"(?:审批|处理)(?:一下)?\s*请假\s*(\d+)\s*号?\s*(通过|同意|批准|驳回|拒绝)",
        r"(通过|同意|批准|驳回|拒绝)(?:一下)?\s*请假\s*(\d+)\s*号?",
        r"请假\s*(\d+)\s*号?\s*(通过|同意|批准|驳回|拒绝)",
    )
    for index, pattern in enumerate(patterns):
        match = re.fullmatch(pattern, body)
        if not match:
            continue
        if index == 1:
            decision, number = match.group(1), match.group(2)
        else:
            number, decision = match.group(1), match.group(2)
        leave_id = int(number)
        break
    if leave_id is None:
        raise HTTPException(status_code=422, detail="请明确提供请假申请编号和“通过”或“驳回”")
    if not has_role(user, "CLASS_TEACHER"):
        raise HTTPException(status_code=403, detail="只有班主任可以审批请假")
    record = db.get(StudentAdminService, leave_id)
    if record is None or record.service_type != "LEAVE" or not can_access_student(db, user, record.student_id):
        raise HTTPException(status_code=404, detail="未找到你有权限审批的请假申请")
    if record.status != "PENDING":
        raise HTTPException(status_code=409, detail="该申请已处理")
    new_status = "APPROVED" if decision in {"通过", "同意", "批准"} else "REJECTED"
    now = datetime.utcnow()
    changed = db.execute(
        update(StudentAdminService)
        .where(StudentAdminService.id == leave_id, StudentAdminService.status == "PENDING")
        .values(status=new_status, approver_id=user.id, approved_at=now, updated_at=now)
    )
    if changed.rowcount != 1:
        raise HTTPException(status_code=409, detail="该申请已处理")
    db.add(AuditLog(
        actor_user_id=user.id,
        action="NL_COMMAND_DECIDE_LEAVE",
        resource_type="student_admin_service",
        resource_id=str(leave_id),
        reason="员工通过受控指令审批请假",
        details_json=f'{{"new_status":"{new_status}"}}',
    ))
    return {"leave_id": leave_id, "status": new_status}


def _update_lead_status(db: Session, user: User, body: str) -> dict[str, Any]:
    """更新当前员工有权访问的 CRM 线索状态，返回线索编号、客户名和状态。"""
    match = re.fullmatch(
        r"(?:更新|修改)(?:一下)?客户状态\s+(\d+)\s+(新增意向|跟进中|已签约|已流失|NEW|FOLLOWING_UP|SIGNED|LOST)",
        body,
    )
    if not match:
        raise HTTPException(status_code=422, detail="请提供客户编号和目标状态")
    lead_id = int(match.group(1))
    lead = db.get(CrmLead, lead_id)
    if lead is None or not can_access_lead(db, user, lead.owner_employee_id, lead.department_id):
        raise HTTPException(status_code=404, detail="未找到你有权限修改的客户")
    statuses = {
        "新增意向": "NEW", "跟进中": "FOLLOWING_UP", "已签约": "SIGNED", "已流失": "LOST",
        "NEW": "NEW", "FOLLOWING_UP": "FOLLOWING_UP", "SIGNED": "SIGNED", "LOST": "LOST",
    }
    old_status = lead.status
    lead.status = statuses[match.group(2)]
    lead.updated_at = datetime.utcnow()
    db.add(AuditLog(
        actor_user_id=user.id,
        action="NL_COMMAND_UPDATE_CRM_STATUS",
        resource_type="crm_lead",
        resource_id=str(lead.id),
        reason="员工通过受控指令更新客户状态",
        details_json=f'{{"old_status":"{old_status}","new_status":"{lead.status}"}}',
    ))
    return {"lead_id": lead.id, "customer_name": lead.customer_name, "status": lead.status}


def _update_complaint_status(db: Session, user: User, body: str) -> dict[str, Any]:
    """更新有权处理的反馈工单状态，返回工单编号、状态及是否已通知学生。"""
    match = re.fullmatch(
        r"(?:更新|修改)(?:一下)?(?:投诉|反馈)(?:工单)?状态\s+(\d+)\s+(处理中|已解决)(?:\s+解决方案[:：](.+))?",
        body,
    )
    if not match:
        raise HTTPException(status_code=422, detail="请提供工单编号和“处理中”或“已解决”；解决工单还要提供解决方案")
    ticket_id = int(match.group(1))
    target = match.group(2)
    solution = (match.group(3) or "").strip() or None
    ticket = db.get(StudentFeedbackTicket, ticket_id)
    if ticket is None or not can_access_student(db, user, ticket.student_id):
        raise HTTPException(status_code=404, detail="未找到你有权限修改的反馈工单")
    if target == "已解决" and not solution:
        raise HTTPException(status_code=422, detail="解决工单时必须填写解决方案")
    new_status = "PROCESSING" if target == "处理中" else "RESOLVED"
    old_status = ticket.status
    ticket.status = new_status
    ticket.assigned_employee_id = user.id
    if solution:
        ticket.solution = solution
        ticket.assigned_employee_id = user.id
        # 解决和通知是不同动作；此处不虚报已经通知学生。
        ticket.is_notified = False
    ticket.updated_at = datetime.utcnow()
    db.add(AuditLog(
        actor_user_id=user.id,
        action="NL_COMMAND_UPDATE_FEEDBACK",
        resource_type="student_feedback_ticket",
        resource_id=str(ticket.id),
        reason="员工通过受控指令更新反馈工单",
        details_json=f'{{"old_status":"{old_status}","new_status":"{new_status}"}}',
    ))
    return {"ticket_id": ticket.id, "status": new_status, "is_notified": ticket.is_notified}


def execute_employee_command(db: Session, user: User, text: str) -> dict[str, Any]:
    """识别白名单意图并执行查询/业务动作；返回 {intent, result}，写操作在函数末尾提交事务。"""
    body = re.sub(r"\s+", " ", text.strip())
    body = re.sub(r"^(?:请帮我|帮我|麻烦你|麻烦)\s*", "", body)
    body = body.rstrip("？?。！!")
    # 覆盖需求示例“帮我查一下某同学的跟进记录”，仍要求姓名精确唯一匹配。
    follow_up_query = re.fullmatch(r"(?:查|查询)(?:一下)?(.+?)(?:的)?跟进记录", body)
    if follow_up_query:
        body = f"查客户 {follow_up_query.group(1).strip()}"
    if not body:
        raise _not_supported()

    if re.match(r"^(查|查询|查看)(一下)?\s*成绩", body) or re.search(r"成绩(?:怎么样|如何|是多少)?$", body):
        intent, result = "QUERY_SCORE", _query_scores(db, user, body)
    elif re.match(r"^(查|查询|查看)(一下)?\s*(?:我的|本人的?)?\s*日报", body):
        intent, result = "QUERY_DAILY_REPORT", _query_daily_report(db, user, body)
    elif re.match(r"^(查|查询|查看)(一下)?\s*客户", body):
        intent, result = "QUERY_CUSTOMER", _query_customer(db, user, body)
    elif re.match(r"^(查|查询|查看)(一下)?\s*(投诉|反馈)", body):
        intent, result = "QUERY_FEEDBACK", _query_complaint(db, user, body)
    elif re.match(r"^(审批|处理|通过|同意|批准|驳回|拒绝|请假)", body):
        intent, result = "DECIDE_LEAVE", _approve_leave(db, user, body)
    elif re.match(r"^(更新|修改)(一下)?\s*客户状态", body):
        intent, result = "UPDATE_CRM_STATUS", _update_lead_status(db, user, body)
    elif re.match(r"^(更新|修改)(一下)?\s*(投诉|反馈)", body):
        intent, result = "UPDATE_FEEDBACK_STATUS", _update_complaint_status(db, user, body)
    else:
        raise _not_supported()

    db.commit()
    return {"intent": intent, "result": result}
