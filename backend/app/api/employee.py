"""员工业务 HTTP 路由：负责参数、身份验证和响应格式。"""

from datetime import date, datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.auth import User
from app.models.employee import EmployeeDailyReport
from app.models.student import StudentAdminService, StudentFeedbackTicket, StudentPsychAlert, StudentScore
from app.schemas.employee import DailyReportCreate, DailyReportRecord
from app.schemas.student import (
    AssignedStudentRecord,
    FeedbackRecord,
    FeedbackResolution,
    LeaveDecision,
    LeaveRecord,
    PsychAlertRecord,
    PsychAlertStatusUpdate,
    ScoreCreate,
    ScoreRecord,
    ScoreUpdate,
)
from app.services import employee_service

router = APIRouter(prefix="/api/employee", tags=["员工业务"])
_TEACHER_ROLE = Depends(require_roles("CLASS_TEACHER"))
_EMPLOYEE_ROLES = ("ADVISOR", "CLASS_TEACHER", "LEADER", "ADMIN")
_SHANGHAI = ZoneInfo("Asia/Shanghai")


@router.get("/students", response_model=list[AssignedStudentRecord])
def list_assigned_students(
    keyword: str | None = Query(default=None, description="学生姓名模糊匹配"),
    student_number: str | None = Query(default=None, description="学号模糊匹配"),
    enrollment_status: str | None = Query(
        default=None, pattern="^(ACTIVE|GRADUATED|WITHDRAWN)$", description="入学状态"
    ),
    contact_phone: str | None = Query(default=None, description="联系手机模糊匹配"),
    contact_email: str | None = Query(default=None, description="联系邮箱模糊匹配"),
    db: Session = Depends(get_db),
    teacher: User = _TEACHER_ROLE,
) -> list[AssignedStudentRecord]:
    """GET /api/employee/students：返回班主任负责的学生名单，供录入成绩与工单展示使用。

    支持按姓名、学号、入学状态与联系方式筛选，供「学生信息」页做条件查询。
    """
    return [
        AssignedStudentRecord(**row)
        for row in employee_service.list_assigned_students(
            db,
            teacher,
            keyword=keyword,
            student_number=student_number,
            enrollment_status=enrollment_status,
            contact_phone=contact_phone,
            contact_email=contact_email,
        )
    ]


@router.get("/student-leaves", response_model=list[LeaveRecord])
def list_assigned_student_leaves(
    student_id: int | None = Query(default=None, gt=0),
    status_filter: str | None = Query(default=None, alias="status", pattern="^(PENDING|APPROVED|REJECTED)$"),
    db: Session = Depends(get_db),
    teacher: User = _TEACHER_ROLE,
) -> list[StudentAdminService]:
    """GET /api/employee/student-leaves：班主任查询负责学生的请假记录，返回记录列表。"""
    return employee_service.list_assigned_leaves(db, teacher.id, student_id, status_filter)


@router.post("/student-leaves/{leave_id}/decision", response_model=LeaveRecord)
def decide_leave(
    leave_id: int,
    payload: LeaveDecision,
    db: Session = Depends(get_db),
    teacher: User = _TEACHER_ROLE,
) -> StudentAdminService:
    """POST /api/employee/student-leaves/{leave_id}/decision：审批一条负责学生的请假，返回审批后的记录。"""
    # 路由只负责接收 HTTP 参数；状态校验、负责关系和数据库提交放在服务层。
    return employee_service.decide_leave(
        db, teacher, leave_id, payload.approved, payload.approval_note
    )


@router.get("/feedback-tickets", response_model=list[FeedbackRecord])
def list_assigned_feedback(
    student_id: int | None = Query(default=None, gt=0),
    status_filter: str | None = Query(default=None, alias="status", pattern="^(PENDING|PROCESSING|RESOLVED)$"),
    db: Session = Depends(get_db),
    teacher: User = _TEACHER_ROLE,
) -> list[StudentFeedbackTicket]:
    """GET /api/employee/feedback-tickets：查询班主任负责学生的反馈工单，返回工单列表。"""
    return employee_service.list_assigned_feedback(db, teacher.id, student_id, status_filter)


@router.post("/feedback-tickets/{ticket_id}/resolve", response_model=FeedbackRecord)
def resolve_feedback(
    ticket_id: int,
    payload: FeedbackResolution,
    db: Session = Depends(get_db),
    teacher: User = _TEACHER_ROLE,
) -> StudentFeedbackTicket:
    """POST /api/employee/feedback-tickets/{ticket_id}/resolve：填写处理方案并关闭工单，返回工单最新状态。"""
    return employee_service.resolve_feedback(db, teacher, ticket_id, payload.solution)


@router.post("/feedback-tickets/{ticket_id}/mark-notified", response_model=FeedbackRecord)
def mark_feedback_notified(
    ticket_id: int,
    db: Session = Depends(get_db),
    teacher: User = _TEACHER_ROLE,
) -> StudentFeedbackTicket:
    """POST /api/employee/feedback-tickets/{ticket_id}/mark-notified：记录已通知学生，返回更新后的工单。"""
    return employee_service.mark_feedback_notified(db, teacher, ticket_id)


@router.post("/scores", response_model=ScoreRecord, status_code=status.HTTP_201_CREATED)
def enter_student_score(
    payload: ScoreCreate,
    db: Session = Depends(get_db),
    teacher: User = _TEACHER_ROLE,
) -> StudentScore:
    """POST /api/employee/scores：为负责学生录入成绩，返回新成绩记录。"""
    return employee_service.enter_score(
        db, teacher, payload.student_id, payload.course_name, payload.score, payload.semester
    )


