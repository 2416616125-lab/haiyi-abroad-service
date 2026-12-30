"""生成本地演示数据：领导/顾问/学生账号、真实感课程项目、活动与线索。

用途：让前端各角色页面在本地都有可看的内容，便于演示与联调。
特点：
- 幂等：同名账号、同项目名、同活动名、同学生学号已存在时跳过创建。
- 非破坏：不删除任何既有记录，不修改既有账号密码。
- 可选 ``--hide-test-data``：把名称以“【测试数据】/【测试活动】”开头的记录改为未发布，
  让公开站点只展示正式内容；加 ``--dry-run`` 可先看会改哪些记录。

运行（在 backend 目录）：

    python3 scripts/seed_demo.py
    python3 scripts/seed_demo.py --hide-test-data --dry-run

演示账号统一密码见脚本输出的 ``DEMO_PASSWORD``。
"""

import argparse
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select

from app.core.security import hash_password
from app.database.connection import SessionLocal
from app.models.auth import (
    Department,
    EmployeeProfile,
    EmployeeStudentAssignment,
    Role,
    StudentProfile,
    User,
    UserRole,
)
from app.models.course import CourseProject
from app.models.crm import CrmFollowUp, CrmLead
from app.models.employee import EmployeeDailyReport
from app.models.event import EventLecture
from app.models.student import StudentScore

DEMO_PASSWORD = "Yuejiao@2026"


def _get_department(db, name: str) -> Department:
    """按名称取部门；不存在时创建，避免脚本依赖固定的自增编号。"""
    department = db.scalar(select(Department).where(Department.name == name))
    if department is None:
        department = Department(name=name, status="ACTIVE")
        db.add(department)
        db.flush()
        print(f"  + 部门 {name}")
    return department


def _ensure_employee(
    db,
    *,
    username: str,
    real_name: str,
    job_title: str,
    department: Department,
    role_codes: list[str],
) -> User:
    """创建或补齐一个员工账号（含档案与角色）。已存在时只补缺失部分。"""
    user = db.scalar(select(User).where(User.username == username))
    if user is None:
        user = User(
            username=username,
            password_hash=hash_password(DEMO_PASSWORD),
            real_name=real_name,
            user_type="EMPLOYEE",
            status="ACTIVE",
        )
        db.add(user)
        db.flush()
        print(f"  + 员工账号 {username}（{real_name}／{job_title}）")

    profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == user.id))
    if profile is None:
        db.add(EmployeeProfile(
            user_id=user.id,
            department_id=department.id,
            job_title=job_title,
            employment_status="ACTIVE",
        ))
    else:
        profile.department_id = department.id
        profile.job_title = job_title

    for role_code in role_codes:
        role = db.scalar(select(Role).where(Role.role_code == role_code))
        if role is None:
            print(f"  ! 缺少角色 {role_code}，请先执行 python3 -m app.database.init_db")
            continue
        exists = db.scalar(
            select(UserRole).where(
                UserRole.user_id == user.id,
                UserRole.role_id == role.id,
            )
        )
        if exists is None:
            db.add(UserRole(user_id=user.id, role_id=role.id))
    return user


def _ensure_student(
    db,
    *,
    username: str,
    real_name: str,
    student_number: str,
    department: Department,
    teacher: User | None = None,
) -> User:
    """创建或补齐一个学生账号；可选地绑定班主任负责关系。"""
    user = db.scalar(select(User).where(User.username == username))
    if user is None:
        user = User(
            username=username,
            password_hash=hash_password(DEMO_PASSWORD),
            real_name=real_name,
            user_type="STUDENT",
            status="ACTIVE",
        )
        db.add(user)
        db.flush()
        print(f"  + 学生账号 {username}（{real_name}）")

    profile = db.scalar(select(StudentProfile).where(StudentProfile.user_id == user.id))
    if profile is None:
        profile = StudentProfile(
            user_id=user.id,
            student_number=student_number,
            department_id=department.id,
            enrollment_status="ACTIVE",
        )
        db.add(profile)
        db.flush()
    else:
        profile.department_id = department.id

    student_role = db.scalar(select(Role).where(Role.role_code == "STUDENT"))
    if student_role is not None and db.scalar(
        select(UserRole).where(
            UserRole.user_id == user.id,
            UserRole.role_id == student_role.id,
        )
    ) is None:
        db.add(UserRole(user_id=user.id, role_id=student_role.id))

    if teacher is not None:
        _ensure_assignment(db, teacher, user)
    return user


