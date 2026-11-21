"""导出接口：把工作台/后台/学员端各查询接口的结果打印成 Excel、Word、PDF。

为什么单独建一个路由而不是给每个列表接口加 `fmt` 参数：

- 列表接口的入参、筛选、数据范围（班主任带班范围、顾问本人线索、学员本人记录）
  都已经写在接口函数里，这里直接复用同一个函数，参数原样透传，判定口径不会跑偏；
- 角色门禁在接口里是 `Depends`，直接调用函数时不会触发，所以下面按数据集声明了
  允许的角色，导出前统一校验一次。

新增一个可导出页面时，只要在 `SPECS` 里加一条（表头、取值键、调用的接口函数），
前端把 dataset 名字挂到导出菜单上即可。
"""

from __future__ import annotations

import inspect
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Callable, Union, get_args, get_origin
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response

from app.core.timeutil import localize_timestamps
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api import admin_courses, admin_data, admin_events, crm, employee, student
from app.core.permissions import get_current_user, has_role
from app.database.connection import get_db
from app.models.auth import StudentProfile, User
from app.services import export_service
from app.services.export_service import Column, Table

router = APIRouter(prefix="/api/export", tags=["导出"])

ADMIN = ("ADMIN",)
STAFF = ("CLASS_TEACHER",)
CRM_ROLES = ("ADVISOR", "CLASS_TEACHER", "LEADER", "ADMIN")
ANY_EMPLOYEE = ("ADVISOR", "CLASS_TEACHER", "LEADER", "ADMIN")
STUDENT_ONLY = ("STUDENT",)

# 调用接口函数时，这些参数由导出层自己注入，不能从 query string 里取。
_INJECTED = ("db", "user", "teacher", "_admin", "actor", "viewer", "admin", "employee")
_PAGE_SIZE = 100


@dataclass
class Spec:
    """一个可导出数据集。"""

    title: str
    handler: Callable
    columns: list[Column]
    roles: tuple[str, ...]
    enrich: Callable[[Session, list[dict]], None] | None = None


def _status(value: Any) -> str:
    return export_service.status_text(value)


def _joined(value: Any) -> str:
    return "、".join(str(item) for item in value) if isinstance(value, (list, tuple)) else export_service.fmt_value(value)


# ---------------------------------------------------------------- 数据补充


def _student_names(db: Session, ids: set[int]) -> dict[int, str]:
    """按学生档案编号批量取姓名，导出里不能只留一串内部编号。"""
    if not ids:
        return {}
    rows = db.execute(
        select(StudentProfile.id, User.real_name).join(User, User.id == StudentProfile.user_id).where(
            StudentProfile.id.in_(ids)
        )
    ).all()
    return {profile_id: real_name for profile_id, real_name in rows}


def _fill_student_name(db: Session, rows: list[dict]) -> None:
    ids = {int(row["student_id"]) for row in rows if row.get("student_id") is not None}
    names = _student_names(db, ids)
    for row in rows:
        if row.get("student_id") is not None:
            row["student_name"] = names.get(int(row["student_id"]), f"#{row['student_id']}")


def _fill_seats(db: Session, rows: list[dict]) -> None:
    """活动导出补一列「已报/上限」，直接读两个字段拼，避免列定义里塞逻辑。"""
    for row in rows:
        current = row.get("current_participants")
        limit = row.get("max_participants")
        if current is None:
            row["seats"] = ""
        else:
            row["seats"] = f"{current}/{limit}" if limit else f"{current}/不限"


def _fill_owner_name(db: Session, rows: list[dict]) -> None:
    """顾问线索补负责人姓名。"""
    ids = {int(row["owner_employee_id"]) for row in rows if row.get("owner_employee_id")}
    if not ids:
        return
    names = {user.id: user.real_name for user in db.scalars(select(User).where(User.id.in_(ids))).all()}
    for row in rows:
        if row.get("owner_employee_id"):
            row["owner_name"] = names.get(int(row["owner_employee_id"]), "")


# ---------------------------------------------------------------- 列定义


def _seats(row: dict[str, Any]) -> str:
    """报名人数 / 上限。"""
    current = row.get("current_participants")
    limit = row.get("max_participants")
    if current is None:
        return ""
    return f"{current}/{limit}" if limit else f"{current}/不限"


