"""客户免登录的活动与课程项目查询、报名和项目推荐接口。"""

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.database.connection import get_db
from app.models.course import CourseProject
from app.models.event import EventLecture
from app.schemas.course import (
    CourseProjectRecord,
    ProfileRecommendationRequest,
    ProfileRecommendationResponse,
)
from app.schemas.crm import PublicInquiryCreate, PublicInquiryReceipt
from app.schemas.event import EventRecord, RegistrationCreate, RegistrationReceipt
from app.services import crm_service, event_service
from app.services.profile_service import (
    extract_profile, get_published_project, list_published_projects, recommend_projects,
)

router = APIRouter(prefix="/api/customer", tags=["客户服务"])


@router.get("/events", response_model=list[EventRecord])
def list_public_events(
    event_type: str | None = Query(default=None, max_length=80),
    keyword: str | None = Query(default=None, max_length=150),
    db: Session = Depends(get_db),
) -> list[EventLecture]:
    """GET /api/customer/events：公开查询已发布活动，返回活动记录数组。"""
    return event_service.list_public_events(db, event_type=event_type, keyword=keyword)


@router.get("/events/{event_id}", response_model=EventRecord)
def get_public_event(event_id: int, db: Session = Depends(get_db)) -> EventLecture:
    """GET /api/customer/events/{event_id}：返回指定已发布活动；未发布或不存在时返回 404。"""
    return event_service.get_public_event(db, event_id)


@router.post(
    "/events/{event_id}/registrations",
    response_model=RegistrationReceipt,
    status_code=status.HTTP_201_CREATED,
)
def register_for_event(
    event_id: int,
    payload: RegistrationCreate,
    db: Session = Depends(get_db),
) -> RegistrationReceipt:
    """POST /api/customer/events/{event_id}/registrations：为客户报名活动，返回报名回执。"""
    return RegistrationReceipt(**event_service.register_customer(
        db,
        event_id=event_id,
        customer_name=payload.customer_name,
        contact_phone=payload.contact_phone,
    ))


@router.get("/projects", response_model=list[CourseProjectRecord])
def list_public_projects(
    keyword: str | None = Query(default=None, max_length=150),
    category: str | None = Query(default=None, max_length=100),
    db: Session = Depends(get_db),
) -> list[CourseProject]:
    """GET /api/customer/projects：公开查询已发布课程/项目，返回目录记录数组。"""
    return list_published_projects(db, keyword=keyword, category=category)


@router.get("/projects/{project_id}", response_model=CourseProjectRecord)
def get_public_project(project_id: int, db: Session = Depends(get_db)) -> CourseProject:
    """GET /api/customer/projects/{project_id}：返回指定已发布课程或项目的详情。"""
    return get_published_project(db, project_id)


@router.post("/recommendations", response_model=ProfileRecommendationResponse)
def recommend_public_projects(
    payload: ProfileRecommendationRequest,
    db: Session = Depends(get_db),
) -> ProfileRecommendationResponse:
    """POST /api/customer/recommendations：根据请求中提供的意向字段返回项目匹配、理由和摘要。"""
    profile = extract_profile(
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
    projects = list_published_projects(db, keyword=None, category=None)
    return ProfileRecommendationResponse(**recommend_projects(profile, projects))


@router.post(
    "/inquiries",
    response_model=PublicInquiryReceipt,
    status_code=status.HTTP_201_CREATED,
)
def submit_public_inquiry(
    payload: PublicInquiryCreate,
    db: Session = Depends(get_db),
) -> PublicInquiryReceipt:
    """POST /api/customer/inquiries：官网免费评估后留资，写入 CRM 线索并自动分配顾问。"""
    lead, created, owner_name = crm_service.intake_public_inquiry(
        db,
        customer_name=payload.customer_name,
        contact_phone=payload.contact_phone,
        background_info=payload.background_info,
    )
    return PublicInquiryReceipt(
        lead_id=lead.id,
        created=created,
        owner_name=owner_name,
        message=(
            f"已收到，{owner_name or '顾问'}会在 1 个工作日内联系你"
            if created
            else "已记录你的补充信息，顾问会尽快联系你"
        ),
    )
