import type { AcceptanceReport, BuildTarget, Direction, TemplateName } from './types.js';

type MockInput = {
  idea?: string;
  projectId: string;
  choice?: Direction;
  notes?: string;
  taskId?: string;
  feedback?: string;
  target?: BuildTarget;
  report?: AcceptanceReport;
};

export function runMockTemplate(template: TemplateName, input: MockInput): unknown {
  switch (template) {
    case 'brainstorm':
      return {
        directions: [
          {
            title: '法师幸存者',
            summary: '竖屏自动攻击怪物，升级时三选一技能，首版只做一张小地图。',
            mvpWithinFewCoreScripts: true,
            dependsOnComplexPhysicsOrAiOrNetwork: false,
            playableWithinTwoDays: true,
            fitsWechatMiniGameConstraints: true,
            coreAcceptanceAction: '玩家移动、自动攻击、击杀怪物并触发一次升级选择。',
            largestTechnicalRisk: '怪物数量和特效过多时可能影响低端机帧率。',
            recommendationScore: 5,
          },
          {
            title: '飞刀割草',
            summary: '玩家围绕自身释放旋转飞刀，靠走位清怪并升级飞刀数量。',
            mvpWithinFewCoreScripts: true,
            dependsOnComplexPhysicsOrAiOrNetwork: false,
            playableWithinTwoDays: true,
            fitsWechatMiniGameConstraints: true,
            coreAcceptanceAction: '玩家用飞刀清掉一波怪并升级一次。',
            largestTechnicalRisk: '碰撞判定需要足够稳定，避免漏判。',
            recommendationScore: 4,
          },
          {
            title: '弹幕闪避',
            summary: '玩家不主动攻击，通过闪避弹幕并拾取能量撑过倒计时。',
            mvpWithinFewCoreScripts: true,
            dependsOnComplexPhysicsOrAiOrNetwork: false,
            playableWithinTwoDays: true,
            fitsWechatMiniGameConstraints: true,
            coreAcceptanceAction: '玩家撑过 60 秒并看到结算。',
            largestTechnicalRisk: '弹幕密度和移动手感需要调参。',
            recommendationScore: 3,
          },
        ],
        recommendedDirection: '法师幸存者',
        reasoning: '玩法闭环清晰，2D 实现成本低，适合首个可验收原型。',
        nextCommand: 'game-team choose 1 --notes "<补充限制>"',
      };
    case 'write-gdd':
      return {
        title: input.choice?.title ?? 'AI Game Team Demo',
        gddMarkdown: `# ${input.choice?.title ?? 'AI Game Team Demo'}

## 一句话描述
${input.choice?.summary ?? input.idea ?? '一个小型 2D Cocos Creator 游戏原型。'}

## 目标平台与方向
- 平台：微信小游戏优先，Web 构建作为快速验收。
- 屏幕：竖屏。

## 核心循环
移动角色，自动攻击怪物，获得经验，升级时选择技能，继续挑战更强怪物。

## 操作方式
玩家通过触摸或键盘方向输入移动，攻击自动触发。

## 胜负条件
- 胜利：首版撑过 3 分钟或击败指定数量怪物。
- 失败：生命值归零。

## 关键数值
- 初始生命：100
- 基础攻击间隔：0.8 秒
- 首版技能：3 个

## 首版不做什么
${(input.notes || '不做装备、账号、联网、广告和复杂关卡编辑器。')
  .split(/[，,]/)
  .map((item) => `- ${item.trim()}`)
  .join('\n')}
`,
        acceptanceMarkdown: `# Acceptance

- Web 构建可以启动且不是空白画面。
- 玩家可以移动并看到自动攻击。
- 怪物可以被击杀并产生升级进度。
- 升级时出现 3 选 1 技能。
- 微信开发者工具和真机试玩仍需人工确认。
`,
        assetsMarkdown: `# Assets

- player sprite: placeholder, main bundle
- monster sprite: placeholder, main bundle
- projectile sprite: placeholder, main bundle
- skill card UI: placeholder, main bundle
`,
        decisionsMarkdown: `# Decisions

## ${new Date().toISOString().slice(0, 10)}
- 问题：首版方向选择
- 结论：${input.choice?.title ?? '使用推荐方向'}
- 原因：闭环清晰，工程风险低。
`,
        scopeCuts: ['不做装备系统', '不做账号/联网', '不做广告和支付', '不做复杂关卡编辑器'],
        nextCommand: 'game-team plan',
      };
    case 'plan-task':
      return {
        tasksMarkdown: `# Tasks

- [ ] T-001 创建 Cocos 项目结构和主场景占位 (priority: P0, status: todo)
- [ ] T-002 实现玩家移动与输入适配 (priority: P0, status: todo)
- [ ] T-003 实现怪物生成、追踪和受击死亡 (priority: P0, status: todo)
- [ ] T-004 实现自动攻击和投射物命中 (priority: P0, status: todo)
- [ ] T-005 实现经验、升级和 3 选 1 技能 UI (priority: P1, status: todo)
- [ ] T-006 接入 Web 构建与基础 smoke test (priority: P1, status: todo)
`,
        recommendedNextTaskId: 'T-001',
        riskTasks: ['T-005 技能选择 UI 需要移动端适配检查'],
        proposedTasks: ['T-001', 'T-002', 'T-003', 'T-004', 'T-005', 'T-006'],
        nextCommand: 'game-team implement T-001',
      };
    case 'implement-task':
      return {
        summary: `完成 ${input.taskId ?? '当前任务'} 的首版受控实现占位。`,
        fileChanges: [
          {
            path: `games/${input.projectId}/README.md`,
            operation: 'write',
            content: `# ${input.projectId}

This directory is reserved for the Cocos Creator project.

Current task: ${input.taskId ?? 'unknown'}
`,
          },
          {
            path: `docs/${input.projectId}/TASKS.md`,
            operation: 'append',
            content: `
## Implementation note

- ${input.taskId ?? 'Task'}: mock implementation recorded. Replace placeholder with real Cocos files when the game project exists.
`,
          },
        ],
        changedDocs: [`docs/${input.projectId}/TASKS.md`],
        risks: ['当前为 mock 模式，占位文件不等同于真实 Cocos 玩法实现。'],
        checksToRun: ['typecheck'],
        nextCommand: 'game-team test-build web',
      };
    case 'test-build':
      return {
        summary: `${input.target ?? 'web'} 验收结果已汇总：${input.report?.status ?? 'fail'}`,
        bugs: input.report?.bugs ?? [],
        manualChecks: input.report?.manualChecks ?? ['需要人工试玩确认。'],
        passed: input.report?.status === 'pass',
        nextCommand: 'game-team review "<试玩反馈>"',
      };
    case 'review-feedback':
      return {
        tasksMarkdownAppend: `
## Playtest feedback tasks

- [ ] T-FEEDBACK-001 ${input.feedback ?? '整理试玩反馈'} (priority: P1, status: todo)
`,
        decisionMarkdownAppend: `
## ${new Date().toISOString().slice(0, 10)}
- 问题：试玩反馈是否影响范围
- 结论：先追加为后续任务，不扩大首版核心闭环。
- 原因：保持 MVP 可验收。
`,
        addedTasks: ['T-FEEDBACK-001'],
        affectsGdd: false,
        needsRetest: true,
        recommendedNextTaskId: 'T-FEEDBACK-001',
        nextCommand: 'game-team implement T-FEEDBACK-001',
      };
    case 'diagnose-failure': {
      const errors = input.report?.bugs ?? [];
      const needsHuman = errors.some((error) =>
        /No Cocos build command|No web smoke test command|No screenshot-capable|No package size command|build directory/i.test(
          error,
        ),
      );
      return {
        category: needsHuman ? 'build_config' : 'code',
        rootCause: needsHuman
          ? '当前失败来自本地构建、smoke test、截图或包体检查配置缺失，需要先配置工程命令。'
          : '当前失败看起来可以通过项目内代码或资源返工处理。',
        reworkTasksMarkdown: needsHuman
          ? ''
          : `
- [ ] T-REWORK-001 根据失败日志修复实现并重新运行快速检查 (priority: P0, status: rework)
`,
        needsHuman,
        affectsGdd: false,
        blockedTaskIds: [],
        nextCommand: needsHuman ? 'game-team status' : 'game-team run --auto-fix',
      };
    }
  }
}
