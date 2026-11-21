"""Agent 工具网关 HTTP 路由（Dify 只做决策 / FastAPI 只做执行）。

本模块的设计边界：

- **只做执行**：所有业务规则仍由 ``app/services/*`` 承担，这里只负责参数整形、
  身份还原、异常翻译和响应信封包装，不新增数据表、不改动既有路由与响应结构。
- **无状态**：不保存会话，所有上下文由请求体携带；身份通过登录账号
  （``student_username`` / ``employee_username``）还原为 ``User``，
  再走既有的角色门禁与数据范围校验（``can_access_student`` 等在 service 内部生效）。
- **面向 LLM 的容错**：请求模型字段全部可选，缺字段或参数非法一律返回
  ``ok=false`` + ``next.type=ask_fields / retry / escalate``，绝不抛 422 给决策层。
- **统一信封**：响应固定为 ``AgentToolResult``（``ok`` / ``tool`` / ``data`` /
  ``message`` / ``next``），``data`` 内的业务字段扁平、命名语义化。

安全说明：本组端点面向 Dify 内部工具调用，不解析终端用户的 Bearer 令牌；
调用方必须通过工具 provider 的 API Key 与内网地址限制访问，不得直接暴露给公网。
"""

import re
from datetime import date, datetime, time
from types import SimpleNamespace
from typing import Any, Callable
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.permissions import can_access_student, has_role
from app.database.connection import get_db
from app.models.auth import StudentProfile, User
from app.models.student import ConversationLog
from app.schemas import agent_tool as schemas
from app.schemas.agent_tool import AgentNext, AgentNextField, AgentToolResult
from app.services import (
    crm_service,
    employee_service,
    event_service,
    nl_command_service,
    profile_service,
    psych_service,
    student_service,
)

router = APIRouter(prefix="/api/agent", tags=["Agent 工具网关"])

_SHANGHAI = ZoneInfo("Asia/Shanghai")
_DT_FORMATS = (
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%d %H:%M",
    "%Y-%m-%dT%H:%M:%S",
    "%Y-%m-%d",
    "%Y/%m/%d %H:%M",
    "%Y/%m/%d",
)
_LEAVE_STATUS = ("PENDING", "APPROVED", "REJECTED")
_FEEDBACK_STATUS = ("PENDING", "RESOLVED", "PROCESSING")
_PSY_ALERT_STATUS = ("PENDING", "FOLLOWING_UP", "RESOLVED")
_CRM_STATUS = ("NEW", "FOLLOWING_UP", "SIGNED", "LOST")
_EMPLOYEE_ROLES = ("ADVISOR", "CLASS_TEACHER", "LEADER", "ADMIN")


# ---------------------------------------------------------------- 内部工具函数


class _ToolError(Exception):
    """网关内部的可翻译错误，最终会转换成 ok=false 的信封。"""

    def __init__(
        self,
        next_type: str,
        message: str,
        fields: list[AgentNextField] | None = None,
        hint: str | None = None,
    ) -> None:
        super().__init__(message)
        self.next_type = next_type
        self.message = message
        self.fields = fields or []
        self.hint = hint


def _pack(
    ok: bool,
    tool: str,
    data: dict[str, Any],
    message: str,
    next_type: str = "finish",
    fields: list[AgentNextField] | None = None,
    hint: str | None = None,
) -> AgentToolResult:
    """组装统一信封。"""
    return AgentToolResult(
        ok=ok,
        tool=tool,
        data=data,
        message=message,
        next=AgentNext(type=next_type, fields=fields or [], hint=hint),
    )


def _http_to_result(tool: str, exc: HTTPException) -> AgentToolResult:
    """把既有业务层的 HTTP 异常翻译成决策层可理解的信封。"""
    detail = exc.detail
    if isinstance(detail, list):
        parts = []
        for item in detail:
            if isinstance(item, dict):
                loc = ".".join(str(piece) for piece in item.get("loc", []) if piece != "body")
                parts.append(f"{loc}：{item.get('msg', '')}".strip("："))
            else:
                parts.append(str(item))
        detail = "；".join(part for part in parts if part)
    detail = str(detail or "后端处理失败")
    code = exc.status_code
    if code in (401, 403):
        return _pack(
            False, tool, {"error_code": code, "error_detail": detail}, detail, "escalate",
            hint="身份或权限不满足，请勿重复尝试，转人工核实账号归属",
        )
    if code == 404:
        return _pack(
            False, tool, {"error_code": code, "error_detail": detail}, detail, "escalate",
            hint="记录不存在或不在可访问范围，请先调用对应列表工具确认编号",
        )
    if code == 409:
        return _pack(
            False, tool, {"error_code": code, "error_detail": detail}, detail, "escalate",
            hint="记录已被处理或重复提交，请先查询最新状态再回复用户",
        )
    if code == 400:
        return _pack(
            False, tool, {"error_code": code, "error_detail": detail}, detail, "escalate",
            hint="业务前置条件不满足（如活动未开放报名），不要重复重试",
        )
    if code == 422:
        return _pack(
            False, tool, {"error_code": code, "error_detail": detail}, detail, "retry",
            hint="参数不合法，请按提示修正或向用户追问后再调用",
        )
    return _pack(
        False, tool, {"error_code": code, "error_detail": detail}, detail, "retry",
        hint="后端异常，可重试一次；连续失败请转人工",
    )


def _execute(tool: str, handler: Callable[[], AgentToolResult]) -> AgentToolResult:
    """统一执行包装：把内部错误、业务异常、未知异常都收敛为信封。"""
    try:
        return handler()
    except _ToolError as exc:
        return _pack(
            False, tool, {"error_detail": exc.message}, exc.message,
            exc.next_type, exc.fields, exc.hint,
        )
    except HTTPException as exc:
        return _http_to_result(tool, exc)
    except Exception as exc:  # noqa: BLE001 - 网关必须兜住所有异常，避免 500 直出
        return _pack(
            False, tool, {"error_detail": str(exc)}, f"处理时出现异常：{exc}", "retry",
            hint="可重试一次；连续失败请转人工",
        )


def _require_text(value: Any, label: str, example: str, reason: str) -> str:
    """必填文本校验，缺失时生成追问字段。"""
    if value is None or not str(value).strip():
        raise _ToolError(
            "ask_fields",
            f"请补充{label}",
            [AgentNextField(label=label, example=example, reason=reason)],
        )
    return str(value).strip()


def _resolve_user(
    db: Session,
    username: str | None,
    *,
    label: str,
    example: str,
    reason: str,
    roles: tuple[str, ...] | None = None,
    user_type: str | None = None,
) -> User:
    """按登录账号还原执行人，并做角色与用户类型门禁。"""
    account = _require_text(username, label, example, reason)
    user = db.scalar(select(User).where(User.username == account))
    if user is None or user.status != "ACTIVE":
        raise _ToolError("escalate", f"账号 {account} 不存在或已停用，请转人工核实")
    if user_type is not None and user.user_type != user_type:
        raise _ToolError("escalate", f"账号 {account} 不是{user_type}账号，不能执行该操作")
    if roles and not any(has_role(user, role_code) for role_code in roles):
        raise _ToolError(
            "escalate",
            f"账号 {account} 缺少执行该操作的角色（需要 {'/'.join(roles)}），请转人工处理",
        )
    return user


def _student_context(db: Session, username: str | None) -> tuple[User, StudentProfile]:
    """还原学生账号及其学生档案。"""
    user = _resolve_user(
        db, username,
        label="学生登录账号",
        example="student01",
        reason="请假、成绩、反馈等记录必须绑定到学生本人，不能代填",
        roles=("STUDENT",),
        user_type="STUDENT",
    )
    profile = db.scalar(select(StudentProfile).where(StudentProfile.user_id == user.id))
    if profile is None:
        raise _ToolError("escalate", f"学生账号 {user.username} 尚未关联学生档案，请转人工建档")
    return user, profile


def _parse_datetime(value: str | None, label: str, example: str) -> datetime | None:
    """宽松解析时间字符串；无法识别时要求追问。"""
    if value is None or not str(value).strip():
        return None
    text = (
        str(value).strip()
        .replace("年", "-")
        .replace("月", "-")
        .replace("日", " ")
        .replace("/", "-")
    )
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        pass
    for fmt in _DT_FORMATS:
        try:
            return datetime.strptime(text, fmt)
        except ValueError:
            continue
    raise _ToolError(
        "ask_fields",
        f"{label}格式无法识别：{value}",
        [AgentNextField(label=label, example=example, reason="请使用“2026-12-01 09:00”这类格式")],
    )


def _parse_date(value: str | None, label: str, example: str) -> date | None:
    """宽松解析日期字符串。"""
    parsed = _parse_datetime(value, label, example)
    return parsed.date() if parsed is not None else None


def _check_choice(value: str | None, allowed: tuple[str, ...], label: str) -> str | None:
    """校验枚举取值，非法时提示可选值。"""
    if value is None or not str(value).strip():
        return None
    text = str(value).strip()
    lookup = {str(item).upper(): item for item in allowed}
    key = text.upper()
    if key not in lookup:
        raise _ToolError(
            "retry",
            f"{label}取值不支持：{value}",
            hint=f"可选值为 {'/'.join(allowed)}",
        )
    return str(lookup[key])


def _dt(value: Any) -> Any:
    """时间统一输出为字符串，便于 LLM 直接引用。"""
    if isinstance(value, datetime):
        return value.isoformat(sep=" ", timespec="minutes")
    if isinstance(value, date):
        return value.isoformat()
    return value


def _conversation_profile(db: Session, conversation_id: str | None, limit: int = 6) -> str:
    """按会话编号回捞客户前几轮原话，拼成孩子画像摘要。

    留资往往发生在最后一句「就按这个来，我的电话是…」，孩子年龄、学历这些信息
    在前面几轮里；工具拿不到对话记忆，所以从会话留档里回查，写进线索背景，
    顾问回访前就能看到客户到底咨询了什么。
    """
    if not conversation_id:
        return ""
    rows = list(db.scalars(
        select(ConversationLog)
        .where(
            ConversationLog.session_id == conversation_id,
            ConversationLog.agent_type == "CUSTOMER",
        )
        .order_by(ConversationLog.id.desc())
        .limit(limit)
    ).all())
    texts: list[str] = []
    total = 0
    for row in reversed(rows):
        text = " ".join((row.user_input or "").split())
        if not text:
            continue
        text = text[:60]
        if total + len(text) > 200:
            break
        texts.append(text)
        total += len(text)
    return " ｜ ".join(texts)


