"""重排 Dify 工作流画布的节点坐标（只动位置，不改内容）。

用法：在 backend 目录执行
    python3 scripts/relayout_dify.py            # 全部三个 DSL
    python3 scripts/relayout_dify.py --check    # 只检查重叠，不写文件

排版规则：按依赖深度分列、同列按上游顺序居中排列、节点之间留固定间距，
保证没有重叠，连线不会来回穿插。使用 ruamel.yaml 往返读写，注释与引号风格保持不变。
"""

import sys
from pathlib import Path

from ruamel.yaml import YAML

DIFY_DIR = Path(__file__).resolve().parent.parent / "dify"
COLUMN_WIDTH = 243
H_GAP = 100          # 列间距（含节点宽度）
V_GAP = 48           # 同列节点间距
MARGIN = 80

FILES = (
    "dify_customer_assistant.yml",
    "dify_student_assistant.yml",
    "dify_employee_assistant.yml",
)


def node_height(node) -> int:
    """取节点在画布上的显示高度，缺失时按常见值兜底。"""
    height = node.get("height")
    return int(height) if height else 130


def layout(graph) -> dict:
    """计算每个节点的 (x, y)，返回 {节点 id: (x, y)}。"""
    nodes = list(graph["nodes"])
    by_id = {node["id"]: node for node in nodes}
    predecessors: dict[str, list[str]] = {node["id"]: [] for node in nodes}
    successors: dict[str, list[str]] = {node["id"]: [] for node in nodes}
    for edge in graph.get("edges", []):
        source, target = edge["source"], edge["target"]
        if source in by_id and target in by_id:
            successors[source].append(target)
            predecessors[target].append(source)

    start = next((node["id"] for node in nodes if node.get("data", {}).get("type") == "start"), None)

    # 深度：从开始节点出发的最长路径（递归取前驱最大值），保证「越靠后越往右」。
    depth: dict[str, int] = {}
    visiting: set[str] = set()

    def depth_of(node_id: str) -> int:
        if node_id in depth:
            return depth[node_id]
        if node_id in visiting:
            return 0
        visiting.add(node_id)
        ups = predecessors[node_id]
        value = 0 if not ups else 1 + max(depth_of(up) for up in ups)
        visiting.discard(node_id)
        depth[node_id] = value if start is None or node_id != start else 0
        return depth[node_id]

    for node in nodes:
        depth_of(node["id"])

    columns: dict[int, list[str]] = {}
    for node in nodes:
        columns.setdefault(depth[node["id"]], []).append(node["id"])

    # 同列排序：按上游节点的顺序做重心排序，重复几次减少连线交叉。
    position_index = {node["id"]: index for index, node in enumerate(nodes)}
    order_map = {node["id"]: position_index[node["id"]] for node in nodes}
    for _ in range(4):
        for level in sorted(columns):
            def barycenter(node_id: str) -> float:
                ups = predecessors[node_id]
                if not ups:
                    return order_map[node_id]
                return sum(order_map[up] for up in ups) / len(ups)

            columns[level].sort(key=lambda nid: (barycenter(nid), order_map[nid]))
            for index, nid in enumerate(columns[level]):
                order_map[nid] = index

    # 落坐标：每列都从顶部开始往下堆，开始节点固定在左上角，符合阅读习惯。
    result: dict[str, tuple[int, int]] = {}
    for level, ids in columns.items():
        y = 0
        x = MARGIN + level * (COLUMN_WIDTH + H_GAP)
        for nid in ids:
            result[nid] = (int(x), int(MARGIN + y))
            y += node_height(by_id[nid]) + V_GAP
    return result


def overlaps(graph) -> int:
    """统计显示框相互重叠的节点对数。"""
    boxes = []
    for node in graph["nodes"]:
        x = node["position"]["x"]
        y = node["position"]["y"]
        boxes.append((x, y, x + (node.get("width") or 243), y + node_height(node)))
    count = 0
    for i in range(len(boxes)):
        for j in range(i + 1, len(boxes)):
            a, b = boxes[i], boxes[j]
            if a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]:
                count += 1
    return count


def main() -> None:
    check_only = "--check" in sys.argv
    yaml = YAML()
    yaml.preserve_quotes = True
    yaml.width = 4096
    for name in FILES:
        path = DIFY_DIR / name
        data = yaml.load(path.read_text(encoding="utf-8"))
        graph = data["workflow"]["graph"]
        before = overlaps(graph)
        if check_only:
            print(f"{name}: 节点 {len(graph['nodes'])}，重叠 {before}")
            continue
        positions = layout(graph)
        for node in graph["nodes"]:
            x, y = positions[node["id"]]
            node["position"] = {"x": x, "y": y}
            node["positionAbsolute"] = {"x": x, "y": y}
        after = overlaps(graph)
        with path.open("w", encoding="utf-8") as handle:
            yaml.dump(data, handle)
        print(f"{name}: 节点 {len(graph['nodes'])}，重叠 {before} → {after}")


if __name__ == "__main__":
    main()
