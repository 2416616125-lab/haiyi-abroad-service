# Issue tracker: Local Markdown

本项目的需求和 issue 以 Markdown 文件保存在 `.scratch/`。

## 约定

- 一个功能一个目录：`.scratch/<feature-slug>/`
- 需求规格放在 `.scratch/<feature-slug>/spec.md`
- 实施任务按编号拆分到 `.scratch/<feature-slug>/issues/NN-<slug>.md`，从 `01` 开始，每个任务单独一个文件
- 已分诊任务记录一个 `Type:` 类别和一个 `Status:` 状态；具体值见 `docs/agents/triage-labels.md`
- 讨论和处理记录追加在 `## Comments` 标题下

## 技能操作约定

- 需要“发布”需求或规格时，在 `.scratch/<feature-slug>/` 下创建对应文件
- 需要读取任务时，读取用户提供的文件路径或编号对应的文件
- Wayfinder 任务地图放在 `.scratch/<effort>/map.md`，子任务放在 `.scratch/<effort>/issues/NN-<slug>.md`
- Wayfinder 子任务用 `Type:` 记录 `research`、`prototype`、`grilling` 或 `task`，用 `Status:` 记录 `claimed` 或 `resolved`
- 子任务可用 `Blocked by: NN, NN` 声明依赖；完成后记录答案并更新状态
