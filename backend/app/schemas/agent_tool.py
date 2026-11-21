"""Agent 工具网关的数据契约（Dify 只做决策 / FastAPI 只做执行）。

设计约定：

1. 所有请求模型字段一律 ``Optional``，且**不加长度/范围约束**。这样 Dify 侧
   多传字段、传空串、传超长文本都不会触发 FastAPI 的 422，缺失或非法参数
   统一由 ``app/api/agent_tools.py`` 转换成 ``ok=false`` + ``next.type=ask_fields``，
   便于对话层追问而不是把技术错误抛给终端用户。
2. 所有响应统一使用 :class:`AgentToolResult` 信封，``data`` 内部只放扁平、
   语义清晰的业务字段（``leave_id`` / ``status`` / ``start_time`` 等），
   方便 LLM 直接引用；同义中文解释写在 ``message`` 与字段的 ``description`` 中。
3. 本模块只描述契约，不承载任何业务逻辑，也不访问数据库。
"""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

AgentNextType = Literal["finish", "ask_fields", "retry", "escalate"]


class AgentNextField(BaseModel):
    """需要向用户补充追问的一个字段。"""

    label: str = Field(
        description="要追问的字段中文名称，可直接用于对话提问",
        examples=["联系电话"],
    )
    example: str | None = Field(
        default=None,
        description="可直接展示给用户的填写示例",
        examples=["13800138000"],
    )
    reason: str | None = Field(
        default=None,
        description="为什么必须补充该字段，用于向用户解释",
        examples=["缺少联系电话无法安排顾问回访"],
    )


class AgentNext(BaseModel):
    """决策层下一步动作建议。"""

    type: AgentNextType = Field(
        default="finish",
        description=(
            "finish=本轮已结束可直接回复用户；"
            "ask_fields=需要向用户追问 fields 中的字段后再次调用；"
            "retry=参数或状态不允许，可修正后重试同一工具；"
            "escalate=当前无法自助处理，需转人工或提示用户走其他渠道"
        ),
    )
    fields: list[AgentNextField] = Field(
        default_factory=list,
        description="当 type=ask_fields 时，需要向用户追问的字段清单（可为空表示只需口头补充）",
    )
    hint: str | None = Field(
        default=None,
        description="给决策层的补充提示，可为空",
        examples=["可先调用 agent_customer_list_events 让用户选择活动"],
    )


class AgentToolResult(BaseModel):
    """所有 agent 工具端点共用的响应信封。"""

    ok: bool = Field(
        description="true=业务动作已执行成功；false=未执行成功，请按 next.type 处理",
    )
    tool: str = Field(
        description="被调用的工具名，等于 operationId 去掉 agent_ 前缀",
        examples=["customer_lead_register"],
    )
    data: dict[str, Any] = Field(
        default_factory=dict,
        description="业务结果，字段扁平且命名语义化，可直接引用到回复中",
    )
    message: str = Field(
        description="给用户看的一句话中文摘要",
        examples=["已收到您的登记信息，顾问会在 1 个工作日内与您联系"],
    )
    next: AgentNext = Field(
        default_factory=AgentNext,
        description="下一步动作建议",
    )


class AgentRequest(BaseModel):
    """agent 请求基类：忽略未声明字段，避免 Dify 多传参数触发 422。"""

    model_config = ConfigDict(extra="ignore")

    @model_validator(mode="before")
    @classmethod
    def _blank_identifier_to_none(cls, data: Any) -> Any:
        """把空串、0 这类“未填写”标记归一为 None。

        Dify 的参数提取节点在字段没填时会给出 0 或空串，若不归一，
        ``lead_id=0`` 会被当成真实编号去做更新，导致「线索不存在」这类误判。
        """
        if not isinstance(data, dict):
            return data
        cleaned = dict(data)
        for key, value in cleaned.items():
            if not key.endswith("_id"):
                continue
            if value is None:
                continue
            if isinstance(value, str):
                text = value.strip()
                if not text or text in {"0", "0.0"}:
                    cleaned[key] = None
            elif isinstance(value, (int, float)) and not isinstance(value, bool) and value == 0:
                cleaned[key] = None
        return cleaned


