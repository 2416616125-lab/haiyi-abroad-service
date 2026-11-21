"""智能助手代理：把浏览器对话转发到对应的 Dify 应用。

设计原因：

1. Dify 应用密钥只保存在服务端（`backend/.env`），浏览器拿不到，避免泄露。
2. 学员/员工登录后，账号（学号/工号）由服务端自动注入应用输入参数，
   用户不必再在对话里重复报一遍身份。
3. 未登录访客走客户咨询助手；已登录学员走学生助手；其余员工走员工助手。
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import DIFY_API_BASE, DIFY_APP_KEYS, DIFY_TIMEOUT_SECONDS
from app.core.permissions import _bearer
from app.core.security import hash_session_token
from app.database.connection import get_db
from app.models.auth import StudentProfile, User, UserSession
from app.models.student import ConversationLog
from app.services import psych_service

router = APIRouter(prefix="/api/assistant", tags=["assistant"])

logger = logging.getLogger(__name__)

APP_LABELS = {
    "customer": "客户咨询助手",
    "student": "学生助手",
    "employee": "员工助手",
}


class ChatRequest(BaseModel):
    """一次对话请求。"""

    message: str = Field(min_length=1, max_length=2000)
    conversation_id: str | None = Field(default=None, description="沿用会话时传入")
    app: str | None = Field(default=None, description="指定应用，留空按登录身份自动选择")


class ChatResponse(BaseModel):
    """对话结果。"""

    answer: str
    conversation_id: str
    message_id: str | None = None
    app: str
    app_label: str
    # 学员对话被后端判定为高危时回传 HIGH，前端据此弹出关心学员的提示框；
    # 其余情况为 None，不影响客户/员工助手。
    risk_level: str | None = None


def _current_user_optional(
    credentials=Depends(_bearer),
    db: Session = Depends(get_db),
) -> User | None:
    """取当前登录用户；未登录或令牌失效时返回 None（访客可继续使用客户助手）。"""
    if credentials is None or credentials.scheme.lower() != "bearer":
        return None

    session = db.scalar(
        select(UserSession).where(
            UserSession.token_hash == hash_session_token(credentials.credentials),
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > datetime.utcnow(),
        )
    )
    if session is None:
        return None
    user = db.get(User, session.user_id)
    if user is None or user.status != "ACTIVE":
        return None
    return user


def _pick_app(user: User | None, requested: str | None) -> str:
    """按登录身份选择应用。

    - 访客只能用客户助手；
    - 学员只能用学生助手（客户助手是对外公开的，访客信息，学员也可看）；
    - 员工只能用员工助手。
    显式指定 app 时也会校验角色，避免学员借前端参数调到员工助手。
    """
    if user is None:
        if requested and requested != "customer":
            raise HTTPException(status_code=403, detail="请先登录后再使用该助手")
        return "customer"

    own = "student" if user.user_type == "STUDENT" else "employee"
    if not requested or requested not in DIFY_APP_KEYS:
        return own
    if requested in ("student", "employee") and requested != own:
        raise HTTPException(status_code=403, detail="当前账号无权使用该助手")
    return requested


def _build_inputs(app: str, user: User | None) -> dict[str, Any]:
    """把登录身份作为应用输入参数传给 Dify，避免用户重复报学号/工号。"""
    if app == "student" and user is not None:
        return {"student_username": user.username}
    if app == "employee" and user is not None:
        return {"employee_username": user.username}
    return {}


def _call_dify(app: str, payload: dict[str, Any]) -> dict[str, Any]:
    """调用 Dify 对话接口，返回解析后的 JSON。"""
    api_key = DIFY_APP_KEYS.get(app) or ""
    if not api_key:
        logger.error("assistant app not configured: app=%s (检查 backend/.env 的 DIFY_APP_%s_KEY)", app, app.upper())
        raise HTTPException(status_code=503, detail="智能助手暂时不可用，请稍后再试")

    url = f"{DIFY_API_BASE}/chat-messages"
    request = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), method="POST")
    request.add_header("Content-Type", "application/json")
    request.add_header("Authorization", f"Bearer {api_key}")
    try:
        with urllib.request.urlopen(request, timeout=DIFY_TIMEOUT_SECONDS) as response:
            return json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        try:
            message = json.loads(detail).get("message") or detail
        except json.JSONDecodeError:
            message = detail
        # Dify 的报错会带节点变量名、接口路径这类内部信息，只留在服务端日志，
        # 前端只看到一句人话，避免把技术细节暴露给用户。
        logger.warning("assistant chat failed: app=%s status=%s error=%s", app, exc.code, message[:500])
        raise HTTPException(
            status_code=502,
            detail="智能助手暂时没能回答，请稍后再试，或直接联系顾问老师",
        ) from exc
    except urllib.error.URLError as exc:
        logger.warning("assistant unreachable: app=%s base=%s error=%s", app, DIFY_API_BASE, exc)
        raise HTTPException(
            status_code=502,
            detail="智能助手暂时不可用，请稍后再试",
        ) from exc


STUDENT_CRISIS_REPLY = (
    "看到你这么说，我先不聊别的。你现在的状态我很在意，已经把这件事转给班主任，"
    "他/她会尽快来找你，和你一起想办法。\n\n"
    "如果此刻特别难受，先离手边危险的东西远一点，去有人的地方坐一会儿；"
    "也可以拨打当地心理援助热线，或者找一位你信任的老师说说话。"
    "不用一个人扛着，这不是你的错。"
)


def _guard_student_crisis(db: Session, user: User, message: str):
    """学员对话里的高危表达先由后端拦下。

    Dify 的问题分类把「我想开煤气罐」理解成办理燃气开户，回了一段办事指南，
    这类语义错位交给对话模型兜不住。所以在转发之前先做一次规则 + LLM 复核：
    判定高危就落库建预警，并直接返回安全的关怀话术，不再交给对话模型自由发挥。
    """
    profile = db.scalar(select(StudentProfile).where(
        StudentProfile.user_id == user.id,
        StudentProfile.is_deleted.is_(False),
    ))
    if profile is None:
        return None

    result = psych_service.evaluate_text(message)
    if result.risk_level != "HIGH":
        return None

    psych_service.record_emotion_assessment(
        db, user_id=user.id, student_id=profile.id, text=message, result=result
    )
    logger.info("student crisis intercepted: user=%s score=%s", user.username, result.score)
    return STUDENT_CRISIS_REPLY


def _log_customer_turn(
    db: Session,
    user: User | None,
    conversation_id: str,
    message: str,
    answer: str,
) -> None:
    """把客户对话按会话留档。

    留资时后台只能看到姓名和电话，顾问回访前不知道客户聊过什么；这里把每一轮
    客户原话落库，留资工具再用会话编号回查，拼成「孩子画像」写进线索背景。
    失败不影响对话本身，只记一条服务端日志。
    """
    if not conversation_id:
        return
    try:
        db.add(ConversationLog(
            user_id=user.id if user is not None else None,
            session_id=conversation_id,
            agent_type="CUSTOMER",
            user_input=message[:2000],
            ai_output=(answer or "")[:2000],
        ))
        db.commit()
    except Exception as exc:  # noqa: BLE001 - 留档失败不能打断对话
        db.rollback()
        logger.warning("customer conversation log failed: %s", exc)


@router.get("/status", summary="助手可用状态与当前身份对应的应用")
def assistant_status(user: User | None = Depends(_current_user_optional)) -> dict[str, Any]:
    """前端用它决定显示哪个助手、是否需要引导登录。"""
    app = _pick_app(user, None)
    return {
        "enabled": bool(DIFY_APP_KEYS.get(app)),
        "app": app,
        "app_label": APP_LABELS[app],
        "identity": user.username if user else None,
        "user_type": user.user_type if user else None,
        "configured": {name: bool(key) for name, key in DIFY_APP_KEYS.items()},
    }


@router.post("/chat", response_model=ChatResponse, summary="与智能助手对话")
def assistant_chat(
    body: ChatRequest,
    user: User | None = Depends(_current_user_optional),
    db: Session = Depends(get_db),
) -> ChatResponse:
    """转发一次对话到 Dify，并把会话编号回传给前端保存。"""
    app = _pick_app(user, body.app)

    # 学员的高危表达不交给对话模型：先落库建预警，再给固定但温和的回应。
    if app == "student" and user is not None:
        crisis_reply = _guard_student_crisis(db, user, body.message)
        if crisis_reply:
            return ChatResponse(
                answer=crisis_reply,
                conversation_id=body.conversation_id or "",
                message_id=None,
                app=app,
                app_label=APP_LABELS[app],
                risk_level="HIGH",
            )
    payload: dict[str, Any] = {
        "inputs": _build_inputs(app, user),
        "query": body.message,
        "response_mode": "blocking",
        "user": user.username if user else "guest",
    }
    if body.conversation_id:
        payload["conversation_id"] = body.conversation_id

    result = _call_dify(app, payload)
    answer = (result.get("answer") or "").strip()
    if not answer:
        raise HTTPException(status_code=502, detail="智能助手没有返回内容，请稍后重试")
    conversation_id = result.get("conversation_id") or body.conversation_id or ""
    if app == "customer":
        # 客户对话留档：顾问回访前能看到客户说过什么，留资时也能拼出孩子画像。
        _log_customer_turn(db, user, conversation_id, body.message, answer)
    return ChatResponse(
        answer=answer,
        conversation_id=conversation_id,
        message_id=result.get("message_id"),
        app=app,
        app_label=APP_LABELS[app],
    )
