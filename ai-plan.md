# AI Game Team MVP 代码模块执行方案

## 1. 目标

本方案用于实现一个本地 AI Game Team MVP：用户通过统一 CLI 与系统交互，系统使用 OpenAI Agents SDK 编排任务型 Agent，辅助完成 Cocos Creator 2D 小游戏从创意到可玩原型的开发闭环。

首版目标不是做完整 AI 工作室平台，而是跑通一条稳定、可重复、可验收的流水线：

```text
一句话创意 -> 方向评估 -> GDD -> 任务拆分 -> Cocos 代码实现 -> 构建 -> 自动验收 -> 人工试玩确认
```

首版必须能回答三个问题：

- 用户如何向系统表达目标、选择和试玩反馈。
- 系统必须实现哪些代码模块才能工作。
- 每个模块的输入、输出、边界和验收方式是什么。

## 2. 首版交互方式

首版采用本地 CLI，不做 Web 控制台。用户只和统一入口交互，不直接选择内部 Agent。

建议 CLI 名称：

```bash
game-team
```

核心命令：

```bash
game-team new "<一句话创意>"
game-team status
game-team choose <方案编号> --notes "<人的补充决策>"
game-team plan
game-team implement <任务编号>
game-team test-build <web|wechat>
game-team review "<试玩反馈>"
```

用户在系统中的角色是制作人和验收人，主要负责：

- 提出创意。
- 选择方向。
- 控制范围。
- 批准 GDD。
- 指定下一个任务。
- 试玩并反馈。
- 决定是否通过。

系统负责：

- 评估方向。
- 写入和维护文档。
- 拆分任务。
- 调用 Agent 和本地工具。
- 改代码或产出修改方案。
- 执行构建和自动验收。
- 整理 Bug、风险和下一轮任务。

## 3. 总体架构

首版架构由 CLI、Orchestrator、任务型 Agent、本地工具和文档产物组成。

```mermaid
flowchart TD
    User[用户 CLI 输入] --> CLI[CLI 入口]
    CLI --> Orchestrator[Orchestrator 编排模块]
    Orchestrator --> State[Project State]
    Orchestrator --> Router[Model Router / Cost Policy]
    Orchestrator --> Templates[Agent Task Templates]
    Templates --> Agents[OpenAI Agents SDK]
    Orchestrator --> Docs[Document Store]
    Orchestrator --> Tools[Local Tools]
    Tools --> Reports[Reports & Artifacts]
    Reports --> Docs
    Docs --> Orchestrator
    Orchestrator --> User
```

端到端流程：

```mermaid
flowchart TD
    Idea[一句话创意] --> Brainstorm[brainstorm]
    Brainstorm --> HumanPick[人工选择方向]
    HumanPick --> GDD[write-gdd]
    GDD --> Tasks[plan-task]
    Tasks --> Implement[implement-task]
    Implement --> Checks[快速检查]
    Checks --> Build[test-build]
    Build --> HumanPlay[人工试玩确认]
    HumanPlay --> Review[review-feedback]
    Review --> Tasks
```

## 4. 必须实现的代码模块

首版必须实现 8 个代码模块。

### 4.1 CLI 入口模块

职责：

- 解析命令行参数。
- 校验必要参数。
- 调用 Orchestrator。
- 把执行结果以人类可读格式输出到终端。

核心命令：

```bash
game-team new "<一句话创意>"
game-team status
game-team choose <方案编号> --notes "<人的补充决策>"
game-team plan
game-team implement <任务编号>
game-team test-build <web|wechat>
game-team review "<试玩反馈>"
```

首版不要求复杂交互式 TUI。命令输出应包含：

- 当前阶段。
- 本次执行结果。
- 写入或更新的文件。
- 下一步建议命令。

### 4.2 Orchestrator 编排模块

职责：

- 读取项目状态。
- 根据 CLI 命令选择任务模板。
- 通过 Model Router 选择模型。
- 调用 OpenAI Agents SDK 执行任务。
- 调用本地工具执行构建、检查、截图等动作。
- 写入文档、报告和状态。
- 控制任务状态流转。

第一版采用任务型 Agent 按需调用，不做常驻多 Agent 团队。

建议命令到任务映射：

| CLI 命令 | Orchestrator 动作 |
|---|---|
| `new` | 创建项目状态，调用 `brainstorm` |
| `choose` | 记录选择，调用 `write-gdd` |
| `plan` | 调用 `plan-task` |
| `implement` | 调用 `implement-task`，必要时调用本地检查 |
| `test-build` | 调用构建和验收工具，汇总为报告 |
| `review` | 调用 `review-feedback`，追加任务 |
| `status` | 汇总状态、任务和最近验收结果 |

