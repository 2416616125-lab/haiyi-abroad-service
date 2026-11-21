# 后端模块导览

当前后端使用 **FastAPI + SQLAlchemy + SQLite**。代码按职责拆分，业务功能增加时可在现有边界上扩展。

## 1. 一次请求会经过哪些层

```text
前端 / API 调用方
    ↓ HTTP 请求
app/main.py 注册路由
    ↓
app/api/ 路由：读取参数、检查角色、调用服务
    ↓
app/schemas/ 校验请求字段并整理响应字段
    ↓
app/services/ 执行业务规则与数据范围检查
    ↓
app/models/ 描述数据库表，app/database/ 提供数据库连接
    ↓
SQLite 数据库
```

权限不能只靠前端隐藏按钮。后端会在路由依赖和服务逻辑中校验身份、角色及可访问的数据范围。

## 2. 目录与模块分别做什么

### `app/main.py`

启动 FastAPI 应用，并把各组路由安装到应用中。这里还处理直接运行 `python app/main.py` 时的模块搜索路径，避免 Python 找不到 `app` 包。

### `app/api/`：HTTP 接口层

路由函数负责定义 URL、HTTP 方法、参数格式、身份依赖和响应模型；核心业务委托给 `services`。

| 文件 | 用途 |
| --- | --- |
| `health.py` | 健康检查，确认服务可响应 |
| `auth.py` | 登录、学员注册、退出、注销账号、查询当前登录账号 |
| `admin.py` | 管理员后台概览和账号管理入口 |
| `admin_access.py` | 组织、角色、员工与学生负责关系管理 |
| `admin_data.py` | 后台业务明细查询和汇总 |
| `admin_events.py` | 后台活动管理接口 |
| `admin_courses.py` | 后台课程、项目目录维护接口 |
| `student.py` | 学生请假、反馈、成绩等本人业务接口 |
| `employee.py` | 员工日报、学生事务处理、成绩和心理预警等接口；`/employee/students` 返回本人负责的学生名单 |
| `leader.py` | 领导部门视图：部门概览、团队今日进度 |
| `directory.py` | 后台人员目录：学生与员工扁平列表，供后台下拉与表格使用 |
| `crm.py` | 员工 CRM 线索和跟进接口 |
| `customer.py` | 客户公开查询、活动报名和项目推荐接口 |
| `agent_tools.py` | Agent 工具网关（Dify 调用），无需 Bearer，统一返回结果信封 |
| `employee_commands.py` | 员工受控自然语言业务指令入口 |
| `assistant.py` | 智能助手代理：`/assistant/status` 与 `/assistant/chat`，按登录身份选 Dify 应用并注入身份参数 |

账号自助相关的两个接口：

- `POST /api/auth/register`：学员自助注册。登录名唯一（冲突返回 409）、密码至少 8 位；成功后直接返回令牌，并自动创建 `student_profile` 与学号（`S0001` 顺延）。员工账号不开放自助注册。
- `POST /api/auth/deactivate`：已登录学员注销账号，需要再次提交密码。账号状态置为 `DISABLED`（数据库只允许 `ACTIVE` / `DISABLED`）、撤销全部会话，并写入 `SELF_DEACTIVATE` 审计记录；不物理删除档案，成绩与请假等记录保留。员工账号调用返回 403。

### `app/core/`：通用规则

| 文件 | 用途 |
| --- | --- |
| `config.py` | 读取数据库位置、会话有效期等应用配置 |
| `security.py` | 密码哈希、登录令牌哈希等安全工具 |
| `permissions.py` | 校验登录会话、角色，以及学生/线索数据范围 |

### `app/database/`：数据库基础设施

| 文件 | 用途 |
| --- | --- |
| `connection.py` | 创建 SQLAlchemy Engine 和 Session；为每个请求提供并关闭数据库会话 |
| `init_db.py` | 执行项目根目录 `schema.sql`，创建 SQLite 数据库结构 |

### `app/models/`：数据库表映射

每个 ORM 模型对应一张（或一组相关）数据库表。它们描述表名、列、主外键和关系；不要把 HTTP 请求校验规则放在这里。

| 文件 | 主要数据 |
| --- | --- |
| `auth.py` | 用户、角色、员工/学生档案、负责关系、登录会话 |
| `admin.py` | 后台审计日志 |
| `student.py` | 请假、反馈工单、成绩、心理预警等学生业务记录 |
| `employee.py` | 员工日报 |
| `crm.py` | 客户线索及跟进记录 |
| `event.py` | 活动及报名记录 |
| `course.py` | 课程和留学项目目录 |

### `app/schemas/`：接口数据结构

用 Pydantic 定义 API 接收和返回的数据，例如必填字段、长度、范围、枚举值和响应字段。Schema 是接口格式，不是数据库表。

