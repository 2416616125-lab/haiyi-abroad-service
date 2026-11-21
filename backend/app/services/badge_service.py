"""侧栏待办徽标的聚合查询。

每个角色只看到与自己工作相关的数字：班主任看待审批与待介入，顾问看新线索，
部门负责人看今日未交日报人数，管理员看后台积压。所有统计都复用各模块已有的
可见范围规则，避免徽标数字和点进去看到的列表对不上。
"""

from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.permissions import has_role
from app.models.auth import EmployeeStudentAssignment, User
from app.models.student import StudentAdminService, StudentFeedbackTicket, StudentPsychAlert


def _assigned_student_ids(db: Session, teacher_id: int) -> list[int]:
    """返回班主任有效负责关系内的学生档案编号，与列表页使用同一口径。"""
    return list(db.scalars(
        select(EmployeeStudentAssignment.student_id).where(
            EmployeeStudentAssignment.employee_id == teacher_id,
            EmployeeStudentAssignment.is_active.is_(True),
            EmployeeStudentAssignment.assignment_type == "CLASS_TEACHER",
        )
    ))


def _count(db: Session, statement) -> int:
    """把任意 ``select`` 转成计数查询，返回整数。"""
    return int(db.scalar(statement) or 0)


def _teacher_badges(db: Session, user: User) -> dict:
    """班主任：请假与反馈合计待办、心理预警待介入。"""
    student_ids = _assigned_student_ids(db, user.id)
    if not student_ids:
        return {}

    pending_leaves = _count(db, select(func.count()).select_from(StudentAdminService).where(
        StudentAdminService.student_id.in_(student_ids),
        StudentAdminService.service_type == "LEAVE",
        StudentAdminService.status == "PENDING",
    ))
    open_tickets = _count(db, select(func.count()).select_from(StudentFeedbackTicket).where(
        StudentFeedbackTicket.student_id.in_(student_ids),
        StudentFeedbackTicket.is_deleted.is_(False),
        StudentFeedbackTicket.status != "RESOLVED",
    ))
    open_alerts = _count(db, select(func.count()).select_from(StudentPsychAlert).where(
        StudentPsychAlert.student_id.in_(student_ids),
        StudentPsychAlert.status == "OPEN",
    ))

    badges: dict = {}
    if pending_leaves or open_tickets:
        badges["/employee/students"] = {
            "count": pending_leaves + open_tickets,
            "title": f"待审批请假 {pending_leaves} 条 · 待处理反馈 {open_tickets} 条",
        }
    if open_alerts:
        badges["/employee/alerts"] = {
            "count": open_alerts,
            "title": f"待介入心理预警 {open_alerts} 条",
            "tone": "danger",
        }
    return badges


def _advisor_badges(db: Session, user: User) -> dict:
    """顾问/市场侧负责人：待跟进的新线索数量。"""
    from app.models.crm import CrmLead
    from app.services.crm_service import visible_lead_query

    try:
        visible = visible_lead_query(db, user)
    except HTTPException:
        # 部门没有顾问时该模块本就不开放，徽标直接忽略，不影响其它菜单。
        return {}
    subquery = (
        visible.where(CrmLead.status == "NEW")
        .with_only_columns(CrmLead.id)
        .order_by(None)
        .subquery()
    )
    new_leads = _count(db, select(func.count()).select_from(subquery))
    if not new_leads:
        return {}
    return {
        "/employee/crm": {
            "count": new_leads,
            "title": f"新线索 {new_leads} 条待处理",
        }
    }


def _leader_badges(db: Session, user: User) -> dict:
    """部门负责人：今日未提交日报的人数。"""
    from app.services.leader_service import query_overview

    overview = query_overview(db, user)
    missing = int(overview.get("reports_missing_today") or 0)
    if not missing:
        return {}
    return {
        "/employee/reports/team": {
            "count": missing,
            "title": f"今日还有 {missing} 人未提交日报",
            "tone": "warn",
        }
    }


def _student_badges(db: Session, user: User) -> dict:
    """学员：请假与反馈中「有新进度但还没看过」的数量。"""
    from app.models.auth import StudentProfile
    from app.services.student_service import apps_progress

    profile = db.scalar(select(StudentProfile).where(StudentProfile.user_id == user.id))
    if profile is None:
        return {}
    progress = apps_progress(db, profile)
    badges: dict = {}
    if progress["leaves"]:
        badges["/student/leaves"] = {
            "count": progress["leaves"],
            "title": f"{progress['leaves']} 条请假申请有新进度",
        }
    if progress["feedback"]:
        badges["/student/feedback"] = {
            "count": progress["feedback"],
            "title": f"{progress['feedback']} 条反馈工单有新进度",
        }
    return badges


def workspace_badges(db: Session, user: User) -> dict:
    """按身份汇总侧栏徽标，返回 ``{菜单路径: {count, title, tone?}}``。

    一个账号可能同时是负责人和班主任，徽标按菜单各自取数、互不覆盖。
    """
    if user.user_type == "STUDENT":
        return _student_badges(db, user)

    badges: dict = {}
    if has_role(user, "LEADER"):
        badges.update(_leader_badges(db, user))
    # 客户线索只对销售侧开放：顾问、管理员，以及部门里确有顾问的负责人。
    # 具体能否看由 visible_lead_query 判定，无权限时该函数返回空结果。
    if has_role(user, "ADVISOR") or has_role(user, "ADMIN") or has_role(user, "LEADER"):
        badges.update(_advisor_badges(db, user))
    if has_role(user, "CLASS_TEACHER"):
        badges.update(_teacher_badges(db, user))
    # 管理后台不做待办红点：管理员是「按需查阅」而不是「按条处理」，
    # 各业务模块自己就有筛选与计数，侧栏再挂数字只会干扰判断。
    return badges
