"""员工受控自然语言指令的数据结构。"""

from pydantic import BaseModel, Field


class EmployeeCommandRequest(BaseModel):
    """员工指令请求体：text 是待解析的自然语言业务命令。"""
    text: str = Field(min_length=2, max_length=2000)


class EmployeeCommandResponse(BaseModel):
    """员工指令响应：intent 为识别出的动作，result 为结果数据，message 为说明。"""
    intent: str
    result: dict
    message: str
