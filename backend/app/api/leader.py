"""领导视图 HTTP 路由：只读的团队看板与部门成员快照。

与 ``/api/admin/*`` 的区别：这里只服务“部门负责人看自己部门”，
不提供任何跨部门或账号维护能力；数据范围由服务层按部门强制收窄。
"""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.auth import User
from app.schemas.leader import LeaderOverview, LeaderTeamResponse
from app.services import leader_service, leader_teaching_service

router = APIRouter(prefix="/api/leader", tags=["领导视图"])

# 管理员也允许查看，便于在后台之外验证部门看板；普通员工一律 403。
_LEADER_ROLES = ("LEADER", "ADMIN")


@router.get("/overview", response_model=LeaderOverview)
def get_leader_overview(
    db: Session = Depends(get_db),
    leader: User = Depends(require_roles(*_LEADER_ROLES)),
) -> LeaderOverview:
    """GET /api/leader/overview：返回本部门团队与线索的聚合统计。"""
    return LeaderOverview(**leader_service.query_overview(db, leader))


@router.get("/team", response_model=LeaderTeamResponse)
def get_leader_team(
    db: Session = Depends(get_db),
    leader: User = Depends(require_roles(*_LEADER_ROLES)),
) -> LeaderTeamResponse:
    """GET /api/leader/team：返回本部门成员及其日报、线索快照。"""
    return LeaderTeamResponse(**leader_service.query_team(db, leader))


@router.get("/teaching-overview")
def get_leader_teaching_overview(
    db: Session = Depends(get_db),
    leader: User = Depends(require_roles(*_LEADER_ROLES)),
) -> dict:
    """GET /api/leader/teaching-overview：教学部看板的学员成绩与心理预警汇总。

    只返回聚合数字（人数、均分、档位分布、风险构成），不含个案原文与情绪记录内容。
    """
    return leader_teaching_service.query_teaching_overview(db, leader)