def _names_for(db: Session, student_ids: Any) -> dict[int, str]:
    """批量取学生姓名，供工具返回结果里直接引用姓名而不是内部编号。"""
    ids = {int(sid) for sid in student_ids if sid is not None}
    if not ids:
        return {}
    rows = db.execute(
        select(StudentProfile.id, User.real_name)
        .join(User, User.id == StudentProfile.user_id)
        .where(StudentProfile.id.in_(ids))
    ).all()
    return {int(student_id): name for student_id, name in rows}


def _leave_dict(record: Any, names: dict[int, str] | None = None) -> dict[str, Any]:
    """请假记录扁平化，附带学生姓名。"""
    return {
        "leave_id": record.id,
        "student_id": record.student_id,
        "student_name": (names or {}).get(record.student_id),
        "status": record.status,
        "start_time": _dt(record.start_time),
        "end_time": _dt(record.end_time),
        "reason": record.reason,
        "approver_id": record.approver_id,
        "approval_note": record.approval_note,
        # 时间统一由 main.LocalizedJSONResponse 换算，这里只负责格式化。
        "approved_at": _dt(record.approved_at),
    }


def _feedback_dict(ticket: Any, names: dict[int, str] | None = None) -> dict[str, Any]:
    """反馈工单扁平化，附带学生姓名。"""
    return {
        "ticket_id": ticket.id,
        "student_id": ticket.student_id,
        "student_name": (names or {}).get(ticket.student_id),
        "status": ticket.status,
        "content": ticket.content,
        "detail": ticket.detail,
        "solution": ticket.solution,
        "assigned_employee_id": ticket.assigned_employee_id,
        "is_notified": ticket.is_notified,
        "created_at": _dt(ticket.created_at),
    }


def _score_dict(score: Any) -> dict[str, Any]:
    """成绩记录扁平化，并带上量表信息供对话层解释。"""
    from app.services.score_scale import describe

    info = describe(score.course_name, score.score)
    return {
        "score_id": score.id,
        "student_id": score.student_id,
        "course_name": score.course_name,
        "score": float(score.score) if score.score is not None else None,
        "semester": score.semester,
        "scale": info["scale"],
        "scale_label": info["scale_label"],
        "full_mark": info["full_mark"],
        "percent": info["percent"],
    }


def _psych_alert_dict(alert: Any, names: dict[int, str] | None = None) -> dict[str, Any]:
    """心理预警扁平化（不含对话原文，避免敏感信息外泄）。"""
    return {
        "alert_id": alert.id,
        "student_id": alert.student_id,
        "student_name": (names or {}).get(alert.student_id),
        "risk_level": alert.risk_level,
        "risk_score": alert.risk_score,
        "trigger_reason": alert.trigger_reason,
        "status": alert.status,
        "resolution_note": alert.resolution_note,
        "created_at": _dt(alert.created_at),
        "updated_at": _dt(alert.updated_at),
    }


def _daily_report_dict(report: Any, employee_name: str | None) -> dict[str, Any]:
    """日报扁平化。"""
    return {
        "report_id": report.id,
        "employee_id": report.employee_id,
        "employee_name": employee_name,
        "report_date": _dt(report.report_date),
        "content": report.content,
        "created_at": _dt(report.created_at),
    }


def _lead_dict(lead: Any) -> dict[str, Any]:
    """CRM 线索扁平化。"""
    return {
        "lead_id": lead.id,
        "customer_name": lead.customer_name,
        "contact_phone": lead.contact_phone,
        "contact_email": lead.contact_email,
        "background_info": lead.background_info,
        "status": lead.status,
        "owner_employee_id": lead.owner_employee_id,
        "department_id": lead.department_id,
        "updated_at": _dt(lead.updated_at),
    }


_EVENT_TYPES = ("说明会", "讲座", "工作坊")
_EVENT_KEYWORD_NOISE = (
    "近期", "最近", "有什么", "有哪些", "哪些", "活动", "讲座", "说明会",
    "分享会", "见面会", "报名", "线下", "线上",
)


def _clean_event_keyword(value: str | None) -> str | None:
    """去掉“讲座/活动”这类泛称，只在客户给出具体主题时按关键词过滤。

    否则“最近有什么讲座”会被当成关键词检索，把 3 场已发布活动全部过滤掉。
    """
    text = (value or "").strip()
    if not text:
        return None
    for word in _EVENT_KEYWORD_NOISE:
        text = text.replace(word, "")
    return text.strip(" 的了呢吗?？") or None


def _clean_event_type(value: str | None) -> str | None:
    """把口语里的活动类型归一到库内三类取值，无法判断时不加类型过滤。"""
    text = (value or "").strip()
    if not text:
        return None
    if text in _EVENT_TYPES:
        return text
    if "工作坊" in text or "沙龙" in text:
        return "工作坊"
    if "讲座" in text or "分享" in text:
        return "讲座"
    if "说明会" in text or "宣讲" in text or "咨询" in text or "直播" in text:
        return "说明会"
    # 「线上/线下」描述的是形式而非类型，不据此过滤。
    return None


def _event_dict(event: Any) -> dict[str, Any]:
    """公开活动扁平化。"""
    return {
        "event_id": event.id,
        "event_name": event.event_name,
        "event_type": event.event_type,
        "description": event.description,
        "start_time": _dt(event.start_time),
        "location": event.location,
        "max_participants": event.max_participants,
        "current_participants": event.current_participants,
        "status": event.status,
    }


def _project_brief(project: Any) -> dict[str, Any]:
    """项目目录扁平化（推荐结果内嵌使用）。"""
    return {
        "project_id": project.id,
        "project_name": project.project_name,
        "category": project.category,
        "target_audience": project.target_audience,
        "duration_text": project.duration_text,
        "tuition_text": project.tuition_text,
    }


# ---------------------------------------------------------------- 客户侧工具


