"""让「我想了解 4」这类按编号追问能稳定命中项目分支。

根因：意图分类器看不到对话历史，只拿到「我想了解4」这种无主语短句，
判定成 offtopic / business_chat 的概率不低，落到兜底话术「不在服务范围内」。

两处加固：
1. 分类指令与类描述里写明「带编号的追问归 company_business」；
2. 兜底话术不再是死路，而是引导客户回编号或说项目名。

用法：python3 patch_number_followup.py <graph.json> [--check]
"""

import json
import sys

CLASSIFIER_ID = "17670002"
FALLBACK_ID = "17670040"

OLD_INSTRUCTION_TAIL = """10. offtopic：与留学业务完全无关的话题。"""
NEW_INSTRUCTION_TAIL = """10. offtopic：与留学业务完全无关的话题。
11. 客户用编号或顺序指代上一条回复里的项目时，一律归 company_business，不要因为句子短、没有主语就判成闲聊或 off topic。常见说法：「我想了解4」「了解 4」「第 3 个」「3」「看看 2 号」「详细说说第 5 个」「说下 6」。
12. 客户只发一个数字（1-9）时，也按上一条处理，归 company_business。"""

OLD_CLASS_DESC = (
    "我方有哪些项目，以及某个具体项目的招生条件、申请要求、学制、学费构成、课程安排、升学路径、报名流程、合作模式。"
    "只要问的是「我们某个项目怎么样、要什么条件、怎么报名」，都归这一类。"
)
NEW_CLASS_DESC = (
    "我方有哪些项目，以及某个具体项目的招生条件、申请要求、学制、学费构成、课程安排、升学路径、报名流程、合作模式。"
    "只要问的是「我们某个项目怎么样、要什么条件、怎么报名」，都归这一类。"
    "客户用编号追问上一个答复里列出的项目（「我想了解4」「第 3 个」「2 号」）也属于这一类。"
)

OLD_FALLBACK = (
    "这个问题不在我的服务范围内。我是海驿跨境留学智服系统的咨询助手，可以帮您：\n"
    "1. 查询留学政策、签证与费用标准；\n"
    "2. 查看近期活动并帮您报名；\n"
    "3. 根据年龄、学历和意向推荐合适的留学项目。\n"
    "请问您想先了解政策，还是看看近期的活动？"
)
NEW_FALLBACK = (
    "没太明白您指的是哪一项。如果是想了解刚才列出的项目，直接回复「了解 编号」就行，"
    "比如「了解 3」；也可以说项目名称，我来展开。\n\n"
    "想换个方向也可以，我能帮您查留学政策与费用标准、看近期活动并报名，"
    "或者按孩子的年龄学历推荐合适的项目。"
)


def patch_graph(graph: dict) -> list[str]:
    """改写分类器与兜底话术，返回改动说明。"""
    hits: list[str] = []
    for node in graph.get("nodes", []):
        node_id = str(node.get("id"))
        data = node.get("data") or {}

        if node_id == CLASSIFIER_ID:
            instruction = data.get("instruction") or ""
            if OLD_INSTRUCTION_TAIL not in instruction:
                raise SystemExit("分类指令与预期不符")
            data["instruction"] = instruction.replace(OLD_INSTRUCTION_TAIL, NEW_INSTRUCTION_TAIL, 1)
            hits.append("分类指令补第 11、12 条")

            changed = 0
            for item in data.get("classes") or []:
                if item.get("name") != "公司业务查询":
                    continue
                desc = item.get("description") or ""
                if OLD_CLASS_DESC not in desc:
                    raise SystemExit("公司业务查询类描述与预期不符")
                item["description"] = desc.replace(OLD_CLASS_DESC, NEW_CLASS_DESC, 1)
                changed += 1
            if changed != 1:
                raise SystemExit(f"公司业务查询类命中 {changed} 次")
            hits.append("类描述补编号追问")

        if node_id == FALLBACK_ID:
            if data.get("answer") != OLD_FALLBACK:
                raise SystemExit("兜底话术与预期不符")
            data["answer"] = NEW_FALLBACK
            hits.append("兜底话术改为引导回编号")

    if len(hits) != 3:
        raise SystemExit(f"只改了 {len(hits)} 处，预期 3 处")
    return hits


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("用法：patch_number_followup.py <graph.json> [--check]")
    path = sys.argv[1]
    check_only = "--check" in sys.argv

    with open(path, encoding="utf-8") as fh:
        graph = json.load(fh)

    for line in patch_graph(graph):
        print(" 改了", line)

    if check_only:
        print("（试运行，未写文件）")
        return

    with open(path, "w", encoding="utf-8") as fh:
        json.dump(graph, fh, ensure_ascii=False)
    print("已写入", path)


if __name__ == "__main__":
    main()
