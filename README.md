# AI Game Team

Local CLI MVP for driving a Cocos Creator mini-game prototype from an idea to a build checklist with task-oriented AI agents.

The first version is intentionally local and file-based. It writes project state to `.game-team/`, design docs to `docs/<project-id>/`, game files to `games/<project-id>/`, and reports to `artifacts/<project-id>/`.

## Install

```bash
npm install
npm run build
```

For real agent calls, create `.env` from `.env.example` and set `OPENAI_API_KEY`.

```bash
cp .env.example .env
```

For a local dry run without LLM calls, use `GAME_TEAM_MOCK=1`.

## Commands

```bash
game-team new "<一句话创意>"
game-team status
game-team list [--archived]
game-team switch <project-id>
game-team archive <project-id>
game-team config [--project <project-id>]
game-team choose <方案编号> --notes "<人的补充决策>"
game-team plan
game-team run [--until needs-human|test-build] [--target web|wechat] [--max-steps 20] [--auto-fix] [--max-fix-cycles 3]
game-team diagnose [--target web|wechat]
game-team implement <任务编号>
game-team test-build <web|wechat>
game-team review "<试玩反馈>"
```

During development, run through `npm`:

```bash
GAME_TEAM_MOCK=1 npm run dev -- new "一款单指操作的竖屏躲避小游戏"
```

After `npm run build`, you can run the compiled CLI directly:

```bash
GAME_TEAM_MOCK=1 node dist/cli.js status
```

## Typical Flow

1. Start a project:

```bash
game-team new "一款单指操作的竖屏躲避小游戏"
```

2. Choose a direction:

```bash
game-team choose 1 --notes "首版只做单指拖动、金币和障碍，不做角色养成"
```

3. Generate tasks and let the CLI advance until it needs human input:

```bash
game-team run --until test-build --target web --auto-fix
```

4. Inspect status:

```bash
game-team status
```

5. After manual playtest, feed feedback back into the board:

```bash
game-team review "移动手感偏慢，金币反馈不明显"
```

## Local Build Configuration

`test-build` needs real project commands. Configure them in `.game-team/config.json`:

```json
{
  "defaultPlatform": "wechat",
  "commands": {
    "typecheck": "npm run typecheck",
    "build": {
      "web": "npm run build:cocos:web",
      "wechat": "npm run build:cocos:wechat"
    },
    "smokeWeb": "npm run verify:web",
    "packageSize": {
      "web": "du -sh build/web",
      "wechat": "du -sh build/wechat"
    }
  }
}
```

Model selection is controlled by `.env` through `GAME_TEAM_MODEL_*`. Environment model variables override stale model names in `.game-team/config.json`, so switching providers should only require editing `.env`.

For DeepSeek and other OpenAI-compatible providers that reject structured `response_format`, the runner falls back to plain JSON text plus local Zod validation. DeepSeek is detected automatically from `OPENAI_BASE_URL`; for other gateways, set:

```bash
GAME_TEAM_NATIVE_STRUCTURED_OUTPUT=0
```

Tracing is also disabled automatically for non-OpenAI base URLs so failed OpenAI trace exports do not clutter local runs. To force-disable tracing explicitly:

```bash
OPENAI_AGENTS_DISABLE_TRACING=1
```

In mock mode, missing `typecheck` is skipped so the orchestration flow can be tested. Build, smoke test, screenshot, and package-size checks still stop at `needs_input` when not configured, because those represent real local setup work.

## Multiple Projects

Each game has isolated docs, source files, artifacts, and project state:

```text
docs/<project-id>/
games/<project-id>/
artifacts/<project-id>/
.game-team/projects/<project-id>/state.json
.game-team/projects/<project-id>/tasks.json
.game-team/projects/<project-id>/config.json
```

The active project is stored in `.game-team/current.json`.

List projects:

```bash
game-team list
game-team list --archived
```

Switch the active project:

```bash
game-team switch <project-id>
```

Create or inspect per-project config:

```bash
game-team config
game-team config --project <project-id>
```

Archive a project without deleting its files:

```bash
game-team archive <project-id>
```

Archived projects are hidden from `game-team list` and cannot be activated. Use `game-team list --archived` to see them.

## Development Checks

```bash
npm run typecheck
npm test
```

`npm test` builds the TypeScript project and runs the compiled Node test suite.

## Notes

Mock mode returns deterministic sample content. Use it to verify CLI state transitions and report generation, not to judge creative output quality.
