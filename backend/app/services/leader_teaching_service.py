"""教学部负责人的团队看板：学员成绩与心理健康的汇总分析。

与销售侧的线索看板并列：教学部不经营客户线索，负责人关心的是学员规模、
成绩分布与心理风险。这里只做聚合统计，不返回任何个案原文或情绪记录内容，
具体个案仍由班主任跟进处理。
"""

from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.auth import EmployeeProfile, EmployeeStudentAssignment, StudentProfile, User
from app.models.student import StudentFeedbackTicket, StudentPsychAlert, StudentScore
from app.services import leader_service, score_scale
from app.services.leader_directory_service import student_scope
from app.services.team_scope import department_member_ids


def _department(db: Session, user: User):
    """返回 (档案, 部门)；没有部门归属时相应位置为 None。"""
    return leader_service._department_of(db, user)


def _department_student_ids(db: Session, department_id: int) -> list[int]:
    """部门范围内的学员档案编号（与「学员查询」页同一口径）。"""
    return list(db.scalars(
        select(StudentProfile.id).where(
            student_scope(db, department_id),
            StudentProfile.is_deleted.is_(False),
        )
    ))


def _rate(part: int, total: int) -> float:
    """占比，保留一位小数；总数为 0 时返回 0，避免除零。"""
    return round(part * 100 / total, 1) if total else 0.0


def _score_stats(db: Session, student_ids: list[int]) -> dict:
    """汇总成绩：总量、近 7 天录入、百分制均分、档位分布与考试序次。"""
    bands = {"excellent": 0, "good": 0, "pass": 0, "fail": 0}
    empty_rates = {"excellent": 0.0, "qualified": 0.0, "fail": 0.0}
    if not student_ids:
        return {
            "score_total": 0,
            "score_recent": 0,
            "score_avg_percent": None,
            "score_bands": bands,
            "score_trend": [],
            "score_rates": empty_rates,
            "score_exams": [],
        }

    rows = db.execute(
        select(
            StudentScore.course_name,
            StudentScore.score,
            StudentScore.created_at,
            StudentScore.exam_date,
        )
        .where(StudentScore.student_id.in_(student_ids), StudentScore.is_deleted.is_(False))
    ).all()

    today = leader_service._today()
    week_ago = today - timedelta(days=6)
    recent = 0
    percent_values: list[float] = []
    per_day = {week_ago + timedelta(days=offset): 0 for offset in range(7)}
    # 考试序次：按考试日期分组（没有 exam_date 时退回归档日期），升序即第 1 次、第 2 次…
    per_exam: dict[str, dict] = {}
    for course_name, score, created_at, exam_date in rows:
        scale_code, _label, _full = score_scale.scale_of(course_name, score)
        band, _band_label = score_scale.band_of(scale_code, score)
        bands[band] = bands.get(band, 0) + 1
        if scale_code == "PERCENT":
            percent_values.append(float(score or 0))
        day = None
        if created_at is not None:
            day = created_at.date() if hasattr(created_at, "date") else None
            if day is not None:
                if day >= week_ago:
                    recent += 1
                if day in per_day:
                    per_day[day] += 1
        key = (exam_date or "").strip() or (day.isoformat() if day else "未标注")
        item = per_exam.setdefault(key, {
            "total": 0, "excellent": 0, "fail": 0, "good": 0, "pass": 0,
            "percent_values": [],
        })
        item["total"] += 1
        item[band] += 1
        if scale_code == "PERCENT":
            item["percent_values"].append(float(score or 0))

    exams = []
    ordered = sorted(per_exam.items(), key=lambda pair: pair[0])
    # 只保留最近 6 次，避免学期末列表过长；序次仍按时间正序编号。
    ordered = ordered[-6:]
    for index, (exam_key, item) in enumerate(ordered, start=1):
        avg = (round(sum(item["percent_values"]) / len(item["percent_values"]), 1)
               if item["percent_values"] else None)
        exams.append({
            "index": index,
            "label": exam_key,
            "total": item["total"],
            "excellent_rate": _rate(item["excellent"], item["total"]),
            "qualified_rate": _rate(item["good"] + item["pass"], item["total"]),
            "fail_rate": _rate(item["fail"], item["total"]),
            "avg_percent": avg,
        })

    total = len(rows)
    return {
        "score_total": total,
        "score_recent": recent,
        "score_avg_percent": round(sum(percent_values) / len(percent_values), 1) if percent_values else None,
        "score_bands": bands,
        "score_trend": [
            {"label": day.strftime("%m-%d"), "value": count}
            for day, count in sorted(per_day.items())
        ],
        "score_rates": {
            "excellent": _rate(bands["excellent"], total),
            "qualified": _rate(bands["good"] + bands["pass"], total),
            "fail": _rate(bands["fail"], total),
        },
        "score_exams": exams,
    }


