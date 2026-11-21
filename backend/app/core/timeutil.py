"""时间口径统一：库里存 UTC，对外一律给北京时间。

数据库的 created_at / updated_at 这类字段由 `CURRENT_TIMESTAMP` 或 `utcnow()` 写入，
都是不带时区的 UTC。前端直接截取字符串就会比真实时间早 8 小时（凌晨三点提交的错觉）。
这里在响应出口统一换算一次，页面、导出、对话话术就不必各自处理。

业务时间（请假起止、活动开始时间、日报日期、下次跟进）是用户填写的本地时间，
不在换算范围内，否则会被推后 8 小时。
"""

from datetime import datetime, timezone
from zoneinfo import ZoneInfo

SHANGHAI = ZoneInfo("Asia/Shanghai")

# 由系统写入的时间字段：存的是 UTC，对外要换成北京时间。
SYSTEM_TIME_FIELDS = frozenset({
    "created_at",
    "updated_at",
    "deleted_at",
    "approved_at",
    "assigned_at",
    "granted_at",
    "expires_at",
    "ended_at",
    "follow_up_at",
    "last_interaction_at",
    "occurred_at",
    "registered_at",
    "leaves_viewed_at",
    "feedback_viewed_at",
    "last_login_at",
    "viewed_at",
    "submitted_at",
    "resolved_at",
})


def to_local(value: datetime | None) -> datetime | None:
    """把 naive UTC 转成 naive 北京时间；带时区的先归一再转。"""
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(SHANGHAI).replace(tzinfo=None)


def now_local() -> datetime:
    """当前北京时间（不带时区），用于需要显式比较的场合。"""
    return datetime.now(SHANGHAI).replace(tzinfo=None)


def _shift(value):
    """单个值换算：字符串解析失败就原样返回，不要因为一个脏数据打断整个响应。"""
    if isinstance(value, datetime):
        # 走到这里说明是导出链路（JSON 里已经被转成字符串了），
        # 表格里用「2026-11-18 11:46」比 ISO 的 T 更好读。
        moment, style = value, "space"
    elif isinstance(value, str):
        try:
            moment = datetime.fromisoformat(value)
        except ValueError:
            return value
        # 助手话术里的时间是「2026-11-20 09:30」这种空格格式，
        # 换算后保持原样，免得回复里突然冒出 T 和微秒。
        style = "iso" if "T" in value else "space"
    else:
        return value
    local = to_local(moment)
    if style == "space":
        return local.strftime("%Y-%m-%d %H:%M")
    return local.isoformat()


def localize_timestamps(node):
    """就地递归，把系统时间字段换算成北京时间，返回同一个对象。"""
    if isinstance(node, dict):
        for key, value in node.items():
            if key in SYSTEM_TIME_FIELDS:
                node[key] = _shift(value)
            elif isinstance(value, (dict, list)):
                localize_timestamps(value)
    elif isinstance(node, list):
        for item in node:
            if isinstance(item, (dict, list)):
                localize_timestamps(item)
    return node