@router.get("/score-records", response_model=list[ScoreRecord])
def list_teacher_score_records(
    student_name: str | None = Query(default=None, max_length=100),
    course_name: str | None = Query(default=None, max_length=200),
    semester: str | None = Query(default=None, max_length=100),
    min_score: float | None = Query(default=None, ge=0),
    max_score: float | None = Query(default=None, ge=0),
    db: Session = Depends(get_db),
    teacher: User = Depends(require_roles("CLASS_TEACHER")),
) -> list[StudentScore]:
    """GET /api/employee/score-records：按负责关系查询成绩，支持姓名/课程/学期/分数区间。"""
    if min_score is not None and max_score is not None and min_score > max_score:
        raise HTTPException(status_code=400, detail="分数下限不能大于上限")
    return employee_service.list_teacher_scores(
        db, teacher,
        student_name=student_name,
        course_name=course_name,
        semester=semester,
        min_score=min_score,
        max_score=max_score,
    )


@router.patch("/scores/{score_id}", response_model=ScoreRecord)
def update_student_score(
    score_id: int,
    payload: ScoreUpdate,
    db: Session = Depends(get_db),
    teacher: User = Depends(require_roles("CLASS_TEACHER")),
) -> StudentScore:
    """PATCH /api/employee/scores/{score_id}：修改负责学生的成绩。"""
    return employee_service.update_score(db, teacher, score_id, payload.model_dump(exclude_unset=True))


@router.delete("/scores/{score_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_student_score(
    score_id: int,
    db: Session = Depends(get_db),
    teacher: User = Depends(require_roles("CLASS_TEACHER")),
) -> None:
    """DELETE /api/employee/scores/{score_id}：软删除负责学生的一条成绩（可恢复）。"""
    employee_service.delete_score(db, teacher, score_id)


@router.get("/scores", response_model=list[ScoreRecord])
def list_assigned_student_scores(
    student_id: int = Query(gt=0),
    course_name: str | None = Query(default=None, max_length=200),
    db: Session = Depends(get_db),
    teacher: User = _TEACHER_ROLE,
) -> list[StudentScore]:
    """GET /api/employee/scores：查询负责学生的成绩，返回成绩记录数组；无权时返回 404。"""
    return employee_service.list_assigned_scores(db, teacher, student_id, course_name)


@router.get("/psych-alerts", response_model=list[PsychAlertRecord])
def list_assigned_psych_alerts(
    alert_status: str | None = Query(default=None, alias="status", pattern="^(OPEN|FOLLOWING_UP|RESOLVED)$"),
    risk_level: str | None = Query(default=None, pattern="^(HIGH|MEDIUM|LOW)$"),
    db: Session = Depends(get_db),
    teacher: User = _TEACHER_ROLE,
) -> list[StudentPsychAlert]:
    """GET /api/employee/psych-alerts：查询负责范围内预警，可按处理状态与风险等级过滤。"""
    return employee_service.list_assigned_psych_alerts(db, teacher.id, alert_status, risk_level)


@router.patch("/psych-alerts/{alert_id}/status", response_model=PsychAlertRecord)
def update_psych_alert_status(
    alert_id: int,
    payload: PsychAlertStatusUpdate,
    db: Session = Depends(get_db),
    teacher: User = _TEACHER_ROLE,
) -> StudentPsychAlert:
    """PATCH /api/employee/psych-alerts/{alert_id}/status：更新预警跟进状态，返回最新预警记录。"""
    return employee_service.update_psych_alert(
        db, teacher, alert_id, payload.status, payload.resolution_note
    )


@router.post("/daily-reports", response_model=DailyReportRecord)
def create_or_update_daily_report(
    payload: DailyReportCreate,
    db: Session = Depends(get_db),
    employee: User = Depends(require_roles(*_EMPLOYEE_ROLES)),
) -> DailyReportRecord:
    """POST /api/employee/daily-reports：新增或更新当前员工指定日期的日报，返回日报内容和编号。"""
    content = payload.content.strip()
    if not content:
        from fastapi import HTTPException
        raise HTTPException(status_code=422, detail="日报内容不能为空")
    report_date = payload.report_date or datetime.now(_SHANGHAI).date()
    report = employee_service.create_or_update_daily_report(db, employee, report_date, content)
    return DailyReportRecord(
        id=report.id,
        employee_id=report.employee_id,
        employee_name=employee.real_name,
        report_date=report.report_date,
        content=report.content,
        created_at=report.created_at,
    )


@router.get("/daily-reports", response_model=list[DailyReportRecord])
def list_daily_reports_endpoint(
    employee_id: int | None = Query(default=None, gt=0),
    report_date: date | None = None,
    db: Session = Depends(get_db),
    viewer: User = Depends(require_roles(*_EMPLOYEE_ROLES)),
) -> list[DailyReportRecord]:
    """GET /api/employee/daily-reports：按日期或员工查询权限范围内的日报，返回列表。"""
    rows = employee_service.list_daily_reports(
        db, viewer, employee_id=employee_id, report_date=report_date
    )
    return [
        DailyReportRecord(
            id=report.id,
            employee_id=report.employee_id,
            employee_name=real_name,
            report_date=report.report_date,
            content=report.content,
            created_at=report.created_at,
        )
        for report, real_name in rows
    ]
