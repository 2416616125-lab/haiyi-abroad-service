"""画像抽取、归一化和可解释项目推荐规则。"""

import re
from dataclasses import asdict, dataclass
from typing import Any

from app.models.course import CourseProject

EDUCATION_LEVEL = {"初中": 1, "高中": 2, "中职技校": 2, "专科": 3, "本科": 4, "硕士": 5}
TARGET_CUES = ("想读", "想拿", "想考", "目标", "希望读", "计划读", "申请")


@dataclass
class UserProfile:
    """项目推荐使用的标准化画像；未知信息保留为 ``None``，由规则返回待核实项。"""
    name: str | None = None
    age: int | None = None
    education: str | None = None
    education_status: str | None = None
    study_stage: str | None = None
    intent: str | None = None
    language_level: str | None = None
    hands_on: str | None = None
    logical_thinking: str | None = None
    german_learning_ability: str | None = None
    no_criminal_record: bool | None = None
    family_support: bool | None = None


def normalize_education(value: str | None) -> str | None:
    """将常见学历说法归一到项目规则使用的标准学历名称。

    返回“硕士/本科/专科/中职技校/高中/初中”之一；未识别时保留去空格后的原文，
    输入为空时返回 ``None``。
    """
    if not value:
        return None
    text = value.strip().lower()
    if any(word in text for word in ("硕士", "研究生", "master")):
        return "硕士"
    if any(word in text for word in ("本科", "大学本科", "大一", "大二", "大三", "大四", "bachelor")):
        return "本科"
    if any(word in text for word in ("大专", "专科", "高职")):
        return "专科"
    if any(word in text for word in ("中职", "中专", "职高", "技校", "中技", "技师")):
        return "中职技校"
    if any(word in text for word in ("高中", "高一", "高二", "高三")):
        return "高中"
    if any(word in text for word in ("初中", "初一", "初二", "初三")):
        return "初中"
    return value.strip()


def normalize_intent(value: str | None) -> str | None:
    """将自由表达归一为推荐规则使用的意向类别。

    返回“升学”“就业”或“移民”；无法归类时保留原文，输入为空时返回 ``None``。
    """
    if not value:
        return None
    text = value.strip()
    if any(word in text for word in ("移民", "永居", "定居")):
        return "移民"
    if any(word in text for word in ("就业", "工作", "上班", "职业")):
        return "就业"
    if any(word in text for word in ("升学", "学历", "本科", "硕士", "留学", "深造")):
        return "升学"
    return text


def _extract_current_education(raw_text: str) -> str | None:
    """从用户原文中提取当前学历，忽略“想读本科”等目标学历。

    返回标准学历名称；没有找到可用学历时返回 ``None``。
    """
    patterns = [
        ("中职技校", r"中职|中专|职高|技校|中技|技师"),
        ("初中", r"初中|初一|初二|初三"),
        ("高中", r"高中|高一|高二|高三"),
        ("专科", r"大专|专科|高职"),
        ("本科", r"本科|大一|大二|大三|大四"),
        ("硕士", r"硕士|研究生"),
    ]
    found: list[tuple[int, str]] = []
    for bucket, pattern in patterns:
        for match in re.finditer(pattern, raw_text, flags=re.IGNORECASE):
            prefix = raw_text[max(0, match.start() - 12):match.start()]
            if any(cue in prefix for cue in TARGET_CUES) or re.search(
                r"(?:想.{0,5}|目标.{0,5}|希望.{0,5}|准备.{0,5}|计划.{0,5})$", prefix
            ):
                continue
            suffix = raw_text[match.end():match.end() + 5]
            # “高中毕业/本科在读”等语境优先视为当前学历。
            if any(cue in suffix for cue in ("毕业", "在读", "读完", "学历")):
                found.append((match.start(), bucket))
            else:
                found.append((match.start(), bucket))
    # 当用户同时提到过往学历和当前学历时，取最后一次未被识别为目标学历的提及。
    # 例如“初中毕业后读高中，目前高中毕业”应以高中阶段作为当前最高学历。
    return max(found, default=(0, None), key=lambda item: item[0])[1]