| 文件 | 对应数据 |
| --- | --- |
| `auth.py`、`admin.py`、`admin_access.py`、`admin_data.py` | 登录、后台账号、组织权限、后台查询 |
| `student.py`、`employee.py` | 学生与员工业务请求/响应 |
| `leader.py` | 部门概览与团队成员进度 |
| `directory.py` | 后台人员目录条目 |
| `crm.py`、`event.py`、`course.py` | CRM、活动、课程与项目 |
| `command.py` | 受控自然语言指令 |

### `app/services/`：业务规则层

这里负责“业务上应该怎样做”，包括数据范围检查、状态流转、查询、写入及事务提交。把业务规则放在服务层，可避免同一规则散落在多个路由中。

| 文件 | 用途 |
| --- | --- |
| `auth_service.py` | 登录、退出及会话生命周期 |
| `admin_service.py` | 后台概览、账号/组织管理、业务明细查询和目录管理 |
| `student_service.py` | 学生请假等学生侧写入规则 |
| `employee_service.py` | 日报、请假审批、反馈处理、成绩和心理预警等员工侧规则 |
| `leader_service.py` | 领导部门视图的只读聚合（团队规模、今日填报、线索漏斗与趋势） |
| `crm_service.py` | 线索负责人、数据可见范围、跟进和状态规则 |
| `event_service.py` | 活动查询、维护、报名、名额与重复报名校验 |
| `profile_service.py` | 学习意向整理及课程/项目推荐 |
| `psych_service.py` | 当前本地版本的关键词情绪评估与心理画像规则 |
| `nl_command_service.py` | 将自然语言限制在允许的指令/业务操作白名单内 |

### `scripts/create_admin.py`

开发初始化辅助脚本，用来创建管理员账号。它不是常驻 API 服务。

### `scripts/seed_demo.py`

演示数据脚本，可重复执行（幂等）。会补齐两个部门、四个员工账号、一个学员账号、负责关系、课程项目、活动、线索跟进、成绩与近两日日报，便于各角色页面都有内容可看。

```bash
python3 scripts/seed_demo.py                 # 写入演示数据
python3 scripts/seed_demo.py --hide-test-data # 同时下架标题带“【测试数据】”的课程与活动
python3 scripts/seed_demo.py --dry-run        # 只看将写入什么，最后回滚
```

新建账号的密码统一为 `Yuejiao@2026`；`admin01 / advisor01 / teacher01 / student01` 等既有账号密码不变。

### `schema.sql`

位于后端目录的上一级项目根目录，是 SQLite 数据表结构的 SQL 定义；`app/database/init_db.py` 会读取它初始化数据库。

## 3. 数据权限应如何理解

- **学生账号**：正常业务查询限定到本人档案和本人记录。
- **班主任**：学生事务接口按有效的“员工—学生负责关系”限制数据；有班主任角色不代表可以查看所有学生。
- **顾问/员工**：CRM 线索按负责人、部门及角色规则控制；自然语言指令也只能触发服务端白名单内的操作。
- **管理员**：可以使用后台管理接口管理授权范围内的数据。心理等敏感信息仍应遵循专门的数据授权规则，不能把“管理员”理解为自动获准查看所有敏感个案。

前端按角色显示不同菜单是体验设计；真正的数据保护必须由后端再次检查。

## 4. 前端站点

前端位于项目根目录的 `frontend/`，是**不需要构建**的静态站点（原生 ES Module + 单文件 CSS）。`app/main.py` 把它挂在 `/` 上，因此前后端同源，接口不需要跨域配置。

```text
frontend/
  index.html            挂载点：#app / #assistant-root / #overlay-root / #toast-root
  assets/css/app.css    设计令牌与全部组件样式
  assets/js/main.js     注册路由、启动引导、登录后跳转
  assets/js/assistant.js 右下角咨询助手浮窗（Dify 或本地知识模式）
  assets/js/core/       api.js 请求封装 / chat.js 对话内核 / ui.js 组件与格式化
                        layout.js 页头侧边栏 / router.js 路由
  assets/js/pages/      public.js 公开站点 / student.js 学员端 / employee.js 员工端 / admin.js 后台
```

### 路由与守卫

`core/router.js` 提供 `register / parseHash / go / render / startRouter`。每条路由声明：

- `layout`：`public`（营销页）、`app`（登录后工作台，先渲染骨架再填 `[data-slot]`）、`bare`（登录页）
- `requiresAuth`：未登录时跳转 `#/login?next=...`
- `allow`：允许的角色数组，不匹配则跳到 `denyTo`

角色为 `STUDENT / ADVISOR / CLASS_TEACHER / LEADER / ADMIN`，一个账号可拥有多个角色，菜单按角色合并生成（员工端另有领导分组）。