SPECS: dict[str, Spec] = {
    # ---------------- 学员端
    "student.scores": Spec(
        title="我的成绩",
        handler=student.list_my_scores,
        roles=STUDENT_ONLY,
        columns=[
            Column("课程", "course_name", 26),
            Column("成绩", "score", 10),
            Column("等第", "band_label", 12),
            Column("学期", "semester", 18),
            Column("满分", "full_mark", 8),
            Column("录入时间", "created_at", 18),
        ],
    ),
    "student.leaves": Spec(
        title="我的请假",
        handler=student.list_my_leaves,
        roles=STUDENT_ONLY,
        columns=[
            Column("请假事由", "reason", 34),
            Column("开始时间", "start_time", 18),
            Column("结束时间", "end_time", 18),
            Column("状态", "status", 10, _status),
            Column("审批意见", "approval_note", 24),
            Column("提交时间", "created_at", 18),
        ],
    ),
    "student.feedback": Spec(
        title="我的反馈",
        handler=student.list_my_feedback,
        roles=STUDENT_ONLY,
        columns=[
            Column("问题概述", "content", 34),
            Column("补充说明", "detail", 30),
            Column("状态", "status", 10, _status),
            Column("处理方案", "solution", 30),
            Column("提交时间", "created_at", 18),
        ],
    ),
    # ---------------- 员工端
    "employee.students": Spec(
        title="学生信息",
        handler=employee.list_assigned_students,
        roles=STAFF,
        columns=[
            Column("姓名", "real_name", 12),
            Column("学号", "student_number", 16),
            Column("入学状态", "enrollment_status", 10, _status),
            Column("带班关系", "assignment_type", 12),
            Column("联系电话", "contact_phone", 14),
            Column("联系邮箱", "contact_email", 24),
            Column("班主任", "class_teachers", 18, _joined),
        ],
    ),
    "employee.leaves": Spec(
        title="请假审批",
        handler=employee.list_assigned_student_leaves,
        roles=STAFF,
        enrich=_fill_student_name,
        columns=[
            Column("学生", "student_name", 12),
            Column("请假事由", "reason", 32),
            Column("开始时间", "start_time", 18),
            Column("结束时间", "end_time", 18),
            Column("状态", "status", 10, _status),
            Column("审批意见", "approval_note", 22),
            Column("提交时间", "created_at", 18),
        ],
    ),
    "employee.tickets": Spec(
        title="反馈工单",
        handler=employee.list_assigned_feedback,
        roles=STAFF,
        enrich=_fill_student_name,
        columns=[
            Column("学生", "student_name", 12),
            Column("问题概述", "content", 34),
            Column("状态", "status", 10, _status),
            Column("处理方案", "solution", 30),
            Column("已通知", "is_notified", 8, export_service.yes_no),
            Column("提交时间", "created_at", 18),
        ],
    ),
    "employee.scores": Spec(
        title="成绩记录",
        handler=employee.list_teacher_score_records,
        roles=STAFF,
        enrich=_fill_student_name,
        columns=[
            Column("学生", "student_name", 12),
            Column("课程", "course_name", 26),
            Column("成绩", "score", 10),
            Column("学期", "semester", 18),
            Column("录入时间", "created_at", 18),
        ],
    ),
    "employee.alerts": Spec(
        title="心理预警",
        handler=employee.list_assigned_psych_alerts,
        roles=STAFF,
        enrich=_fill_student_name,
        columns=[
            Column("学生", "student_name", 12),
            Column("风险等级", "risk_level", 10, _status),
            Column("风险分", "risk_score", 8),
            Column("触发原因", "trigger_reason", 34),
            Column("状态", "status", 10, _status),
            Column("处理说明", "resolution_note", 26),
            Column("创建时间", "created_at", 18),
        ],
    ),
    "employee.reports": Spec(
        title="日报",
        handler=employee.list_daily_reports_endpoint,
        roles=ANY_EMPLOYEE,
        columns=[
            Column("填报人", "employee_name", 12),
            Column("日期", "report_date", 12),
            Column("工作内容", "content", 60),
            Column("提交时间", "created_at", 18),
        ],
    ),
    "employee.crm": Spec(
        title="客户线索",
        handler=crm.list_leads,
        roles=CRM_ROLES,
        enrich=_fill_owner_name,
        columns=[
            Column("客户", "customer_name", 12),
            Column("联系电话", "contact_phone", 14),
            Column("联系邮箱", "contact_email", 22),
            Column("状态", "status", 10, _status),
            Column("来源背景", "background_info", 40),
            Column("负责人", "owner_name", 10),
            Column("创建时间", "created_at", 18),
        ],
    ),
    # ---------------- 管理后台
    "admin.leads": Spec(
        title="意向客户",
        handler=admin_data.list_all_leads,
        roles=ADMIN,
        columns=[
            Column("客户", "customer_name", 12),
            Column("联系电话", "contact_phone", 14),
            Column("联系邮箱", "contact_email", 22),
            Column("状态", "status", 10, _status),
            Column("来源背景", "background_info", 40),
            Column("负责人", "owner_employee_name", 10),
            Column("创建时间", "created_at", 18),
        ],
    ),
    "admin.scores": Spec(
        title="成绩记录",
        handler=admin_data.list_all_scores,
        roles=ADMIN,
        columns=[
            Column("学生", "student_name", 12),
            Column("课程", "course_name", 26),
            Column("成绩", "score", 10),
            Column("学期", "semester", 18),
            Column("录入时间", "created_at", 18),
        ],
    ),
    "admin.tickets": Spec(
        title="反馈工单",
        handler=admin_data.list_all_feedback_tickets,
        roles=ADMIN,
        columns=[
            Column("学生", "student_name", 12),
            Column("问题概述", "content", 34),
            Column("状态", "status", 10, _status),
            Column("处理方案", "solution", 30),
            Column("已通知", "is_notified", 8, export_service.yes_no),
            Column("提交时间", "created_at", 18),
        ],
    ),
    "admin.registrations": Spec(
        title="活动报名",
        handler=admin_data.list_all_event_registrations,
        roles=ADMIN,
        columns=[
            Column("活动", "event_name", 32),
            Column("报名人", "customer_name", 12),
            Column("联系电话", "contact_phone", 14),
            Column("状态", "status", 10, _status),
            Column("报名时间", "created_at", 18),
        ],
    ),
    "admin.events": Spec(
        title="活动管理",
        handler=admin_events.list_all_events,
        roles=ADMIN,
        enrich=_fill_seats,
        columns=[
            Column("活动名称", "event_name", 32),
            Column("类型", "event_type", 12),
            Column("开始时间", "start_time", 18),
            Column("地点", "location", 26),
            Column("状态", "status", 10, _status),
            Column("报名/上限", "seats", 12),
            Column("创建时间", "created_at", 18),
        ],
    ),
    "admin.courses": Spec(
        title="课程项目",
        handler=admin_courses.list_course_projects,
        roles=ADMIN,
        columns=[
            Column("项目名称", "project_name", 28),
            Column("类别", "category", 12),
            Column("招生对象", "target_audience", 26),
            Column("学制", "duration_text", 18),
            Column("学费", "tuition_text", 20),
            Column("已发布", "is_published", 8, export_service.yes_no),
        ],
    ),
}