### 4.3 Project State 项目状态模块

职责：

- 保存当前项目、阶段、任务、构建状态。
- 支持 CLI 多次调用时延续上下文。
- 为 Orchestrator 提供唯一状态来源。

首版使用本地 JSON 文件，不引入数据库。

建议路径：

```text
.game-team/state.json
```

最小类型：

```ts
type ProjectState = {
  projectId: string;
  projectPath: string;
  platform: "wechat" | "web";
  phase: "idea" | "gdd" | "implementation" | "testing" | "accepted";
  selectedDirection?: string;
  currentTaskId?: string;
  lastBuildStatus?: "pass" | "fail";
};
```

状态更新规则：

- `new` 后进入 `idea`。
- `choose` 且 GDD 写入成功后进入 `gdd`。
- 存在待实现任务后进入 `implementation`。
- 执行 `test-build` 时进入 `testing`。
- 人工确认通过后进入 `accepted`。

### 4.4 Agent Task Templates 模块

职责：

- 封装每类任务的 prompt、输入结构和输出结构。
- 保证 Agent 输出可以落盘、复用和自动验收。
- 限制 Agent 只做当前任务，不发散成完整平台设计。

首版必须实现 6 个任务模板：

| 模板 | 作用 | 推荐模型角色 |
|---|---|---|
| `brainstorm` | 生成 3-5 个方向、风险、推荐方案 | `planner` |
| `write-gdd` | 生成或更新 GDD、验收标准、首版不做什么 | `planner` |
| `plan-task` | 把目标拆成可执行任务 | `planner` |
| `implement-task` | 根据明确任务产出实现方案或代码修改 | `executor` |
| `test-build` | 汇总构建、截图、测试结果 | `tester` |
| `review-feedback` | 把试玩反馈转成任务列表 | `reviewer` |

每个模板必须声明：

- 输入。
- 输出。
- 可调用工具。
- 停止条件。
- 失败时如何降级或升级模型。

示例输出约束：

```ts
type TaskTemplateResult = {
  status: "success" | "needs_input" | "failed";
  summary: string;
  changedDocs?: string[];
  proposedTasks?: string[];
  risks?: string[];
  nextCommand?: string;
};
```

### 4.5 Model Router / Cost Policy 模块

职责：

- 根据任务类型选择不同模型。
- 用高级模型处理计划、架构、复杂判断和失败诊断。
- 用普通模型处理明确执行任务和固定流程。
- 用小模型处理摘要、格式化和低风险文档整理。
- 在失败或风险升高时自动升级模型。

示例配置：

```json
{
  "models": {
    "planner": "advanced-model",
    "executor": "standard-model",
    "reviewer": "advanced-model",
    "tester": "standard-model",
    "summarizer": "small-model"
  }
}
```

推荐策略：

| 任务 | 模型策略 | 原因 |
|---|---|---|
| `brainstorm` | 高级模型 | 需要判断玩法可行性、风险和方向 |
| `write-gdd` | 高级模型 | 需要结构化设计和范围控制 |
| `plan-task` | 高级模型 | 任务拆解质量影响后续成本 |
| `implement-task` | 普通模型优先 | 已有明确任务和上下文 |
| 复杂代码修复 | 升级到高级模型 | 需要诊断跨模块问题 |
| `test-build` | 普通模型 | 主要是调用工具和整理结果 |
| `review-feedback` | 高级模型 | 需要把试玩反馈转成正确任务 |
| 文档整理 | 小模型或普通模型 | 低风险、格式化为主 |

自动升级规则：

- 普通模型连续失败 2 次。
- 构建失败原因不明确。
- 涉及跨模块修改。
- 任务影响架构。
- 用户反馈方向错误。

触发任一规则时，Orchestrator 必须升级到高级模型重新分析，并在报告中记录升级原因。

### 4.6 Document Store 文档模块

职责：

- 统一读写项目文档。
- 避免 Agent 随意散写文件。
- 为任务模板提供稳定上下文。
- 维护任务状态、验收记录和关键决策。

首版管理文档：

```text
GDD.md
TASKS.md
ACCEPTANCE.md
ASSETS.md
DECISIONS.md
```

核心接口：

```ts
readDoc(projectId, docName)
writeDoc(projectId, docName, content)
appendDoc(projectId, docName, section)
updateTaskStatus(projectId, taskId, status)
```

文档写入规则：