### 智能助手（三处入口）

三个 Dify chatflow 分别接到三个位置，对话 UI 由 `assets/js/core/chat.js` 统一提供（Markdown 表格/列表渲染、打字态、会话持久化），浏览器不接触任何 App Key：

| 入口 | 路由 | 使用的应用 | 说明 |
| --- | --- | --- | --- |
| 官网右侧漂浮窗「咨询助手」 | 全站（`/login`、`/admin*` 除外） | `customer` 客户咨询助手 | 未登录访客也可用，回答项目、政策、活动、留资 |
| 员工工作台「指令助手」 | `#/employee/assistant` | `employee` 员工助手 | 线索、请假审批、日报、心理预警；Dify 不通时自动回落到 `POST /api/employee/commands` 受控指令 |
| 学员端「智能助手」 | `#/student/assistant` | `student` 学生助手 | 成绩、请假、反馈进度、情绪陪伴；入口在侧边栏，并在「心理关怀」页留有跳转卡片 |

两个页内控制台已经自带完整对话界面，所以浮窗在这两个路由下会隐藏（`main.js::syncAssistant`），避免同一页面出现两套输入框。

后端代理接口：

| 接口 | 说明 |
| --- | --- |
| `GET /api/assistant/status` | 返回当前身份该用哪个助手（`customer` / `student` / `employee`）、显示名称、`configured` 三个应用是否已配置 |
| `POST /api/assistant/chat` | 入参 `{message, conversation_id?, app?}`，服务端按登录身份注入 `student_username` / `employee_username` 后转发 Dify，返回 `{answer, conversation_id, app, app_label}` |

选应用规则在 `app/api/assistant.py::_pick_app`：未登录只能用 `customer`；登录后按 `user_type` 决定可用范围，学员只能 `student`、员工只能 `employee`，跨角色显式指定（如学员传 `app=employee`）直接 403 —— 否则前端参数就能越权读到对方数据。

Dify 不可用时，浮窗自动降级为内置知识模式（用 `customer/projects`、`customer/events` 作答），员工指令助手降级为受控指令解析，保证离线也能演示。Dify 地址与三个 App Key 放在 `backend/.env`（参考 `.env.example`），由 `app/core/config.py` 读取：

```ini
DIFY_API_BASE=http://localhost/v1
DIFY_APP_CUSTOMER_KEY=app-xxx
DIFY_APP_STUDENT_KEY=app-xxx
DIFY_APP_EMPLOYEE_KEY=app-xxx
DIFY_TIMEOUT_SECONDS=120
```

## 4.1 Dify 侧配置（三个 chatflow + 六个知识库）

三个应用都是 `advanced-chat`（Chatflow），源码 DSL 在 `backend/dify/`：

| 文件 | 应用 | 节点数 | 知识库 |
| --- | --- | --- | --- |
| `dify_customer_assistant.yml` | 小俊服务客户咨询助手 | 54 | 留学政策库、公司业务库、公司信息库、常见问题FAQ库、用户研判规则库 |
| `dify_student_assistant.yml` | 小俊服务学生助手 | 49 | 留学政策库、用户研判规则库 |
| `dify_employee_assistant.yml` | 小俊服务员工助手 | 94 | 内部管理知识库、常见问题FAQ库、留学政策库 |

六个知识库都由 `backend/data/` 下的原始文档建立（`economy` 关键词检索模式，无 embedding 供应商时的可用方案）。

导入顺序：建知识库 → 建自定义工具（导入 `openapi.json`）→ `POST /apps/imports` 导入 DSL → 发布。

调试这三个 chatflow 时踩过的坑，改动时请注意：