# ---------------------------------------------------------------- 客户侧请求模型


class AgentCustomerLeadRegisterRequest(AgentRequest):
    """客户留资登记：姓名 + 电话必填，其余为可选意向信息。"""

    customer_name: str | None = Field(
        default=None,
        description="客户姓名，用于称呼与登记；缺少时会追问",
        examples=["张三"],
    )
    contact_phone: str | None = Field(
        default=None,
        description="联系电话，需含至少 6 位数字；缺少时会追问",
        examples=["13800138000"],
    )
    intent: str | None = Field(
        default=None,
        description="意向方向，如“德国双元制”“日本就职”“新加坡留学”",
        examples=["德国双元制"],
    )
    employee_username: str | None = Field(
        default=None,
        description=(
            "发起对话的顾问工号（Dify 传 sys.user_id）。访客留空，留空时按轮询分配负责人；"
            "填写且匹配到在职员工时，线索直接归该顾问"
        ),
        examples=["advisor01"],
    )
    conversation_id: str | None = Field(
        default=None,
        description="本轮对话编号（Dify 传 sys.conversation_id），用于回捞客户前几轮原话补全孩子画像",
        examples=["c27225bb-6104-46a0-a2c2-b0412b96731f"],
    )
    raw_text: str | None = Field(
        default=None,
        description="客户原话/自我介绍，可包含年龄、学历、语言水平等，用于顺带生成推荐",
        examples=["我今年 20 岁，高中毕业，想去德国读双元制，德语零基础"],
    )
    event_id: int | None = Field(
        default=None,
        description="若客户是在某个活动/讲座页面登记，可传活动编号，将同时完成活动报名",
        examples=[12],
    )


class AgentCustomerRecommendProjectsRequest(AgentRequest):
    """项目推荐：支持自然语言画像，也支持显式画像字段。"""

    raw_text: str | None = Field(
        default=None,
        description="客户原话或自我介绍全文，系统会从中抽取画像",
        examples=["我 21 岁，大专毕业，想出国工作，家里支持，无犯罪记录"],
    )
    name: str | None = Field(default=None, description="客户姓名", examples=["李四"])
    age: int | None = Field(default=None, description="年龄（10-100 的整数）", examples=[21])
    education: str | None = Field(
        default=None,
        description="最高学历，如“高中”“大专”“本科”",
        examples=["大专"],
    )
    education_status: str | None = Field(
        default=None,
        description="在读或毕业状态，如“在读”“毕业”",
        examples=["毕业"],
    )
    study_stage: str | None = Field(
        default=None,
        description="在读年级或毕业阶段，如“高二”“高中毕业”“初中毕业”；不要仅凭年龄推断",
        examples=["高中毕业"],
    )
    intent: str | None = Field(
        default=None,
        description="出国意向方向，如“就业”“升学”“移民”“双元制”",
        examples=["双元制"],
    )
    language_level: str | None = Field(
        default=None,
        description="语言水平，如“德语 B1”“日语零基础”“英语雅思 5.5”",
        examples=["德语零基础"],
    )
    hands_on: str | None = Field(
        default=None,
        description="动手能力或技能偏好，如“强”“喜欢机械维修”",
        examples=["喜欢机械维修"],
    )
    logical_thinking: str | None = Field(
        default=None,
        description="逻辑思维能力描述，如“较强”“一般”",
        examples=["较强"],
    )
    german_learning_ability: str | None = Field(
        default=None,
        description="德语学习能力或计划，如“有学习计划”“担心学不会”",
        examples=["有明确学习计划"],
    )
    no_criminal_record: bool | None = Field(
        default=None,
        description="是否无犯罪记录，true=无",
        examples=[True],
    )
    family_support: bool | None = Field(
        default=None,
        description="家庭是否支持出国，true=支持",
        examples=[True],
    )


class AgentCustomerListEventsRequest(AgentRequest):
    """公开活动列表查询。"""

    event_type: str | None = Field(
        default=None,
        description="活动类型筛选，如“讲座”“宣讲会”，留空返回全部",
        examples=["讲座"],
    )
    keyword: str | None = Field(
        default=None,
        description="活动标题/内容关键词",
        examples=["德国"],
    )