def _extract_education_status(raw_text: str, explicit: str | None = None) -> str | None:
    """区分在读与已毕业；该信息决定专升本/本升硕是否需要人工核实。"""
    text = f"{explicit or ''} {raw_text}"
    # “高三刚毕业”既含年级词也含“毕业”，要识别成已毕业。
    if re.search(r"(?:初三|高三|大四)\s*(?:刚)?毕业", text):
        return "已毕业"
    if any(word in text for word in ("在读", "就读中", "目前就读", "现在读")):
        return "在读"
    # 年级词本身通常代表正在就读；这项检查先于“明年毕业”等未来描述。
    if any(word in text for word in ("初一", "初二", "初三", "高一", "高二", "高三", "大一", "大二", "大三", "大四")):
        return "在读"
    if any(word in text for word in ("毕业", "应届毕业", "往届毕业")):
        return "已毕业"
    return None


def _extract_study_stage(raw_text: str, explicit: str | None = None) -> str | None:
    """提取文档规则需要区分的年级或毕业阶段，不从年龄反推年级。"""
    text = f"{explicit or ''} {raw_text}"
    if re.search(r"(?:高三|中职|中专|职高|中技|技校)\s*(?:刚)?毕业", text):
        return "高中/中职毕业"
    for grade in ("高二", "高三", "高一", "初三", "初二", "初一"):
        if grade in text:
            return f"{grade}在读"
    # 若用户提到的是当前高中阶段，但未说具体年级，保留该信息等待顾问确认。
    if any(word in text for word in ("高中在读", "高中就读", "中职在读", "中专在读", "职高在读")):
        return "高中/中职在读"
    if any(word in text for word in ("初中毕业", "初中毕业生")):
        return "初中毕业"
    if any(word in text for word in (
        "高中毕业", "高中毕业生", "中职毕业", "中专毕业", "职高毕业", "中技毕业", "技校毕业",
    )):
        return "高中/中职毕业"
    return explicit.strip() if explicit else None


def _normalize_strength(value: str | None) -> str | None:
    """把明确描述的能力标准化；先判断否定词，避免把“不强”误识别为强。"""
    if not value:
        return None
    text = value.strip().lower()
    if any(word in text for word in ("不强", "较弱", "弱", "不擅长", "欠缺", "weak")):
        return "弱"
    if any(word in text for word in ("很强", "较强", "强", "擅长", "熟练", "strong")):
        return "强"
    return value.strip()


def _extract_boolean(raw_text: str, yes_terms: tuple[str, ...], no_terms: tuple[str, ...]) -> bool | None:
    """只在原文明确表达时读取是/否，不从沉默推断答案。"""
    # 否定短语会包含某些肯定子串，例如“没有犯罪记录”包含“有犯罪记录”。
    # 检查否定词前缀，避免把这类表述反向解析。
    for term in no_terms:
        for match in re.finditer(re.escape(term), raw_text):
            prefix = raw_text[max(0, match.start() - 3):match.start()]
            if re.search(r"(?:没|没有|无|不)\s*$", prefix):
                continue
            return False
    if any(term in raw_text for term in yes_terms):
        return True
    return None


