"""学生服务接口的数据结构。"""

from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field, model_validator

# 数据库里 created_at / approved_at 由 CURRENT_TIMESTAMP 或 utcnow() 写入，都是 naive UTC；
# start_time / end_time 是用户填写的本地日期。只有前者需要换算，不能整体改。
_SHANGHAI = ZoneInfo("Asia/Shanghai")


def to_local(value: datetime | None) -> datetime | None:
    """把 naive UTC 时间换算成北京时间；已经是本地时间或为空时原样返回。"""
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc).astimezone(_SHANGHAI).replace(tzinfo=None)
    return value.astimezone(_SHANGHAI).replace(tzinfo=None)


class LeaveCreate(BaseModel):
    """学生请假请求；时间可以明确填写，也可以从 reason 自动解析。"""
    reason: str = Field(min_length=2, max_length=2000)
    start_time: datetime | None = None
    end_time: datetime | None = None

    @model_validator(mode="after")
    def check_time_order(self):
        """校验同时提供的起止时间先后顺序；不合法时由 Pydantic 返回 422。"""
        if self.start_time and self.end_time and self.start_time > self.end_time:
            raise ValueError("请假结束时间不能早于开始时间")
        return self


class LeaveDecision(BaseModel):
    """员工请假审批请求体：是否通过及可选审批意见。"""
    approved: bool
    approval_note: str | None = Field(default=None, max_length=1000)


class LeaveRecord(BaseModel):
    """请假记录响应：申请时段、原因、审批状态和审批信息。"""
    id: int
    student_id: int
    service_type: str
    start_time: datetime | None
    end_time: datetime | None
    reason: str
    status: str
    approver_id: int | None
    approval_note: str | None
    approved_at: datetime | None
    created_at: datetime

    model_config = {"from_attributes": True}


class FeedbackCreate(BaseModel):
    """学生提交反馈请求体：简要内容及可选补充详情。"""
    content: str = Field(min_length=2, max_length=500)
    detail: str | None = Field(default=None, max_length=5000)


class FeedbackRecord(BaseModel):
    """反馈工单响应：问题内容、处理方案、状态及是否通知学生。"""
    id: int
    student_id: int
    content: str
    detail: str | None
    status: str
    solution: str | None
    is_notified: bool
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class FeedbackResolution(BaseModel):
    """员工解决反馈工单请求体：必须提供具体处理方案。"""
    solution: str = Field(min_length=2, max_length=5000)


class ScoreCreate(BaseModel):
    """员工录入成绩请求体：学生、课程、0 到 100 的分数和可选学期。"""
    student_id: int = Field(gt=0)
    course_name: str = Field(min_length=1, max_length=200)
    score: float = Field(ge=0, le=100)
    semester: str | None = Field(default=None, max_length=100)


class ScoreUpdate(BaseModel):
    """修改成绩的请求体：只提交要改的字段。"""
    student_id: int | None = Field(default=None, gt=0)
    course_name: str | None = Field(default=None, max_length=200)
    score: float | None = Field(default=None, ge=0, le=150)
    semester: str | None = Field(default=None, max_length=100)


class ScoreRecord(BaseModel):
    """成绩响应结构：学生、课程、分数、学期、录入员工和时间。

    额外带上量表信息：雅思按 9 分制、托福按 120 分制，``percent`` 是换算后的等效百分比，
    前端做图表和均分时不能把不同量表的原始分直接相加。
    """
    id: int
    student_id: int
    course_name: str
    score: float
    semester: str | None
    entered_by: int | None
    created_at: datetime
    scale: str = ""
    scale_label: str = ""
    full_mark: float = 100.0
    percent: float = 0.0
    # 分段由后端按各考试的实际门槛判定，前端只负责着色
    band: str = ""
    band_label: str = ""

    model_config = {"from_attributes": True}

    @model_validator(mode="after")
    def fill_scale(self):
        """按课程名与分数补齐量表字段，避免调用方各算一套。"""
        from app.services.score_scale import describe

        info = describe(self.course_name, self.score)
        self.scale = info["scale"]
        self.scale_label = info["scale_label"]
        self.full_mark = info["full_mark"]
        self.percent = info["percent"]
        self.band = info["band"]
        self.band_label = info["band_label"]
        return self


class EmotionAssessmentRequest(BaseModel):
    """情绪评估请求体：学生主动提交的文本内容。"""
    text: str = Field(min_length=1, max_length=5000)


class MoodCheckInRequest(BaseModel):
    """心情打卡请求体：四个选项对应不同分值，计入情绪画像。"""
    mood: str = Field(pattern="^(GREAT|GOOD|OK|HARD)$")


class EmotionAssessmentResponse(BaseModel):
    """情绪评估响应：标签、分数、风险级别、预警编号及提示信息。"""
    student_id: int
    emotion_tag: str
    emotion_score: int
    risk_level: str
    alerted: bool
    alert_id: int | None
    message: str


class PsychHistoryItem(BaseModel):
    """心理画像中的单条历史摘要，不包含完整对话原文。"""
    occurred_at: datetime
    emotion_tag: str
    emotion_score: int
    risk_level: str


class PsychProfileRecord(BaseModel):
    """学生本人心理画像响应：最近评估结果和有限条数的历史摘要。"""
    student_id: int
    latest_emotion_tag: str | None
    emotion_score: int | None
    last_interaction_at: datetime | None
    emotion_history: list[PsychHistoryItem]


class PsychAlertRecord(BaseModel):
    """班主任心理预警响应：风险等级、跟进状态、负责人和处置说明。"""
    id: int
    student_id: int
    trigger_reason: str
    risk_score: int
    risk_level: str
    status: str
    assigned_teacher_id: int | None
    resolution_note: str | None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class PsychAlertStatusUpdate(BaseModel):
    """心理预警状态更新请求体：只能开始跟进或解除，并可填写处置说明。"""
    status: str = Field(pattern="^(FOLLOWING_UP|RESOLVED)$")
    resolution_note: str | None = Field(default=None, max_length=2000)


class AssignedStudentRecord(BaseModel):
    """班主任负责的学生名单：档案编号用于请假、工单与成绩关联。

    附带学生联系手机与邮箱，供心理预警等需要主动联系的场景直接使用；
    ``class_teachers`` 是该学生当前全部班主任，便于同班两位班主任协同。
    """
    student_id: int
    real_name: str
    student_number: str | None = None
    enrollment_status: str
    assignment_type: str
    contact_phone: str | None = None
    contact_email: str | None = None
    class_teachers: list[str] = []
