"""最小健康检查接口。"""

from fastapi import APIRouter

router = APIRouter(tags=["系统"])


@router.get("/api/health")
def health_check() -> dict[str, str]:
    """GET /api/health：检查服务是否能响应，成功时返回 {status: ok}。"""
    return {"status": "ok"}