def extract_profile(
    raw_text: str | None,
    *,
    name: str | None = None,
    age: int | None = None,
    education: str | None = None,
    intent: str | None = None,
    language_level: str | None = None,
    hands_on: str | None = None,
    education_status: str | None = None,
    study_stage: str | None = None,
    logical_thinking: str | None = None,
    german_learning_ability: str | None = None,
    no_criminal_record: bool | None = None,
    family_support: bool | None = None,
) -> UserProfile:
    """组合显式输入和原文抽取结果，形成标准化用户画像。

    返回 ``UserProfile`` 对象，包含年龄、当前学历/阶段、升学或就业意向、语言和能力条件；
    用户通过字段明确提供的内容优先于原文抽取结果，不从缺失信息推断“符合”。
    """
    text = raw_text or ""
    if age is None:
        age_match = re.search(r"(?<!\d)(\d{1,2})\s*岁", text)
        age = int(age_match.group(1)) if age_match else None
    if education is None:
        education = _extract_current_education(text)
    if intent is None:
        if any(word in text for word in ("就业", "工作", "上班", "职业", "酒店运营", "航空运营")):
            intent = "就业"
        elif any(word in text for word in ("移民", "永居", "定居")):
            intent = "移民"
        elif any(word in text for word in ("升学", "学历", "本科", "硕士", "留学", "深造")):
            intent = "升学"
        elif any(word in text for word in ("德国", "双元制", "IHK", "HWK")):
            intent = "德国项目"
    if language_level is None:
        if re.search(r"(?:德语\s*(?:欧标\s*)?|欧标\s*)b\s*1", text, flags=re.IGNORECASE):
            language_level = "德语B1"
        elif "德语" in text and any(word in text for word in ("会", "基础", "学习过")):
            language_level = "有德语基础"
        elif "英语" in text and any(word in text for word in ("会", "基础", "雅思", "托福", "英语六级")):
            language_level = "有英语基础"
    elif re.search(r"(?:德语\s*(?:欧标\s*)?|欧标\s*)b\s*1", language_level, flags=re.IGNORECASE):
        # 统一大小写和空格写法，避免“德语 B1”被误判为尚未达到 B1。
        language_level = "德语B1"
    if hands_on is None:
        if any(word in text for word in ("动手能力不强", "动手能力弱", "不擅长动手", "实践能力弱")):
            hands_on = "动手能力弱"
        elif any(word in text for word in ("动手能力强", "擅长动手", "实践能力强")):
            hands_on = "动手能力强"
    if logical_thinking is None:
        if any(word in text for word in ("逻辑思维不强", "逻辑能力弱", "逻辑思维弱")):
            logical_thinking = "逻辑思维弱"
        elif any(word in text for word in ("逻辑思维强", "逻辑能力强", "逻辑思维较强")):
            logical_thinking = "逻辑思维强"
    if german_learning_ability is None and "德语" in text:
        if any(word in text for word in ("不愿意学", "不想学德语", "无法学德语")):
            german_learning_ability = "不愿意学习"
        elif any(word in text for word in ("愿意学", "可以学", "能学", "学习能力强", "有学习能力")):
            german_learning_ability = "愿意并能够学习"
        elif any(word in text for word in ("零基础", "不会德语", "无德语基础")):
            german_learning_ability = "德语零基础，学习意愿待确认"
        else:
            german_learning_ability = "提及德语，学习能力待确认"
    hands_on = _normalize_strength(hands_on)
    logical_thinking = _normalize_strength(logical_thinking)
    if no_criminal_record is None:
        no_criminal_record = _extract_boolean(
            text,
            (
                "无犯罪记录", "没有犯罪记录", "无刑事犯罪记录", "没有刑事犯罪记录",
                "不存在犯罪记录", "无案底", "没有案底", "无犯罪前科", "没有犯罪前科",
            ),
            ("有犯罪记录", "有刑事犯罪记录", "存在犯罪记录", "有案底", "有犯罪前科"),
        )
    if family_support is None:
        family_support = _extract_boolean(
            text,
            ("家里支持", "家庭支持", "家人支持", "家里同意", "家人同意", "父母支持"),
            (
                "家里不支持", "家庭不支持", "家人不支持", "父母不支持",
                "家人不同意", "家里不同意", "父母不同意",
            ),
        )
    return UserProfile(
        name=name,
        age=age,
        education=normalize_education(education),
        education_status=education_status or _extract_education_status(text, education),
        study_stage=(
            _extract_study_stage(text, study_stage)
            or (_extract_study_stage("", education) if education and "毕业" in education else None)
        ),
        intent=normalize_intent(intent),
        language_level=language_level,
        hands_on=hands_on,
        logical_thinking=logical_thinking,
        german_learning_ability=german_learning_ability,
        no_criminal_record=no_criminal_record,
        family_support=family_support,
    )