- `brainstorm` 可以写入候选方向摘要。
- `write-gdd` 负责生成或更新 `GDD.md`。
- `plan-task` 负责生成或更新 `TASKS.md`。
- `test-build` 负责追加 `ACCEPTANCE.md`。
- 重大范围取舍写入 `DECISIONS.md`。
- 素材需求或生成来源写入 `ASSETS.md`。

### 4.7 Local Tools 本地工具模块

职责：

- 执行真实工程动作。
- 把命令执行结果结构化返回给 Orchestrator。
- 不把 shell 输出原样塞给 Agent，先做摘要和错误归类。

首版工具：

```ts
runTypecheck(projectId)
runCocosBuild(projectId, target)
runWebSmokeTest(projectId)
captureScreenshot(projectId, name)
checkPackageSize(projectId, target)
listChangedFiles(projectId)
```

统一返回类型：

```ts
type ToolResult = {
  status: "pass" | "fail";
  summary: string;
  artifacts?: string[];
  errors?: string[];
};
```

本地工具原则：

- 所有工具必须可单独重跑。
- 构建和测试结果必须落盘。
- 命令失败时保留摘要、关键日志和下一步建议。
- 微信开发者工具和真机试玩仍属于人工最终裁决。

### 4.8 Report & Artifacts 报告产物模块

职责：

- 统一保存自动验收结果。
- 管理截图、报告、构建包路径。
- 把关键摘要同步到 `ACCEPTANCE.md`。

建议目录：

```text
artifacts/<project-id>/screenshots/
artifacts/<project-id>/reports/
artifacts/<project-id>/builds/
```

每次 `test-build` 必须生成报告：

```ts
type AcceptanceReport = {
  projectId: string;
  target: "web" | "wechat";
  status: "pass" | "fail";
  checks: ToolResult[];
  screenshots: string[];
  packageSize?: string;
  bugs: string[];
  manualChecks: string[];
};
```

报告必须明确：

- 哪些检查通过。
- 哪些检查失败。
- 失败原因摘要。
- 产物路径。
- 是否需要人工确认。

## 5. CLI 命令设计

### `game-team new`

输入：

```bash
game-team new "做一个竖屏微信小游戏，玩家自动攻击怪物，升级时三选一技能"
```

动作：

- 创建或更新 `.game-team/state.json`。
- 调用 `brainstorm`。
- 输出 3-5 个方向和推荐方案。

输出应包含：

- 方向编号。
- 每个方向的核心玩法。
- 工程可行性。
- 最大风险。
- 推荐方向。
- 下一步命令。

### `game-team choose`

输入：

```bash
game-team choose 1 --notes "首版只做法师，3 个技能，不做装备系统"
```

动作：

- 记录用户选择。
- 调用 `write-gdd`。
- 初始化或更新基础文档。

输出应包含：

- 已选方向。
- 写入的文档。
- 首版不做什么。
- 下一步命令。

### `game-team plan`

动作：

- 读取 GDD 和当前任务状态。
- 调用 `plan-task`。
- 生成或整理 `TASKS.md`。

输出应包含：

- 当前任务列表。
- 推荐下一个任务。
- 风险任务。

### `game-team implement`

输入：

```bash
game-team implement T-001
```

动作：

- 读取任务、GDD、规则和相关代码上下文。
- 调用 `implement-task`。
- 执行必要的快速检查。
- 更新任务状态和报告。

输出应包含：

- 修改摘要。
- 已运行检查。
- 风险点。
- 下一步命令。

### `game-team test-build`

输入：

```bash
game-team test-build web
game-team test-build wechat
```

动作：

- 执行 typecheck。
- 执行 Cocos 构建。
- 执行 Web smoke test。
- 截图。
- 检查包体。
- 写入报告和 `ACCEPTANCE.md`。

输出应包含：

- 构建结果。
- 截图路径。
- 包体信息。
- Bug 列表。
- 人工确认项。

### `game-team review`

输入：

```bash
game-team review "技能卡太小，攻击范围不明显，怪物没进范围时不应该攻击"
```

动作：

- 调用 `review-feedback`。
- 把试玩反馈转成任务。
- 追加或更新 `TASKS.md`。
- 必要时写入 `DECISIONS.md`。

输出应包含：

- 新增任务。
- 优先级。
- 推荐下一个任务。

## 6. Orchestrator 执行流程

Orchestrator 是唯一系统入口。它不应该让用户直接面对多个 Agent。

通用流程：

