"""受控员工自然语言指令接口。"""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.permissions import require_roles
from app.database.connection import get_db
from app.models.auth import User
from app.schemas.command import EmployeeCommandRequest, EmployeeCommandResponse
from app.services.nl_command_service import execute_employee_command

router = APIRouter(prefix="/api/employee", tags=["员工自然语言指令"])
_EMPLOYEE_ROLES = ("ADVISOR", "CLASS_TEACHER", "LEADER", "ADMIN")

_STATUS_LABELS = {
    "PENDING": "待审批",
    "APPROVED": "已通过",
    "REJECTED": "已驳回",
    "PROCESSING": "处理中",
    "RESOLVED": "已解决",
    "NEW": "新线索",
    "FOLLOWING_UP": "跟进中",
    "SIGNED": "已签约",
    "LOST": "已流失",
}


def _brief(intent: str, result) -> str:
    """把指令执行结果压成一句可直接展示给员工的中文摘要。"""
    if not isinstance(result, dict):
        return "已按当前账号权限执行完成。" if result is None else str(result)[:120]
    if intent == "QUERY_SCORE":
        scores = result.get("scores") or []
        if not scores:
            return f"{result.get('student_name') or '该学生'}暂无成绩记录。"
        detail = "、".join(f"{item['course_name']} {item['score']}" for item in scores[:6])
        more = "等" if len(scores) > 6 else ""
        return f"{result.get('student_name') or '该学生'}共 {len(scores)} 条成绩：{detail}{more}。"
    if intent == "QUERY_DAILY_REPORT":
        content = result.get("content")
        if not content:
            return f"{result.get('report_date')} 还没有提交日报。"
        return f"{result.get('report_date')} 的日报：{content}"
    if intent == "QUERY_CUSTOMER":
        follow_ups = result.get("follow_ups") or []
        status = _STATUS_LABELS.get(str(result.get("status")), str(result.get("status") or ""))
        latest = follow_ups[0]["content"] if follow_ups else "暂无跟进记录"
        return f"客户 {result.get('customer_name')}，当前状态 {status}，最近跟进：{latest}"
    if intent == "QUERY_FEEDBACK":
        status = _STATUS_LABELS.get(str(result.get("status")), str(result.get("status") or ""))
        return f"工单 {result.get('id')}，状态 {status}，内容：{result.get('content')}"
    if intent == "DECIDE_LEAVE":
        status = _STATUS_LABELS.get(str(result.get("status")), str(result.get("status") or ""))
        return f"请假 {result.get('leave_id')} {status}。"
    if intent == "UPDATE_CRM_STATUS":
        status = _STATUS_LABELS.get(str(result.get("status")), str(result.get("status") or ""))
        return f"客户 {result.get('customer_name')} 的状态已更新为 {status}。"
    if intent == "UPDATE_FEEDBACK_STATUS":
        status = _STATUS_LABELS.get(str(result.get("status")), str(result.get("status") or ""))
        return f"工单 {result.get('ticket_id')} 的状态已更新为 {status}。"
    return "已按当前账号权限执行完成。"


@router.post("/commands", response_model=EmployeeCommandResponse)
def run_employee_command(
    payload: EmployeeCommandRequest,
    db: Session = Depends(get_db),
    employee: User = Depends(require_roles(*_EMPLOYEE_ROLES)),
) -> EmployeeCommandResponse:
    """POST /api/employee/commands：解析并执行白名单内的员工指令，返回识别意图、业务结果和提示语。"""
    result = execute_employee_command(db, employee, payload.text)
    return EmployeeCommandResponse(
        intent=result["intent"],
        result=result["result"],
        message=_brief(result["intent"], result["result"]),
    )