class AgentCustomerGetEventRequest(AgentRequest):
    """单个公开活动详情查询。"""

    event_id: int | None = Field(
        default=None,
        description="活动编号；缺少时会追问，或先调用列表工具让用户选择",
        examples=[12],
    )


class AgentCustomerRegisterEventRequest(AgentRequest):
    """活动报名。"""

    event_id: int | None = Field(default=None, description="活动编号", examples=[12])
    event_name: str | None = Field(
        default=None,
        description="活动名称或主题；客户没给编号时用它匹配最近一场同名活动",
        examples=["德国双元制项目线上说明会"],
    )
    query: str | None = Field(
        default=None,
        description="客户本轮原话；抽取不到活动名称时用它兜底匹配活动",
        examples=["我想报名德国双元制项目线上说明会"],
    )
    customer_name: str | None = Field(
        default=None,
        description="报名人姓名；缺少时会追问",
        examples=["王五"],
    )
    contact_phone: str | None = Field(
        default=None,
        description="报名联系电话，需含至少 6 位数字；缺少时会追问",
        examples=["13900139000"],
    )


# ---------------------------------------------------------------- 学生侧请求模型


class _StudentRequest(AgentRequest):
    """学生侧请求基类：都需指明以哪个学生账号执行。"""

    student_username: str | None = Field(
        default=None,
        description="学生登录账号（不是姓名），用于确认以谁的身份执行；缺少时会追问",
        examples=["student01"],
    )


class AgentStudentLeaveSubmitRequest(_StudentRequest):
    """学生提交请假申请。"""

    reason: str | None = Field(
        default=None,
        description="请假原因，至少 2 个字；可包含日期与时长，系统会尝试自动解析",
        examples=["2026-12-01 到 2026-12-03 家中有事需要回家"],
    )
    start_time: str | None = Field(
        default=None,
        description="请假开始时间，格式 2026-12-01 09:00；留空则从原因中解析",
        examples=["2026-12-01 09:00"],
    )
    end_time: str | None = Field(
        default=None,
        description="请假结束时间，格式 2026-12-03 18:00；留空则按原因中的时长推算",
        examples=["2026-12-03 18:00"],
    )


class AgentStudentLeaveListRequest(_StudentRequest):
    """学生查询本人请假记录。"""

    status: str | None = Field(
        default=None,
        description="状态筛选：PENDING 待审批 / APPROVED 已通过 / REJECTED 已驳回，留空返回全部",
        examples=["PENDING"],
    )


class AgentStudentScoresListRequest(_StudentRequest):
    """学生查询本人成绩。"""

    course_name: str | None = Field(
        default=None,
        description="课程名关键词，留空返回全部成绩",
        examples=["德语"],
    )


class AgentStudentFeedbackSubmitRequest(_StudentRequest):
    """学生提交反馈/投诉。"""

    content: str | None = Field(
        default=None,
        description="反馈摘要，至少 2 个字；缺少时会追问",
        examples=["宿舍热水供应不稳定"],
    )
    detail: str | None = Field(
        default=None,
        description="详细说明，可为空",
        examples=["晚上 21 点后基本没有热水，希望协助处理"],
    )


class AgentStudentFeedbackListRequest(_StudentRequest):
    """学生查询本人反馈工单。"""

    status: str | None = Field(
        default=None,
        description="状态筛选：PENDING 待处理 / RESOLVED 已解决，留空返回全部",
        examples=["PENDING"],
    )


class AgentStudentWellbeingAssessRequest(_StudentRequest):
    """学生情绪评估。"""

    text: str | None = Field(
        default=None,
        description="学生本次表达的原文，用于情绪评估；缺少时会追问",
        examples=["最近压力很大，晚上总是睡不着觉"],
    )


class AgentStudentWellbeingProfileRequest(_StudentRequest):
    """学生查询本人心理画像摘要。"""


# ---------------------------------------------------------------- 员工侧请求模型


class _EmployeeRequest(AgentRequest):
    """员工侧请求基类：都需指明以哪个员工账号执行。"""

    employee_username: str | None = Field(
        default=None,
        description="员工登录账号（不是姓名），用于确认以谁的身份执行；缺少时会追问",
        examples=["teacher01"],
    )


