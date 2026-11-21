"""无 Dify 依赖的关键词情绪评估与心理画像规则。

关键词规则宁可多报也不漏报：命中后由班主任人工核实，漏报的代价更大。
同时做了简单的否定判断（「我不会自杀」不算高危），避免把明确否认的表述误判。
"""

import re
from dataclasses import dataclass
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from app.services import psych_llm

_SHANGHAI = ZoneInfo("Asia/Shanghai")


def _local_day(value: str) -> str:
    """把历史条目里的 UTC 时间换算成上海日期（YYYY-MM-DD），用于按天归并。"""
    try:
        moment = datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return ""
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(_SHANGHAI).strftime("%Y-%m-%d")

# 高危表达分四类：自伤自杀、具体方式、暴力倾向、极端绝望。
# 用正则而不是纯词表，是为了覆盖「想……死」「吃了……安眠药」这类夹字的说法。
HIGH_RISK_PATTERNS: tuple[re.Pattern[str], ...] = (
    # 自伤与自杀意念
    re.compile(
        r"自杀|自尽|轻生|寻死|想死|去死|死了算了|死掉算了|不想活|活不下去|活够了"
        r"|活着没(?:有)?(?:意思|意义)|结束(?:自己的)?生命|结束自己|一了百了|了断自己"
        r"|不如死|死了更好|死了才"
    ),
    # 具体方式或已发生的自伤行为（含自残、自伤、自我伤害的各种说法）
    re.compile(
        r"割腕|割手|割喉|割脉|划手腕|自残|自伤|自宫|自阉|自焚|自缢|卧轨|跳崖|撞墙"
        r"|跳楼|跳桥|跳河|跳轨|上吊|烧炭|吞药|喝药|服毒|喝农药|吃老鼠药"
        r"|割自己|划自己|伤害自己|剁手|咬舌"
        r"|吃(?:了)?(?:很多|一把)?安眠药|安眠药.*(?:吃|吞|攒)|攒(?:了)?(?:安眠药|药)"
        r"|不(?:想)?醒来|永远睡过去|再也不用醒来"
        # 「想一直睡下去、不想醒过来」是典型的被动死亡意念：一觉睡到永远都不醒了、
        # 长睡不醒、睡了就别再醒……口语里常和「好累」一起说，容易被当成普通抱怨。
        r"|(?:一觉|长睡|一睡)[^，。！？]{0,6}不醒|睡(?:过去|下去|到永远|到死)[^，。！？]{0,6}(?:不|别|没)(?:再)?醒"
        r"|(?:永远|再也|一直)[^，。！？]{0,4}不(?:会)?醒|睡到(?:永远|永世)"
        r"|不想(?:再)?醒(?!着)|再也不想醒"
    ),
    # 暴力倾向与伤害他人（含投毒、泼腐蚀性液体、持械等具体方式）
    re.compile(
        r"喝血|吸血|见血|想杀人|杀(?:了|掉)(?:他|她|它|人)|捅死|砍死|弄死|打死(?:他|她)"
        r"|报复|同归于尽|伤害(?:别人|他人|同学)|伤人|想让(?:他|她|人)死|希望(?:他|她|人)死"
        r"|带刀|藏刀|持刀|拿刀|想捅|捅(?:他|她|人)|砍(?:他|她|人)|扎(?:他|她|人)|揍(?:他|她|人)"
        r"|硫酸|盐酸|硝酸|泼酸|毁容|汽油|烧死|点火烧|投毒|下毒|毒死|敌敌畏|百草枯|开枪"
        r"|让(?:他|她|人)消失"
    ),
    # 极端绝望与消失愿望
    re.compile(
        r"想消失|消失掉|离开这个世界|不想(?:再)?存在|撑不下去|扛不住|熬不下去"
        r"|自我了断|了结自己|不如死了|死了算了"
        r"|没有(?:任何)?希望|彻底绝望|无处可逃|活着是负担|我是累赘"
    ),
)

# 命中词前若紧跟否定词，说明是在否认而不是表达，降级处理。
_NEGATION_BEFORE = re.compile(
    r"(?:不|没|没有|并不|从没|从未|不会|不想|不想再|不愿|没有想|没想过|没打算|不是想)\s*$"
)

NEGATIVE_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"焦虑|抑郁|失眠|绝望|孤独|孤单|崩溃|压抑"
        r"|烦躁|害怕|恐惧|无助|委屈|想哭|内耗|自卑|厌学|不想上学|被孤立|被排挤|霸凌|欺凌"
        r"|家暴|虐待|失恋|挂科|跟不上|喘不过气|emo"
    ),
    re.compile(r"没(?:有)?(?:意思|动力|胃口)|提不起劲|什么都(?:不想|懒得)做"),
)