def _ensure_assignment(db, teacher: User, student_user: User) -> None:
    """为已有学生账号补一条有效的班主任负责关系（已存在则跳过）。"""
    profile = db.scalar(select(StudentProfile).where(StudentProfile.user_id == student_user.id))
    if profile is None:
        return
    assignment = db.scalar(
        select(EmployeeStudentAssignment).where(
            EmployeeStudentAssignment.employee_id == teacher.id,
            EmployeeStudentAssignment.student_id == profile.id,
            EmployeeStudentAssignment.assignment_type == "CLASS_TEACHER",
        )
    )
    if assignment is None:
        db.add(EmployeeStudentAssignment(
            employee_id=teacher.id,
            student_id=profile.id,
            assignment_type="CLASS_TEACHER",
            is_active=True,
        ))
        print(f"  + 负责关系 {teacher.real_name} → {student_user.real_name}")


PROJECTS = [
    {
        "project_name": "新加坡国际本硕升学计划 · 高中起点 0.5/1+2",
        "category": "新加坡升学",
        "description": (
            "面向高二、高三及高中毕业学生的新加坡升学通道。国内完成 0.5 至 1 年预科与语言强化后，"
            "衔接新加坡合作院校本科课程，毕业学位可获中国教育部留学服务中心认证。"
        ),
        "target_audience": "高二在读、高三在读、高中毕业或同等学力，英语基础可培养",
        "tuition_text": "以当年院校公布学费为准，另含预科阶段课程费",
        "duration_text": "国内 0.5–1 年 + 新加坡本科 2 年",
    },
    {
        "project_name": "新加坡国际本硕升学计划 · 2+2+1 本硕连读",
        "category": "新加坡升学",
        "description": (
            "国内 2 年 + 新加坡 2 年完成本科学业，再以 1 年衔接硕士。相较国内传统路径，"
            "整体学制更短，适合希望尽快获得硕士学位并进入就业市场的学生。"
        ),
        "target_audience": "高中毕业、专科在读或本科在读，希望缩短学制的学生",
        "tuition_text": "分阶段缴纳，国内阶段与海外阶段分别结算",
        "duration_text": "国内 2 年 + 新加坡 2 年本科 + 1 年硕士",
    },
    {
        "project_name": "一年制专升本（新加坡）",
        "category": "学历提升",
        "description": (
            "专科毕业生通过学分转换进入新加坡合作大学本科最后一年，"
            "最短 1 年取得学士学位，可用于考编、考公、考研及海外硕士申请。"
        ),
        "target_audience": "应往届专科毕业生，专业方向可跨申",
        "tuition_text": "按学分与院校收取，可分学期缴费",
        "duration_text": "1 年",
    },
    {
        "project_name": "一年制本升硕（新加坡）",
        "category": "学历提升",
        "description": (
            "本科毕业生赴新加坡攻读授课型硕士，1 年完成学业。"
            "项目由机构全程协助院校匹配、材料规范化与签证办理。"
        ),
        "target_audience": "本科应届或在职人士，需提供学位证与成绩单",
        "tuition_text": "以院校专业当年学费为准",
        "duration_text": "1 年",
    },
    {
        "project_name": "中德精英人才共建计划 · 双元制职业培训",
        "category": "德国双元制",
        "description": (
            "源自德国的双元制职业教育模式：学生每周 3–4 天在企业接受岗位技能培训，"
            "同时在职业学校学习 8–12 课时专业与通识课程，培训期间由企业发放津贴。"
        ),
        "target_audience": "高中毕业或同等学力，动手能力强、愿意长期在德发展",
        "tuition_text": "培训期间由企业发放津贴，学费由企业与国家共同承担",
        "duration_text": "2–3.5 年（依培训职业而定）",
    },
    {
        "project_name": "中德精英人才共建计划 · 智能装备方向",
        "category": "德国双元制",
        "description": (
            "面向智能制造与自动化产线方向的双元制培养，联合院校与在德企业共同设计课程，"
            "毕业可获德国认可的职业资格证书。"
        ),
        "target_audience": "理工科背景高中毕业生、中职毕业生",
        "tuition_text": "企业津贴 + 项目服务费",
        "duration_text": "3 年",
    },
]

EVENTS = [
    {
        "event_name": "新加坡升学路径解析会（广州场）",
        "event_type": "线下讲座",
        "description": "解读 0.5/1+2、2+2+1、一年制专升本与本升硕四条路径的差异、费用与时间成本。",
        "start_time": datetime(2026, 12, 6, 14, 0),
        "location": "广州市越秀区东风东路 723 号高教大厦二楼",
        "max_participants": 60,
        "status": "PUBLISHED",
    },
    {
        "event_name": "德国双元制项目线上说明会",
        "event_type": "线上直播",
        "description": "双元制培训的职业方向、津贴标准、语言要求与在德生活成本答疑。",
        "start_time": datetime(2026, 12, 20, 19, 30),
        "location": "线上直播（报名后发送链接）",
        "max_participants": 200,
        "status": "PUBLISHED",
    },
    {
        "event_name": "留学文书与面试工作坊",
        "event_type": "工作坊",
        "description": "面向已确定申请方向的学生，现场拆解个人陈述结构与常见面试问题。",
        "start_time": datetime(2027, 1, 10, 9, 30),
        "location": "广州市越秀区东风东路 723 号高教大厦二楼",
        "max_participants": 30,
        "status": "PUBLISHED",
    },
]

