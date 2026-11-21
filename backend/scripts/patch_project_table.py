"""把「有哪些项目」的答复改成总览表格 + 编号引导。

原来的规则自相矛盾：业务介绍要求「按方向把项目名称一次列全」，
对外表达规范又要求「最多 3 项、不用表格」，模型只能把项目名塞进三条
超长 bullet，手机上根本读不动。

新口径：给一张「编号 / 项目 / 学制」小表，客户回编号再展开细节。

用法：python3 patch_project_table.py <graph.json> [--check]
"""

import json
import sys

NODE_ID = "17670049"

OLD_RULE_LIST = (
    "2. 客户问「有哪些项目」时，按方向（新加坡 / 德国）把项目名称一次列全，"
    "再问他想深入看哪一个。项目名称按原叫法写，不要缩写、合并或另起名字，没出现过的项目不要列。"
)
NEW_RULE_LIST = """2. 客户问「有哪些项目」时，先用一句话交代方向与项目数量，再给一张总览表，不要把项目名堆在长句里：
   表头固定「| 编号 | 项目 |」，每行一个项目，编号从 1 开始连续；
   表格前用一句话说明方向与顺序，例如「新加坡方向 6 个、德国方向 1 个，按顺序列在下面」，表内不再重复写方向；
   项目名按原叫法写，括号里的补充说明可省略，只留主干，不要自己加方向前缀；
   表格最多 7 行；项目多于 7 个时只列前 7 个，再补一句「还有几个方向，我按孩子的情况筛」；
   客户点名了某个方向，就只列该方向的项目；
   表格后面只写一句「回复编号，我把学制、费用和申请条件展开说」，不要再追加其他收尾语。"""

OLD_RULE_LINES = (
    "4. 全段控制在 6 行以内；要列场次或项目时每项一行、最多 3 项。"
    "客户没问的不展开，收尾用一句「想走哪条，我请顾问按孩子的情况排一下」。"
)
NEW_RULE_LINES = (
    "4. 一般答复控制在 6 行以内；要列活动场次时每项一行、最多 3 项；"
    "列项目清单时按上面的表格规则走，不受这一条限制。"
    "客户没问的不展开，收尾用一句「想走哪条，我请顾问按孩子的情况排一下」。"
)

OLD_RULE_TABLE = "6. 不用表格、表情符号和 Markdown 标题；只用「- 」列表、换行，每段最多加粗一个关键词。"
NEW_RULE_TABLE = (
    "6. 不用表情符号和 Markdown 标题；只有列项目清单时用表格（表头「编号 | 项目 | 学制」）。"
    "其余场合只用「- 」列表、换行，每段最多加粗一个关键词。"
)


def patch_graph(graph: dict) -> list[str]:
    """改写指定节点的三条规则，返回改动说明。"""
    hits: list[str] = []
    for node in graph.get("nodes", []):
        if str(node.get("id")) != NODE_ID:
            continue
        data = node["data"]
        for message in data.get("prompt_template") or []:
            text = message.get("text") or ""
            for old, new, label in (
                (OLD_RULE_LIST, NEW_RULE_LIST, "项目清单改表格"),
                (OLD_RULE_LINES, NEW_RULE_LINES, "放开 3 项限制"),
                (OLD_RULE_TABLE, NEW_RULE_TABLE, "允许表格例外"),
            ):
                if old in text:
                    message["text"] = text.replace(old, new, 1)
                    text = message["text"]
                    hits.append(label)
        if not hits:
            raise SystemExit("三条规则一条都没命中，提示词可能已被改动")
        return hits
    raise SystemExit(f"找不到节点 {NODE_ID}")


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("用法：patch_project_table.py <graph.json> [--check]")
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