class AgentEmployeeStudentLeavesListRequest(_EmployeeRequest):
    """班主任查询负责学生的请假记录。"""

    student_id: int | None = Field(
        default=None,
        description="学生档案编号，留空返回全部负责学生",
        examples=[7],
    )
    status: str | None = Field(
        default=None,
        description="状态筛选：PENDING / APPROVED / REJECTED，留空返回全部",
        examples=["PENDING"],
    )


class AgentEmployeeLeaveDecideRequest(_EmployeeRequest):
    """班主任审批请假。"""

    leave_id: int | None = Field(
        default=None,
        description="请假记录编号，来自学生请假列表工具；缺少时会追问",
        examples=[33],
    )
    approved: bool | None = Field(
        default=None,
        description="true=通过，false=驳回；缺少时会追问",
        examples=[True],
    )
    approval_note: str | None = Field(
        default=None,
        description="审批意见，可为空；驳回时建议填写原因",
        examples=["已核实家中确有急事，准假"],
    )


class AgentEmployeeFeedbackTicketsListRequest(_EmployeeRequest):
    """班主任查询负责学生的反馈工单。"""

    student_id: int | None = Field(default=None, description="学生档案编号，留空返回全部", examples=[7])
    status: str | None = Field(
        default=None,
        description="状态筛选：PENDING / RESOLVED，留空返回全部",
        examples=["PENDING"],
    )


class AgentEmployeeFeedbackResolveRequest(_EmployeeRequest):
    """班主任解决反馈工单。"""

    ticket_id: int | None = Field(
        default=None,
        description="反馈工单编号，来自反馈列表工具；缺少时会追问",
        examples=[18],
    )
    solution: str | None = Field(
        default=None,
        description="处理方案，至少 2 个字；缺少时会追问",
        examples=["已联系后勤检查热水设备，今晚恢复正常供应"],
    )


class AgentEmployeePsychAlertsListRequest(_EmployeeRequest):
    """班主任查询负责学生的心理预警。"""

    status: str | None = Field(
        default=None,
        description="跟进状态筛选：PENDING 待跟进 / FOLLOWING_UP 跟进中 / RESOLVED 已解除，留空返回全部",
        examples=["PENDING"],
    )


class AgentEmployeePsychAlertUpdateRequest(_EmployeeRequest):
    """更新心理预警的跟进状态。"""

    alert_id: int | None = Field(
        default=None,
        description="预警编号，来自心理预警列表工具；缺少时会追问",
        examples=[5],
    )
    status: str | None = Field(
        default=None,
        description="目标状态：FOLLOWING_UP 跟进中 / RESOLVED 已解除；缺少时会追问",
        examples=["FOLLOWING_UP"],
    )
    resolution_note: str | None = Field(
        default=None,
        description="处置或跟进说明，建议填写",
        examples=["已面谈，学生情绪平稳，继续跟踪两周"],
    )


class AgentEmployeeDailyReportUpsertRequest(_EmployeeRequest):
    """员工日报新增或更新。"""

    content: str | None = Field(
        default=None,
        description="日报内容；缺少时会追问",
        examples=["今天回访 5 位意向客户，2 位确定参加周末宣讲会"],
    )
    report_date: str | None = Field(
        default=None,
        description="日报日期，格式 2026-11-18；留空默认今天（上海时区）",
        examples=["2026-11-18"],
    )


class AgentEmployeeDailyReportListRequest(_EmployeeRequest):
    """员工日报查询。"""

    employee_id: int | None = Field(
        default=None,
        description="要查看的员工账号编号，留空按当前账号权限范围返回",
        examples=[3],
    )
    report_date: str | None = Field(
        default=None,
        description="日报日期，格式 2026-11-18；留空返回最近日报",
        examples=["2026-11-18"],
    )