```text
1. 接收 CLI 命令
2. 读取 Project State
3. 读取必要文档
4. 选择任务模板
5. 通过 Model Router 选择模型
6. 调用 Agent 或本地工具
7. 校验输出结构
8. 写入文档、报告和状态
9. 输出摘要和下一步命令
```

失败处理：

- 如果 Agent 输出结构不合法，要求同一模型修复一次。
- 如果同一任务连续失败 2 次，升级模型。
- 如果本地工具失败，先汇总关键错误，再决定是否调用高级模型诊断。
- 如果任务需要人工选择，停止执行并输出明确问题。

## 7. Agent 任务模板

### `brainstorm`

输入：

- 一句话创意。
- 目标平台。
- 参考游戏。

输出：

- 3-5 个方向。
- 每个方向的工程可行性。
- 每个方向的风险。
- 推荐方案。

每个方向必须回答：

- 是否能在少量核心脚本内实现 MVP。
- 是否依赖复杂物理、复杂 AI、联网、UGC 或账号系统。
- 是否能在 2 天内做出可玩闭环。
- 是否适合微信小游戏包体和首屏约束。
- 核心验收动作是什么。
- 最大技术风险是什么。

### `write-gdd`

输入：

- 被选中的方向。
- 用户补充决策。
- 平台约束。

输出：

- `GDD.md` 内容。
- 验收标准。
- 首版不做什么。
- 初始素材需求。

### `plan-task`

输入：

- `GDD.md`。
- 当前 `TASKS.md`。
- 当前项目状态。

输出：

- 任务列表。
- 优先级。
- 依赖关系。
- 推荐下一个任务。

### `implement-task`

输入：

- 当前任务。
- `GDD.md`。
- `TASKS.md`。
- 相关代码上下文。

输出：

- 实现摘要。
- 修改文件。
- 风险点。
- 已运行检查。
- 后续任务建议。

### `test-build`

输入：

- 当前项目路径。
- 目标平台。
- `ACCEPTANCE.md`。

输出：

- 构建结果。
- 截图或录屏结果。
- Bug 列表。
- 是否通过。
- 需要人工确认的问题。

### `review-feedback`

输入：

- 人工试玩反馈。
- 当前 GDD。
- 当前任务列表。
- 最近验收报告。

输出：

- 新增任务。
- 任务优先级。
- 是否影响 GDD。
- 是否需要重新验收。

## 8. Model Router 与成本策略

系统必须支持多模型配置。目标是在保证质量的同时控制成本。

模型角色：

```ts
type ModelRole =
  | "planner"
  | "executor"
  | "reviewer"
  | "tester"
  | "summarizer";
```

配置示例：

```json
{
  "models": {
    "planner": "advanced-model",
    "executor": "standard-model",
    "reviewer": "advanced-model",
    "tester": "standard-model",
    "summarizer": "small-model"
  }
}
```

路由规则：

- 计划、架构、范围控制使用 `planner`。
- 明确实现任务优先使用 `executor`。
- 试玩反馈和代码审查使用 `reviewer`。
- 构建和测试报告整理使用 `tester`。
- 长日志摘要和低风险文档整理使用 `summarizer`。

升级规则：

- 普通模型连续失败 2 次。
- 输出无法通过结构校验。
- 构建失败原因不明确。
- 涉及跨模块修改。
- 用户反馈方向错误。

降级规则：

- 只做摘要、格式整理、状态汇总时使用小模型。
- `test-build` 中单纯汇总工具结果时使用普通模型。
- 已有明确模板和上下文的重复任务优先使用普通模型。

## 9. 本地工具接口

本地工具必须可被 Orchestrator 调用，也必须能单独运行和调试。

建议接口：

```ts
type BuildTarget = "web" | "wechat";

type ToolResult = {
  status: "pass" | "fail";
  summary: string;
  artifacts?: string[];
  errors?: string[];
};

runTypecheck(projectId: string): Promise<ToolResult>;
runCocosBuild(projectId: string, target: BuildTarget): Promise<ToolResult>;
runWebSmokeTest(projectId: string): Promise<ToolResult>;
captureScreenshot(projectId: string, name: string): Promise<ToolResult>;
checkPackageSize(projectId: string, target: BuildTarget): Promise<ToolResult>;
listChangedFiles(projectId: string): Promise<ToolResult>;
```

工具输出不能只返回原始 stdout。必须包含：

- 是否通过。
- 简短摘要。
- 关键错误。
- 产物路径。
- 建议下一步。

## 10. 项目状态与文件结构

建议最小文件结构：