LEADS = [
    ("黄女士", "13700137001", "FOLLOWING_UP", "孩子高二在读，关注新加坡本科路径，家长已参加过一次说明会。", 3, 2),
    ("郑先生", "13700137002", "NEW", "专科毕业两年，想用一年时间拿到本科学历用于考编。", 8, 5),
    ("梁女士", "13700137003", "SIGNED", "已签约 2+2+1 本硕连读，9 月入学。", 20, 14),
    ("许同学", "13700137004", "NEW", "本人咨询德国双元制，动手能力强，德语零基础。", 1, 0),
    ("冯先生", "13700137005", "LOST", "预算受限，最终选择本地机构语言班。", 32, 26),
]


def _seed_projects(db) -> None:
    """补齐课程项目目录。"""
    for item in PROJECTS:
        exists = db.scalar(select(CourseProject).where(CourseProject.project_name == item["project_name"]))
        if exists is not None:
            continue
        db.add(CourseProject(is_published=True, **item))
        print(f"  + 课程项目 {item['project_name']}")


def _seed_events(db) -> None:
    """补齐近期活动。"""
    for item in EVENTS:
        exists = db.scalar(select(EventLecture).where(EventLecture.event_name == item["event_name"]))
        if exists is not None:
            continue
        db.add(EventLecture(current_participants=0, **item))
        print(f"  + 活动 {item['event_name']}")


def _seed_leads(db, department: Department, owners: list[User]) -> None:
    """补齐市场部线索及跟进记录，供领导看板与 CRM 页面展示。"""
    now = datetime.now()
    for index, (name, phone, status, background, created_days_ago, follow_days_ago) in enumerate(LEADS):
        exists = db.scalar(select(CrmLead).where(CrmLead.customer_name == name))
        if exists is not None:
            continue
        owner = owners[index % len(owners)]
        lead = CrmLead(
            customer_name=name,
            contact_phone=phone,
            background_info=background,
            status=status,
            owner_employee_id=owner.id,
            department_id=department.id,
            created_by=owner.id,
            created_at=now - timedelta(days=created_days_ago),
            updated_at=now - timedelta(days=max(follow_days_ago, 0)),
        )
        db.add(lead)
        db.flush()
        db.add(CrmFollowUp(
            lead_id=lead.id,
            employee_id=owner.id,
            content=f"首次电话沟通：{background}",
            follow_up_at=now - timedelta(days=follow_days_ago),
            next_action_at=now - timedelta(days=follow_days_ago - 3) if status in ("NEW", "FOLLOWING_UP") else None,
        ))
        print(f"  + 线索 {name}（{status}，负责人 {owner.real_name}）")


def _seed_scores(db, student_profile_id: int) -> None:
    """为学生补齐几门课程成绩，避免图表只有两根柱子。"""
    rows = [
        ("雅思听力", 7.0, "2026秋"),
        ("雅思口语", 6.5, "2026秋"),
        ("学术写作", 82.0, "2026秋"),
        ("跨文化沟通", 88.0, "2026秋"),
        ("德语 A1", 90.0, "2026秋"),
    ]
    for course_name, score, semester in rows:
        exists = db.scalar(
            select(StudentScore).where(
                StudentScore.student_id == student_profile_id,
                StudentScore.course_name == course_name,
            )
        )
        if exists is not None:
            continue
        db.add(StudentScore(
            student_id=student_profile_id,
            course_name=course_name,
            score=score,
            semester=semester,
            exam_date=date(2026, 10, 15),
        ))
        print(f"  + 成绩 {course_name} {score}")


def _seed_reports(db, employees: list[User]) -> None:
    """补齐近三天日报，让领导的日报汇总有内容。"""
    templates = [
        "跟进线索 3 位，其中 1 位确定到访；整理新加坡路径对比表发送家长。",
        "接待到访家长 2 组，完成 1 组签约材料清单；更新本周活动邀约名单。",
        "回访往期学员 5 位，收集转介绍意向；整理德国双元制常见问题答疑稿。",
    ]
    today = date.today()
    for offset, employee in enumerate(employees):
        for day_offset in (1, 2):
            report_date = today - timedelta(days=day_offset)
            exists = db.scalar(
                select(EmployeeDailyReport).where(
                    EmployeeDailyReport.employee_id == employee.id,
                    EmployeeDailyReport.report_date == report_date,
                )
            )
            if exists is not None:
                continue
            db.add(EmployeeDailyReport(
                employee_id=employee.id,
                report_date=report_date,
                content=templates[(offset + day_offset) % len(templates)],
            ))
            print(f"  + 日报 {employee.real_name} {report_date}")


