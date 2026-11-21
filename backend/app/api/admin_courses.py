"""管理员课程项目目录 HTTP 路由。"""

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.auth import User
from app.models.course import CourseProject
from app.schemas.course import CourseProjectCreate, CourseProjectRecord, CourseProjectUpdate
from app.services import admin_service

router = APIRouter(prefix="/api/admin", tags=["后台课程项目管理"])


@router.get("/course-projects", response_model=list[CourseProjectRecord])
def list_course_projects(
    only_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("ADMIN")),
) -> list[CourseProject]:
    """GET /api/admin/course-projects：返回后台课程和项目目录的全部记录。"""
    return admin_service.list_course_projects(db, only_deleted=only_deleted)


@router.post("/course-projects", response_model=CourseProjectRecord, status_code=status.HTTP_201_CREATED)
def create_course_project(
    payload: CourseProjectCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> CourseProject:
    """POST /api/admin/course-projects：新增课程或项目，返回创建后的目录记录。"""
    return admin_service.create_course_project(db, admin, payload.model_dump())


@router.patch("/course-projects/{project_id}", response_model=CourseProjectRecord)
def update_course_project(
    project_id: int,
    payload: CourseProjectUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("ADMIN")),
) -> CourseProject:
    """PATCH /api/admin/course-projects/{project_id}：更新目录字段，返回更新后的记录。"""
    return admin_service.update_course_project(
        db, admin, project_id, payload.model_dump(exclude_unset=True)
    )