def _project_kind(project: CourseProject) -> str | None:
    """按业务文档中的项目名称/类别识别项目类型，供规则引擎使用。"""
    text = re.sub(r"\s+", "", f"{project.project_name} {project.category or ''}").lower()
    text = text.replace("／", "/").replace("＋", "+")
    # 更长的学制先匹配，避免 2+2+1 被误判成 2+2。
    if any(word in text for word in ("德国双元制", "中德精英人才", "德国职业人才")) or ("双元制" in text and "德国" in text):
        return "GERMAN_DUAL"
    if "0.5/1+2+1" in text:
        return "SG_0_5_1_PLUS_2_PLUS_1"
    if "0.5/1+2" in text:
        return "SG_0_5_1_PLUS_2"
    if "2+2+1" in text:
        return "SG_2_PLUS_2_PLUS_1"
    if "2+2" in text:
        return "SG_2_PLUS_2"
    if "9+6" in text and any(word in text for word in ("航空", "航空运营")):
        return "SG_9_PLUS_6_AVIATION"
    if "6+6" in text and any(word in text for word in ("酒店", "酒店运营")):
        return "SG_6_PLUS_6_HOTEL"
    if "一年制专升本" in text or "专科升本科" in text:
        return "SG_TOP_UP"
    if "一年制本升硕" in text or "本科升硕士" in text or "本升硕" in text:
        return "SG_BACHELOR_TO_MASTER"
    if "新加坡" in text and any(word in text for word in ("本硕", "升学计划", "升学项目")):
        return "SG_GENERAL"
    return None


def _german_project_requested(profile: UserProfile) -> bool:
    """只有用户表达德国/德语兴趣或相关职业意向时，才展示中德项目。"""
    text = " ".join(filter(None, (
        profile.intent, profile.language_level, profile.german_learning_ability,
    )))
    return any(word in text for word in ("德国", "德语", "双元制", "愿意并能够学习")) or profile.intent in {"就业", "移民"}