def _hide_test_data(db, dry_run: bool) -> None:
    """把测试数据改为未发布，使公开站点只出现正式内容。"""
    projects = db.scalars(
        select(CourseProject).where(
            CourseProject.project_name.like("【测试数据】%"),
            CourseProject.is_published.is_(True),
        )
    ).all()
    for project in projects:
        print(f"  ~ 下架课程项目：{project.project_name}")
        if not dry_run:
            project.is_published = False

    # 活动表没有 is_published 字段，用状态控制客户侧可见性。
    events = db.scalars(
        select(EventLecture).where(
            EventLecture.event_name.like("【测试活动】%"),
            EventLecture.status == "PUBLISHED",
        )
    ).all()
    for event in events:
        print(f"  ~ 下架活动：{event.event_name}")
        if not dry_run:
            event.status = "DRAFT"


def main() -> None:
    """按顺序创建部门、账号、目录数据与演示业务数据。"""
    parser = argparse.ArgumentParser(description="生成海驿跨境留学智服系统演示数据")
    parser.add_argument("--hide-test-data", action="store_true", help="把【测试数据】项目与【测试活动】改为未发布")
    parser.add_argument("--dry-run", action="store_true", help="只打印将要变更的内容，不提交数据库")
    args = parser.parse_args()

    db = SessionLocal()
    try:
        print("部门")
        teaching = _get_department(db, "教学部")
        marketing = _get_department(db, "市场部")

        print("员工账号")
        teacher = _ensure_employee(
            db, username="teacher01", real_name="李班主任", job_title="班主任",
            department=teaching, role_codes=["CLASS_TEACHER"],
        )
        # teacher01 的密码由历史环境决定，演示另建一个已知密码的班主任账号。
        demo_teacher = _ensure_employee(
            db, username="teacher02", real_name="赵敏", job_title="班主任",
            department=teaching, role_codes=["CLASS_TEACHER"],
        )
        advisor = _ensure_employee(
            db, username="advisor01", real_name="张顾问", job_title="留学顾问",
            department=marketing, role_codes=["ADVISOR"],
        )
        leader = _ensure_employee(
            db, username="leader01", real_name="周明远", job_title="市场部总监",
            department=marketing, role_codes=["LEADER"],
        )
        advisor_two = _ensure_employee(
            db, username="advisor02", real_name="林小雨", job_title="留学顾问",
            department=marketing, role_codes=["ADVISOR"],
        )
        _ensure_employee(
            db, username="leader02", real_name="吴静", job_title="教学部主任",
            department=teaching, role_codes=["LEADER"],
        )

        print("学生账号")
        demo_student = _ensure_student(
            db, username="student02", real_name="李思远", student_number="S0005",
            department=teaching, teacher=demo_teacher,
        )
        existing_student = db.scalar(select(User).where(User.username == "student01"))
        if existing_student is not None:
            _ensure_assignment(db, demo_teacher, existing_student)
        student_profile = db.scalar(
            select(StudentProfile).where(StudentProfile.user_id == demo_student.id)
        )

        print("课程项目")
        _seed_projects(db)
        print("活动")
        _seed_events(db)
        print("线索")
        _seed_leads(db, marketing, [advisor, leader, advisor_two])
        print("成绩")
        if student_profile is not None:
            _seed_scores(db, student_profile.id)
            first_profile = db.scalar(select(StudentProfile).order_by(StudentProfile.id))
            if first_profile is not None:
                _seed_scores(db, first_profile.id)
        print("日报")
        _seed_reports(db, [advisor, leader, advisor_two, teacher])

        if args.hide_test_data:
            print("下架测试数据" + ("（dry-run，不写入）" if args.dry_run else ""))
            _hide_test_data(db, args.dry_run)

        if args.dry_run:
            db.rollback()
            print("\n已回滚（--dry-run）。")
        else:
            db.commit()
            print("\n演示数据已写入。")
        print(
            "\n演示账号（新建账号的密码统一为 "
            f"{DEMO_PASSWORD}）：\n"
            "  领导   leader01  市场部总监（部门看板）\n"
            "  领导   leader02  教学部主任\n"
            "  顾问   advisor02 市场部顾问（市场部）\n"
            "  班主任 teacher02 赵敏（教学部，负责王小同学与李思远）\n"
            "  学员   student02 李思远\n"
            "已有账号 admin01 / advisor01 / teacher01 / student01 的密码保持不变。"
        )
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
