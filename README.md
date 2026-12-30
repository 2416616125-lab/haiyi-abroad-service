# 海驿跨境留学智服系统

面向跨境留学与国际教育服务场景的综合管理与智能咨询平台。访客可以了解课程项目和活动并咨询；学生与员工登录后进入各自的工作页面；管理员通过独立后台管理账号、组织和业务数据。智能咨询由 Dify Chatflow 提供，业务数据与权限由本项目后端处理。

## 功能概览

- **访客**：浏览课程项目、活动讲座和企业介绍，提交活动报名，并使用客户咨询助手。
- **学生**：查看成绩，提交和跟踪请假申请、反馈与心理关怀记录，使用学生助手。
- **员工**：按岗位权限处理学生事务、成绩、反馈和心理预警；顾问可以跟进客户线索，员工也可以填写日报、查询团队信息或使用受控业务指令。
- **管理员**：管理账号、角色、部门、员工和学生，并维护课程项目、活动、报名及业务记录。

后端会检查登录身份、角色和数据范围。学生只能访问本人数据；班主任按负责关系访问学生；员工可处理的客户和团队数据受岗位范围限制。

## 系统组成

```text
浏览器（静态前端） ── FastAPI 后端 ── SQLite 数据库
                         │
                         └── Dify Chatflow（可选，提供三个角色助手）
```

前端使用原生 HTML、CSS 和 JavaScript，由 FastAPI 同源托管；没有单独的前端构建步骤。后端使用 FastAPI 和 SQLAlchemy，默认数据库为 SQLite。

## 本地运行

以下命令适用于 macOS / Linux。项目按 Python 3.13 的本地开发环境编写。

### 1. 安装后端依赖

```bash
cd backend
python3.13 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
```

### 2. 初始化数据库

在 `backend` 目录、激活虚拟环境后执行：

```bash
python -m app.database.init_db
```

首次运行会根据项目根目录的 `schema.sql` 创建数据表。默认数据库文件为 `backend/data/yuejiao_service.db`。

### 3. 创建第一个管理员

```bash
python scripts/create_admin.py
```

按终端提示输入管理员登录名、姓名和密码。密码至少 12 位；此命令仅用于创建首个管理员。之后可由管理员在后台创建员工账号。学生可以从登录页面自助注册。

### 4. 启动服务

仍在 `backend` 目录执行：

```bash
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

打开以下地址：

- 平台首页：<http://127.0.0.1:8000/>
- API 交互文档：<http://127.0.0.1:8000/docs>
- 健康检查：<http://127.0.0.1:8000/api/health>

停止服务时，在运行终端按 `Ctrl+C`。

### 可选：载入演示数据

初始化数据库后，在 `backend` 目录执行：

```bash
python scripts/seed_demo.py
```

脚本会创建演示账号、学生负责关系、课程项目、活动、客户线索、成绩和日报，并在终端打印新建演示账号的登录信息。只在本地开发数据库中使用演示数据；不要把该脚本用于正式环境。

## Dify 智能助手

运行平台的基础功能不依赖 Dify；要启用客户、学生和员工助手，需要先在 Dify 中导入三个 Chatflow DSL，并为每个应用生成 API Key。

1. 在 Dify 导入 `backend/dify/dify_customer_assistant.yml`、`dify_student_assistant.yml` 和 `dify_employee_assistant.yml`。
2. 在项目根目录复制环境变量模板：

   ```bash
   cp backend/.env.example backend/.env
   ```

   然后填入 `DIFY_API_BASE` 和三个应用密钥：`DIFY_APP_CUSTOMER_KEY`、`DIFY_APP_STUDENT_KEY`、`DIFY_APP_EMPLOYEE_KEY`。
3. 重启后端。密钥只保存在后端环境文件中，不应放进前端代码。

本机 Docker 中的 Dify 需要通过工具访问 Mac 上的后端时，在 `backend` 目录用下面的命令启动：

```bash
API_BIND_HOST=0.0.0.0 \
OPENAPI_SERVER_URL=http://host.docker.internal:8000 \
python app/main.py
```

更多 DSL 导入、工具连接和环境差异说明见 [`backend/dify/README.md`](backend/dify/README.md)。

## 项目目录

| 路径 | 用途 |
| --- | --- |
| `frontend/` | 官网、登录页、学生端、员工端和管理后台的静态资源 |
| `backend/app/api/` | HTTP 接口与路由 |
| `backend/app/services/` | 业务处理逻辑 |
| `backend/app/models/` | 数据库模型 |
| `backend/app/schemas/` | 接口请求和响应的数据结构 |
| `backend/app/core/` | 配置、身份验证、权限与通用功能 |
| `backend/app/database/` | 数据库连接与初始化 |
| `backend/dify/` | 三个 Dify Chatflow DSL 和接入说明 |
| `backend/data/` | 本地数据库及业务知识资料 |
| `schema.sql` | 首次初始化数据库使用的表结构脚本 |

## 配置与数据

后端读取 `backend/.env` 中的配置。常用项包括：

| 配置项 | 用途 | 默认行为 |
| --- | --- | --- |
| `DATABASE_URL` | 数据库连接地址 | 使用项目本地 SQLite 文件 `backend/data/yuejiao_service.db` |
| `SESSION_TTL_HOURS` | 登录会话有效时长 | 12 小时 |
| `API_BIND_HOST` | 后端监听地址 | `127.0.0.1`，仅本机访问 |
| `OPENAPI_SERVER_URL` | OpenAPI 文档中供 Dify 访问的服务地址 | `http://127.0.0.1:8000` |
| `DIFY_API_BASE` | 后端访问 Dify 的 API 根地址 | `http://localhost/v1` |

本地 `.env` 和 SQLite 数据库文件已加入 Git 忽略规则。知识资料和测试材料可能包含个人信息，复制、共享或部署前请确认数据已获授权并符合项目的数据管理要求。

## 常见问题

- **提示 `No module named 'app'`**：先进入 `backend` 目录，再使用上面的模块启动命令；不要把工作目录切到 `backend/app`。
- **页面可以打开，但助手不可用**：检查三个 Dify 应用密钥、`DIFY_API_BASE` 和后端到 Dify 的网络连接。
- **Dify 工具无法访问 `127.0.0.1:8000`**：容器内的 `127.0.0.1` 指向容器本身。按上面的 Docker 启动方式监听 `0.0.0.0`，并将工具服务地址设为 `host.docker.internal:8000`。
- **首页没有课程或活动**：公开页面只展示已发布的数据；请确认后台记录的发布状态，并确认数据库中已有对应数据。

本 README 介绍本地开发运行方式；正式部署还需按实际环境配置数据库、网络访问、密钥和备份策略。