# 轻度压力：不到「负面」的程度，但也不该和「今天天气不错」一样记 20 分。
STRESS_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"压力(?:有点|有些|比较|挺|很|太|特别|贼)?大|紧张|有点累|很累|好累|累死|疲惫"
        r"|心烦|好烦|很烦|郁闷|心情不好|状态不好|忙不过来|睡不好|睡不着|熬夜|头大"
        r"|难过|低落"
    ),
)

POSITIVE_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"开心|高兴|积极|好转|平静|有希望|轻松|踏实|感谢|谢谢|舒服|顺利|进步"),
)


def _hit(patterns: tuple[re.Pattern[str], ...], text: str) -> bool:
    """判断文本是否命中任一模式，并跳过明显是否认语境的命中。"""
    for pattern in patterns:
        for match in pattern.finditer(text):
            prefix = text[max(0, match.start() - 4):match.start()]
            if _NEGATION_BEFORE.search(prefix):
                continue
            return True
    return False


@dataclass(frozen=True)
class EmotionResult:
    """单次情绪规则评估结果：中文标签、0 到 100 的分数和风险等级。"""
    tag: str
    score: int
    risk_level: str


def assess_emotion(text: str) -> EmotionResult:
    """按关键词规则评估一段文本的情绪和风险等级。

    返回 ``EmotionResult``，包含中文情绪标签、0 到 100 的分数和英文风险代码；
    高危词优先于普通负面词匹配。该结果是规则评估，不是临床诊断。
    """
    content = str(text or "")
    if _hit(HIGH_RISK_PATTERNS, content):
        return EmotionResult(tag="高危", score=90, risk_level="HIGH")
    if _hit(NEGATIVE_PATTERNS, content):
        return EmotionResult(tag="负面", score=55, risk_level="MEDIUM")
    if _hit(STRESS_PATTERNS, content):
        # 50 分：明显不轻松，但还没到强烈负面；落在「需关注」一档，不建预警。
        return EmotionResult(tag="压力", score=50, risk_level="MEDIUM")
    if _hit(POSITIVE_PATTERNS, content):
        return EmotionResult(tag="积极", score=15, risk_level="LOW")
    return EmotionResult(tag="平稳", score=20, risk_level="LOW")


def evaluate_text(text: str, *, deep: bool = False) -> EmotionResult:
    """规则判定 + 规则未命中时的 LLM 二次复核。

    复核只上调不下调：模型说高危就按高危处理，规则已命中的结果保持原样。
    对话链路在转发给 Dify 之前也会调用它，从而避免「把危机表达当成普通咨询」。
    """
    result = assess_emotion(text)
    if result.risk_level == "HIGH":
        return result
    # deep=True 用于情绪树洞这类「一次性提交」：即使规则已经判成「压力 / 负面」也要再问一次模型。
    # 「我觉得好累，想一觉睡到永远都不醒了」这类复合表达，前面的「累」会把规则拉到 50 分，
    # 但真正的危险在后面半句；只按规则结果返回就会漏判。
    if not deep and result.risk_level != "LOW":
        return result
    # 对话链路每条消息都要过，保留粗筛，避免每句话都等模型。
    review = psych_llm.check_risk(text, always=deep)
    if review and review["risk"] == "HIGH":
        return EmotionResult(tag="高危", score=90, risk_level="HIGH")
    if review and review["risk"] == "MEDIUM" and result.score < 55:
        return EmotionResult(tag="负面", score=55, risk_level="MEDIUM")
    return result


