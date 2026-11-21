"""应用配置：允许通过环境变量调整数据库位置和登录会话时长。"""

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[2]
PROJECT_ROOT = BACKEND_DIR.parent
DATABASE_DIR = BACKEND_DIR / "data"


def _load_env_file(path: Path) -> None:
    """读取 backend/.env，已存在的环境变量优先，便于部署时覆盖。"""
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_env_file(BACKEND_DIR / ".env")

# 前端为无需构建的静态站点，直接由 FastAPI 托管；
# 因此本地只需启动一个进程即可同时打开页面与接口。
FRONTEND_DIR = Path(os.getenv("FRONTEND_DIR", (PROJECT_ROOT / "frontend").as_posix()))
DATABASE_URL = os.getenv(
    "DATABASE_URL",
    f"sqlite:///{(DATABASE_DIR / 'yuejiao_service.db').as_posix()}",
)
SESSION_TTL_HOURS = int(os.getenv("SESSION_TTL_HOURS", "12"))

# OpenAPI 中供 Dify 等工具平台调用的后端根地址。
# 本机开发默认值适合本机程序访问；Dify 在 Docker 或云端运行时，需要改为它可访问的地址。
OPENAPI_SERVER_URL = os.getenv("OPENAPI_SERVER_URL", "http://127.0.0.1:8000")

# 服务监听地址默认只开放给本机；本机 Docker 中的 Dify 要访问后端时，
# 可在启动命令中临时设置为 0.0.0.0，再通过 host.docker.internal 访问。
API_BIND_HOST = os.getenv("API_BIND_HOST", "127.0.0.1")

# ---------------------------------------------------------------- Dify 智能助手
# 浏览器不直接访问 Dify：前端只调本服务的 /api/assistant/*，应用密钥留在服务端。
DIFY_API_BASE = os.getenv("DIFY_API_BASE", "http://localhost/v1").rstrip("/")
DIFY_APP_KEYS = {
    "customer": os.getenv("DIFY_APP_CUSTOMER_KEY", ""),
    "student": os.getenv("DIFY_APP_STUDENT_KEY", ""),
    "employee": os.getenv("DIFY_APP_EMPLOYEE_KEY", ""),
}
DIFY_TIMEOUT_SECONDS = int(os.getenv("DIFY_TIMEOUT_SECONDS", "120"))
# 规则未命中时的 LLM 二次复核（独立工作流应用），留空则关闭该兜底。
DIFY_APP_PSYCH_CHECK_KEY = os.getenv("DIFY_APP_PSYCH_CHECK_KEY", "")
DIFY_PSYCH_CHECK_TIMEOUT = float(os.getenv("DIFY_PSYCH_CHECK_TIMEOUT", "8"))