# ---------------------------------------------------------------- 调用与渲染


def _coerce(raw: str, annotation: Any) -> Any:
    """按接口函数的注解把 query string 转成对应类型。"""
    candidates = [annotation]
    origin = get_origin(annotation)
    if origin is Union:
        candidates = list(get_args(annotation))
    for candidate in candidates:
        if candidate in (int, float, bool, date, str):
            break
    else:
        return raw

    if candidate is bool:
        return raw.lower() in ("1", "true", "yes", "on")
    if candidate is int:
        return int(raw)
    if candidate is float:
        return float(raw)
    if candidate is date:
        return datetime.strptime(raw, "%Y-%m-%d").date()
    return raw


def _filters(handler: Callable, params: dict[str, str]) -> dict[str, Any]:
    """只挑接口函数认识的参数，避免把 fmt 之类的导出参数透传进去。"""
    signature = inspect.signature(handler)
    values: dict[str, Any] = {}
    for name, parameter in signature.parameters.items():
        if name in _INJECTED:
            continue
        alias = getattr(parameter.default, "alias", None) or name
        if alias not in params:
            continue
        try:
            values[name] = _coerce(params[alias], parameter.annotation)
        except (TypeError, ValueError):
            raise HTTPException(status_code=422, detail=f"参数 {name} 格式不正确") from None
    return values