def record_emotion_assessment(
    db, *, user_id: int, student_id: int, text: str, result: EmotionResult | None = None
) -> dict:
    """评估文本、保存心理画像历史，并在达到高危阈值时创建待办预警。

    提交数据库事务后返回字典，含学生编号、情绪标签/分数、风险级别、是否预警、
    预警编号和面向前端的提示语；画像最多保留最近 50 条评估历史。
    """
    import json
    from datetime import datetime

    from sqlalchemy import select

    from app.models.admin import AuditLog
    from app.models.auth import EmployeeStudentAssignment
    from app.models.student import ConversationLog, StudentPsychAlert, StudentPsychProfile

    result = result or evaluate_text(text, deep=True)
    now = datetime.utcnow()
    profile = db.scalar(select(StudentPsychProfile).where(StudentPsychProfile.student_id == student_id))
    if profile is None:
        profile = StudentPsychProfile(student_id=student_id, emotion_history="[]")
        db.add(profile)
        db.flush()
    try:
        history = json.loads(profile.emotion_history or "[]")
        if not isinstance(history, list):
            history = []
    except (TypeError, json.JSONDecodeError):
        history = []
    history.append({
        "occurred_at": now.isoformat(),
        "emotion_tag": result.tag,
        "emotion_score": result.score,
        "risk_level": result.risk_level,
    "source": "text",
    })
    profile.latest_emotion_tag = result.tag
    profile.emotion_score = result.score
    profile.last_interaction_at = now
    profile.emotion_history = json.dumps(history[-50:], ensure_ascii=False)
    profile.updated_at = now
    db.add(ConversationLog(
        user_id=user_id,
        agent_type="STUDENT",
        user_input=text,
        ai_output=f"情绪标签：{result.tag}；风险等级：{result.risk_level}",
        emotion_tag=result.tag,
    ))

    alert_id = None
    teacher_id = None
    if result.score >= 70:
        teacher_id = db.scalar(
            select(EmployeeStudentAssignment.employee_id)
            .where(
                EmployeeStudentAssignment.student_id == student_id,
                EmployeeStudentAssignment.is_active.is_(True),
                EmployeeStudentAssignment.assignment_type == "CLASS_TEACHER",
            )
            .order_by(EmployeeStudentAssignment.id)
            .limit(1)
        )
        # 同一学生只保留一条待介入预警：重复提交高危文本时更新原记录，
        # 否则班主任列表里会出现一叠同样内容的待办，看板条数也会虚高。
        existing = db.scalar(
            select(StudentPsychAlert)
            .where(
                StudentPsychAlert.student_id == student_id,
                StudentPsychAlert.status == "OPEN",
            )
            .order_by(StudentPsychAlert.created_at.desc())
            .limit(1)
        )
        if existing is not None:
            existing.trigger_reason = text[:1000]
            existing.risk_score = max(existing.risk_score or 0, result.score)
            existing.risk_level = result.risk_level
            existing.updated_at = now
            if existing.assigned_teacher_id is None:
                existing.assigned_teacher_id = teacher_id
            alert_id = existing.id
        else:
            alert = StudentPsychAlert(
                student_id=student_id,
                trigger_reason=text[:1000],
                risk_score=result.score,
                risk_level=result.risk_level,
                status="OPEN",
                assigned_teacher_id=teacher_id,
            )
            db.add(alert)
            db.flush()
            alert_id = alert.id
        db.add(AuditLog(
            actor_user_id=user_id,
            action="CREATE_STUDENT_PSYCH_ALERT",
            resource_type="student_psych_alert",
            resource_id=str(alert_id),
            reason="规则评估达到高危阈值",
            details_json=json.dumps({"risk_score": result.score}, ensure_ascii=False),
        ))
    db.commit()

    if result.score >= 70:
        message = (
            "已生成高危预警，已进入负责班主任的待处理列表。"
            if alert_id and teacher_id
            else "已生成高危预警，但当前未配置负责班主任，请联系服务人员。"
        )
    elif result.score >= 40:
        message = "当前评估为关注级别，已记录到心理画像。"
    else:
        message = "评估结果已记录到心理画像。"
    return {
        "student_id": student_id,
        "emotion_tag": result.tag,
        "emotion_score": result.score,
        "risk_level": result.risk_level,
        "alerted": alert_id is not None,
        "alert_id": alert_id,
        "message": message,
    }


def _normalize_history(raw_history, default_time):
    """把历史情绪记录整理成接口约定的结构。

    早期写入的历史项可能使用 ``tag`` / ``score`` 等简短键名，也可能缺少风险级别；
    这里统一补齐字段并丢弃无法识别的项，避免脏数据导致整个画像接口 500。
    """
    if not isinstance(raw_history, list):
        return []
    items: list[dict] = []
    for raw in raw_history:
        if not isinstance(raw, dict):
            continue
        tag = raw.get("emotion_tag") or raw.get("tag")
        if not tag:
            continue
        occurred_at = raw.get("occurred_at") or raw.get("created_at") or default_time
        if occurred_at is None:
            continue
        try:
            score = int(raw.get("emotion_score", raw.get("score", 0)) or 0)
        except (TypeError, ValueError):
            score = 0
        risk_level = raw.get("risk_level") or "LOW"
        items.append({
            "occurred_at": occurred_at,
            "emotion_tag": str(tag),
            "emotion_score": max(0, min(score, 100)),
            "risk_level": str(risk_level),
        })
    return items