1. **LLM 节点必须写 `{{#context#}}` 占位符**。Dify 只在提示词中出现该占位符时才把检索片段拼进 prompt；否则节点 `context` 虽为 `enabled: true`、检索也执行成功，但模型看不到任何片段，会拿通用知识作答（表现为答案很顺但公司名、项目名、金额全是编的）。
2. **DeepSeek 的 `thinking` 默认开启**，思考内容会污染分类器 JSON 解析与答复正文，所有 LLM / 分类 / 提取节点都要显式 `completion_params.thinking = false`。
3. **提取器对未填字段会给 0 而不是空**，`lead_id=0` 被后端当成真实编号，导致「新建线索」变成「更新不存在的线索」。已在 `app/schemas/agent_tool.py` 用 `model_validator` 统一把空串与 0 归一为 `None`。
4. **状态枚举要与后端一致**：`NEW/FOLLOWING_UP/SIGNED/LOST`、`PENDING/RESOLVED`。
5. **`economy` 模式每个分段只抽 `keyword_number` 个关键词（默认 10）**。分段太长会让「地址」「电话」这类关键信息挤不进关键词表而检索不到，分段太碎又会把「公司联系方式：」和「电话：020-xxxx」拆成两段。实践口径：按段落合并成约 300 字整块，并把 `datasets.keyword_number` 提到 40；这类信息最好单独整理一份自包含文档（如 `联系方式.md`）。
6. **员工助手的线索状态变更分支加了 `if-else` 拦截**：`lead_id` 为空时不调 upsert（该接口会新建线索），改为提示先查询编号，避免按姓名误建重复线索。
7. **别让模型跨量纲算平均分**：成绩表里同时有百分制课程与雅思 9 分制小分，原先提示词要求「给出平均分」，模型会算出 54.7 这种数。已改为只有同一量纲才给平均分，否则明确说明不合并计算。
8. **提示词里的内部术语会被照抄给用户**。曾经出现「根据规则匹配结果，为您推荐以下项目（按匹配度排序，最多 3 个）」「匹配度：93（规则匹配分，不是录取或签证概率）」「（来源：规则匹配结果）」「知识库片段中未列出该项目的具体学费金额」——原因是提示词里写了「标注（来源：文档名）」「按匹配度列出」。现在每个 LLM 节点的 system 末尾统一带【对外表达规范】（客户严格 / 学员中等 / 员工宽松），统一应答规则也改成业务语言（不再提 `data`、`message`、`ask_fields`）。改提示词时不要再让模型标注来源、输出分数或解释数据从哪来。
9. **`GET /apps/{id}/export` 导出的 DSL 不能直接回推**。该接口会把 UUID 编码成 64 位 base64（如 `5KeFzcdnBBR/...`），推回草稿后发布会因 `app_dataset_joins.dataset_id` 不是合法 uuid 而 500。要同步线上版本，用 `GET /workflows/publish` 取 graph（原始 UUID），export 只当骨架用。
10. **后端不要把 Dify 的原始报错透传给前端**。报错里带节点变量名（`Variable #17670030.text# not found`）与接口路径，`app/api/assistant.py` 现在只把它们写日志，前端收到的是「智能助手暂时没能回答，请稍后再试」。

## 4.2 智能助手与前端的关系

`frontend/assets/js/assistant.js`（浮窗）与 `core/chat.js`（页内控制台）只调后端两个接口，不持有任何密钥；`core/api.js` 里的 `assistantApi.status/chat` 是唯一出口。页面传入的 `app` 只是「想用哪个」，最终是否允许由服务端按登录身份判定。

浮窗显示策略在 `main.js::syncAssistant`：`/login`、`/admin*` 不显示；`/student/assistant`、`/employee/assistant` 也不显示，因为页内已经有对话控制台。


### 修改样式

颜色、字体、圆角、阴影集中在 `app.css` 顶部的 CSS 变量（纸白 `#FBFAF7`、藏蓝 `#12395B`、金棕 `#B58A3F`）。新增页面优先复用既有类（`.card`、`.tiles`、`.table.data`、`.split`、`.timeline` 等），不要另起一套。

## 5. 本地运行顺序

在 `backend` 目录打开终端：

```bash
python3 -m pip install -r requirements.txt
cp .env.example .env        # 填入 Dify 地址与三个 App Key；不填则助手走本地知识模式
python3 -m app.database.init_db
python3 scripts/create_admin.py
python3 scripts/seed_demo.py     # 可选：生成演示数据（幂等）
python3 app/main.py
```

启动后访问 `http://127.0.0.1:8000/` 即为公司展示首页；接口说明在 `http://127.0.0.1:8000/docs`。实际数据库位置由 `app/core/config.py` 决定；初始化脚本会基于 `schema.sql` 建表。运行前请确认当前目录是 `backend`，这样脚本路径和相对配置更容易理解。

若前端目录被移动，可用环境变量指定：`FRONTEND_DIR=/绝对路径/frontend python3 app/main.py`。目录不存在时后端照常启动，只是不托管静态页面，`/api` 不受影响。

## 6. 新增功能时可以照这个顺序

1. 在 `schema.sql` 设计需要持久保存的数据表。
2. 在 `app/models/` 增加 ORM 映射。
3. 在 `app/schemas/` 定义输入和输出格式。
4. 在 `app/services/` 编写数据范围校验和业务规则。
5. 在 `app/api/` 添加 URL，将参数交给服务并返回响应。
6. 如需新增路由文件，在 `app/main.py` 导入并 `include_router`。
7. 完成后再按项目既定步骤验证接口和权限。

保持这个顺序能让接口、业务规则、数据结构各司其职，也方便以后把 SQLite 替换成其他数据库，或把数据访问抽到仓储层。
