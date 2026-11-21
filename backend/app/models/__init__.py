"""ORM 模型统一导出，初始化数据库时导入本模块以注册所有表。"""

from app.models.admin import AuditLog
from app.models.auth import (
    Base,
    Department,
    EmployeeProfile,
    EmployeeStudentAssignment,
    Role,
    StudentProfile,
    User,
    UserRole,
    UserSession,
)
from app.models.crm import CrmFollowUp, CrmLead
from app.models.course import CourseProject
from app.models.event import EventLecture, EventRegistration
from app.models.employee import EmployeeDailyReport
from app.models.student import (
    ConversationLog, StudentAdminService, StudentFeedbackTicket, StudentPsychAlert,
    StudentPsychProfile, StudentScore,
)

__all__ = [
    "AuditLog",
    "Base",
    "CrmFollowUp",
    "CrmLead",
    "CourseProject",
    "ConversationLog",
    "Department",
    "EmployeeDailyReport",
    "EmployeeProfile",
    "EmployeeStudentAssignment",
    "EventLecture",
    "EventRegistration",
    "Role",
    "StudentAdminService",
    "StudentFeedbackTicket",
    "StudentPsychAlert",
    "StudentPsychProfile",
    "StudentProfile",
    "StudentScore",
    "User",
    "UserRole",
    "UserSession",
]
