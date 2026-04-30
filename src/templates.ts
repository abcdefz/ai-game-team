import { Agent } from '@openai/agents';
import type { Tool } from '@openai/agents';
import {
  BrainstormOutput,
  ImplementTaskOutput,
  PlanTaskOutput,
  ReviewFeedbackOutput,
  TestBuildAgentOutput,
  WriteGddOutput,
  DiagnoseFailureOutput,
} from './schemas.js';
import type { TemplateName } from './types.js';

const sharedInstructions = `
You are building a local AI Game Team MVP for small Cocos Creator 2D mini-games.
The user is the producer and final acceptor. Keep scope small, playable, and verifiable.
Target the first reliable loop: idea -> direction -> GDD -> tasks -> code -> build -> acceptance -> review.
Return only structured data matching the requested output schema.
Do not propose a web console, cloud service, permanent multi-agent organization, or broad studio platform.
`.trim();

export function createTemplateAgent(
  template: TemplateName,
  model: string,
  tools: Tool[] = [],
  options: { nativeStructuredOutput?: boolean } = {},
): Agent<any, any> {
  const output = <T>(outputType: T) =>
    options.nativeStructuredOutput === false ? {} : { outputType };

  switch (template) {
    case 'brainstorm':
      return new Agent({
        name: 'brainstorm',
        model,
        instructions: `${sharedInstructions}

Generate 3-5 game directions. Each direction must evaluate MVP size, complex dependencies, two-day playability, WeChat Mini Game constraints, the core acceptance action, and largest technical risk.
`,
        ...output(BrainstormOutput),
      });
    case 'write-gdd':
      return new Agent({
        name: 'write-gdd',
        model,
        instructions: `${sharedInstructions}

Write the selected direction into a minimal GDD plus acceptance notes, asset notes, and decision notes. Include explicit scope cuts.
`,
        ...output(WriteGddOutput),
      });
    case 'plan-task':
      return new Agent({
        name: 'plan-task',
        model,
        instructions: `${sharedInstructions}

Split the GDD into a short, executable task list. Prefer tasks that can be implemented and checked independently. Use task IDs like T-001, T-002.

IMPORTANT — tasksMarkdown must be a Markdown checklist. Format each task exactly like this:
- [ ] T-001 Brief task title here (status: todo)

The status tag is required on every line. Valid statuses: todo, in_progress, dev_done, testing, test_done, pending_review, accepted, blocked, rework.
`,
        ...output(PlanTaskOutput),
      });
    case 'implement-task':
      return new Agent({
        name: 'implement-task',
        model,
        instructions: `${sharedInstructions}

Implement only the requested task through controlled file changes. You may write or append files only under docs/<project-id>, games/<project-id>, artifacts/<project-id>, or .game-team. Return concise risks and checks to run.
Use the available project tools to inspect relevant docs and source files before proposing fileChanges. Do not guess file contents when a tool can read them.
`,
        tools,
        ...output(ImplementTaskOutput),
      });
    case 'test-build':
      return new Agent({
        name: 'test-build',
        model,
        instructions: `${sharedInstructions}

Summarize build and smoke-test results. Automatic checks are fast feedback; WeChat DevTools and real-device play remain manual final acceptance.
`,
        ...output(TestBuildAgentOutput),
      });
    case 'review-feedback':
      return new Agent({
        name: 'review-feedback',
        model,
        instructions: `${sharedInstructions}

Convert human playtest feedback into actionable tasks. Say whether the GDD is affected and whether retesting is needed.
`,
        ...output(ReviewFeedbackOutput),
      });
    case 'diagnose-failure':
      return new Agent({
        name: 'diagnose-failure',
        model,
        instructions: `${sharedInstructions}

Diagnose failed implementation or acceptance checks. Use project tools to inspect relevant docs and source files when needed.
Classify the failure. If it is missing build configuration, missing Cocos project setup, missing external tools, or requires real playtesting, set needsHuman true and do not invent code rework.
If it is actionable in project code/assets/tests, produce concise rework tasks as Markdown checklist items with IDs like T-REWORK-001.
`,
        tools,
        ...output(DiagnoseFailureOutput),
      });
  }
}
