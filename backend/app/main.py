"""FastAPI 应用入口，可从任意工作目录直接运行本文件。"""

# 必须在导入 app.* 项目模块之前把 backend 根目录放入模块搜索路径。
# 直接运行本文件时，Python 默认只会将 app 目录本身加入 sys.path。
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import uvicorn
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.api import (
    assistant,
    admin, admin_access, admin_courses, admin_data, admin_events, admin_people, admin_records,
    agent_tools, auth, badges, crm, customer, leader_directory,
    directory, employee, employee_commands, export as export_api, health, leader, student,
)
from app.core.config import API_BIND_HOST, FRONTEND_DIR, OPENAPI_SERVER_URL
from app.core.timeutil import localize_timestamps

from fastapi.responses import JSONResponse


class LocalizedJSONResponse(JSONResponse):
    """所有 JSON 响应统一把系统时间换算成北京时间。

    放在响应类里而不是逐个改 schema：新增接口不需要记得处理时间，
    也不会出现「有的模块差 8 小时、有的不漏」的半吊子状态。
    """

    def render(self, content) -> bytes:
        return super().render(localize_timestamps(content))

# 显式声明服务器地址：FastAPI 默认可能省略 OpenAPI 的 servers 字段，
# 而 Dify 导入 API 工具时需要知道实际请求发往哪个后端地址。
app = FastAPI(
    title="海驿跨境留学智服系统",
    version="0.1.0",
    servers=[{"url": OPENAPI_SERVER_URL, "description": "海驿跨境留学智服系统后端 API"}],
    default_response_class=LocalizedJSONResponse,
)
# 按业务领域拆分路由，便于以后新增功能时只扩展对应模块。
# 用户端、员工端和后台端在界面上分开，最终的权限仍由各路由依赖负责校验。
app.include_router(health.router)
app.include_router(auth.router)
app.include_router(badges.router)
app.include_router(admin.router)
app.include_router(admin_access.router)
app.include_router(admin_data.router)
app.include_router(directory.router)
app.include_router(student.router)
app.include_router(employee.router)
app.include_router(leader.router)
app.include_router(crm.router)
app.include_router(customer.router)
app.include_router(admin_events.router)
app.include_router(admin_courses.router)
app.include_router(admin_records.router)
app.include_router(admin_people.router)
app.include_router(leader_directory.router)
app.include_router(employee_commands.router)
app.include_router(agent_tools.router)
app.include_router(assistant.router)
app.include_router(export_api.router)

class NoCacheStaticFiles(StaticFiles):
    """开发期静态资源禁用缓存。

    前端是没有构建步骤的原生 ESM，浏览器会按 URL 缓存模块；改了 api.js 之类的子模块后，
    页面仍可能执行旧模块（典型表现就是「authApi.register is not a function」）。
    这里对 html/js/css 统一返回 no-store，改完前端刷新即可生效。
    """

    async def get_response(self, path: str, scope):
        response = await super().get_response(path, scope)
        if path.endswith((".html", ".js", ".css")) or path in ("", "."):
            response.headers["Cache-Control"] = "no-store, must-revalidate"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
        return response


# 前端是不需要构建的静态站点，和接口同源托管：本地只启动一个进程即可使用。
# 必须放在所有 /api 路由之后注册，否则根路径的静态挂载会抢先匹配接口请求。
if FRONTEND_DIR.is_dir():
    app.mount("/", NoCacheStaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")


if __name__ == "__main__":
    uvicorn.run(app, host=API_BIND_HOST, port=8000)
