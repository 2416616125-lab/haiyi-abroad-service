"""学生请假业务规则和自然语言时间兜底解析。"""

import re
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import HTTPException

SHANGHAI = ZoneInfo("Asia/Shanghai")


def _cn_number(value: str) -> int | None:
    """把常见中文整数（零至九十九）或阿拉伯数字文本转成整数。

    返回解析出的 ``int``；遇到不支持的写法时返回 ``None``。
    """
    if value.isdigit():
        return int(value)
    digits = {"零": 0, "〇": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4,
            "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
    if value == "十":
        return 10
    if "十" in value:
        left, _, right = value.partition("十")
        tens = 1 if left == "" else digits.get(left)
        ones = 0 if right == "" else digits.get(right)
        if tens is not None and ones is not None:
            return tens * 10 + ones
    return digits.get(value)


_WEEKDAY_INDEX = {"一": 0, "二": 1, "三": 2, "四": 3, "五": 4, "六": 5, "日": 6, "天": 6}


def _extract_dates(reason: str, today: date) -> list[tuple[int, date]]:
    """提取事由中的相对日期、中文日期和星期表达，返回按文本顺序排列的日期。"""
    found: list[tuple[int, date]] = []
    for word, offset in (("今天", 0), ("明天", 1), ("后天", 2)):
        for match in re.finditer(word, reason):
            found.append((match.start(), today + timedelta(days=offset)))

    patterns = [
        re.compile(r"(?<!\d)(20\d{2})\s*[年/-]\s*(\d{1,2})\s*[月/-]\s*(\d{1,2})\s*日?"),
        re.compile(r"(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*日"),
    ]
    occupied: list[tuple[int, int]] = []
    for pattern_index, pattern in enumerate(patterns):
        for match in pattern.finditer(reason):
            if any(match.start() < end and match.end() > start for start, end in occupied):
                continue
            try:
                if pattern_index == 0:
                    year, month, day = map(int, match.groups())
                else:
                    month, day = map(int, match.groups())
                    year = today.year
                found.append((match.start(), date(year, month, day)))
                occupied.append((match.start(), match.end()))
                # “11 月 24 日到 25 日”这类省略月份的范围表达，补出结束日期。
                if pattern_index == 1:
                    tail = re.match(r"\s*(?:到|至|~|—|-)\s*(\d{1,2})\s*日", reason[match.end():])
                    if tail:
                        try:
                            found.append((match.end() + tail.start(1), date(year, month, int(tail.group(1)))))
                        except ValueError:
                            pass
            except ValueError:
                # 日期文本格式正确但日历日期无效时，忽略并在下方提示补充。
                continue

    # 星期表达：下周一 / 本周五 / 周一。学生口语里很常见，模型往往抽不出完整日期，
    # 这里直接按上海时区把“下周”“本周”“本周几”换算成具体日期。
    weekday_pattern = re.compile(r"(?:(下|本|这)\s*)?周\s*([一二三四五六日天])")
    monday = today - timedelta(days=today.weekday())
    for match in weekday_pattern.finditer(reason):
        # “周末”这类泛称不在支持范围，保留给人工追问。
        if reason[match.end():match.end() + 1] == "末":
            continue
        prefix, day_char = match.group(1), match.group(2)
        index = _WEEKDAY_INDEX.get(day_char)
        if index is None:
            continue
        if prefix == "下":
            target = monday + timedelta(days=7 + index)
        elif prefix in ("本", "这"):
            target = monday + timedelta(days=index)
        else:
            # 没写前缀时，接在上一个已识别日期之后找最近的那一天，
            # 这样“下周一和周二”能正确得到连续两天。
            earlier = [item for item in found if item[0] < match.start()]
            base = max((item[1] for item in earlier), default=today)
            delta = (index - base.weekday()) % 7
            target = base + timedelta(days=delta)
        found.append((match.start(), target))

    found.sort(key=lambda item: item[0])
    # 同一日期可能同时被关键词和日期格式识别，去掉相邻重复值。
    result: list[tuple[int, date]] = []
    for item in found:
        if not result or result[-1][1] != item[1]:
            result.append(item)
    return result


def _duration_from_reason(reason: str) -> float | None:
    """提取事由中的半天或若干天；返回 None 表示按一天处理。"""
    if "半天" in reason:
        return 0.5
    # “周一两天”里的“一两”会被误读成数字，星期后面紧跟的数字不参与天数解析。
    match = re.search(r"(?<!周)([零〇一二两三四五六七八九十\d]+)\s*天", reason)
    if not match:
        return None
    days = _cn_number(match.group(1))
    if days is None or days < 1 or days > 60:
        raise HTTPException(status_code=422, detail="请假天数需为 1 到 60 天")
    return float(days)


def _start_time_of_day(reason: str) -> time | None:
    """从「上午/下午/晚上」这类说法推断开始时刻；未提到时返回 None。"""
    if "下午" in reason or "午后" in reason:
        return time(14, 0)
    if "晚上" in reason:
        return time(19, 0)
    if "上午" in reason or "早上" in reason or "早晨" in reason:
        return time(9, 0)
    return None


def _half_day_end(start_dt: datetime, reason: str) -> datetime:
    """半天的结束时间：下午从 14:00 到 18:00，上午从 09:00 到 12:00。"""
    if "下午" in reason or "午后" in reason:
        return datetime.combine(start_dt.date(), time(18, 0))
    if "上午" in reason or "早上" in reason or "早晨" in reason:
        return datetime.combine(start_dt.date(), time(12, 0))
    return start_dt + timedelta(hours=4)


def _end_from_start(start_dt: datetime, reason: str, duration_days: float | None = None) -> datetime:
    """按请假时长计算并返回结束 ``datetime``；整天结束时间设为最后一天 18:00。

    半天按开始时间后 4 小时计算；未识别天数时按 1 天处理。
    """
    duration = _duration_from_reason(reason) if duration_days is None else duration_days
    if duration == 0.5:
        return _half_day_end(start_dt, reason)
    whole_days = int(duration) if duration is not None else 1
    final_date = start_dt.date() + timedelta(days=whole_days - 1)
    return datetime.combine(final_date, time(18, 0))


def parse_leave_times(reason: str, now: datetime | None = None) -> tuple[datetime, datetime]:
    """从请假事由解析请假开始和结束时间。

    返回 ``(start_datetime, end_datetime)`` 元组，时间按中国时区语义处理；
    事由未写明日期、日期已过去或起止顺序不合法时抛出 HTTP 422，要求调用者补充信息。
    """
    # 先统一到中国时区，再识别“今天/明天/具体日期”，避免服务器时区影响结果。
    local_now = now.astimezone(SHANGHAI) if now and now.tzinfo else (now.replace(tzinfo=SHANGHAI) if now else datetime.now(SHANGHAI))
    dates = _extract_dates(reason, local_now.date())
    if not dates:
        # 日期不明确时要求用户补充，不能悄悄猜一个时间并写入业务数据。
        raise HTTPException(status_code=422, detail="无法从请假事由识别日期，请补充开始时间或写明今天、明天、后天或具体日期")

    start_date = dates[0][1]
    # 只写“10 月 1 日”这类没有年份的日期时，模型可能给出今年已过去的日期，
    # 直接拒绝并提示写全年份，避免把请假补到几个月前。
    if start_date < local_now.date():
        raise HTTPException(
            status_code=422,
            detail=f"请假开始日期 {start_date.isoformat()} 已经过去，请说明今天或之后的日期；跨年请写全年份",
        )
    # 「今天下午半天」要从 14:00 开始、18:00 结束；只写「半天」而没提时段时按上午处理。
    start_dt = datetime.combine(start_date, _start_time_of_day(reason) or time(9, 0))
    duration = _duration_from_reason(reason)
    if len(dates) >= 2:
        end_date = dates[1][1]
        if end_date < start_date:
            raise HTTPException(status_code=422, detail="请假结束日期不能早于开始日期")
        end_dt = datetime.combine(end_date, time(18, 0))
        if duration == 0.5:
            end_dt = _half_day_end(start_dt, reason)
    else:
        end_dt = _end_from_start(start_dt, reason, duration)
    validate_leave_window(start_dt, end_dt, now=local_now)
    return start_dt, end_dt


def validate_leave_window(start_time: datetime, end_time: datetime, now: datetime | None = None) -> None:
    """校验请假区间是否可受理，不合法时抛 HTTP 422。

    - 结束时间必须晚于开始时间；
    - 开始日期不能早于今天（不接受事后补录，避免统计口径失真）；
    - 单次请假不超过 60 天，超过时要求分次申请或走线下流程。
    """
    if end_time <= start_time:
        raise HTTPException(status_code=422, detail="请假结束时间必须晚于开始时间")
    local_now = now.astimezone(SHANGHAI) if now and now.tzinfo else (now or datetime.now(SHANGHAI))
    if start_time.date() < local_now.date():
        raise HTTPException(
            status_code=422,
            detail=f"请假开始日期 {start_time.date().isoformat()} 已经过去，请选择今天或之后的日期",
        )
    if (end_time.date() - start_time.date()).days > 60:
        raise HTTPException(status_code=422, detail="单次请假不能超过 60 天，请缩短区间或联系班主任说明情况")


def calculate_leave_end(start_dt: datetime, reason: str) -> datetime:
    """根据开始时间和事由中的时长推算结束时间。

    返回计算出的结束 ``datetime``，供请求只提供开始时间时补全请假区间。
    """
    return _end_from_start(start_dt, reason)


def normalize_datetime(value: datetime) -> datetime:
    """将带时区时间转换为中国标准时间，并移除时区信息以兼容 SQLite。

    返回规范化后的 ``datetime``；输入本身没有时区时原样返回。
    """
    if value.tzinfo is None:
        return value
    return value.astimezone(SHANGHAI).replace(tzinfo=None)


_LEAVE_STATUS_LABEL = {"PENDING": "待审批", "APPROVED": "已通过", "CANCELLED": "已撤回"}


def normalize_leave_span(
    start_time: datetime, end_time: datetime, reason: str | None = None
) -> tuple[datetime, datetime]:
    """把「只给到日期」的起止时间收敛成可比较的区间。

    模型常把「明天一天假」写成 start=20 号 00:00、end=21 号 00:00（后者按“不含当天”
    的习惯给出），直接沿用会多算一天，还会和 21 号已有申请误判冲突。因此结束时间为
    零点时，先看事由里写了几天：写了 N 天就收在“开始日 + N-1 天”18:00；没写天数时
    按“到该日期为止”处理，收回前一天 18:00（同日则当天 18:00）。
    """
    if start_time.time() == time(0, 0):
        start_time = start_time.replace(hour=9)
    if end_time.time() == time(0, 0):
        days = _duration_from_reason(reason) if reason else None
        if days is not None and days >= 1:
            final_date = start_time.date() + timedelta(days=int(days) - 1)
            end_time = datetime.combine(final_date, time(18, 0))
        elif end_time.date() > start_time.date():
            end_time = datetime.combine(end_time.date() - timedelta(days=1), time(18, 0))
        else:
            end_time = end_time.replace(hour=18)
    return start_time, end_time


def _leave_overlaps(row, start_time: datetime, end_time: datetime) -> tuple[bool, str]:
    """判断已有请假与本次申请的关系：返回 (是否冲突, 原因说明)。"""
    if row.start_time < end_time and row.end_time > start_time:
        return True, "与这次申请的时间重叠"
    # 同一天只保留一条申请：上午请完下午再请也算重复，先撤回再重提。
    if row.start_time.date() == start_time.date() or row.end_time.date() == end_time.date():
        return True, "同一天已有一条请假"
    return False, ""


def ensure_no_leave_conflict(
    db, student_id: int, start_time: datetime, end_time: datetime, exclude_id: int | None = None
) -> None:
    """同一学员的请假不能重复或重叠，冲突时抛 409 并说明已有记录的实际区间。"""
    from sqlalchemy import select

    from app.models.student import StudentAdminService

    statement = select(StudentAdminService).where(
        StudentAdminService.student_id == student_id,
        StudentAdminService.service_type == "LEAVE",
        StudentAdminService.status.in_(("PENDING", "APPROVED")),
        StudentAdminService.start_time.is_not(None),
        StudentAdminService.end_time.is_not(None),
    )
    if exclude_id is not None:
        statement = statement.where(StudentAdminService.id != exclude_id)
    for row in db.scalars(statement).all():
        conflict, why = _leave_overlaps(row, start_time, end_time)
        if not conflict:
            continue
        label = _LEAVE_STATUS_LABEL.get(row.status, row.status)
        raise HTTPException(
            status_code=409,
            detail=(
                f"{why}：{row.start_time:%Y-%m-%d %H:%M} 至 {row.end_time:%Y-%m-%d %H:%M}"
                f"（{label}）；本次申请为 {start_time:%Y-%m-%d %H:%M} 至 {end_time:%Y-%m-%d %H:%M}。"
                "如需调整请先撤回原申请，或直接联系班主任"
            ),
        )


def find_recent_duplicate(db, student_id: int, start_time: datetime, end_time: datetime):
    """找出刚刚提交过的同一条请假，用于幂等返回。

    助手链路可能在一次对话里重复调用工具：第一次已经写入成功，第二次再来时
    按冲突拒绝会让学员误以为没提交上，所以同一区间、30 分钟内重复的待审批记录
    直接返回原记录。
    """
    from sqlalchemy import select

    from app.models.student import StudentAdminService

    now = datetime.utcnow()
    rows = db.scalars(select(StudentAdminService).where(
        StudentAdminService.student_id == student_id,
        StudentAdminService.service_type == "LEAVE",
        StudentAdminService.status == "PENDING",
        StudentAdminService.start_time.is_not(None),
        StudentAdminService.end_time.is_not(None),
    ).order_by(StudentAdminService.created_at.desc())).all()
    for row in rows:
        if row.created_at is None or (now - row.created_at).total_seconds() > 30 * 60:
            continue
        if abs((row.start_time - start_time).total_seconds()) <= 60 and abs((row.end_time - end_time).total_seconds()) <= 60:
            return row
    return None


def cancel_leave_request(db, student_id: int, leave_id: int):
    """学员撤回自己尚未审批的请假；已审批的需由班主任处理，返回更新后的记录。"""
    from sqlalchemy import select

    from app.models.student import StudentAdminService

    record = db.scalar(select(StudentAdminService).where(
        StudentAdminService.id == leave_id,
        StudentAdminService.student_id == student_id,
        StudentAdminService.service_type == "LEAVE",
    ))
    if record is None:
        raise HTTPException(status_code=404, detail="请假记录不存在")
    if record.status == "CANCELLED":
        raise HTTPException(status_code=409, detail="该请假已经撤回过了")
    if record.status != "PENDING":
        raise HTTPException(status_code=422, detail="已审批的请假不能自行撤回，请联系班主任处理")
    record.status = "CANCELLED"
    record.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(record)
    return record


def create_leave_request(db, student_id: int, start_time: datetime, end_time: datetime, reason: str):
    """创建并提交一条待审批请假记录。

    返回刷新后的 ``StudentAdminService`` ORM 对象；结束时间不晚于开始时间时抛出 HTTP 422。
    学生编号必须由路由从已登录用户档案取得，不能直接信任客户端传值。
    """
    from app.models.student import StudentAdminService

    # 所有入口（页面提交、智能体工具、后台补录）都走同一套区间校验，
    # 避免出现“结束早于开始”或“补录到上个月”的记录。
    start_time, end_time = normalize_leave_span(start_time, end_time, reason)
    validate_leave_window(start_time, end_time)
    duplicate = find_recent_duplicate(db, student_id, start_time, end_time)
    if duplicate is not None:
        return duplicate
    ensure_no_leave_conflict(db, student_id, start_time, end_time)
    record = StudentAdminService(
        student_id=student_id,
        service_type="LEAVE",
        start_time=start_time,
        end_time=end_time,
        reason=reason,
        status="PENDING",
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


def list_leave_requests(
    db,
    student_id: int,
    status_filter: str | None = None,
    keyword: str | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
):
    """查询指定学生自己的请假记录，支持状态、事由关键词与提交日期区间筛选。"""
    from sqlalchemy import select

    from app.models.student import StudentAdminService

    statement = select(StudentAdminService).where(
        StudentAdminService.student_id == student_id,
        StudentAdminService.service_type == "LEAVE",
    )
    if status_filter:
        statement = statement.where(StudentAdminService.status == status_filter)
    if keyword:
        statement = statement.where(StudentAdminService.reason.contains(keyword))
    if start_date is not None:
        statement = statement.where(
            StudentAdminService.created_at >= datetime.combine(start_date, time.min)
        )
    if end_date is not None:
        # 结束日期按整天算，23:59:59 之前提交的都要包含进来。
        statement = statement.where(
            StudentAdminService.created_at <= datetime.combine(end_date, time.max)
        )
    return list(db.scalars(statement.order_by(StudentAdminService.created_at.desc())).all())


def create_feedback_ticket(db, student_id: int, content: str, detail: str | None):
    """创建待处理反馈工单并提交事务，返回新工单对象。"""
    from app.models.student import StudentFeedbackTicket

    ticket = StudentFeedbackTicket(
        student_id=student_id,
        content=content,
        detail=detail,
        status="PENDING",
        is_notified=False,
    )
    db.add(ticket)
    db.commit()
    db.refresh(ticket)
    return ticket


def list_feedback_tickets(
    db,
    student_id: int,
    status_filter: str | None = None,
    keyword: str | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
):
    """查询指定学生自己的反馈工单，支持状态、内容关键词与提交日期区间筛选。"""
    from sqlalchemy import or_, select

    from app.models.student import StudentFeedbackTicket

    statement = select(StudentFeedbackTicket).where(
        StudentFeedbackTicket.student_id == student_id,
        # 被后台清理或删除的工单不再出现在学员列表里。
        StudentFeedbackTicket.is_deleted.is_(False),
    )
    if status_filter:
        statement = statement.where(StudentFeedbackTicket.status == status_filter)
    if keyword:
        # 概述和补充说明都参与匹配，学员常常只记得其中一处写过什么。
        statement = statement.where(or_(
            StudentFeedbackTicket.content.contains(keyword),
            StudentFeedbackTicket.detail.contains(keyword),
        ))
    if start_date is not None:
        statement = statement.where(
            StudentFeedbackTicket.created_at >= datetime.combine(start_date, time.min)
        )
    if end_date is not None:
        statement = statement.where(
            StudentFeedbackTicket.created_at <= datetime.combine(end_date, time.max)
        )
    return list(db.scalars(statement.order_by(StudentFeedbackTicket.created_at.desc())).all())


def list_student_scores(
    db,
    student_id: int,
    course_name: str | None = None,
    semester: str | None = None,
    min_score: float | None = None,
    max_score: float | None = None,
):
    """查询指定学生的成绩，支持课程/学期模糊匹配与分数区间筛选。"""
    from sqlalchemy import select

    from app.models.student import StudentScore

    statement = select(StudentScore).where(StudentScore.student_id == student_id)
    if course_name:
        statement = statement.where(StudentScore.course_name.contains(course_name))
    if semester:
        statement = statement.where(StudentScore.semester.contains(semester))
    if min_score is not None:
        statement = statement.where(StudentScore.score >= min_score)
    if max_score is not None:
        statement = statement.where(StudentScore.score <= max_score)
    return list(db.scalars(statement.order_by(StudentScore.created_at.desc())).all())


def apps_progress(db, profile) -> dict:
    """统计学员「有新进度但还没查看」的请假与反馈数量。

    判定口径：记录状态已不是「待审批 / 待处理」，且 ``updated_at`` 晚于学员
    上次查看该页面的时间。学员从未查看过（时间为空）时，历史进度一并计入，
    避免上线后所有人的数字都是 0。
    """
    from sqlalchemy import and_, func, select

    from app.models.student import StudentAdminService, StudentFeedbackTicket

    def count_progress(model, viewed_at, status_filter) -> int:
        conditions = [model.student_id == profile.id, status_filter]
        if viewed_at is not None:
            conditions.append(model.updated_at > viewed_at)
        return int(db.scalar(select(func.count()).select_from(model).where(*conditions)) or 0)

    leaves = count_progress(
        StudentAdminService,
        profile.leaves_viewed_at,
        and_(
            StudentAdminService.service_type == "LEAVE",
            StudentAdminService.status != "PENDING",
        ),
    )
    feedback = count_progress(
        StudentFeedbackTicket,
        profile.feedback_viewed_at,
        StudentFeedbackTicket.status != "PENDING",
    )
    return {"leaves": leaves, "feedback": feedback, "total": leaves + feedback}


def mark_apps_viewed(db, profile, scope: str) -> None:
    """记录学员已看过请假或反馈列表，``scope`` 只接受 leaves / feedback。"""
    if scope == "leaves":
        profile.leaves_viewed_at = datetime.utcnow()
    elif scope == "feedback":
        profile.feedback_viewed_at = datetime.utcnow()
    else:
        raise HTTPException(status_code=422, detail="未知的查看类型")
    db.commit()