def _match_project(profile: UserProfile, kind: str) -> dict[str, Any] | None:
    """判断单个项目是否匹配；返回解释、分数和待核实条件，不把未知条件当作已满足。"""
    edu = profile.education
    age = profile.age
    reasons: list[str] = []
    checks: list[str] = []
    score = 70
    status = "初步匹配"

    if kind in {"SG_2_PLUS_2", "SG_2_PLUS_2_PLUS_1"}:
        if edu != "初中":
            return None
        reasons.append("项目面向初中毕业生")
        if profile.study_stage == "初中毕业" or profile.education_status == "已毕业":
            score += 8
        else:
            checks.append("确认已初中毕业；该路径面向初中毕业生")
            status = "需核实"
        # 文档将年龄描述为常见范围，所以范围外先要求核实，不直接判死。
        if age is not None and 14 <= age <= 16:
            reasons.append("年龄在常见入学区间 14–16 岁")
            score += 15
        else:
            checks.append("确认年龄是否符合项目招生要求（常见 14–16 岁）")
            status = "需核实"
        if kind == "SG_2_PLUS_2_PLUS_1":
            reasons.append("该路径包含本科后继续申请硕士的安排")
    elif kind in {"SG_0_5_1_PLUS_2", "SG_0_5_1_PLUS_2_PLUS_1"}:
        if edu not in {"高中", "中职技校"}:
            return None
        reasons.append("项目面向高二在读、高中毕业及中职中技同等学历群体")
        if profile.study_stage in {"高二在读", "高中/中职毕业"} or (
            profile.education_status == "已毕业" and edu in {"高中", "中职技校"}
        ):
            score += 8
        elif profile.study_stage in {"高一在读", "初三在读", "初二在读", "初一在读"}:
            return None
        else:
            checks.append("确认当前为高二在读或已高中/中职毕业")
            status = "需核实"
        if age is not None and 16 <= age <= 19:
            reasons.append("年龄在常见入学区间 16–19 岁")
            score += 15
        else:
            checks.append("确认年龄是否符合项目招生要求（常见 16–19 岁）")
            status = "需核实"
        if kind == "SG_0_5_1_PLUS_2_PLUS_1":
            reasons.append("该路径包含本科后继续申请硕士的安排")
    elif kind in {"SG_6_PLUS_6_HOTEL", "SG_9_PLUS_6_AVIATION"}:
        if edu != "中职技校" or (age is not None and age < 17) or profile.intent != "就业":
            return None
        reasons.append("职业学历、年龄和就业意向符合该就业导向项目的基础画像")
        reasons.append("项目分别对应酒店运营或航空运营方向")
        if age is None:
            checks.append("确认申请人年龄满17岁")
            status = "需核实"
        else:
            score += 10
        if profile.study_stage != "高中/中职毕业" and profile.education_status != "已毕业":
            checks.append("确认已完成职高、中专、中职或技校阶段")
            status = "需核实"
    elif kind == "SG_TOP_UP":
        if edu != "专科":
            return None
        reasons.append("当前学历与专升本项目方向相符")
        if profile.education_status != "已毕业":
            checks.append("确认已取得国内专科毕业资格")
            status = "需核实"
        else:
            score += 15
    elif kind == "SG_BACHELOR_TO_MASTER":
        if edu != "本科":
            return None
        reasons.append("当前学历与本升硕项目方向相符")
        if profile.education_status != "已毕业":
            checks.append("确认已取得国内本科毕业资格")
            status = "需核实"
        else:
            score += 15
    elif kind == "SG_GENERAL":
        if edu not in {"初中", "高中", "中职技校", "专科", "本科"}:
            return None
        reasons.append("学历属于新加坡升学计划的覆盖范围；需结合具体学段和项目核对")
        checks.append("确认具体项目、当前年级/毕业状态及年龄")
        status = "需核实"
    elif kind == "GERMAN_DUAL":
        if age is not None and not 18 <= age <= 35:
            return None
        if EDUCATION_LEVEL.get(edu or "", 0) < EDUCATION_LEVEL["高中"]:
            return None
        if profile.no_criminal_record is False:
            return None
        if profile.hands_on == "弱" or profile.logical_thinking == "弱":
            return None
        if profile.german_learning_ability and "不愿意" in profile.german_learning_ability:
            return None
        reasons.append("年龄18–35岁且学历达到高中及以上")
        if edu == "高中" and profile.education_status != "已毕业":
            checks.append("确认已完成高中阶段并取得相应学历")
            status = "需核实"
        if age is None:
            checks.append("核实年龄是否在18–35岁范围内")
            status = "需核实"
        else:
            score += 10
        if profile.hands_on == "强":
            reasons.append("已明确具备较强动手能力")
            score += 8
        else:
            checks.append("核实动手能力是否符合项目要求")
        if profile.logical_thinking == "强":
            reasons.append("已明确具备较强逻辑思维能力")
            score += 8
        else:
            checks.append("核实逻辑思维能力是否符合项目要求")
        if profile.german_learning_ability and "愿意" in profile.german_learning_ability:
            reasons.append("已表达学习德语的意愿/能力")
        elif profile.language_level and "德语" in profile.language_level:
            reasons.append("已提供德语基础信息")
        else:
            checks.append("确认德语学习意愿和学习能力")
        # B1 是赴德/企业匹配前的阶段要求，不要求用户咨询时已经达到。
        if profile.language_level != "德语B1":
            checks.append("赴德前及企业匹配面试前需按流程达到德语B1要求")
        if profile.no_criminal_record is not True:
            checks.append("确认符合无犯罪记录要求")
        # 家庭支持和费用安排用于规划评估；资料未确认时保留提示，不作为自动淘汰条件。
        if profile.family_support is not True:
            checks.append("评估家庭支持和生活费用安排；这是规划核对项，不作为自动淘汰条件")
        reasons.append("项目强调实践训练；完成培训后的就业、升学及长期居留均须按实际政策和录取/用工结果核实")
        if checks:
            status = "需核实"
        else:
            score += 15
    else:
        return None

    return {
        "eligibility_status": status,
        "conditions_to_confirm": checks,
        "reason": "；".join(reasons),
        "score": min(score, 100),
    }


