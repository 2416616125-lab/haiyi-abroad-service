"""领导看板的只读聚合查询。

本模块只读取数据、不写入任何业务表，也不返回学生个案文本：
部门负责人看到的应该是团队进度，而不是取代班主任去看学生隐私记录。
所有统计都限定在“当前领导所属部门”内，部门缺失时返回空结构而不是全量数据。
"""

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import distinct, func, select
from sqlalchemy.orm import Session

from app.models.auth import Department, EmployeeProfile, Role, User, UserRole
from app.models.crm import CrmFollowUp, CrmLead
from app.models.employee import EmployeeDailyReport

_SHANGHAI = ZoneInfo("Asia/Shanghai")
_TREND_DAYS = 7


def _today() -> date:
    """返回上海时区的当天日期，避免服务器时区导致日报日期错位。"""
    return datetime.now(_SHANGHAI).date()


def _department_of(db: Session, user: User) -> tuple[EmployeeProfile | None, Department | None]:
    """返回当前员工的档案与部门；档案或部门缺失时对应位置为 ``None``。"""
    profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == user.id))
    if profile is None or profile.department_id is None:
        return profile, None
    return profile, db.get(Department, profile.department_id)


def _member_ids(db: Session, department_id: int) -> list[int]:
    """返回部门内应纳入统计的员工账号编号（排除平台管理员与已删除档案）。"""
    from app.services.team_scope import department_member_ids

    return department_member_ids(db, department_id)


def query_overview(db: Session, user: User) -> dict:
    """汇总当前领导所在部门的团队、线索与待办数据。

    返回可直接构造 ``LeaderOverview`` 的字典；当领导没有部门归属时，
    除岗位信息外全部为 0，前端据此显示“未加入部门”的引导。
    """
    profile, department = _department_of(db, user)
    job_title = profile.job_title if profile is not None else None
    if department is None:
        return {
            "department_id": None,
            "department_name": None,
            "job_title": job_title,
            "team_size": 0,
            "reported_today": 0,
            "reports_missing_today": 0,
            "lead_total": 0,
            "lead_new": 0,
            "lead_following_up": 0,
            "lead_signed": 0,
            "lead_lost": 0,
            "signed_rate": 0.0,
            "pending_actions": 0,
            "lead_trend": [],
        }

    department_id = department.id
    members = _member_ids(db, department_id)
    today = _today()

    # 今日日报：只统计部门内成员，未提交的人数由团队规模相减得到。
    if members:
        reported_today = db.scalar(
            select(func.count(distinct(EmployeeDailyReport.employee_id))).where(
                EmployeeDailyReport.report_date == today,
                EmployeeDailyReport.employee_id.in_(members),
            )
        ) or 0
    else:
        reported_today = 0

    lead_rows = db.execute(
        select(CrmLead.status, func.count(CrmLead.id))
        .where(CrmLead.department_id == department_id)
        .group_by(CrmLead.status)
    ).all()
    lead_counts = {status: count for status, count in lead_rows}
    lead_total = sum(lead_counts.values())
    lead_signed = lead_counts.get("SIGNED", 0)

    # 逾期待办：部门线索中已设置下次行动时间且已经到期，但线索仍未结单。
    pending_actions = db.scalar(
        select(func.count(CrmFollowUp.id))
        .join(CrmLead, CrmLead.id == CrmFollowUp.lead_id)
        .where(
            CrmLead.department_id == department_id,
            CrmLead.status.in_(("NEW", "FOLLOWING_UP")),
            CrmFollowUp.next_action_at.is_not(None),
            CrmFollowUp.next_action_at <= datetime.now(_SHANGHAI),
        )
    ) or 0

    return {
        "department_id": department_id,
        "department_name": department.name,
        "job_title": job_title,
        "team_size": len(members),
        "reported_today": int(reported_today),
        "reports_missing_today": max(len(members) - int(reported_today), 0),
        "lead_total": lead_total,
        "lead_new": lead_counts.get("NEW", 0),
        "lead_following_up": lead_counts.get("FOLLOWING_UP", 0),
        "lead_signed": lead_signed,
        "lead_lost": lead_counts.get("LOST", 0),
        "signed_rate": round(lead_signed * 100 / lead_total, 1) if lead_total else 0.0,
        "pending_actions": int(pending_actions),
        "lead_trend": _query_trend(db, department_id, today),
    }


