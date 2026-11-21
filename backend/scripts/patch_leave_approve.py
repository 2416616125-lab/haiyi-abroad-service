"""修正员工助手的「审批未落库」问题。

三个根因：
1. 参数提取器把「第一条」当成空编号（输出 leave_id=0），导致要素判定走「不齐全」分支，
   只回了一句确认话术，没有真正调用审批工具；
2. 判空条件用的是「not empty」，对数字 0 不生效；
3. 指令结果答复节点无视 ok=false，把失败说成「已批准」。

用法：python3 patch_leave_approve.py <graph.json> [--check]
"""

import json
import sys

EXTRACTOR_ID = "17690017"
BRANCH_ID = "17690018"
CLASSIFIER_ID = "17690002"
COMMAND_REPLY_ID = "17690054"
LEAVE_LIST_ID = "17690014"
PENDING_LIST_ID = "17690023"

OLD_EXTRACT = "从员工输入中抽取审批要素，未提及的留空："
NEW_EXTRACT = """从员工输入中抽取审批要素，未提及的留空：
- leave_id：请假记录编号，必须是员工明确给出的数字，不要用学生编号代替。
  员工说「第一条」「第 1 条」「第一个」「刚才那条」「上面那条」时，指的是上一条回复里列出的请假记录，
  请对照上文的表格按行序换算成具体编号（表格第一行就是第一条），不要填 0。
- approved：员工表示同意/通过/批准/可以/对/好则为 true，表示不同意/驳回/拒绝则为 false。
- approval_note：审批意见或驳回原因，最多 1000 字。
三个参数每次都要返回；确实无法确定的留空，不要用 0 或空字符串占位。"""

OLD_COMMAND_RULE = (
    "1. 只依据「指令执行结果」说明成功或失败，不得虚构统计数字。"
)
NEW_COMMAND_RULE = (
    "1. 只依据「指令执行结果」说明成功或失败，不得虚构统计数字。"
    "结果里标记失败（ok 为 false）、或提示内容太短、无法识别、缺少要素时，"
    "必须如实告诉员工这次没有执行成功，并说明换一种说法；"
    "绝对不许出现「已通过」「已批准」「已完成」「已处理」「已记录」这类表示成功的说法。"
)

OLD_LEAVE_TABLE = (
    "2. 用 Markdown 表格输出：请假编号、学生（优先用工具结果里的 student_name，没有才写学生编号）、"
    "起止时间、事由、状态；待审批（PENDING）排在前面。"
)
NEW_LEAVE_TABLE = (
    OLD_LEAVE_TABLE
    + "\n   工具返回几条就列几条，不得因为「已经开始」「不是今天的」「可能已过期」等理由省略任何记录。"
)

OLD_PENDING_TABLE = (
    "1. 用 Markdown 表格输出「待审批请假记录」：编号 | 学生（优先用 student_name，没有才写学生编号） | "
    "起止时间 | 事由；若为空则说明当前没有待审批记录。"
)
NEW_PENDING_TABLE = (
    OLD_PENDING_TABLE
    + "\n   工具返回几条就列几条，不得省略任何一条。"
)

CLASS_SUFFIX = (
    "；员工在上一条审批确认后的简短答复（「对」「好」「可以」「确认」「同意」「是」）"
    "也属于本类，不要归到其他指令。"
)


def patch_text(graph: dict, node_id: str, old: str, new: str, hits: list[str], label: str) -> None:
    """在指定节点的提示词里做一次精确替换，命中数不为 1 就报错。"""
    for node in graph.get("nodes", []):
        if str(node.get("id")) != node_id:
            continue
        count = 0
        for message in node.get("data", {}).get("prompt_template") or []:
            text = message.get("text") or ""
            if old in text:
                message["text"] = text.replace(old, new)
                count += 1
        if count != 1:
            raise SystemExit(f"[{label}] 节点 {node_id} 命中 {count} 次，停止")
        hits.append(f"{label} -> {node_id} {node.get('data', {}).get('title')}")
        return
    raise SystemExit(f"[{label}] 找不到节点 {node_id}")


