"""活动管理与报名业务服务。"""

import json
import re
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.admin import AuditLog
from app.models.auth import User
from app.models.event import EventLecture, EventRegistration

_SHANGHAI = ZoneInfo("Asia/Shanghai")

_ORDINAL_RE = re.compile(r"第\s*([0-9]+|[一二三四五六七八九十])\s*(?:场|个|次|项)")
_CN_NUMERALS = {
    "一": 1, "二": 2, "三": 3, "四": 4, "五": 5,
    "六": 6, "七": 7, "八": 8, "九": 9, "十": 10,
}


def _now_local() -> datetime:
    """当前本地时间（不带时区），与活动时间的存储口径一致，便于直接比较。"""
    return datetime.now(_SHANGHAI).replace(tzinfo=None)


def parse_event_ordinal(text: str) -> int | None:
    """从客户原话里解析场次序号，例如「第三场活动」「第3个讲座」。

    客户常按助手列出的顺序说「第三场」，而不是系统编号；这类表达必须按
    「已发布活动按时间升序」的同一口径换算，才能对上同一场活动。
    """
    match = _ORDINAL_RE.search(text or "")
    if match is None:
        return None
    raw = match.group(1)
    if raw.isdigit():
        return int(raw)
    return _CN_NUMERALS.get(raw)


def is_open_for_signup(event: EventLecture | None) -> bool:
    """判断一场活动当前是否可接受报名（已发布、未删除、尚未开始）。"""
    if event is None or event.is_deleted:
        return False
    if event.status != "PUBLISHED":
        return False
    return event.start_time is None or event.start_time > _now_local()


def list_public_events(db: Session, *, event_type: str | None, keyword: str | None):
    """只查询「已发布且还没开始」的活动，按时间升序返回。

    过期活动即使被后台留在已发布状态，也不该出现在客户的报名选择里。
    """
    statement = select(EventLecture).where(
        EventLecture.status == "PUBLISHED",
        EventLecture.is_deleted.is_(False),
        EventLecture.start_time >= _now_local(),
    )
    if event_type:
        statement = statement.where(EventLecture.event_type == event_type)
    if keyword:
        statement = statement.where(
            or_(EventLecture.event_name.contains(keyword), EventLecture.description.contains(keyword))
        )
    return list(db.scalars(statement.order_by(EventLecture.start_time.asc())).all())


def find_open_event(db: Session, keyword: str) -> EventLecture | None:
    """按名称/场次序号模糊匹配一场可报名的活动，匹配不到或多场时取最近的一场。

    客户在对话里报的是「德国双元制项目线上说明会」这种名称，或者是「第三场活动」
    这种按列表顺序的指代，不能要求他们说编号；这里优先整名匹配，再认场次序号，
    最后退回按字面包含与字面重合度。
    """
    text = (keyword or "").strip()
    if not text:
        return None
    candidates = list_public_events(db, event_type=None, keyword=None)
    if not candidates:
        return None
    exact = [item for item in candidates if item.event_name == text]
    if exact:
        return exact[0]
    # 「第三场活动」按助手展示的顺序对齐到时间升序的第 3 场。
    ordinal = parse_event_ordinal(text)
    if ordinal is not None and 1 <= ordinal <= len(candidates):
        return candidates[ordinal - 1]
    partial = [item for item in candidates if text in (item.event_name or "") or (item.event_name or "") in text]
    if partial:
        return partial[0]
    # 名称不一致时退一步：取与关键词重合字数最多的一场。
    best, best_score = None, 0
    for item in candidates:
        score = len(set(text) & set(item.event_name or ""))
        if score > best_score:
            best, best_score = item, score
    return best if best_score >= 4 else None


def resolve_signup_event(
    db: Session,
    *,
    event_id: int | None = None,
    event_name: str | None = None,
    query: str | None = None,
) -> tuple[EventLecture | None, bool]:
    """定位要报名的活动，返回 (活动, 是否按名称/原话兜底)。

    对话层有时会把「第三场活动」误当成编号 3 传给后端，而 3 号可能是一场草稿
    测试场次；编号对不上可报名活动时，不能直接回「未开放报名」，要按名称或
    客户原话重新找一场，否则客户明明说了场次也报不上名。
    """
    if event_id is not None:
        event = db.get(EventLecture, event_id)
        if is_open_for_signup(event):
            return event, False
    for text in (event_name, query):
        if (text or "").strip():
            matched = find_open_event(db, text)
            if matched is not None:
                return matched, True
    return None, False


def get_public_event(db: Session, event_id: int) -> EventLecture:
    """读取一条已发布活动并返回 ORM 对象；不存在或未发布时抛 404。"""
    event = db.scalar(select(EventLecture).where(
        EventLecture.id == event_id,
        EventLecture.status == "PUBLISHED",
        EventLecture.is_deleted.is_(False),
    ))
    if event is None:
        raise HTTPException(status_code=404, detail="活动不存在或尚未发布")
    return event


