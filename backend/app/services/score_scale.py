"""成绩量表识别与换算。

同一名学生的成绩可能来自不同评分体系：语言课用雅思 9 分制、托福 120 分制，
专业与通识课用百分制。直接把 7 分和 90 分相加求平均会得到没有意义的数字，
所以这里统一识别量表，并在做统计时按量表分组。
"""

import re

# 量表代码 → (中文标签, 满分)
SCALES: dict[str, tuple[str, float]] = {
    "PERCENT": ("百分制", 100.0),
    "IELTS": ("雅思（9 分制）", 9.0),
    "TOEFL": ("托福（120 分制）", 120.0),
    "TESTDAF": ("德福（20 分制）", 20.0),
}

_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("IELTS", re.compile(r"雅思|IELTS", re.IGNORECASE)),
    ("TOEFL", re.compile(r"托福|TOEFL", re.IGNORECASE)),
    ("TESTDAF", re.compile(r"德福|TestDaF", re.IGNORECASE)),
)

# 按上限判断的兜底规则：课程名没有写明考试类型时，用合理区间兜住明显不是百分制的分数。
_FALLBACK_BY_RANGE: tuple[tuple[str, float, float], ...] = (
    ("IELTS", 0.0, 9.0),
    ("TESTDAF", 9.1, 20.0),
)


def scale_of(course_name: str | None, score: float | None) -> tuple[str, str, float]:
    """识别一条成绩的量表。

    返回 ``(量表代码, 中文标签, 满分)``。优先按课程名判断；课程名看不出考试类型时，
    再用分数区间兜底（0–9 视为雅思，9.1–20 视为德福），其余按百分制处理。
    """
    name = str(course_name or "")
    for code, pattern in _PATTERNS:
        if pattern.search(name):
            label, full = SCALES[code]
            return code, label, full
    value = float(score or 0)
    for code, low, high in _FALLBACK_BY_RANGE:
        if low <= value <= high:
            label, full = SCALES[code]
            return code, label, full
    label, full = SCALES["PERCENT"]
    return "PERCENT", label, full


def percent_of(course_name: str | None, score: float | None) -> float:
    """把原始分换算成 0–100 的等效百分比，用于跨量表比较与进度条长度。"""
    _, _, full = scale_of(course_name, score)
    if full <= 0:
        return 0.0
    return round(max(0.0, min(100.0, float(score or 0) / full * 100)), 1)


# 分段阈值按各考试的常见门槛设定，而不是统一换算成百分比：
# - 百分制：90 / 80 / 60（优 / 良 / 中 / 不及格）
# - 雅思：7.0 多数名校直录、6.0 多数项目直录线、5.0 语言班 / 预科门槛
# - 托福：100 名校、80 多数项目、60 语言班
# - 德福：16（TDN4）为多数德国高校直录线
BANDS: dict[str, tuple[tuple[float, str, str], ...]] = {
    "PERCENT": ((90, "excellent", "优秀"), (80, "good", "良好"), (60, "pass", "及格")),
    "IELTS": ((7.0, "excellent", "优秀"), (6.0, "good", "良好"), (5.0, "pass", "及格")),
    "TOEFL": ((100, "excellent", "优秀"), (80, "good", "良好"), (60, "pass", "及格")),
    "TESTDAF": ((16, "excellent", "优秀"), (12, "good", "良好"), (8, "pass", "及格")),
}

BAND_FALLBACK = ("fail", "不及格")


def band_of(scale_code: str, score: float | None) -> tuple[str, str]:
    """按量表返回 (分段代码, 中文标签)；未知量表按百分制处理。"""
    value = float(score or 0)
    for threshold, key, label in BANDS.get(scale_code, BANDS["PERCENT"]):
        if value >= threshold:
            return key, label
    return BAND_FALLBACK


def describe(course_name: str | None, score: float | None) -> dict:
    """返回一条成绩的量表信息与分段，供接口、前端与智能体工具复用。"""
    code, label, full = scale_of(course_name, score)
    band, band_label = band_of(code, score)
    return {
        "scale": code,
        "scale_label": label,
        "full_mark": full,
        "percent": percent_of(course_name, score),
        "band": band,
        "band_label": band_label,
    }


def group_average(items: list[dict]) -> dict:
    """按量表分组计算平均分。

    ``items`` 每项需要包含 ``course_name`` 与 ``score``。返回 {"PERCENT": 86.7, "IELTS": 6.8}
    形式的字典，键为量表代码，值为保留一位小数的均分；没有成绩的量表不会出现在结果里。
    """
    buckets: dict[str, list[float]] = {}
    for item in items:
        code, _, _ = scale_of(item.get("course_name"), item.get("score"))
        buckets.setdefault(code, []).append(float(item.get("score") or 0))
    return {
        code: round(sum(values) / len(values), 1)
        for code, values in buckets.items() if values
    }