def _invoke(handler: Callable, user: User, db: Session, params: dict[str, str], **extra: Any) -> Any:
    """按接口函数的签名注入依赖与筛选参数，得到与页面完全一致的数据。"""
    signature = inspect.signature(handler)
    kwargs: dict[str, Any] = {}
    if "db" in signature.parameters:
        kwargs["db"] = db
    for name in _INJECTED:
        if name == "db":
            continue
        if name in signature.parameters:
            kwargs[name] = user
            break
    kwargs.update(_filters(handler, params))
    # 直接调用接口函数时，FastAPI 的 Query 默认值不会自动求值，这里补成真实默认值
    for name, parameter in signature.parameters.items():
        if name in kwargs or name in _INJECTED:
            continue
        default = parameter.default
        if hasattr(default, "default"):
            kwargs[name] = default.default
    kwargs.update(extra)
    return handler(**kwargs)


def _collect(spec: Spec, user: User, db: Session, params: dict[str, str]) -> list[dict]:
    """取全部记录；分页接口在这里翻页取满，导出的是筛选后的全量数据。"""
    paged = {"limit", "offset"} <= set(inspect.signature(spec.handler).parameters)
    first = _invoke(spec.handler, user, db, params, **({"limit": _PAGE_SIZE, "offset": 0} if paged else {}))
    if not isinstance(first, dict) or "items" not in first:
        return [_plain(row) for row in first]

    rows = [_plain(row) for row in first["items"]]
    # 分页元数据可能是 pydantic 模型也可能是 dict，两种都取 total
    page_info = first.get("page")
    total = len(rows)
    if page_info is not None:
        raw_total = getattr(page_info, "total", None)
        if raw_total is None and isinstance(page_info, dict):
            raw_total = page_info.get("total")
        total = int(raw_total or total)
    while len(rows) < total:
        page = _invoke(spec.handler, user, db, params, offset=len(rows), limit=_PAGE_SIZE)
        items = page.get("items") or []
        if not items:
            break
        rows.extend(_plain(row) for row in items)
    return rows


def _plain(row: Any) -> dict[str, Any]:
    """把 ORM 对象或 pydantic 模型统一成 dict，并把系统时间换算成北京时间。

    导出走的是文件流，不经过 JSON 响应层，所以这里要单独处理一次，
    否则 Excel/PDF 里的「创建时间」会比界面上的早 8 小时。
    """
    if isinstance(row, dict):
        return localize_timestamps(dict(row))
    dump = getattr(row, "model_dump", None)
    if callable(dump):
        return localize_timestamps(dump())
    return localize_timestamps({key: value for key, value in vars(row).items() if not key.startswith("_")})


def _filename(title: str, fmt: str) -> str:
    """文件名：标题_时间，中文做 URL 编码，避免浏览器乱码。"""
    stamp = datetime.now().strftime("%Y%m%d_%H%M")
    return f"{title}_{stamp}.{fmt}"


@router.get("/{dataset}", summary="导出查询结果为 Excel / Word / PDF")
def export_dataset(
    dataset: str,
    request: Request,
    fmt: str = Query(default="xlsx", pattern="^(xlsx|docx|pdf)$", description="导出格式"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    """复用各列表接口自身的数据范围，把当前筛选结果渲染成文件。"""
    spec = SPECS.get(dataset)
    if spec is None:
        raise HTTPException(status_code=404, detail="不支持导出的数据集")
    if not any(has_role(user, role) for role in spec.roles):
        raise HTTPException(status_code=403, detail="当前账号无权导出该数据")

    params = {key: value for key, value in request.query_params.items() if key != "fmt"}
    rows = _collect(spec, user, db, params)
    if spec.enrich is not None:
        spec.enrich(db, rows)

    table = Table(title=spec.title, columns=spec.columns, rows=rows, subtitle=_subtitle(params))
    try:
        content, media_type = export_service.build(table, fmt)
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    filename = _filename(spec.title, fmt)
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}",
            "Cache-Control": "no-store",
        },
    )


def _subtitle(params: dict[str, str]) -> str:
    """把筛选条件写进文件抬头，方便打印后核对口径。"""
    if not params:
        return "全部记录"
    parts = [f"{key}={value}" for key, value in params.items() if value not in (None, "")]
    return "筛选：" + "，".join(parts) if parts else "全部记录"