```text
game-team/
  .game-team/
    state.json
    config.json
  docs/
    <project-id>/
      GDD.md
      TASKS.md
      ACCEPTANCE.md
      ASSETS.md
      DECISIONS.md
  games/
    <project-id>/
      <Cocos Creator project>
  artifacts/
    <project-id>/
      screenshots/
      reports/
      builds/
```

`config.json` 示例：

```json
{
  "defaultPlatform": "wechat",
  "models": {
    "planner": "advanced-model",
    "executor": "standard-model",
    "reviewer": "advanced-model",
    "tester": "standard-model",
    "summarizer": "small-model"
  }
}
```

`state.json` 示例：

```json
{
  "projectId": "mage-survivor",
  "projectPath": "games/mage-survivor",
  "platform": "wechat",
  "phase": "implementation",
  "selectedDirection": "法师割草幸存者",
  "currentTaskId": "T-003",
  "lastBuildStatus": "pass"
}
```

## 11. 端到端流程示例

### 11.1 创建项目

```bash
game-team new "做一个竖屏微信小游戏，玩家自动攻击怪物，升级时三选一技能"
```

系统输出：

```text
已生成 4 个方向：
1. 法师幸存者
2. 飞刀割草
3. 弹幕闪避
4. 自动塔防

推荐：1. 法师幸存者
下一步：game-team choose 1 --notes "<补充限制>"
```

### 11.2 选择方向

```bash
game-team choose 1 --notes "首版只做法师，3 个技能，不做装备系统"
```

系统写入：

```text
docs/mage-survivor/GDD.md
docs/mage-survivor/TASKS.md
docs/mage-survivor/ACCEPTANCE.md
docs/mage-survivor/ASSETS.md
```

### 11.3 执行任务

```bash
game-team implement T-001
```

系统输出：

```text
已实现 T-001：玩家移动与自动攻击基础逻辑
已运行：typecheck
风险：未进行微信开发者工具验收
下一步：game-team test-build web
```

### 11.4 自动验收

```bash
game-team test-build web
```

系统输出：

```text
typecheck: pass
Cocos web build: pass
web smoke test: pass
screenshot: artifacts/mage-survivor/screenshots/web-main.png
下一步：人工试玩并运行 game-team review "<反馈>"
```

### 11.5 试玩反馈

```bash
game-team review "技能卡太小，攻击范围不明显，怪物没进范围时不应该攻击"
```

系统输出：

```text
新增任务：
T-008 放大技能卡片
T-009 增加技能有效范围显示
T-010 超出范围不主动攻击

推荐下一步：game-team implement T-008
```

## 12. MVP 验收标准

MVP 完成时必须满足：

- 能通过 CLI 创建新游戏项目记录。
- 能从一句话创意生成候选方向。
- 能让用户选择方向并生成 GDD。
- 能生成或整理任务列表。
- 能执行单个明确任务。
- 能运行 typecheck、Cocos build、web smoke test。
- 能保存截图、报告和验收结果。
- 能把试玩反馈转成后续任务。
- 能按任务类型选择不同模型。
- 能在失败时升级模型并记录原因。
- 人工试玩确认被纳入闭环，而不是被自动测试替代。

## 13. 暂不实现的内容

首版明确不做：

- Web 控制台。
- 多用户权限。
- 长任务队列。
- 云端部署。
- 常驻多 Agent 组织。
- 完整 AI 工作室平台。
- 多平台一键发布。
- 复杂资产管理后台。
- 自动判断游戏是否好玩。

这些能力可以在 MVP 稳定后再扩展。

## 14. 后续扩展路线

### 阶段 1：本地 CLI 闭环

- 实现 CLI。
- 实现项目状态。
- 实现任务模板。
- 实现基础文档读写。
- 打通 Cocos 构建和 Web 自动验收。

### 阶段 2：更强的实现与测试能力

- 支持更细粒度代码上下文检索。
- 支持 Playwright 复杂流程录制。
- 支持截图差异检查。
- 支持自动整理失败原因。

### 阶段 3：微信小游戏闭环

- 接入微信开发者工具命令行。
- 增加微信包体和平台 API 检查。
- 增加真机试玩 checklist。
- 增加审核风险检查。

### 阶段 4：协作与平台化

- 增加 Web 控制台。
- 增加任务看板。
- 增加项目历史和复盘。
- 增加素材库。
- 增加云端执行环境。

### 阶段 5：多 Agent 并行

- 在产物协议稳定后，再引入并行 Agent。
- 按文件边界和任务边界拆分工作。
- 引入审查 Agent 和集成 Agent。
- 保留人工最终裁决。
