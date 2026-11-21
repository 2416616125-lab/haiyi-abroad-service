"""学生侧请假申请与本人记录查询接口。"""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.permissions import get_current_user, has_role
from app.database.connection import get_db
from app.models.auth import StudentProfile, User
from app.models.student import StudentAdminService, StudentFeedbackTicket, StudentPsychProfile, StudentScore
from app.schemas.student import (
    EmotionAssessmentRequest, EmotionAssessmentResponse, FeedbackCreate, FeedbackRecord,
    LeaveCreate, LeaveRecord, MoodCheckInRequest, PsychHistoryItem, PsychProfileRecord, ScoreRecord,
)
from app.services.student_service import (
    apps_progress, calculate_leave_end, create_feedback_ticket, create_leave_request,
    cancel_leave_request, list_feedback_tickets, list_leave_requests, list_student_scores,
    mark_apps_viewed,
    normalize_datetime, parse_leave_times,
)
from app.services import psych_service

router = APIRouter(prefix="/api/student", tags=["学生服务"])


def _student_profile(db: Session, user: User) -> StudentProfile:
    """从已认证账号查档案，返回 StudentProfile；不是学生或未建档时抛 403。"""
    if not has_role(user, "STUDENT") or user.user_type != "STUDENT":
        raise HTTPException(status_code=403, detail="当前账号不是学生账号")
    profile = db.scalar(select(StudentProfile).where(StudentProfile.user_id == user.id))
    if profile is None:
        raise HTTPException(status_code=403, detail="当前账号尚未关联学生档案")
    return profile