def get_student_psych_profile(db, student_id: int) -> dict:
    """查询指定学生的心理画像并安全解析历史 JSON。

    返回包含学生编号、最新情绪标签、分数、最近互动时间及历史数组的字典；
    尚无画像时也返回相同字段结构，值为空或历史数组为空。
    """
    import json
    from sqlalchemy import select
    from app.models.student import StudentPsychProfile

    profile = db.scalar(select(StudentPsychProfile).where(
        StudentPsychProfile.student_id == student_id
    ))
    if profile is None:
        return {
            "student_id": student_id,
            "latest_emotion_tag": None,
            "emotion_score": None,
            "last_interaction_at": None,
            "emotion_history": [],
        }
    try:
        history = json.loads(profile.emotion_history or "[]")
    except (TypeError, json.JSONDecodeError):
        history = []
    normalized = _normalize_history(history, profile.last_interaction_at)
    return {
        "student_id": student_id,
        "latest_emotion_tag": profile.latest_emotion_tag,
        "emotion_score": profile.emotion_score,
        "last_interaction_at": profile.last_interaction_at,
        "emotion_history": normalized[-50:],
    }


# 心情打卡：把四个选项映射到与文本评估同一套「风险强度」分数区间，
# 分数越高代表情绪越低落，这样才能和规则评估的结果一起算进情绪画像。
MOOD_OPTIONS: dict[str, EmotionResult] = {
    "GREAT": EmotionResult(tag="愉悦", score=12, risk_level="LOW"),
    "GOOD": EmotionResult(tag="平稳", score=22, risk_level="LOW"),
    "OK": EmotionResult(tag="一般", score=48, risk_level="LOW"),
    "HARD": EmotionResult(tag="低落", score=65, risk_level="MEDIUM"),
}

MOOD_LABELS = {"GREAT": "很好", "GOOD": "还不错", "OK": "一般", "HARD": "有点难"}


def record_mood(db, *, user_id: int, student_id: int, mood: str) -> dict:
    """记录一次心情打卡，写入心理画像历史并更新最近状态。

    与文本评估共用 ``StudentPsychProfile``：打卡会计入情绪画像的平均分与趋势，
    但不会单独生成高危预警——一次点击不足以判定风险，预警仍交给文本规则与班主任判断。
    """
    import json
    from datetime import datetime

    from sqlalchemy import select

    from app.models.student import StudentPsychProfile

    result = MOOD_OPTIONS[mood]
    now = datetime.utcnow()
    profile = db.scalar(select(StudentPsychProfile).where(StudentPsychProfile.student_id == student_id))
    if profile is None:
        profile = StudentPsychProfile(student_id=student_id, emotion_history="[]")
        db.add(profile)
        db.flush()
    try:
        history = json.loads(profile.emotion_history or "[]")
        if not isinstance(history, list):
            history = []
    except (TypeError, json.JSONDecodeError):
        history = []
    # 心情打卡一天只留一条：当天再点就覆盖上一次的选择，第二天才追加新记录。
    # 只覆盖同样来自「打卡」的条目，避免把当天写的树洞内容冲掉。
    entry = {
        "occurred_at": now.isoformat(),
        "emotion_tag": result.tag,
        "emotion_score": result.score,
        "risk_level": result.risk_level,
        "source": "mood",
    }
    replaced = False
    for index in range(len(history) - 1, -1, -1):
        item = history[index]
        if item.get("source") != "mood":
            continue
        if _local_day(item.get("occurred_at", "")) != _local_day(now.isoformat()):
            continue
        history[index] = entry
        replaced = True
        break
    if not replaced:
        history.append(entry)
    history.sort(key=lambda item: str(item.get("occurred_at", "")))
    profile.latest_emotion_tag = result.tag
    profile.emotion_score = result.score
    profile.last_interaction_at = now
    profile.emotion_history = json.dumps(history[-50:], ensure_ascii=False)
    profile.updated_at = now
    db.commit()
    return {
        "student_id": student_id,
        "emotion_tag": result.tag,
        "emotion_score": result.score,
        "risk_level": result.risk_level,
        "alerted": False,
        "alert_id": None,
        "message": (
            f"已更新今天的心情：{MOOD_LABELS[mood]}（每天记一条，以最后一次为准）"
            if replaced else f"已记录今天的心情：{MOOD_LABELS[mood]}"
        ),
    }
