"""课程项目查询、推荐与后台维护数据结构。"""

from pydantic import BaseModel, Field


class CourseProjectCreate(BaseModel):
    """后台创建课程/项目的请求体；is_published 控制客户侧是否可见。"""
    project_name: str = Field(min_length=1, max_length=200)
    category: str | None = Field(default=None, max_length=100)
    description: str | None = Field(default=None, max_length=5000)
    target_audience: str | None = Field(default=None, max_length=2000)
    tuition_text: str | None = Field(default=None, max_length=500)
    duration_text: str | None = Field(default=None, max_length=200)
    is_published: bool = False
    is_deleted: bool = False


class CourseProjectUpdate(BaseModel):
    """后台更新课程/项目的请求体；允许只提交需要变更的字段。"""
    project_name: str | None = Field(default=None, min_length=1, max_length=200)
    category: str | None = Field(default=None, max_length=100)
    description: str | None = Field(default=None, max_length=5000)
    target_audience: str | None = Field(default=None, max_length=2000)
    tuition_text: str | None = Field(default=None, max_length=500)
    duration_text: str | None = Field(default=None, max_length=200)
    is_published: bool | None = None


class CourseProjectRecord(BaseModel):
    """课程/项目响应结构：公开名称、类别、介绍、受众、费用、时长与发布状态。"""
    id: int
    project_name: str
    category: str | None
    description: str | None
    target_audience: str | None
    tuition_text: str | None
    duration_text: str | None
    is_published: bool = False

    model_config = {"from_attributes": True}


class ProfileRecommendationRequest(BaseModel):
    """项目推荐请求体：支持自然语言，也支持显式画像字段。"""
    raw_text: str | None = Field(default=None, max_length=5000)
    name: str | None = Field(default=None, max_length=100)
    age: int | None = Field(default=None, ge=10, le=100)
    education: str | None = Field(default=None, max_length=100)
    education_status: str | None = Field(default=None, max_length=50)
    # 在读年级或毕业阶段，如“高二”“高中毕业”“初中毕业”。
    # 新加坡项目的招生路径会按阶段区分，因此不要仅凭年龄推断年级。
    study_stage: str | None = Field(default=None, max_length=100)
    intent: str | None = Field(default=None, max_length=100)
    language_level: str | None = Field(default=None, max_length=200)
    hands_on: str | None = Field(default=None, max_length=100)
    logical_thinking: str | None = Field(default=None, max_length=100)
    german_learning_ability: str | None = Field(default=None, max_length=200)
    no_criminal_record: bool | None = None
    family_support: bool | None = None


class RecommendedProject(BaseModel):
    """单条推荐结果：说明画像匹配程度和仍需人工确认的条件。"""
    project: CourseProjectRecord
    reason: str
    score: int
    eligibility_status: str = "初步匹配"
    conditions_to_confirm: list[str] = Field(default_factory=list)


class ProfileRecommendationResponse(BaseModel):
    """项目推荐响应：标准化画像、匹配列表、最佳匹配、摘要和缺失信息。"""
    profile: dict
    matches: list[RecommendedProject]
    best_match: RecommendedProject | None
    summary: str
    missing_fields: list[str] = Field(default_factory=list)