def patch_extractor(graph: dict, hits: list[str]) -> None:
    """给参数提取器补「序数指代」与「必须返回全部参数」的说明。"""
    for node in graph.get("nodes", []):
        if str(node.get("id")) != EXTRACTOR_ID:
            continue
        data = node["data"]
        instruction = data.get("instruction") or ""
        if OLD_EXTRACT not in instruction:
            raise SystemExit("提取器 instruction 与预期不符")
        data["instruction"] = instruction.replace(OLD_EXTRACT, NEW_EXTRACT, 1)
        hits.append(f"提取器 -> {EXTRACTOR_ID} {data.get('title')}")
        return
    raise SystemExit(f"找不到节点 {EXTRACTOR_ID}")


def patch_branch(graph: dict, hits: list[str]) -> None:
    """把「leave_id 非空」换成「leave_id 大于 0」，避开 0 被当成空值的问题。"""
    for node in graph.get("nodes", []):
        if str(node.get("id")) != BRANCH_ID:
            continue
        cases = node["data"].get("cases") or []
        changed = 0
        for case in cases:
            for condition in case.get("conditions") or []:
                if str(condition.get("variable_selector", [""])[0]) != EXTRACTOR_ID:
                    continue
                if condition.get("comparison_operator") == "not empty":
                    condition["comparison_operator"] = ">"
                    condition["value"] = "0"
                    changed += 1
        if changed != 1:
            raise SystemExit(f"条件节点命中 {changed} 次，停止")
        hits.append(f"条件 -> {BRANCH_ID} {node['data'].get('title')} (not empty -> > 0)")
        return
    raise SystemExit(f"找不到节点 {BRANCH_ID}")


def patch_classes(graph: dict, hits: list[str]) -> None:
    """让分类器把「对」「好」这类短确认也归入请假审批。"""
    for node in graph.get("nodes", []):
        if str(node.get("id")) != CLASSIFIER_ID:
            continue
        changed = 0
        for item in node["data"].get("classes") or []:
            desc = item.get("description") or ""
            if item.get("name") != "请假审批":
                continue
            if CLASS_SUFFIX in desc:
                raise SystemExit("分类器已经改过，停止")
            item["description"] = desc + CLASS_SUFFIX
            changed += 1
        if changed != 1:
            raise SystemExit(f"分类器命中 {changed} 次，停止")
        hits.append(f"分类器 -> {CLASSIFIER_ID} 请假审批（补短确认）")
        return
    raise SystemExit(f"找不到节点 {CLASSIFIER_ID}")


def patch_graph(graph: dict) -> list[str]:
    """对一张工作流图做全部修正，返回被改动的节点说明。"""
    hits: list[str] = []
    patch_extractor(graph, hits)
    patch_branch(graph, hits)
    patch_classes(graph, hits)
    patch_text(graph, COMMAND_REPLY_ID, OLD_COMMAND_RULE, NEW_COMMAND_RULE, hits, "指令答复")
    patch_text(graph, LEAVE_LIST_ID, OLD_LEAVE_TABLE, NEW_LEAVE_TABLE, hits, "请假清单")
    patch_text(graph, PENDING_LIST_ID, OLD_PENDING_TABLE, NEW_PENDING_TABLE, hits, "待审批清单")
    return hits


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("用法：patch_leave_approve.py <graph.json> [--check]")
    path = sys.argv[1]
    check_only = "--check" in sys.argv

    with open(path, encoding="utf-8") as fh:
        graph = json.load(fh)

    hits = patch_graph(graph)
    for line in hits:
        print(" 改了", line)

    if check_only:
        print("（试运行，未写文件）")
        return

    with open(path, "w", encoding="utf-8") as fh:
        json.dump(graph, fh, ensure_ascii=False)
    print("已写入", path)


if __name__ == "__main__":
    main()
