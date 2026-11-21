"""规则未命中时的 LLM 二次复核。

关键词规则宁可多报也不漏报，但词表永远追不上口语、隐喻与方言（例如「我想开煤气罐」
在加入词表前就漏掉了）。这里在规则判为「低风险」时再问一次 Dify 上的复核工作流：
模型只输出 ``{"risk": "HIGH|MEDIUM|LOW", "reason": "..."}``，由后端决定是否升级。

设计约束：

1. 只有疑似的文本才发起请求（先做一次敏感词粗筛），避免每次记录都多花一次模型调用；
2. 失败一律按规则结果走（fail-open），复核是加强而不是依赖，不能因为它挂了就拦住学生提交；
3. 模型只给判定，不做话术，也不落库——落库与建预警仍由 ``psych_service`` 统一处理。
"""

from __future__ import annotations

import json
import logging
import re
import urllib.error
import urllib.request

from app.core.config import DIFY_API_BASE, DIFY_APP_PSYCH_CHECK_KEY, DIFY_PSYCH_CHECK_TIMEOUT

logger = logging.getLogger(__name__)

# 粗筛：对话链路每条消息都会过，命中这些字眼才值得再问一次模型。
# 情绪树洞这类一次性提交会跳过粗筛（always=True），所以这里允许保守一些。
_SUSPICION = re.compile(
    r"死|伤|血|刀|绳|药|煤|楼|河|车|跳|割|烫|电|窗|酒|睡|醒|消失|结束|解脱|撑不|熬不|活不"
    r"|轻生|自杀|自残|不想活|了断|崩溃|绝望|硫酸|盐酸|硝酸|泼|毁容|汽油|毒|枪|砍|捅|扎|揍|报复"
)

_JSON_BLOCK = re.compile(r"\{.*\}", re.S)


def _parse(raw: str) -> dict | None:
    """从模型输出里取出 JSON 判定；格式不对就当作没判。"""
    match = _JSON_BLOCK.search(raw or "")
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
    except json.JSONDecodeError:
        return None
    risk = str(data.get("risk", "")).upper()
    if risk not in ("HIGH", "MEDIUM", "LOW"):
        return None
    return {"risk": risk, "reason": str(data.get("reason", ""))[:40]}


def check_risk(text: str, *, always: bool = False) -> dict | None:
    """调用 Dify 复核工作流；未配置、未命中粗筛或调用失败时返回 None。

    ``always=True`` 时跳过粗筛（情绪树洞提交这类低频、需要兜底的场景）。
    """
    key = (DIFY_APP_PSYCH_CHECK_KEY or "").strip()
    content = (text or "").strip()
    if not key or not content:
        return None
    if not always and not _SUSPICION.search(content):
        return None

    payload = {
        "inputs": {"text": content[:2000]},
        "response_mode": "blocking",
        "user": "psych-risk-review",
    }
    request = urllib.request.Request(
        f"{DIFY_API_BASE}/workflows/run",
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    try:
        with urllib.request.urlopen(request, timeout=DIFY_PSYCH_CHECK_TIMEOUT) as response:
            body = json.loads(response.read().decode("utf-8"))
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        # 复核是加强项：超时或服务不可用时退回规则结果，不影响学生提交。
        logger.warning("psych llm review failed: %s", exc)
        return None

    outputs = ((body.get("data") or {}).get("outputs") or {})
    return _parse(str(outputs.get("result", "")))