class AgentEmployeeCrmLeadUpsertRequest(_EmployeeRequest):
    """CRM 线索新增或更新。"""

    lead_id: int | None = Field(
        default=None,
        description="线索编号；传值时做更新，留空时新建线索",
        examples=[21],
    )
    customer_name: str | None = Field(
        default=None,
        description="客户姓名；新建时必填，缺少时会追问",
        examples=["赵六"],
    )
    contact_phone: str | None = Field(default=None, description="联系电话", examples=["13700137000"])
    contact_email: str | None = Field(default=None, description="联系邮箱", examples=["zhao@example.com"])
    background_info: str | None = Field(
        default=None,
        description="客户背景与意向说明",
        examples=["23 岁，本科毕业，意向德国双元制，德语 A2"],
    )
    status: str | None = Field(
        default=None,
        description="线索状态：NEW 新建 / FOLLOWING_UP 跟进中 / SIGNED 已签约 / LOST 已流失；仅更新时生效",
        examples=["FOLLOWING_UP"],
    )
    status_reason: str | None = Field(
        default=None,
        description="状态变更原因，变更状态时至少 2 个字；缺少时会追问",
        examples=["客户已确认周末到访面谈"],
    )
    owner_employee_id: int | None = Field(
        default=None,
        description="线索负责人员工编号，留空由系统按角色规则分配",
        examples=[3],
    )


class AgentEmployeeCrmLeadListRequest(_EmployeeRequest):
    """CRM 线索查询。"""

    status: str | None = Field(
        default=None,
        description="状态筛选：NEW / FOLLOWING_UP / SIGNED / LOST，留空返回全部",
        examples=["FOLLOWING_UP"],
    )
    keyword: str | None = Field(
        default=None,
        description="客户姓名/电话/邮箱/背景关键词",
        examples=["德国"],
    )
    owner_employee_id: int | None = Field(
        default=None,
        description="按负责人员工编号筛选",
        examples=[3],
    )


class AgentEmployeeNaturalLanguageCommandRequest(_EmployeeRequest):
    """员工自然语言指令（白名单 7 类意图）。"""

    text: str | None = Field(
        default=None,
        description=(
            "员工原话，仅支持：查成绩、查日报、查客户、查投诉/反馈、"
            "审批请假、更新客户状态、更新投诉状态；缺少时会追问"
        ),
        examples=["帮我查一下王小明最近的成绩"],
    )


class AgentEmployeeScoreUpsertRequest(_EmployeeRequest):
    """员工录入或更新学生成绩（同一学生同一课程同一考试日期视为同一条记录）。"""

    student_username: str | None = Field(
        default=None,
        description="学生登录账号（不是姓名）；若员工给的是姓名，先追问账号；缺少时会追问",
        examples=["student01"],
    )
    course_name: str | None = Field(
        default=None,
        description="课程名称，例如“德语语法”“APS 审核辅导”；缺少时会追问",
        examples=["德语语法"],
    )
    score: float | None = Field(
        default=None,
        description="成绩分数，0-100 之间的数字；缺少时会追问",
        examples=[86.5],
    )
    exam_date: str | None = Field(
        default=None,
        description="考试日期，格式 YYYY-MM-DD；留空表示不记录考试日期",
        examples=["2026-11-10"],
    )
    remark: str | None = Field(
        default=None,
        description="成绩备注，例如“口语弱、需补课”；留空表示无备注",
        examples=["口语偏弱，下周补课一次"],
    )


class AgentEmployeeReportsSummaryRequest(_EmployeeRequest):
    """智能报告聚合：按报告类型对线索、日报、心理预警、投诉工单做只读统计。"""

    report_type: str | None = Field(
        default=None,
        description=(
            "报告类型：lead_analysis=客户经营分析报告、daily_summary=单日日报汇总、"
            "weekly_daily_summary=周度日报汇总、psych_weekly=学生心理健康周报、"
            "feedback_weekly=投诉处理周报、teaching_overview=教学概况（部门学员成绩与"
            "心理健康汇总，仅部门负责人可用）；缺少时会追问"
        ),
        examples=["teaching_overview"],
    )
    start_date: str | None = Field(
        default=None,
        description=(
            "统计开始日期，格式 YYYY-MM-DD；留空时按报告类型取默认区间"
            "（daily_summary 取今天，周报类取本周一至今天）"
        ),
        examples=["2026-11-01"],
    )
    end_date: str | None = Field(
        default=None,
        description="统计结束日期，格式 YYYY-MM-DD；留空时默认取今天",
        examples=["2026-11-18"],
    )