@router.post("/leaves", response_model=LeaveRecord, status_code=status.HTTP_201_CREATED)
def submit_leave(
    payload: LeaveCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> StudentAdminService:
    """POST /api/student/leaves：提交本人请假申请，返回待审批记录；学生编号取自登录账号。"""
    student = _student_profile(db, user)
    if payload.start_time is not None and payload.end_time is not None:
        start_time = normalize_datetime(payload.start_time)
        end_time = normalize_datetime(payload.end_time)
    elif payload.start_time is not None:
        start_time = normalize_datetime(payload.start_time)
        # 已明确开始时间时，直接从事由抽取时长；未写时长则按一天处理。
        end_time = calculate_leave_end(start_time, payload.reason)
    elif payload.end_time is not None:
        raise HTTPException(status_code=422, detail="提供结束时间时也必须提供开始时间")
    else:
        start_time, end_time = parse_leave_times(payload.reason)

    return create_leave_request(db, student.id, start_time, end_time, payload.reason)


@router.get("/leaves", response_model=list[LeaveRecord])
def list_my_leaves(
    status_filter: str | None = Query(default=None, alias="status", pattern="^(PENDING|APPROVED|REJECTED|CANCELLED)$"),
    keyword: str | None = Query(default=None, max_length=100, description="请假事由模糊匹配"),
    start_date: date | None = Query(default=None, description="提交时间起（含当天）"),
    end_date: date | None = Query(default=None, description="提交时间止（含当天）"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[StudentAdminService]:
    """GET /api/student/leaves：查询本人请假记录，支持状态、事由与提交日期筛选。"""
    if start_date and end_date and start_date > end_date:
        raise HTTPException(status_code=400, detail="提交时间的起始日期不能晚于结束日期")
    student = _student_profile(db, user)
    return list_leave_requests(
        db, student.id, status_filter,
        keyword=keyword, start_date=start_date, end_date=end_date,
    )


@router.post("/feedback", response_model=FeedbackRecord, status_code=status.HTTP_201_CREATED)
def submit_feedback(
    payload: FeedbackCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> StudentFeedbackTicket:
    """POST /api/student/feedback：提交本人反馈，返回新工单记录；归属由登录账号确定。"""
    student = _student_profile(db, user)
    return create_feedback_ticket(db, student.id, payload.content, payload.detail)


@router.get("/feedback", response_model=list[FeedbackRecord])
def list_my_feedback(
    status_filter: str | None = Query(default=None, alias="status", pattern="^(PENDING|PROCESSING|RESOLVED)$"),
    keyword: str | None = Query(default=None, max_length=100, description="问题概述/补充说明模糊匹配"),
    start_date: date | None = Query(default=None, description="提交时间起（含当天）"),
    end_date: date | None = Query(default=None, description="提交时间止（含当天）"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[StudentFeedbackTicket]:
    """GET /api/student/feedback：查询本人反馈工单，支持状态、关键词与提交日期筛选。"""
    if start_date and end_date and start_date > end_date:
        raise HTTPException(status_code=400, detail="提交时间的起始日期不能晚于结束日期")
    student = _student_profile(db, user)
    return list_feedback_tickets(
        db, student.id, status_filter,
        keyword=keyword, start_date=start_date, end_date=end_date,
    )


@router.get("/scores", response_model=list[ScoreRecord])
def list_my_scores(
    course_name: str | None = Query(default=None, max_length=200, description="课程名称模糊匹配"),
    semester: str | None = Query(default=None, max_length=100, description="学期模糊匹配"),
    min_score: float | None = Query(default=None, ge=0, description="分数下限（含）"),
    max_score: float | None = Query(default=None, ge=0, description="分数上限（含）"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[StudentScore]:
    """GET /api/student/scores：查询本人成绩，支持课程、学期与分数区间筛选。"""
    if min_score is not None and max_score is not None and min_score > max_score:
        raise HTTPException(status_code=400, detail="分数下限不能大于上限")
    student = _student_profile(db, user)
    return list_student_scores(
        db, student.id, course_name,
        semester=semester, min_score=min_score, max_score=max_score,
    )


@router.get("/apps/progress")
def get_apps_progress(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict:
    """GET /api/student/apps/progress：本人请假与反馈中「有新进度未查看」的数量。"""
    student = _student_profile(db, user)
    return apps_progress(db, student)


@router.post("/apps/{scope}/viewed", status_code=status.HTTP_204_NO_CONTENT)
def mark_my_apps_viewed(
    scope: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> None:
    """POST /api/student/apps/{scope}/viewed：记录学员已查看请假或反馈列表。

    ``scope`` 取 ``leaves`` 或 ``feedback``；用于把侧栏与工作台的「新进度」清零。
    注意处理函数不能与导入的服务函数同名，否则会自己调用自己。
    """
    if scope not in ("leaves", "feedback"):
        raise HTTPException(status_code=422, detail="未知的查看类型")
    profile = _student_profile(db, user)
    mark_apps_viewed(db, profile, scope)



@router.post("/wellbeing/assess", response_model=EmotionAssessmentResponse)
def assess_my_emotion(
    payload: EmotionAssessmentRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> EmotionAssessmentResponse:
    """POST /api/student/wellbeing/assess：评估本人提交的文本并返回情绪结果与是否触发预警。"""
    student = _student_profile(db, user)
    result = psych_service.record_emotion_assessment(
        db, user_id=user.id, student_id=student.id, text=payload.text
    )
    return EmotionAssessmentResponse(**result)


@router.post("/wellbeing/mood", response_model=EmotionAssessmentResponse)
def check_in_my_mood(
    payload: MoodCheckInRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> EmotionAssessmentResponse:
    """POST /api/student/wellbeing/mood：心情打卡，记入情绪画像（不单独触发预警）。"""
    student = _student_profile(db, user)
    result = psych_service.record_mood(
        db, user_id=user.id, student_id=student.id, mood=payload.mood
    )
    return EmotionAssessmentResponse(**result)


@router.get("/wellbeing/profile", response_model=PsychProfileRecord)
def get_my_psych_profile(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> PsychProfileRecord:
    """GET /api/student/wellbeing/profile：返回当前登录学生本人的心理画像和近期情绪历史。"""
    student = _student_profile(db, user)
    return PsychProfileRecord(**psych_service.get_student_psych_profile(db, student.id))


@router.post("/leaves/{leave_id}/cancel", response_model=LeaveRecord)
def cancel_my_leave(
    leave_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> StudentAdminService:
    """POST /api/student/leaves/{leave_id}/cancel：撤回本人尚未审批的请假申请。"""
    student = _student_profile(db, user)
    return cancel_leave_request(db, student.id, leave_id)