@router.post(
    "/customer/lead-register",
    operation_id="agent_customer_lead_register",
    summary="客户留资登记（姓名+电话）",
    description=(
        "何时调用：客户表达咨询意向并给出姓名与联系电话时调用；若客户正在某个活动页面咨询，"
        "可同时传 event_id 一并完成活动报名。"
        "调用后做什么：真实写入客户线索（同手机号并入既有线索），返回线索编号与负责人；"
        "传了 event_id 且场次可报名时，同时写入活动报名记录。"
        "只有本工具返回成功时才可告诉客户「已记下/已登记」，失败时不要口头承诺。"
    ),
    response_model=AgentToolResult,
)
def agent_customer_lead_register(
    payload: schemas.AgentCustomerLeadRegisterRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """客户留资登记。"""
    tool = "customer_lead_register"

    def handler() -> AgentToolResult:
        """执行留资登记，必要时联动活动报名。"""
        name = _require_text(payload.customer_name, "客户姓名", "张三", "登记留资需要姓名以便称呼与建档")
        phone = _require_text(
            payload.contact_phone, "联系电话", "13800138000", "缺少联系电话无法安排顾问回访",
        )
        # 对话里说「已记下」就必须真的出现在后台线索列表里，否则顾问根本看不到。
        # 同手机号重复留资时合并到既有线索，不重复建单。
        profile_note = _conversation_profile(db, payload.conversation_id)
        background_parts = ["来源：对话助手留资"]
        if payload.intent:
            background_parts.append(f"意向：{payload.intent}")
        if profile_note:
            background_parts.append(f"对话摘要：{profile_note}")
        elif payload.raw_text:
            background_parts.append(f"客户原话：{payload.raw_text[:120]}")
        lead, created, owner_name = crm_service.intake_public_inquiry(
            db,
            customer_name=name,
            contact_phone=phone,
            background_info="｜".join(background_parts),
            channel="对话助手留资",
            owner_username=(payload.employee_username or "").strip() or None,
        )
        data: dict[str, Any] = {
            "customer_name": lead.customer_name,
            "contact_phone": lead.contact_phone,
            "intent": payload.intent,
            "lead_id": lead.id,
            "lead_status": lead.status,
            "lead_created": created,
            "owner_name": owner_name,
            "lead_persisted": True,
        }
        owner_text = f"，负责人 {owner_name}" if owner_name else ""
        if payload.event_id is not None:
            # 编号对不上可报名活动时（例如把「第三场」当成编号 3），按留资内容里的
            # 活动名称兜底，避免客户明明说了场次却报不上名。
            event, _ = event_service.resolve_signup_event(
                db, event_id=payload.event_id, event_name=None, query=payload.intent,
            )
            if event is None:
                data["event_note"] = "指定场次当前不可报名，已按留资处理"
                return _pack(
                    True, tool, data,
                    f"已登记 {lead.customer_name} 的咨询（线索编号 {lead.id}{owner_text}），顾问将在 1 个工作日内电话联系；"
                    "指定场次暂不可报名，顾问会协助改约其他场次",
                    hint="可调用 agent_customer_list_events 列出在招活动，让客户重新选择",
                )
            receipt = event_service.register_customer(
                db, event_id=event.id, customer_name=name, contact_phone=phone,
            )
            data.update({
                "event_id": receipt.get("event_id"),
                "event_name": receipt.get("event_name"),
                "registration_id": receipt.get("registration_id"),
                "registration_status": receipt.get("status"),
            })
            return _pack(
                True, tool, data,
                f"已为 {lead.customer_name} 完成【{receipt.get('event_name')}】报名，报名编号 {receipt.get('registration_id')}；"
                f"线索编号 {lead.id}{owner_text}",
            )
        verb = "已登记" if created else "已并入既有线索"
        return _pack(
            True, tool, data,
            f"{verb}咨询：{lead.customer_name}，线索编号 {lead.id}{owner_text}，顾问将在 1 个工作日内电话联系",
            hint="可调用 agent_customer_list_events 让客户选择活动，再用 agent_customer_register_event 完成报名",
        )

    return _execute(tool, handler)


@router.post(
    "/customer/recommend-projects",
    operation_id="agent_customer_recommend_projects",
    summary="按客户画像推荐课程/留学项目",
    description=(
        "何时调用：客户描述了年龄、学历、意向方向或语言水平，需要给出可读的项目推荐时调用。"
        "调用后做什么：抽取并标准化画像，返回匹配项目、匹配分、推荐理由与待核实条件；"
        "若缺少学历等关键信息则不猜测，返回 next.type=ask_fields 让对话层继续追问。"
        "注意匹配分只是规则匹配度，不是录取或签证概率。"
    ),
    response_model=AgentToolResult,
)
def agent_customer_recommend_projects(
    payload: schemas.AgentCustomerRecommendProjectsRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """按画像推荐项目。"""
    tool = "customer_recommend_projects"

    def handler() -> AgentToolResult:
        """抽取画像并执行推荐规则。"""
        profile = profile_service.extract_profile(
            payload.raw_text,
            name=payload.name,
            age=payload.age,
            education=payload.education,
            education_status=payload.education_status,
            study_stage=payload.study_stage,
            intent=payload.intent,
            language_level=payload.language_level,
            hands_on=payload.hands_on,
            logical_thinking=payload.logical_thinking,
            german_learning_ability=payload.german_learning_ability,
            no_criminal_record=payload.no_criminal_record,
            family_support=payload.family_support,
        )
        projects = profile_service.list_published_projects(db, keyword=None, category=None)
        result = profile_service.recommend_projects(profile, projects)
        matches = result.get("matches") or []
        best = result.get("best_match")
        items = [
            {
                "project_id": item["project"].id,
                "project_name": item["project"].project_name,
                "category": item["project"].category,
                "target_audience": item["project"].target_audience,
                "duration_text": item["project"].duration_text,
                "tuition_text": item["project"].tuition_text,
                "score": item["score"],
                "eligibility_status": item["eligibility_status"],
                "reason": item["reason"],
                "conditions_to_confirm": item["conditions_to_confirm"],
            }
            for item in matches
        ]
        data: dict[str, Any] = {
            "profile_name": profile.name,
            "profile_age": profile.age,
            "profile_education": profile.education,
            "profile_study_stage": profile.study_stage,
            "profile_intent": profile.intent,
            "profile_language_level": profile.language_level,
            "matched_count": len(items),
            "recommended_projects": items,
            "best_project_name": best["project"].project_name if best else None,
            "best_score": best["score"] if best else None,
            "best_eligibility_status": best["eligibility_status"] if best else None,
            "recommendation_summary": result.get("summary"),
            "missing_fields": result.get("missing_fields") or [],
        }
        if not items:
            missing = data["missing_fields"]
            raise _ToolError(
                "ask_fields",
                result.get("summary") or "信息不足，无法给出项目推荐",
                [
                    AgentNextField(
                        label=str(item),
                        example=None,
                        reason="缺少该信息时按招生规则不做推荐，避免误导",
                    )
                    for item in missing
                ],
                hint="补齐后再次调用本工具；也可直接调用 agent_customer_list_events 介绍近期活动",
            )
        return _pack(
            True, tool, data,
            result.get("summary") or f"已按画像匹配到 {len(items)} 个可推荐项目",
        )

    return _execute(tool, handler)


@router.post(
    "/customer/events/list",
    operation_id="agent_customer_list_events",
    summary="查询公开活动列表",
    description=(
        "何时调用：客户想了解近期讲座、宣讲会等活动，或需要为报名挑选活动时调用。"
        "调用后做什么：返回已发布活动列表（编号、名称、时间、地点、剩余名额），"
        "可直接用于向客户介绍或让客户选择后调用 agent_customer_register_event。"
    ),
    response_model=AgentToolResult,
)
def agent_customer_list_events(
    payload: schemas.AgentCustomerListEventsRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """公开活动列表。"""
    tool = "customer_list_events"

    def handler() -> AgentToolResult:
        """按类型与关键词查询已发布活动。"""
        keyword = _clean_event_keyword(payload.keyword)
        event_type = _clean_event_type(payload.event_type)
        events = event_service.list_public_events(
            db, event_type=event_type, keyword=keyword,
        )
        items = [_event_dict(event) for event in events]
        data = {"total": len(items), "events": items}
        if not items:
            return _pack(
                True, tool, data,
                "当前没有符合条件的公开活动，可放宽类型或关键词后重试",
                hint="可去掉 event_type / keyword 重新查询",
            )
        names = "、".join(event.event_name for event in events[:3])
        return _pack(True, tool, data, f"共找到 {len(items)} 场公开活动，如：{names}")

    return _execute(tool, handler)


@router.post(
    "/customer/events/get",
    operation_id="agent_customer_get_event",
    summary="查询单个公开活动详情",
    description=(
        "何时调用：客户已选定某场活动，需要介绍时间、地点、名额等详情时调用。"
        "调用后做什么：返回该活动详情；活动不存在或未发布时返回 next.type=escalate，"
        "此时应先调用 agent_customer_list_events 确认活动编号。"
    ),
    response_model=AgentToolResult,
)
def agent_customer_get_event(
    payload: schemas.AgentCustomerGetEventRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """公开活动详情。"""
    tool = "customer_get_event"

    def handler() -> AgentToolResult:
        """按编号读取已发布活动。"""
        if payload.event_id is None:
            raise _ToolError(
                "ask_fields", "请提供要查看的活动编号",
                [AgentNextField(label="活动编号", example="12", reason="需要编号才能定位具体活动")],
                hint="可先调用 agent_customer_list_events 让客户选择",
            )
        event = event_service.get_public_event(db, payload.event_id)
        data = _event_dict(event)
        remaining = None
        if event.max_participants is not None:
            remaining = max(event.max_participants - (event.current_participants or 0), 0)
        data["remaining_seats"] = remaining
        seats = f"，剩余 {remaining} 个名额" if remaining is not None else ""
        return _pack(
            True, tool, data,
            f"【{event.event_name}】将于 {_dt(event.start_time)} 在 {event.location or '待定'} 举办{seats}。"
            f"想参加可以点活动右侧的「报名」，或在「活动讲座」页面右侧的「活动报名」表单提交姓名和手机号；"
            f"也可以直接告诉我姓名和电话，我帮您登记。",
        )

    return _execute(tool, handler)


@router.post(
    "/customer/events/register",
    operation_id="agent_customer_register_event",
    summary="为活动报名",
    description=(
        "何时调用：客户已确认要参加某场活动，并提供了姓名与联系电话时调用。"
        "活动可以用 event_id 指定，也可以只给 event_name（客户说的活动名称）或客户原话 query；"
        "客户说「第三场活动」这类场次顺序时不要当成编号，传 query 由后端按场次顺序换算。"
        "调用后做什么：写入活动报名记录并返回报名编号；重复手机号报名返回 next.type=escalate，"
        "活动已开始或已结束也返回 escalate，此时不要重复重试，应向客户说明情况。"
    ),
    response_model=AgentToolResult,
)
def agent_customer_register_event(
    payload: schemas.AgentCustomerRegisterEventRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """活动报名。"""
    tool = "customer_register_event"

    def handler() -> AgentToolResult:
        """校验必填信息后写入报名记录。"""
        # 先确认报名人信息，再定位活动：缺姓名/电话时先追问，避免反过来让客户先选场次。
        name = _require_text(payload.customer_name, "报名人姓名", "王五", "报名记录需要姓名")
        phone = _require_text(payload.contact_phone, "联系电话", "13900139000", "报名记录需要可联系手机号")
        event, by_name = event_service.resolve_signup_event(
            db,
            event_id=payload.event_id,
            event_name=payload.event_name,
            query=payload.query,
        )
        if event is None:
            candidates = event_service.list_public_events(db, event_type=None, keyword=None)[:5]
            if not candidates:
                raise _ToolError(
                    "escalate", "当前没有可报名的活动，请先记录客户需求并转顾问跟进",
                    hint="不要重复调用本工具；请让客户留电话，由顾问在活动开放后联系",
                )
            listing = "；".join(
                f"第{index + 1}场 {item.event_name}（{_dt(item.start_time)}）"
                for index, item in enumerate(candidates)
            )
            raise _ToolError(
                "ask_fields", "要报名哪一场活动？",
                [AgentNextField(label="活动名称", example=candidates[0].event_name, reason="报名需要指定具体场次")],
                hint=f"可报名的场次有：{listing}。请客户选定后再调用本工具",
            )
        receipt = event_service.register_customer(
            db, event_id=event.id, customer_name=name, contact_phone=phone,
        )
        data = {
            "registration_id": receipt.get("registration_id"),
            "event_id": receipt.get("event_id"),
            "event_name": receipt.get("event_name"),
            "event_start_time": _dt(receipt.get("event_start_time")),
            "event_location": receipt.get("event_location"),
            "customer_name": receipt.get("customer_name"),
            "registration_status": receipt.get("status"),
            "registered_at": _dt(receipt.get("created_at")),
            "matched_by_name": by_name,
        }
        return _pack(
            True, tool, data,
            f"报名成功：{name} 已报名【{receipt.get('event_name')}】，报名编号 {receipt.get('registration_id')}，"
            f"活动时间 {_dt(receipt.get('event_start_time'))}",
        )

    return _execute(tool, handler)


# ---------------------------------------------------------------- 学生侧工具


@router.post(
    "/student/leaves/submit",
    operation_id="agent_student_leave_submit",
    summary="学生提交请假申请",
    description=(
        "何时调用：已登录学生在对话中提出请假，并说明了原因（可含时间或时长）时调用。"
        "调用后做什么：写入请假申请并返回请假编号与解析出的起止时间，状态为 PENDING 待审批。"
        "未给时间时按原因中的日期/时长自动推算；无法解析时返回 ask_fields 让对话层追问。"
    ),
    response_model=AgentToolResult,
)
def agent_student_leave_submit(
    payload: schemas.AgentStudentLeaveSubmitRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """学生请假提交。"""
    tool = "student_leave_submit"

    def handler() -> AgentToolResult:
        """解析时间并写入请假申请。"""
        student_user, profile = _student_context(db, payload.student_username)
        reason = _require_text(
            payload.reason, "请假原因", "2026-12-01 到 2026-12-03 家中有事需要回家",
            "请假申请必须写明原因，且系统会尝试从原因中解析时长",
        )
        start_given = _parse_datetime(payload.start_time, "请假开始时间", "2026-12-01 09:00")
        end_given = _parse_datetime(payload.end_time, "请假结束时间", "2026-12-03 18:00")
        # 模型偶尔把“11 月 24 日”写成上一年（2025-11-24），直接按过去日期拒绝会误伤。
        # 这里先用事由里的原话重算一次；重算仍在过去时，交给校验层给出明确提示。
        today = datetime.now(_SHANGHAI).date()
        if start_given is not None and student_service.normalize_datetime(start_given).date() < today:
            try:
                parsed_start, parsed_end = student_service.parse_leave_times(reason)
            except HTTPException:
                # 事由里没有日期时，若只是年份写错（2025-11-24 当成今年），按今年修正。
                # 事由中明确写了年份则尊重原文，避免把“去年”的请假挪到今年。
                start_norm = student_service.normalize_datetime(start_given)
                if start_norm.year < today.year and not re.search(r"20\d{2}", reason):
                    shifted_start = start_norm.replace(year=today.year)
                    if shifted_start.date() >= today:
                        start_given = shifted_start
                        if end_given is not None:
                            end_norm = student_service.normalize_datetime(end_given)
                            if end_norm.year < today.year:
                                end_given = end_norm.replace(year=today.year)
            else:
                start_given, end_given = parsed_start, parsed_end
        if start_given is not None:
            start = student_service.normalize_datetime(start_given)
            if end_given is not None:
                end = student_service.normalize_datetime(end_given)
                if end <= start:
                    raise _ToolError(
                        "retry", "请假结束时间必须晚于开始时间",
                        hint="请向学生确认起止时间后重新调用",
                    )
            else:
                end = student_service.calculate_leave_end(start, reason)
        else:
            if end_given is not None:
                start, end = student_service.parse_leave_times(reason)
                end = student_service.normalize_datetime(end_given)
                if end <= start:
                    raise _ToolError(
                        "retry", "请假结束时间必须晚于开始时间",
                        hint="请向学生确认起止时间后重新调用",
                    )
            else:
                start, end = student_service.parse_leave_times(reason)
        # 只给日期时模型会传 00:00：开始归一为 09:00；结束按事由里的天数收口，
        # 由服务层统一处理，避免“一天假”被算成两天。
        start, end = student_service.normalize_leave_span(start, end, reason)
        if end <= start:
            raise _ToolError(
                "retry", "请假结束时间必须晚于开始时间",
                hint="请向学生确认起止时间后重新调用",
            )
        record = student_service.create_leave_request(db, profile.id, start, end, reason)
        data = _leave_dict(record, {profile.id: student_user.real_name})
        return _pack(
            True, tool, data,
            f"请假申请已提交（编号 {record.id}），时间 {_dt(record.start_time)} 至 {_dt(record.end_time)}，等待班主任审批",
        )

    return _execute(tool, handler)


@router.post(
    "/student/leaves/list",
    operation_id="agent_student_leave_list",
    summary="学生查询本人请假记录",
    description=(
        "何时调用：学生询问“我的请假批了吗/请了几次假”时调用。"
        "调用后做什么：返回本人请假记录列表（编号、状态、起止时间、审批意见），"
        "仅能查询本人记录，不能代其他学生查询。"
    ),
    response_model=AgentToolResult,
)
def agent_student_leave_list(
    payload: schemas.AgentStudentLeaveListRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """学生请假记录查询。"""
    tool = "student_leave_list"

    def handler() -> AgentToolResult:
        """按状态筛选本人请假记录。"""
        student_user, profile = _student_context(db, payload.student_username)
        status = _check_choice(payload.status, _LEAVE_STATUS, "请假状态")
        records = student_service.list_leave_requests(db, profile.id, status_filter=status)
        names = {profile.id: student_user.real_name}
        items = [_leave_dict(record, names) for record in records]
        data = {"total": len(items), "leaves": items}
        if not items:
            return _pack(True, tool, data, "没有查询到符合条件的请假记录")
        latest = items[0]
        return _pack(
            True, tool, data,
            f"共 {len(items)} 条请假记录，最近一条状态为 {latest['status']}（{latest['start_time']} 至 {latest['end_time']}）",
        )

    return _execute(tool, handler)


@router.post(
    "/student/scores/list",
    operation_id="agent_student_scores_list",
    summary="学生查询本人成绩",
    description=(
        "何时调用：学生询问自己的成绩、某门课考了多少分时调用。"
        "调用后做什么：返回本人成绩列表（课程、分数、学期），可按课程名关键词过滤；仅限本人数据。"
    ),
    response_model=AgentToolResult,
)
def agent_student_scores_list(
    payload: schemas.AgentStudentScoresListRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """学生成绩查询。"""
    tool = "student_scores_list"

    def handler() -> AgentToolResult:
        """按课程名筛选本人成绩。"""
        from app.services.score_scale import group_average

        student_user, profile = _student_context(db, payload.student_username)
        scores = student_service.list_student_scores(
            db, profile.id, course_name=payload.course_name,
        )
        items = [_score_dict(score) for score in scores]
        averages = group_average(items)
        data = {
            "student_name": student_user.real_name,
            "total": len(items),
            "averages": averages,
            "scores": items,
        }
        if not items:
            return _pack(True, tool, data, "没有查询到符合条件的成绩记录")
        # 均分必须按量表分别给，雅思 7 分与百分制 90 分不能混在一起平均。
        percent_avg = averages.get("PERCENT")
        ielts_avg = averages.get("IELTS")
        parts = []
        if percent_avg is not None:
            parts.append(f"百分制课程均分 {percent_avg}")
        if ielts_avg is not None:
            parts.append(f"雅思各项均分 {ielts_avg}（9 分制）")
        summary = "，".join(parts) or "各科成绩见明细"
        return _pack(
            True, tool, data,
            f"这是{student_user.real_name}本人共 {len(items)} 条成绩记录，{summary}",
            hint="只返回登录学生本人的成绩；若学生询问同学成绩，应说明只能查询本人数据",
        )

    return _execute(tool, handler)


@router.post(
    "/student/feedback/submit",
    operation_id="agent_student_feedback_submit",
    summary="学生提交反馈/投诉",
    description=(
        "何时调用：学生对教学、住宿、服务等提出意见或投诉时调用。"
        "调用后做什么：创建一条反馈并返回反馈编号与待处理状态，班主任后续处理。"
        "内容过短或缺失时返回 ask_fields 追问。"
    ),
    response_model=AgentToolResult,
)
def agent_student_feedback_submit(
    payload: schemas.AgentStudentFeedbackSubmitRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """学生反馈提交。"""
    tool = "student_feedback_submit"

    def handler() -> AgentToolResult:
        """写入反馈工单。"""
        student_user, profile = _student_context(db, payload.student_username)
        content = _require_text(
            payload.content, "反馈内容", "宿舍热水供应不稳定", "反馈摘要至少需要一句话说明问题",
        )
        if len(content) < 2:
            raise _ToolError(
                "ask_fields", "反馈内容太短，请补充具体问题",
                [AgentNextField(label="反馈内容", example="宿舍热水晚上没有热水", reason="内容过短无法定位问题")],
            )
        ticket = student_service.create_feedback_ticket(
            db, profile.id, content, payload.detail,
        )
        data = _feedback_dict(ticket, {profile.id: student_user.real_name})
        return _pack(
            True, tool, data,
            f"反馈已提交（反馈编号 {ticket.id}），班主任会跟进处理",
        )

    return _execute(tool, handler)


@router.post(
    "/student/feedback/list",
    operation_id="agent_student_feedback_list",
    summary="学生查询本人反馈",
    description=(
        "何时调用：学生询问“我的投诉处理到哪一步了”时调用。"
        "调用后做什么：返回本人反馈列表（编号、状态、内容、处理方案），仅限本人数据。"
    ),
    response_model=AgentToolResult,
)
def agent_student_feedback_list(
    payload: schemas.AgentStudentFeedbackListRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """学生反馈查询。"""
    tool = "student_feedback_list"

    def handler() -> AgentToolResult:
        """按状态筛选本人反馈工单。"""
        student_user, profile = _student_context(db, payload.student_username)
        status = _check_choice(payload.status, _FEEDBACK_STATUS, "反馈状态")
        tickets = student_service.list_feedback_tickets(db, profile.id, status_filter=status)
        names = {profile.id: student_user.real_name}
        items = [_feedback_dict(ticket, names) for ticket in tickets]
        data = {"total": len(items), "tickets": items}
        if not items:
            return _pack(True, tool, data, "没有查询到符合条件的反馈")
        pending = sum(1 for item in items if item["status"] != "RESOLVED")
        return _pack(True, tool, data, f"共 {len(items)} 条反馈，其中 {pending} 条仍在处理中")

    return _execute(tool, handler)


@router.post(
    "/student/wellbeing/assess",
    operation_id="agent_student_wellbeing_assess",
    summary="学生情绪评估",
    description=(
        "何时调用：学生表达了情绪困扰、压力、失眠等感受，需要做情绪评估时调用。"
        "调用后做什么：写入本次评估并返回情绪标签、情绪分与风险等级；"
        "情绪分达到高危阈值时会自动生成心理预警给班主任，请在回复中给予关怀并提示可获得支持，"
        "不要向学生展示内部预警编号以外的敏感信息。"
    ),
    response_model=AgentToolResult,
)
def agent_student_wellbeing_assess(
    payload: schemas.AgentStudentWellbeingAssessRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """学生情绪评估。"""
    tool = "student_wellbeing_assess"

    def handler() -> AgentToolResult:
        """评估情绪并写入画像历史。"""
        user, profile = _student_context(db, payload.student_username)
        text = _require_text(
            payload.text, "想了解的内容", "最近压力很大，晚上总是睡不着",
            "情绪评估需要学生本人表达的原文",
        )
        result = psych_service.record_emotion_assessment(
            db, user_id=user.id, student_id=profile.id, text=text,
        )
        data = {
            "student_id": result.get("student_id"),
            "emotion_tag": result.get("emotion_tag"),
            "emotion_score": result.get("emotion_score"),
            "risk_level": result.get("risk_level"),
            "alerted": result.get("alerted"),
            "alert_id": result.get("alert_id"),
            "advice": result.get("message"),
        }
        return _pack(
            True, tool, data,
            f"本次情绪评估：{data['emotion_tag']}（{data['emotion_score']} 分，风险等级 {data['risk_level']}）",
            hint="若风险等级为 HIGH，请在回复中优先安抚并提示学校心理支持渠道",
        )

    return _execute(tool, handler)


@router.post(
    "/student/wellbeing/profile",
    operation_id="agent_student_wellbeing_profile",
    summary="学生查询本人心理画像摘要",
    description=(
        "何时调用：学生想了解自己最近的情绪变化趋势时调用。"
        "调用后做什么：返回最新情绪标签、情绪分与最近若干条历史摘要（不含对话原文）；仅限本人。"
    ),
    response_model=AgentToolResult,
)
def agent_student_wellbeing_profile(
    payload: schemas.AgentStudentWellbeingProfileRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """学生心理画像查询。"""
    tool = "student_wellbeing_profile"

    def handler() -> AgentToolResult:
        """读取本人心理画像摘要。"""
        _, profile = _student_context(db, payload.student_username)
        result = psych_service.get_student_psych_profile(db, profile.id)
        history = result.get("emotion_history") or []
        data = {
            "student_id": result.get("student_id"),
            "latest_emotion_tag": result.get("latest_emotion_tag"),
            "emotion_score": result.get("emotion_score"),
            "last_interaction_at": _dt(result.get("last_interaction_at")),
            "history_count": len(history),
            "recent_history": [
                {
                    "occurred_at": item.get("occurred_at"),
                    "emotion_tag": item.get("emotion_tag"),
                    "emotion_score": item.get("emotion_score"),
                    "risk_level": item.get("risk_level"),
                }
                for item in history[-5:]
            ],
        }
        if not history:
            return _pack(True, tool, data, "目前还没有情绪评估记录，可以随时和我聊聊最近的状态")
        return _pack(
            True, tool, data,
            f"最近一次评估为{data['latest_emotion_tag']}（{data['emotion_score']} 分），共有 {len(history)} 次记录",
        )

    return _execute(tool, handler)


# ---------------------------------------------------------------- 员工侧工具


@router.post(
    "/employee/student-leaves/list",
    operation_id="agent_employee_student_leaves_list",
    summary="班主任查询负责学生的请假记录",
    description=(
        "何时调用：班主任要查看待审批请假、或询问某学生请假情况时调用。"
        "调用后做什么：返回其负责学生的请假列表（含 leave_id、状态、起止时间），"
        "leave_id 可直接用于 agent_employee_leave_decide；仅返回有效负责关系内的学生。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_student_leaves_list(
    payload: schemas.AgentEmployeeStudentLeavesListRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """班主任请假列表。"""
    tool = "employee_student_leaves_list"

    def handler() -> AgentToolResult:
        """按负责范围查询请假记录。"""
        teacher = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="teacher01",
            reason="请假记录只对负责该学生的班主任开放，需要确认执行人",
            roles=("CLASS_TEACHER",),
        )
        status = _check_choice(payload.status, _LEAVE_STATUS, "请假状态")
        records = employee_service.list_assigned_leaves(
            db, teacher.id, payload.student_id, status,
        )
        names = _names_for(db, (record.student_id for record in records))
        items = [_leave_dict(record, names) for record in records]
        data = {"total": len(items), "leaves": items}
        if not items:
            return _pack(True, tool, data, "负责范围内没有符合条件的请假记录")
        pending = sum(1 for item in items if item["status"] == "PENDING")
        return _pack(True, tool, data, f"共 {len(items)} 条请假记录，其中 {pending} 条待审批")

    return _execute(tool, handler)


@router.post(
    "/employee/student-leaves/decide",
    operation_id="agent_employee_leave_decide",
    summary="班主任审批请假",
    description=(
        "何时调用：班主任明确表示同意或驳回某条待审批请假时调用。"
        "调用后做什么：写入审批结果（APPROVED/REJECTED）与审批意见并返回最新记录；"
        "重复审批或超出负责范围会返回 next.type=escalate，不要重复重试。"
        "调用前应先通过 agent_employee_student_leaves_list 拿到 leave_id。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_leave_decide(
    payload: schemas.AgentEmployeeLeaveDecideRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """请假审批。"""
    tool = "employee_leave_decide"

    def handler() -> AgentToolResult:
        """写入审批结果。"""
        teacher = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="teacher01",
            reason="审批动作必须记录到具体班主任名下",
            roles=("CLASS_TEACHER",),
        )
        if payload.leave_id is None:
            raise _ToolError(
                "ask_fields", "请提供要审批的请假记录编号",
                [AgentNextField(label="请假记录编号", example="33", reason="需要编号才能定位待审批申请")],
                hint="可先调用 agent_employee_student_leaves_list 查询待审批记录",
            )
        if payload.approved is None:
            raise _ToolError(
                "ask_fields", "请明确是同意还是驳回该请假",
                [AgentNextField(label="审批结论", example="同意", reason="审批必须有明确结论")],
            )
        record = employee_service.decide_leave(
            db, teacher, payload.leave_id, payload.approved, payload.approval_note,
        )
        data = _leave_dict(record, _names_for(db, [record.student_id]))
        verdict = "已通过" if data["status"] == "APPROVED" else "已驳回"
        return _pack(
            True, tool, data,
            f"请假 {data['leave_id']} {verdict}" + (f"，审批意见：{data['approval_note']}" if data["approval_note"] else ""),
        )

    return _execute(tool, handler)


@router.post(
    "/employee/feedback-tickets/list",
    operation_id="agent_employee_feedback_tickets_list",
    summary="班主任查询负责学生的反馈工单",
    description=(
        "何时调用：班主任要查看待处理投诉/反馈时调用。"
        "调用后做什么：返回负责学生的反馈工单列表（含 ticket_id、状态、内容摘要），"
        "ticket_id 可直接用于 agent_employee_feedback_resolve。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_feedback_tickets_list(
    payload: schemas.AgentEmployeeFeedbackTicketsListRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """班主任反馈工单列表。"""
    tool = "employee_feedback_tickets_list"

    def handler() -> AgentToolResult:
        """按负责范围查询反馈工单。"""
        teacher = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="teacher01",
            reason="反馈工单只对负责该学生的班主任开放",
            roles=("CLASS_TEACHER",),
        )
        status = _check_choice(payload.status, _FEEDBACK_STATUS, "反馈状态")
        tickets = employee_service.list_assigned_feedback(
            db, teacher.id, payload.student_id, status,
        )
        names = _names_for(db, (ticket.student_id for ticket in tickets))
        items = [_feedback_dict(ticket, names) for ticket in tickets]
        data = {"total": len(items), "tickets": items}
        if not items:
            return _pack(True, tool, data, "负责范围内没有符合条件的反馈工单")
        pending = sum(1 for item in items if item["status"] != "RESOLVED")
        return _pack(True, tool, data, f"共 {len(items)} 条反馈工单，其中 {pending} 条待处理")

    return _execute(tool, handler)


@router.post(
    "/employee/feedback-tickets/resolve",
    operation_id="agent_employee_feedback_resolve",
    summary="班主任解决反馈工单",
    description=(
        "何时调用：班主任已确定处理方案，需要把某条反馈标记为已解决时调用。"
        "调用后做什么：写入处理方案并把工单状态置为 RESOLVED，返回最新工单；"
        "工单不属于其负责范围或已解决时返回 escalate。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_feedback_resolve(
    payload: schemas.AgentEmployeeFeedbackResolveRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """反馈工单解决。"""
    tool = "employee_feedback_resolve"

    def handler() -> AgentToolResult:
        """写入处理方案并置为已解决。"""
        teacher = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="teacher01",
            reason="处理动作必须记录到具体班主任名下",
            roles=("CLASS_TEACHER",),
        )
        if payload.ticket_id is None:
            raise _ToolError(
                "ask_fields", "请提供要处理的反馈工单编号",
                [AgentNextField(label="反馈工单编号", example="18", reason="需要编号才能定位工单")],
                hint="可先调用 agent_employee_feedback_tickets_list 查询待处理工单",
            )
        solution = _require_text(
            payload.solution, "处理方案", "已联系后勤检查热水设备，今晚恢复供应",
            "解决工单必须写明处理方案，学生端会看到该内容",
        )
        if len(solution) < 2:
            raise _ToolError(
                "ask_fields", "处理方案太短，请补充具体处理措施",
                [AgentNextField(label="处理方案", example="已联系后勤更换热水设备", reason="学生需要看到可核实的处理结果")],
            )
        ticket = employee_service.resolve_feedback(db, teacher, payload.ticket_id, solution)
        data = _feedback_dict(ticket, _names_for(db, [ticket.student_id]))
        return _pack(True, tool, data, f"反馈工单 {data['ticket_id']} 已标记为已解决")

    return _execute(tool, handler)


@router.post(
    "/employee/psych-alerts/list",
    operation_id="agent_employee_psych_alerts_list",
    summary="班主任查询负责学生的心理预警",
    description=(
        "何时调用：班主任要查看需要跟进的心理预警时调用。"
        "调用后做什么：返回负责范围内预警列表（含 alert_id、风险等级、触发原因、跟进状态）；"
        "属于敏感数据，仅向负责班主任返回，不要在其他角色对话中调用。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_psych_alerts_list(
    payload: schemas.AgentEmployeePsychAlertsListRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """心理预警列表。"""
    tool = "employee_psych_alerts_list"

    def handler() -> AgentToolResult:
        """按状态查询负责范围的心理预警。"""
        teacher = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="teacher01",
            reason="心理预警属于敏感数据，只能由负责班主任查看",
            roles=("CLASS_TEACHER",),
        )
        status = _check_choice(payload.status, _PSY_ALERT_STATUS, "预警状态")
        alerts = employee_service.list_assigned_psych_alerts(db, teacher.id, status)
        names = _names_for(db, (alert.student_id for alert in alerts))
        items = [_psych_alert_dict(alert, names) for alert in alerts]
        data = {"total": len(items), "alerts": items}
        if not items:
            return _pack(True, tool, data, "负责范围内没有符合条件的心理预警")
        high = sum(1 for item in items if item["risk_level"] == "HIGH")
        return _pack(True, tool, data, f"共 {len(items)} 条心理预警，其中 {high} 条为高风险")

    return _execute(tool, handler)


@router.post(
    "/employee/psych-alerts/update",
    operation_id="agent_employee_psych_alert_update",
    summary="更新心理预警跟进状态",
    description=(
        "何时调用：班主任完成面谈或转介后，需要更新某条预警的跟进状态时调用。"
        "调用后做什么：写入 FOLLOWING_UP（跟进中）或 RESOLVED（已解除）及处置说明；"
        "预警不在负责范围或状态取值非法时返回失败信封。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_psych_alert_update(
    payload: schemas.AgentEmployeePsychAlertUpdateRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """心理预警状态更新。"""
    tool = "employee_psych_alert_update"

    def handler() -> AgentToolResult:
        """写入预警跟进状态。"""
        teacher = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="teacher01",
            reason="预警处置必须记录到具体班主任名下",
            roles=("CLASS_TEACHER",),
        )
        if payload.alert_id is None:
            raise _ToolError(
                "ask_fields", "请提供要更新的预警编号",
                [AgentNextField(label="预警编号", example="5", reason="需要编号才能定位预警")],
                hint="可先调用 agent_employee_psych_alerts_list 查询预警",
            )
        status = _check_choice(payload.status, ("FOLLOWING_UP", "RESOLVED"), "预警状态")
        if status is None:
            raise _ToolError(
                "ask_fields", "请明确预警目标状态（跟进中或已解除）",
                [AgentNextField(label="目标状态", example="FOLLOWING_UP", reason="需要明确状态才能更新")],
            )
        alert = employee_service.update_psych_alert(
            db, teacher, payload.alert_id, status, payload.resolution_note,
        )
        data = _psych_alert_dict(alert, _names_for(db, [alert.student_id]))
        return _pack(True, tool, data, f"预警 {data['alert_id']} 状态已更新为 {data['status']}")

    return _execute(tool, handler)


@router.post(
    "/employee/daily-reports/upsert",
    operation_id="agent_employee_daily_report_upsert",
    summary="员工日报新增或更新",
    description=(
        "何时调用：员工在对话中说明今天做了什么、需要记录日报时调用。"
        "调用后做什么：按日期新增或覆盖当天日报并返回日报编号；"
        "未给日期时默认使用上海时区当天，内容为空时返回 ask_fields。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_daily_report_upsert(
    payload: schemas.AgentEmployeeDailyReportUpsertRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """日报新增或更新。"""
    tool = "employee_daily_report_upsert"

    def handler() -> AgentToolResult:
        """按日期写入日报。"""
        employee = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="advisor01",
            reason="日报必须归属到具体员工",
            roles=_EMPLOYEE_ROLES,
        )
        content = _require_text(
            payload.content, "日报内容", "今天回访 5 位意向客户，2 位确定到访",
            "日报内容不能为空",
        )
        report_date = _parse_date(payload.report_date, "日报日期", "2026-11-18")
        if report_date is None:
            report_date = datetime.now(_SHANGHAI).date()
        report = employee_service.create_or_update_daily_report(
            db, employee, report_date, content,
        )
        data = _daily_report_dict(report, employee.real_name)
        return _pack(
            True, tool, data,
            f"{_dt(report.report_date)} 的日报已保存（编号 {report.id}）",
        )

    return _execute(tool, handler)


@router.post(
    "/employee/daily-reports/list",
    operation_id="agent_employee_daily_report_list",
    summary="员工日报查询",
    description=(
        "何时调用：员工询问自己或团队某天的日报时调用。"
        "调用后做什么：按角色可见范围返回日报列表（默认只看本人，领导看本部门，管理员看全部）；"
        "越权查询他人日报返回 escalate。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_daily_report_list(
    payload: schemas.AgentEmployeeDailyReportListRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """日报查询。"""
    tool = "employee_daily_report_list"

    def handler() -> AgentToolResult:
        """按权限范围查询日报。"""
        viewer = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="advisor01",
            reason="日报可见范围与账号角色相关，需要确认查看人",
            roles=_EMPLOYEE_ROLES,
        )
        report_date = _parse_date(payload.report_date, "日报日期", "2026-11-18")
        rows = employee_service.list_daily_reports(
            db, viewer, employee_id=payload.employee_id, report_date=report_date,
        )
        items = [_daily_report_dict(report, real_name) for report, real_name in rows]
        data = {"total": len(items), "reports": items}

        # 领导或管理员问“团队日报提交情况”时，除了已提交的条目，还要说清应提交与未提交。
        summary = None
        if payload.employee_id is None and (
            has_role(viewer, "ADMIN") or has_role(viewer, "LEADER")
        ):
            target_date = report_date or datetime.now(_SHANGHAI).date()
            summary = employee_service.daily_report_summary(db, viewer, target_date)
            data["summary"] = summary
            data["report_date"] = target_date.isoformat()

        if not items:
            message = "没有查询到符合条件的日报"
            if summary and summary.get("expected_count"):
                message = (
                    f"{data.get('report_date')} {summary['scope']}：应提交 {summary['expected_count']} 人，"
                    f"已提交 0 人，未提交 {len(summary['missing'])} 人"
                )
            return _pack(True, tool, data, message)
        if summary and summary.get("expected_count") is not None:
            return _pack(
                True, tool, data,
                f"{data.get('report_date')} {summary['scope']}：应提交 {summary['expected_count']} 人，"
                f"已提交 {summary['submitted_count']} 人，未提交 {len(summary['missing'])} 人",
            )
        return _pack(True, tool, data, f"共查询到 {len(items)} 条日报")

    return _execute(tool, handler)


@router.post(
    "/employee/crm/leads/upsert",
    operation_id="agent_employee_crm_lead_upsert",
    summary="CRM 线索新增或更新（含状态变更）",
    description=(
        "何时调用：顾问记录新客户线索，或更新已有线索资料/状态时调用。"
        "调用后做什么：不传 lead_id 时新建线索（客户姓名必填）；传 lead_id 时更新资料，"
        "若同时传 status 则按状态变更规则写审计（需提供 status_reason）；"
        "负责人分配与跨部门权限由服务层既有规则校验。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_crm_lead_upsert(
    payload: schemas.AgentEmployeeCrmLeadUpsertRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """CRM 线索新增或更新。"""
    tool = "employee_crm_lead_upsert"

    def handler() -> AgentToolResult:
        """按 lead_id 是否存在分流到创建或更新。"""
        actor = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="advisor01",
            reason="线索归属与可见范围依赖执行人角色，需要确认执行人",
            roles=tuple(crm_service.CRM_ROLES),
        )
        if payload.lead_id is None:
            name = _require_text(
                payload.customer_name, "客户姓名", "赵六", "新建线索必须有客户姓名",
            )
            create_payload = SimpleNamespace(
                customer_name=name,
                contact_phone=payload.contact_phone,
                contact_email=payload.contact_email,
                background_info=payload.background_info,
                owner_employee_id=payload.owner_employee_id,
            )
            lead = crm_service.create_lead(db, actor, create_payload)
            data = _lead_dict(lead)
            return _pack(True, tool, data, f"已创建客户线索（编号 {lead.id}）：{lead.customer_name}")

        changes: dict[str, Any] = {}
        for field in ("customer_name", "contact_phone", "contact_email", "background_info"):
            value = getattr(payload, field)
            if value is not None and str(value).strip():
                changes[field] = str(value).strip()
        target_status = _check_choice(payload.status, _CRM_STATUS, "线索状态")
        if not changes and target_status is None:
            raise _ToolError(
                "ask_fields", "请提供要更新的资料字段，或要变更的线索状态",
                [
                    AgentNextField(
                        label="更新内容",
                        example="把联系电话改成 13700137000",
                        reason="没有可执行的变更内容",
                    )
                ],
            )
        reason = None
        if target_status is not None:
            reason = _require_text(
                payload.status_reason, "状态变更原因", "客户已确认周末到访面谈",
                "线索状态变更需要记录原因，便于审计",
            )
        lead = crm_service.update_lead(db, actor, payload.lead_id, changes) if changes else None
        if target_status is not None:
            assert reason is not None
            lead = crm_service.update_lead_status(db, actor, payload.lead_id, target_status, reason)
        data = _lead_dict(lead)
        return _pack(True, tool, data, f"线索 {data['lead_id']} 已更新，当前状态 {data['status']}")

    return _execute(tool, handler)


@router.post(
    "/employee/crm/leads/list",
    operation_id="agent_employee_crm_lead_list",
    summary="CRM 线索查询",
    description=(
        "何时调用：顾问查询自己的客户线索，或按状态/关键词筛选线索时调用。"
        "调用后做什么：返回当前账号可见范围内的线索列表（编号、姓名、状态、负责人）；"
        "顾问只能看到本人线索，领导看到本部门，管理员看全部。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_crm_lead_list(
    payload: schemas.AgentEmployeeCrmLeadListRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """CRM 线索查询。"""
    tool = "employee_crm_lead_list"

    def handler() -> AgentToolResult:
        """按可见范围查询线索。"""
        actor = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="advisor01",
            reason="线索可见范围由执行人角色决定，需要确认执行人",
            roles=tuple(crm_service.CRM_ROLES),
        )
        status = _check_choice(payload.status, _CRM_STATUS, "线索状态")
        leads = crm_service.list_leads(
            db, actor, status_filter=status, keyword=payload.keyword,
            owner_id=payload.owner_employee_id,
        )
        items = [_lead_dict(lead) for lead in leads]
        data = {"total": len(items), "leads": items}
        if not items:
            return _pack(True, tool, data, "没有查询到符合条件的线索")
        return _pack(True, tool, data, f"共查询到 {len(items)} 条线索")

    return _execute(tool, handler)


@router.post(
    "/employee/natural-language-command",
    operation_id="agent_employee_natural_language_command",
    summary="员工自然语言指令（白名单 7 类意图）",
    description=(
        "何时调用：员工用一句话提出查询或操作请求，且能归入已有白名单意图时调用；"
        "白名单为：查成绩、查日报、查客户、查投诉/反馈、审批请假、更新客户状态、更新投诉状态。"
        "调用后做什么：执行对应业务并返回 intent 与结果摘要；落在白名单之外时返回 "
        "next.type=escalate，此时请改用其他细分工具或转人工，不要重复重试。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_natural_language_command(
    payload: schemas.AgentEmployeeNaturalLanguageCommandRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """员工自然语言指令。"""
    tool = "employee_natural_language_command"

    def handler() -> AgentToolResult:
        """调用白名单意图解析并执行。"""
        employee = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="teacher01",
            reason="指令执行结果与数据范围依赖执行人身份",
            roles=_EMPLOYEE_ROLES,
        )
        text = _require_text(
            payload.text, "指令内容", "帮我查一下王小明最近的成绩",
            "需要员工原话才能识别意图",
        )
        if len(text) < 2:
            raise _ToolError(
                "ask_fields", "指令内容太短，请补充要查询或处理的事情",
                [AgentNextField(label="指令内容", example="查一下我的日报", reason="无法从过短文本识别意图")],
            )
        try:
            result = nl_command_service.execute_employee_command(db, employee, text)
        except HTTPException as exc:
            raise _ToolError(
                "escalate",
                f"该指令暂不支持：{exc.detail}",
                hint=(
                    "可改用细分工具：agent_employee_student_leaves_list / agent_employee_feedback_tickets_list / "
                    "agent_employee_daily_report_list / agent_employee_crm_lead_list 等"
                ),
            ) from None
        data = {
            "intent": result.get("intent"),
            "intent_label": _NL_INTENT_LABELS.get(str(result.get("intent")), "其他指令"),
            "result": result.get("result"),
        }
        brief = _nl_result_brief(data["result"])
        message = f"已按「{data['intent_label']}」执行完成"
        if brief:
            message = f"{message}：{brief}"
        return _pack(True, tool, data, message)

    return _execute(tool, handler)


# ---------------------------------------------------------------------------
# 自然语言指令的展示辅助：把意图代码翻译成中文，并从返回结果里提炼一句摘要，
# 方便 Dify 直接把它当作对用户说的话术来源。
# ---------------------------------------------------------------------------
_NL_INTENT_LABELS = {
    "QUERY_SCORE": "查成绩",
    "QUERY_DAILY_REPORT": "查日报",
    "QUERY_CUSTOMER": "查客户",
    "QUERY_FEEDBACK": "查投诉/反馈",
    "APPROVE_LEAVE": "审批请假",
    "UPDATE_CRM_STATUS": "更新客户状态",
    "UPDATE_FEEDBACK_STATUS": "更新投诉状态",
}


# ---------------------------------------------------------------- 需求表补充能力


@router.post(
    "/employee/scores/upsert",
    operation_id="agent_employee_score_upsert",
    summary="员工录入或更新学生成绩",
    description=(
        "何时调用：员工或班主任要把某位学生的考试成绩录入系统时调用。"
        "调用后做什么：按学生登录账号写入一条成绩记录（课程名、分数、考试日期、备注），"
        "返回成绩记录编号；学生账号不存在或不在负责范围时返回 escalate，"
        "缺分数、课程名或学生账号时返回 ask_fields。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_score_upsert(
    payload: schemas.AgentEmployeeScoreUpsertRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """学生成绩录入。"""
    tool = "employee_score_upsert"

    def handler() -> AgentToolResult:
        """写入成绩并补齐考试日期与备注。"""
        teacher = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="teacher01",
            reason="成绩录入必须记录到具体员工名下",
            roles=_EMPLOYEE_ROLES,
        )
        account = _require_text(
            payload.student_username, "学生登录账号", "student01",
            "成绩必须绑定到具体学生本人，不能用姓名代替账号",
        )
        course_name = _require_text(
            payload.course_name, "课程名称", "德语语法", "缺少课程名称无法登记成绩",
        )
        if payload.score is None:
            raise _ToolError(
                "ask_fields", "请补充成绩分数",
                [AgentNextField(label="成绩分数", example="86.5", reason="缺少分数无法登记")],
            )
        try:
            score_value = float(payload.score)
        except (TypeError, ValueError):
            raise _ToolError(
                "ask_fields", f"成绩分数必须是数字：{payload.score}",
                [AgentNextField(label="成绩分数", example="86.5", reason="分数只能是 0-100 的数字")],
            )
        if score_value < 0 or score_value > 100:
            raise _ToolError(
                "ask_fields", f"成绩分数需在 0-100 之间：{score_value}",
                [AgentNextField(label="成绩分数", example="86.5", reason="分数超出合法区间")],
            )
        student_user = db.scalar(select(User).where(User.username == account))
        if student_user is None:
            # 员工口语里常说姓名而不是登录账号，这里在负责范围内按姓名兜底解析一次。
            candidates = db.scalars(
                select(User)
                .join(StudentProfile, StudentProfile.user_id == User.id)
                .where(User.real_name == account, User.user_type == "STUDENT")
            ).all()
            visible_users = []
            for candidate in candidates:
                candidate_profile = db.scalar(
                    select(StudentProfile).where(StudentProfile.user_id == candidate.id)
                )
                if candidate_profile is not None and can_access_student(db, teacher, candidate_profile.id):
                    visible_users.append(candidate)
            if len(visible_users) == 1:
                student_user = visible_users[0]
            elif len(visible_users) > 1:
                raise _ToolError(
                    "escalate", f"有多名学生叫「{account}」，请提供学生登录账号后再登记",
                )
            else:
                raise _ToolError(
                    "escalate",
                    f"没有找到你负责范围内名为「{account}」的学生，请核对姓名或改用学生登录账号",
                )
        profile = db.scalar(select(StudentProfile).where(StudentProfile.user_id == student_user.id))
        if profile is None:
            raise _ToolError("escalate", f"学生账号 {account} 尚未关联学生档案，请转人工建档")

        exam_date = payload.exam_date.strip() if isinstance(payload.exam_date, str) else payload.exam_date
        record = employee_service.enter_score(
            db, teacher, profile.id, course_name, score_value, None,
        )
        touched = False
        if exam_date and getattr(record, "exam_date", None) != exam_date:
            record.exam_date = str(exam_date)
            touched = True
        if payload.remark and str(payload.remark).strip():
            record.remark = str(payload.remark).strip()
            touched = True
        if touched:
            db.add(record)
            db.commit()
            db.refresh(record)
        data = _score_dict(record)
        data["student_username"] = account
        data["exam_date"] = getattr(record, "exam_date", None)
        data["remark"] = getattr(record, "remark", None)
        return _pack(
            True, tool, data,
            f"已为 {account} 登记《{course_name}》成绩 {score_value}",
        )

    return _execute(tool, handler)


@router.post(
    "/employee/reports/summary",
    operation_id="agent_employee_reports_summary",
    summary="智能报告聚合（线索/日报/心理/投诉）",
    description=(
        "何时调用：领导或员工要看经营分析、日报汇总（日/周）、学生心理健康周报、投诉处理周报，"
        "或部门教学概况（学员成绩分布与心理预警构成）时调用。"
        "调用后做什么：按报告类型与日期区间做只读统计，返回总量、状态分布与待处置清单；"
        "无写操作。report_type 未给或非法时返回 ask_fields 并列出可选值。"
        "日报类默认单日/本周，线索类默认本月，周报类默认本周一至今天。"
        "teaching_overview 只对部门负责人开放，返回聚合数字，不含学生个案内容。"
    ),
    response_model=AgentToolResult,
)
def agent_employee_reports_summary(
    payload: schemas.AgentEmployeeReportsSummaryRequest,
    db: Session = Depends(get_db),
) -> AgentToolResult:
    """智能报告聚合。"""
    tool = "employee_reports_summary"
    report_types = (
        "lead_analysis", "daily_summary", "weekly_daily_summary",
        "psych_weekly", "feedback_weekly", "teaching_overview",
    )

    def handler() -> AgentToolResult:
        """按报告类型统计。"""
        from datetime import timedelta

        viewer = _resolve_user(
            db, payload.employee_username,
            label="员工登录账号", example="advisor01",
            reason="报告可见范围与账号角色相关，需要确认查看人",
            roles=_EMPLOYEE_ROLES,
        )
        report_type = _check_choice(payload.report_type, report_types, "报告类型")
        if report_type is None:
            raise _ToolError(
                "ask_fields", "请说明需要哪类报告",
                [AgentNextField(
                    label="报告类型", example="lead_analysis",
                    reason="可选：lead_analysis 客户经营分析 / daily_summary 单日日报汇总 / "
                           "weekly_daily_summary 周度日报汇总 / psych_weekly 心理健康周报 / "
                           "feedback_weekly 投诉处理周报",
                )],
            )
        today = datetime.now(_SHANGHAI).date()
        end = _parse_date(payload.end_date, "统计结束日期", today.strftime("%Y-%m-%d")) or today
        start = _parse_date(payload.start_date, "统计开始日期", "2026-11-01")
        if start is None:
            if report_type == "lead_analysis":
                start = end.replace(day=1)
            elif report_type == "daily_summary":
                start = end
            else:
                start = end - timedelta(days=end.weekday())
        if start > end:
            raise _ToolError(
                "ask_fields", "统计开始日期晚于结束日期，请重新确认区间",
                [AgentNextField(label="统计区间", example="2026-11-01 至 2026-11-18", reason="开始日期不能晚于结束日期")],
            )
        period = {"start": start.isoformat(), "end": end.isoformat()}
        is_manager = has_role(viewer, "ADMIN") or has_role(viewer, "LEADER")
        start_dt = datetime.combine(start, datetime.min.time())
        end_dt = datetime.combine(end, datetime.max.time())

        def _in_range(value: Any) -> bool:
            """判断时间戳是否落在统计区间。"""
            return isinstance(value, datetime) and start_dt <= value <= end_dt

        if report_type == "teaching_overview":
            from app.services import leader_teaching_service

            if not (has_role(viewer, "LEADER") or has_role(viewer, "ADMIN")):
                return _pack(
                    True, tool,
                    {"report_type": report_type},
                    "教学概况是部门负责人的视角，当前账号看不到部门汇总；如需个人数据可以查自己负责的学生",
                    "escalate",
                )
            overview = leader_teaching_service.query_teaching_overview(db, viewer)
            if not overview.get("department_id"):
                return _pack(
                    True, tool,
                    {"report_type": report_type, "scope": "未归属部门"},
                    "当前账号还没有归属部门，看不到部门教学概况，请联系管理员设置部门",
                    "escalate",
                )
            bands = overview.get("score_bands") or {}
            alert_bands = overview.get("alert_bands") or {}
            data = {
                "report_type": report_type,
                "scope": overview.get("department_name"),
                "student_count": overview.get("student_count", 0),
                "score_total": overview.get("score_total", 0),
                "score_recent": overview.get("score_recent", 0),
                "score_avg_percent": overview.get("score_avg_percent"),
                "score_bands": {
                    "excellent": bands.get("excellent", 0),
                    "good": bands.get("good", 0),
                    "pass": bands.get("pass", 0),
                    "fail": bands.get("fail", 0),
                },
                "score_rates": overview.get("score_rates") or {},
                "score_exams": (overview.get("score_exams") or [])[-3:],
                "alerts_open": overview.get("alerts_open", 0),
                "high_risk_students": overview.get("high_risk_students", 0),
                "alert_bands": {
                    "high": alert_bands.get("HIGH", 0),
                    "medium": alert_bands.get("MEDIUM", 0),
                    "low": alert_bands.get("LOW", 0),
                },
                "alert_status": {
                    "open": (overview.get("alert_status") or {}).get("OPEN", 0),
                    "following_up": (overview.get("alert_status") or {}).get("FOLLOWING_UP", 0),
                    "resolved": (overview.get("alert_status") or {}).get("RESOLVED", 0),
                },
                "open_tickets": overview.get("open_tickets", 0),
                "reports_missing_today": overview.get("reports_missing_today", 0),
                "alert_by_teacher": overview.get("alert_by_teacher", []),
            }
            avg_text = (
                f"百分制均分 {data['score_avg_percent']}"
                if data["score_avg_percent"] is not None else "暂无百分制成绩"
            )
            rates = data.get("score_rates") or {}
            return _pack(
                True, tool, data,
                f"{data['scope']}现有学员 {data['student_count']} 人，成绩 {data['score_total']} 条"
                f"（近 7 天录入 {data['score_recent']} 条，{avg_text}；"
                f"优秀率 {rates.get('excellent', 0)}%，不及格率 {rates.get('fail', 0)}%）；"
                f"待介入心理预警 {data['alerts_open']} 条，涉及高危学生 {data['high_risk_students']} 人",
                hint="只转述聚合数字与班主任分布，不要展开学生个案或情绪记录原文",
            )

        if report_type == "lead_analysis":
            from app.models.crm import CrmLead
            statement = select(CrmLead)
            if not is_manager:
                statement = statement.where(CrmLead.owner_employee_id == viewer.id)
            leads = list(db.scalars(statement.order_by(CrmLead.created_at.desc())).all())
            by_status: dict[str, int] = {}
            for lead in leads:
                by_status[lead.status] = by_status.get(lead.status, 0) + 1
            new_in = [lead for lead in leads if _in_range(lead.created_at)]
            signed_in = [lead for lead in leads if lead.status == "SIGNED" and _in_range(lead.updated_at)]
            lost_in = [lead for lead in leads if lead.status == "LOST" and _in_range(lead.updated_at)]
            now_naive = datetime.now(_SHANGHAI).replace(tzinfo=None)
            stale = [
                lead for lead in leads
                if lead.status == "NEW" and isinstance(lead.created_at, datetime)
                and (now_naive - lead.created_at).days >= 3
            ]
            data = {
                "report_type": report_type,
                "period": period,
                "scope": "全公司" if is_manager else "本人负责线索",
                "total_leads": len(leads),
                "by_status": by_status,
                "new_in_period": len(new_in),
                "signed_in_period": len(signed_in),
                "lost_in_period": len(lost_in),
                "stale_new_count": len(stale),
                "stale_new_leads": [
                    {"lead_id": lead.id, "customer_name": lead.customer_name, "created_at": _dt(lead.created_at)}
                    for lead in stale[:10]
                ],
                "signed_leads": [
                    {"lead_id": lead.id, "customer_name": lead.customer_name, "updated_at": _dt(lead.updated_at)}
                    for lead in signed_in[:10]
                ],
                "lost_leads": [
                    {"lead_id": lead.id, "customer_name": lead.customer_name, "updated_at": _dt(lead.updated_at)}
                    for lead in lost_in[:10]
                ],
            }
            return _pack(
                True, tool, data,
                f"{data['scope']}共 {len(leads)} 条线索，本期新增 {len(new_in)} 条、"
                f"签约 {len(signed_in)} 条、流失 {len(lost_in)} 条，超 3 天未跟进 {len(stale)} 条",
            )

        if report_type in ("daily_summary", "weekly_daily_summary"):
            from app.models.auth import Department, EmployeeProfile
            from app.models.employee import EmployeeDailyReport

            statement = (
                select(EmployeeDailyReport, User.real_name)
                .join(User, User.id == EmployeeDailyReport.employee_id)
                .where(EmployeeDailyReport.report_date >= start)
                .where(EmployeeDailyReport.report_date <= end)
            )
            # 统计口径必须和页面一致：管理员看全公司，领导看本部门，普通员工只看本人。
            scope_text = "本人"
            expected_members: list[tuple[int, str]] | None = None
            if has_role(viewer, "ADMIN"):
                scope_text = "全公司"
            elif has_role(viewer, "LEADER"):
                profile = db.scalar(
                    select(EmployeeProfile).where(EmployeeProfile.user_id == viewer.id)
                )
                if profile is None or profile.department_id is None:
                    return _pack(
                        True, tool,
                        {"report_type": report_type, "period": period, "scope": "未归属部门"},
                        "你还没有归属部门，看不到部门日报汇总，请联系管理员设置部门",
                        "escalate",
                    )
                department = db.get(Department, profile.department_id)
                scope_text = f"{department.name if department else '本部门'}"
                member_rows = db.execute(
                    select(User.id, User.real_name)
                    .join(EmployeeProfile, EmployeeProfile.user_id == User.id)
                    .where(EmployeeProfile.department_id == profile.department_id)
                ).all()
                expected_members = [(row[0], row[1]) for row in member_rows]
                statement = statement.where(
                    EmployeeDailyReport.employee_id.in_([row[0] for row in expected_members])
                )
            else:
                statement = statement.where(EmployeeDailyReport.employee_id == viewer.id)

            rows = list(
                db.execute(statement.order_by(EmployeeDailyReport.report_date.desc())).all()
            )
            reports = [
                {
                    "report_id": report.id,
                    "employee_id": report.employee_id,
                    "employee_name": name,
                    "report_date": _dt(report.report_date),
                    "content": report.content,
                }
                for report, name in rows
            ]
            submitters = {item["employee_id"] for item in reports}
            missing = [
                {"employee_id": emp_id, "employee_name": emp_name}
                for emp_id, emp_name in (expected_members or [])
                if emp_id not in submitters
            ]
            data = {
                "report_type": "daily_summary",
                "period": period,
                "scope": scope_text,
                "total_reports": len(reports),
                "submitted_employee_count": len(submitters),
                "expected_employee_count": len(expected_members) if expected_members is not None else None,
                "missing_employees": missing,
                "reports": reports,
            }
            period_text = f"{period['start']} 至 {period['end']}" if start != end else period["start"]
            if expected_members is None:
                return _pack(
                    True, tool, data,
                    f"{period_text} 你本人共提交 {len(reports)} 份日报",
                )
            missing_text = "、".join(item["employee_name"] for item in missing) or "无"
            return _pack(
                True, tool, data,
                f"{period_text} {scope_text}应提交 {len(expected_members)} 人，"
                f"已提交 {len(submitters)} 人，未提交 {len(missing)} 人（{missing_text}）",
            )

        if report_type == "psych_weekly":
            alerts = employee_service.list_assigned_psych_alerts(db, viewer.id, None)
            in_period = [alert for alert in alerts if _in_range(alert.created_at)]
            by_risk: dict[str, int] = {}
            by_status: dict[str, int] = {}
            for alert in in_period:
                by_risk[alert.risk_level] = by_risk.get(alert.risk_level, 0) + 1
                by_status[alert.status] = by_status.get(alert.status, 0) + 1
            pending = [alert for alert in in_period if alert.status != "RESOLVED"]
            shown = pending[:10]
            names = _names_for(db, (alert.student_id for alert in shown))
            data = {
                "report_type": report_type,
                "period": period,
                "total_alerts": len(in_period),
                "by_risk_level": by_risk,
                "by_status": by_status,
                "pending_count": len(pending),
                "pending_alerts": [_psych_alert_dict(alert, names) for alert in shown],
            }
            return _pack(
                True, tool, data,
                f"本期负责范围内心理预警 {len(in_period)} 条，其中未解除 {len(pending)} 条",
            )

        tickets = employee_service.list_assigned_feedback(db, viewer.id, None, None)
        in_period = [ticket for ticket in tickets if _in_range(ticket.created_at)]
        by_status: dict[str, int] = {}
        for ticket in in_period:
            by_status[ticket.status] = by_status.get(ticket.status, 0) + 1
        unresolved = [ticket for ticket in in_period if ticket.status != "RESOLVED"]
        shown_tickets = unresolved[:10]
        ticket_names = _names_for(db, (ticket.student_id for ticket in shown_tickets))
        now_naive = datetime.now(_SHANGHAI).replace(tzinfo=None)
        overdue = [
            ticket for ticket in unresolved
            if isinstance(ticket.created_at, datetime) and (now_naive - ticket.created_at).days >= 3
        ]
        data = {
            "report_type": "feedback_weekly",
            "period": period,
            "total_tickets": len(in_period),
            "by_status": by_status,
            "unresolved_count": len(unresolved),
            "overdue_count": len(overdue),
            "unresolved_tickets": [_feedback_dict(ticket, ticket_names) for ticket in shown_tickets],
        }
        return _pack(
            True, tool, data,
            f"本期投诉反馈 {len(in_period)} 条，未解决 {len(unresolved)} 条，"
            f"其中超 3 天未决 {len(overdue)} 条",
        )

    return _execute(tool, handler)


def _nl_result_brief(result: object) -> str:
    """从自然语言指令的执行结果中提炼一段不超过 60 字的中文摘要。"""
    if isinstance(result, list):
        return f"共 {len(result)} 条记录"
    if isinstance(result, dict):
        for key in ("content", "solution"):
            value = result.get(key)
            if isinstance(value, str) and value.strip():
                text = value.strip().replace("\n", " ")
                return text[:60] + ("…" if len(text) > 60 else "")
        status = result.get("status")
        if isinstance(status, str) and status:
            return f"当前状态 {status}"
        return f"返回 {len(result)} 个字段"
    if result is None:
        return "没有更多明细"
    return str(result)[:60]