def _psych_stats(db: Session, student_ids: list[int]) -> dict:
    """汇总心理预警：待介入总量、风险构成、涉及人数与高危及学生数。"""
    empty = {
        "alerts_open": 0,
        "high_risk_students": 0,
        "alert_bands": {"HIGH": 0, "MEDIUM": 0, "LOW": 0},
        "alert_status": {"OPEN": 0, "FOLLOWING_UP": 0, "RESOLVED": 0},
    }
    if not student_ids:
        return empty

    rows = db.execute(
        select(StudentPsychAlert.risk_level, func.count(StudentPsychAlert.id))
        .where(
            StudentPsychAlert.student_id.in_(student_ids),
            StudentPsychAlert.status == "OPEN",
        )
        .group_by(StudentPsychAlert.risk_level)
    ).all()
    alert_bands = {"HIGH": 0, "MEDIUM": 0, "LOW": 0}
    for level, count in rows:
        alert_bands[level] = alert_bands.get(level, 0) + int(count)

    high_risk_students = int(db.scalar(
        select(func.count(func.distinct(StudentPsychAlert.student_id))).where(
            StudentPsychAlert.student_id.in_(student_ids),
            StudentPsychAlert.status == "OPEN",
            StudentPsychAlert.risk_level == "HIGH",
        )
    ) or 0)

    # 处置进度：预警只有高危才生成，所以按风险拆的构成里中/低永远是 0；
    # 负责人真正关心的是「还剩几条没处理」，这里按状态统计全部预警。
    status_rows = db.execute(
        select(StudentPsychAlert.status, func.count(StudentPsychAlert.id))
        .where(StudentPsychAlert.student_id.in_(student_ids))
        .group_by(StudentPsychAlert.status)
    ).all()
    alert_status = {"OPEN": 0, "FOLLOWING_UP": 0, "RESOLVED": 0}
    for status_name, count in status_rows:
        alert_status[status_name] = alert_status.get(status_name, 0) + int(count)

    return {
        "alerts_open": sum(alert_bands.values()),
        "high_risk_students": high_risk_students,
        "alert_bands": alert_bands,
        "alert_status": alert_status,
    }


def _alert_by_teacher(db: Session, student_ids: list[int]) -> list[dict]:
    """把待介入预警按负责班主任汇总，供负责人顺着名字点进去看学员。

    预警上的 ``assigned_teacher_id`` 可能为空（学生还没被接手），此时回落到
    该学生当前生效的班主任关系，避免出现「无人负责」的空档。
    """
    if not student_ids:
        return []

    rows = db.execute(
        select(
            StudentPsychAlert.student_id,
            StudentPsychAlert.risk_level,
            StudentPsychAlert.assigned_teacher_id,
        ).where(
            StudentPsychAlert.student_id.in_(student_ids),
            StudentPsychAlert.status == "OPEN",
        )
    ).all()
    fallback = dict(db.execute(
        select(
            EmployeeStudentAssignment.student_id,
            func.min(EmployeeStudentAssignment.employee_id),
        )
        .where(
            EmployeeStudentAssignment.student_id.in_(student_ids),
            EmployeeStudentAssignment.is_active.is_(True),
            EmployeeStudentAssignment.assignment_type == "CLASS_TEACHER",
        )
        .group_by(EmployeeStudentAssignment.student_id)
    ).all())

    grouped: dict[int, dict] = {}
    for student_id, risk_level, teacher_id in rows:
        owner_id = teacher_id or fallback.get(student_id)
        if owner_id is None:
            continue
        item = grouped.setdefault(owner_id, {"total": 0, "high": 0, "students": set()})
        item["total"] += 1
        item["students"].add(student_id)
        if risk_level == "HIGH":
            item["high"] += 1
    if not grouped:
        return []

    # 负责人看到预警后往往要先打电话确认情况，这里把联系方式一并带出来，
    # 省得再跳去「部门员工」翻一遍。
    contact_rows = db.execute(
        select(
            User.id,
            User.real_name,
            User.contact_phone,
            User.contact_email,
            EmployeeProfile.job_title,
        )
        .join(EmployeeProfile, EmployeeProfile.user_id == User.id, isouter=True)
        .where(User.id.in_(grouped.keys()))
    ).all()
    contacts = {
        row[0]: {
            "real_name": row[1],
            "contact_phone": row[2],
            "contact_email": row[3],
            "job_title": row[4],
        }
        for row in contact_rows
    }
    return sorted(
        (
            {
                "employee_id": teacher_id,
                "real_name": contacts.get(teacher_id, {}).get("real_name") or f"员工 #{teacher_id}",
                "job_title": contacts.get(teacher_id, {}).get("job_title"),
                "contact_phone": contacts.get(teacher_id, {}).get("contact_phone"),
                "contact_email": contacts.get(teacher_id, {}).get("contact_email"),
                "total": values["total"],
                "high": values["high"],
                "students": len(values["students"]),
            }
            for teacher_id, values in grouped.items()
        ),
        key=lambda row: (-row["high"], -row["total"], row["real_name"]),
    )