def register_customer(
    db: Session,
    *,
    event_id: int,
    customer_name: str,
    contact_phone: str,
) -> dict:
    """校验活动、阻止重复报名并原子占位；成功返回含报名编号、活动名和时间的回执字典。"""
    event = db.get(EventLecture, event_id)
    if event is None or event.is_deleted:
        raise HTTPException(status_code=404, detail="活动不存在")
    if event.status != "PUBLISHED":
        raise HTTPException(status_code=400, detail="当前活动未开放报名")
    # 已开始（含已结束）的活动不再接受报名，避免迟到报名把名额和到场统计带偏。
    if not is_open_for_signup(event):
        raise HTTPException(status_code=400, detail="该活动已经开始或已结束，无法报名")

    normalized_phone = "".join(char for char in contact_phone if char.isdigit() or char == "+")
    if sum(char.isdigit() for char in normalized_phone) < 6:
        raise HTTPException(status_code=422, detail="请填写有效的联系电话")

    # 同一手机号在同一活动下只留一条记录：唯一约束对已删除/已取消的记录同样生效，
    # 因此这里把旧记录「复活」而不是插新行；仍在有效期内的报名则直接拒绝。
    existing = db.scalar(select(EventRegistration).where(
        EventRegistration.event_id == event.id,
        EventRegistration.contact_phone == normalized_phone,
    ))
    if existing is not None and not existing.is_deleted and existing.status in ("REGISTERED", "ATTENDED"):
        raise HTTPException(status_code=409, detail="该联系方式已报名此活动，无需重复提交")
    if existing is not None:
        registration = existing
        registration.is_deleted = False
        registration.deleted_at = None
        registration.customer_name = customer_name.strip()
        registration.status = "REGISTERED"
    else:
        registration = EventRegistration(
            event_id=event.id,
            customer_name=customer_name.strip(),
            contact_phone=normalized_phone,
            status="REGISTERED",
        )
        db.add(registration)
    try:
        # flush 会先让数据库检查唯一约束，但此时事务尚未提交；重复报名会进入异常分支。
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="该联系方式已报名此活动") from None

    capacity_condition = or_(
        EventLecture.max_participants.is_(None),
        EventLecture.current_participants < EventLecture.max_participants,
    )
    result = db.execute(
        # 用带条件的单条更新原子占用名额，防止并发报名把人数加过上限。
        update(EventLecture)
        .where(
            EventLecture.id == event.id,
            EventLecture.status == "PUBLISHED",
            capacity_condition,
        )
        .values(
            current_participants=EventLecture.current_participants + 1,
            updated_at=datetime.utcnow(),
        )
    )
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=400, detail="活动名额已满或报名已关闭")

    db.add(AuditLog(
        actor_user_id=None,
        action="CUSTOMER_EVENT_REGISTRATION",
        resource_type="event_registration",
        resource_id=str(registration.id),
        reason="客户报名活动",
    ))
    db.commit()
    db.refresh(registration)
    return {
        "registration_id": registration.id,
        "event_id": event.id,
        "event_name": event.event_name,
        "event_start_time": event.start_time,
        "event_location": event.location,
        "customer_name": registration.customer_name,
        "status": registration.status,
        # 时间统一由响应层换算，这里给原始值即可。
        "created_at": registration.created_at,
    }



def list_all_events(
    db: Session,
    *,
    event_name: str | None = None,
    event_type: str | None = None,
    start_date=None,
    location: str | None = None,
    status: str | None = None,
    only_deleted: bool = False,
):
    """按活动名称/类型/开始日期/地点/状态筛选后台活动，按开始时间倒序返回。"""
    statement = select(EventLecture).where(
        EventLecture.is_deleted.is_(True) if only_deleted else EventLecture.is_deleted.is_(False)
    )
    if event_name:
        statement = statement.where(EventLecture.event_name.contains(event_name))
    if event_type:
        statement = statement.where(EventLecture.event_type == event_type)
    if start_date is not None:
        day_start = datetime.combine(start_date, time.min)
        statement = statement.where(EventLecture.start_time >= day_start)
        statement = statement.where(EventLecture.start_time < day_start + timedelta(days=1))
    if location:
        statement = statement.where(EventLecture.location.contains(location))
    if status:
        statement = statement.where(EventLecture.status == status)
    return list(db.scalars(statement.order_by(EventLecture.start_time.desc())).all())


def create_event(db: Session, admin: User, values: dict) -> EventLecture:
    """创建活动、初始化报名人数并记录审计，返回新活动对象。"""
    event = EventLecture(**values, current_participants=0)
    db.add(event)
    db.flush()
    db.add(AuditLog(
        actor_user_id=admin.id,
        action="CREATE_EVENT",
        resource_type="event_lecture",
        resource_id=str(event.id),
        reason="管理员创建活动",
    ))
    db.commit()
    db.refresh(event)
    return event


def update_event(db: Session, admin: User, event_id: int, changes: dict) -> EventLecture:
    """校验并更新活动字段、记录变更前后信息，返回更新后的活动对象。"""
    event = db.get(EventLecture, event_id)
    if event is None or event.is_deleted:
        raise HTTPException(status_code=404, detail="活动不存在")
    if not changes:
        raise HTTPException(status_code=422, detail="请至少提供一个需要更新的字段")
    if (
        "max_participants" in changes
        and changes["max_participants"] is not None
        and changes["max_participants"] < event.current_participants
    ):
        raise HTTPException(status_code=400, detail="最大人数不能小于当前已报名人数")

    old_values = {key: getattr(event, key) for key in changes}
    for key, value in changes.items():
        setattr(event, key, value)
    event.updated_at = datetime.utcnow()
    db.add(AuditLog(
        actor_user_id=admin.id,
        action="UPDATE_EVENT",
        resource_type="event_lecture",
        resource_id=str(event.id),
        reason="管理员更新活动信息",
        details_json=json.dumps(
            {
                "fields": list(changes),
                "old_values": {
                    key: value.isoformat() if isinstance(value, datetime) else value
                    for key, value in old_values.items()
                },
            },
            ensure_ascii=False,
        ),
    ))
    db.commit()
    db.refresh(event)
    return event


def list_registrations(db: Session, *, event_id: int | None):
    """查询所有或指定活动的报名记录，按报名时间倒序返回列表。"""
    statement = select(EventRegistration)
    if event_id is not None:
        statement = statement.where(EventRegistration.event_id == event_id)
    return list(db.scalars(statement.order_by(EventRegistration.created_at.desc())).all())