def recommend_projects(profile: UserProfile, projects: list[CourseProject]) -> dict[str, Any]:
    """按用户画像和项目文档规则匹配已发布项目。

    返回字典，包含标准画像 ``profile``、按匹配分数排序的 ``matches``、
    ``best_match``、给用户看的 ``summary`` 和待补充的 ``missing_fields``。
    匹配项包含项目对象、推荐理由和分数；资料不足时不返回猜测性推荐。
    """
    missing = []
    if profile.education is None:
        missing.append("当前学历或在读年级")
    if missing:
        return {
            "profile": asdict(profile),
            "matches": [],
            "best_match": None,
            "summary": f"还缺少{'、'.join(missing)}信息，请补充后再推荐。",
            "missing_fields": missing,
        }

    edu = profile.education
    candidate_kinds: set[str] = set()
    if edu == "初中":
        candidate_kinds.update({"SG_2_PLUS_2", "SG_2_PLUS_2_PLUS_1"})
    elif edu in {"高中", "中职技校"}:
        candidate_kinds.update({"SG_0_5_1_PLUS_2", "SG_0_5_1_PLUS_2_PLUS_1"})
        # 年龄未知时保留候选，由规则返回“需核实”，不要在筛选阶段直接丢弃。
        if edu == "中职技校" and (profile.age is None or profile.age >= 17) and profile.intent == "就业":
            candidate_kinds.update({"SG_6_PLUS_6_HOTEL", "SG_9_PLUS_6_AVIATION"})
    elif edu == "专科":
        candidate_kinds.add("SG_TOP_UP")
    elif edu == "本科":
        candidate_kinds.add("SG_BACHELOR_TO_MASTER")
    if _german_project_requested(profile):
        candidate_kinds.add("GERMAN_DUAL")

    matches = []
    seen: set[int] = set()
    for project in projects:
        kind = _project_kind(project)
        if kind not in candidate_kinds and kind != "SG_GENERAL":
            continue
        if kind == "GERMAN_DUAL" and not _german_project_requested(profile):
            continue
        if project.id in seen:
            continue
        assessment = _match_project(profile, kind)
        if assessment is None:
            continue
        seen.add(project.id)
        if profile.intent == "升学" and kind.startswith("SG_"):
            assessment["score"] = min(assessment["score"] + 5, 100)
            assessment["reason"] += "；与升学意向一致"
        elif profile.intent == "就业" and kind in {"SG_6_PLUS_6_HOTEL", "SG_9_PLUS_6_AVIATION", "GERMAN_DUAL"}:
            assessment["score"] = min(assessment["score"] + 5, 100)
            assessment["reason"] += "；与就业意向一致"
        matches.append({
            "project": project,
            **assessment,
        })

    matches.sort(key=lambda item: (
        item["eligibility_status"] != "初步匹配",
        -item["score"],
        item["project"].project_name,
    ))
    best = matches[0] if matches else None
    if best is None:
        summary = "当前项目目录中没有找到符合该画像的已发布项目，建议补充信息或联系顾问。"
    else:
        status_text = "，其中部分条件还需要确认" if best["eligibility_status"] == "需核实" else ""
        summary = (
            f"{profile.name + '，' if profile.name else ''}按你填写的信息，"
            f"【{best['project'].project_name}】是当前最贴近的方向，契合程度 {best['score']}%{status_text}。"
            f"{best['reason']}。"
        )
    # 将各候选项目的核实事项汇总，供下一轮咨询补问。
    confirmation_items = list(dict.fromkeys(
        check for item in matches for check in item["conditions_to_confirm"]
    ))
    return {
        "profile": asdict(profile),
        "matches": matches,
        "best_match": best,
        "summary": summary,
        "missing_fields": confirmation_items,
    }


def list_published_projects(db, *, keyword: str | None, category: str | None):
    """按关键词和类别筛选公开项目目录。

    返回按项目名称排序的 ``CourseProject`` ORM 对象列表；下架项目不会进入结果。
    """
    from sqlalchemy import or_, select

    from app.models.course import CourseProject

    statement = select(CourseProject).where(
        CourseProject.is_published.is_(True),
        CourseProject.is_deleted.is_(False),
    )
    if category:
        statement = statement.where(CourseProject.category == category)
    if keyword:
        statement = statement.where(or_(
            CourseProject.project_name.contains(keyword),
            CourseProject.description.contains(keyword),
            CourseProject.target_audience.contains(keyword),
        ))
    return list(db.scalars(statement.order_by(CourseProject.project_name)).all())


def get_published_project(db, project_id: int) -> CourseProject:
    """查询一条已发布的课程/项目记录。

    返回 ``CourseProject`` ORM 对象；项目不存在或未发布时抛出 HTTP 404。
    """
    from fastapi import HTTPException
    from sqlalchemy import select

    project = db.scalar(select(CourseProject).where(
        CourseProject.id == project_id,
        CourseProject.is_published.is_(True),
        CourseProject.is_deleted.is_(False),
    ))
    if project is None:
        raise HTTPException(status_code=404, detail="课程项目不存在或尚未发布")
    return project