def _alert_cases(db: Session, student_ids: list[int], limit: int = 10) -> list[dict]:
    """待介入高危预警的个案摘要，供部门负责人了解学员心理状况。

    只给触发摘要（截断到 40 字）与处置状态，不返回情绪记录原文或完整日记，
    负责人看的是「谁需要关注、由谁跟进」，具体沟通仍由班主任完成。
    """
    if not student_ids:
        return []

    rows = db.execute(
        select(
            StudentPsychAlert.id,
            StudentPsychAlert.student_id,
            StudentPsychAlert.risk_score,
            StudentPsychAlert.trigger_reason,
            StudentPsychAlert.created_at,
            StudentPsychAlert.assigned_teacher_id,
            User.real_name,
        )
        .join(StudentProfile, StudentProfile.id == StudentPsychAlert.student_id)
        .join(User, User.id == StudentProfile.user_id)
        .where(
            StudentPsychAlert.student_id.in_(student_ids),
            StudentPsychAlert.status == "OPEN",
            StudentPsychAlert.risk_level == "HIGH",
        )
        .order_by(StudentPsychAlert.risk_score.desc(), StudentPsychAlert.created_at.desc())
        .limit(limit)
    ).all()

    fallback = dict(db.execute(
        select(
            EmployeeStudentAssignment.student_id,
            func.min(EmployeeStudentAssignment.employee_id),
        )
        .where(
            EmployeeStudentAssignment.student_id.in_(student_ids),
            EmployeeStudentAssignment.is_active.is_(True),
            EmployeeStudentAssignment.assignment_type == "CLASS_TEACHER",
        )
        .group_by(EmployeeStudentAssignment.student_id)
    ).all())
    teacher_ids = {row[5] or fallback.get(row[1]) for row in rows}
    teacher_names = dict(db.execute(
        select(User.id, User.real_name).where(User.id.in_([i for i in teacher_ids if i]))
    ).all()) if teacher_ids else {}

    return [
        {
            "alert_id": row[0],
            "student_id": row[1],
            "student_name": row[6],
            "risk_score": row[2],
            "reason": (row[3] or "")[:40],
            "created_at": row[4].isoformat(sep=" ", timespec="minutes") if row[4] else None,
            "teacher_name": teacher_names.get(row[5] or fallback.get(row[1])),
        }
        for row in rows
    ]


def _member_rows(db: Session, user: User) -> list[dict]:
    """部门成员及其负责学员数、今日日报状态（沿用团队看板的成员口径）。"""
    team = leader_service.query_team(db, user)
    counts = dict(db.execute(
        select(
            EmployeeStudentAssignment.employee_id,
            func.count(func.distinct(EmployeeStudentAssignment.student_id)),
        )
        .where(EmployeeStudentAssignment.is_active.is_(True))
        .group_by(EmployeeStudentAssignment.employee_id)
    ).all())
    return [
        {**item, "student_count": int(counts.get(item["employee_id"], 0))}
        for item in team.get("items", [])
    ]


def query_teaching_overview(db: Session, user: User) -> dict:
    """返回教学部团队看板所需的全部聚合数据。"""
    overview = leader_service.query_overview(db, user)
    department_id = overview.get("department_id")
    result = {
        "department_id": department_id,
        "department_name": overview.get("department_name"),
        "job_title": overview.get("job_title"),
        "team_size": overview.get("team_size", 0),
        "reported_today": overview.get("reported_today", 0),
        "reports_missing_today": overview.get("reports_missing_today", 0),
        "student_count": 0,
        "score_total": 0,
        "score_recent": 0,
        "score_avg_percent": None,
        "score_bands": {"excellent": 0, "good": 0, "pass": 0, "fail": 0},
        "score_trend": [],
        "score_rates": {"excellent": 0.0, "qualified": 0.0, "fail": 0.0},
        "score_exams": [],
        "alerts_open": 0,
        "high_risk_students": 0,
        "alert_bands": {"HIGH": 0, "MEDIUM": 0, "LOW": 0},
        "alert_status": {"OPEN": 0, "FOLLOWING_UP": 0, "RESOLVED": 0},
        "open_tickets": 0,
        "alert_by_teacher": [],
        "alert_cases": [],
        "members": [],
    }
    if department_id is None:
        return result

    student_ids = _department_student_ids(db, department_id)
    result["student_count"] = len(student_ids)
    result.update(_score_stats(db, student_ids))
    result.update(_psych_stats(db, student_ids))
    result["alert_by_teacher"] = _alert_by_teacher(db, student_ids)
    result["alert_cases"] = _alert_cases(db, student_ids)
    if student_ids:
        result["open_tickets"] = int(db.scalar(
            select(func.count()).select_from(StudentFeedbackTicket).where(
                StudentFeedbackTicket.student_id.in_(student_ids),
                StudentFeedbackTicket.is_deleted.is_(False),
                StudentFeedbackTicket.status != "RESOLVED",
            )
        ) or 0)
    result["members"] = _member_rows(db, user)
    return result