def _query_trend(db: Session, department_id: int, today: date) -> list[dict]:
    """返回最近 7 天（含今天）的新增线索数与跟进条数，缺失日期补 0。"""
    start = today - timedelta(days=_TREND_DAYS - 1)
    lead_rows = db.execute(
        select(func.date(CrmLead.created_at), func.count(CrmLead.id))
        .where(CrmLead.department_id == department_id, func.date(CrmLead.created_at) >= start.isoformat())
        .group_by(func.date(CrmLead.created_at))
    ).all()
    follow_rows = db.execute(
        select(func.date(CrmFollowUp.follow_up_at), func.count(CrmFollowUp.id))
        .join(CrmLead, CrmLead.id == CrmFollowUp.lead_id)
        .where(CrmLead.department_id == department_id, func.date(CrmFollowUp.follow_up_at) >= start.isoformat())
        .group_by(func.date(CrmFollowUp.follow_up_at))
    ).all()
    leads = {str(day): count for day, count in lead_rows}
    follows = {str(day): count for day, count in follow_rows}

    trend: list[dict] = []
    for offset in range(_TREND_DAYS):
        day = (start + timedelta(days=offset)).isoformat()
        trend.append({
            "stat_date": day,
            "new_leads": int(leads.get(day, 0)),
            "follow_ups": int(follows.get(day, 0)),
        })
    return trend


def query_team(db: Session, user: User) -> dict:
    """返回部门成员及其今日日报、线索归属情况。"""
    from app.services.team_scope import admin_user_ids

    _profile, department = _department_of(db, user)
    if department is None:
        return {"department_id": None, "department_name": None, "items": []}

    members = db.execute(
        select(
            EmployeeProfile.user_id,
            User.real_name,
            EmployeeProfile.job_title,
            User.status,
        )
        .join(User, User.id == EmployeeProfile.user_id)
        .where(
            EmployeeProfile.department_id == department.id,
            EmployeeProfile.is_deleted.is_(False),
            # 平台管理员不属于部门管理范围，不计入成员列表与日报统计。
            EmployeeProfile.user_id.notin_(admin_user_ids()),
        )
        .order_by(User.real_name)
    ).all()
    member_ids = [row[0] for row in members]
    if not member_ids:
        return {"department_id": department.id, "department_name": department.name, "items": []}

    role_map: dict[int, list[str]] = {member_id: [] for member_id in member_ids}
    for user_id, role_code in db.execute(
        select(UserRole.user_id, Role.role_code)
        .join(Role, Role.id == UserRole.role_id)
        .where(UserRole.user_id.in_(member_ids), Role.is_active.is_(True))
    ).all():
        role_map.setdefault(user_id, []).append(role_code)

    today = _today()
    reported = set(db.scalars(
        select(EmployeeDailyReport.employee_id).where(
            EmployeeDailyReport.report_date == today,
            EmployeeDailyReport.employee_id.in_(member_ids),
        )
    ))

    lead_counts: dict[int, int] = {}
    signed_counts: dict[int, int] = {}
    for owner_id, status, count in db.execute(
        select(CrmLead.owner_employee_id, CrmLead.status, func.count(CrmLead.id))
        .where(CrmLead.owner_employee_id.in_(member_ids))
        .group_by(CrmLead.owner_employee_id, CrmLead.status)
    ).all():
        if owner_id is None:
            continue
        lead_counts[owner_id] = lead_counts.get(owner_id, 0) + count
        if status == "SIGNED":
            signed_counts[owner_id] = signed_counts.get(owner_id, 0) + count

    last_report: dict[int, date] = {}
    for employee_id, last_date in db.execute(
        select(EmployeeDailyReport.employee_id, func.max(EmployeeDailyReport.report_date))
        .where(EmployeeDailyReport.employee_id.in_(member_ids))
        .group_by(EmployeeDailyReport.employee_id)
    ).all():
        if last_date is not None:
            last_report[employee_id] = last_date

    items = [
        {
            "employee_id": user_id,
            "real_name": real_name,
            "job_title": job_title,
            "roles": sorted(role_map.get(user_id, [])),
            "reported_today": user_id in reported,
            "lead_count": lead_counts.get(user_id, 0),
            "signed_count": signed_counts.get(user_id, 0),
            "last_report_date": last_report.get(user_id),
        }
        for user_id, real_name, job_title, _status in members
    ]
    return {"department_id": department.id, "department_name": department.name, "items": items}
