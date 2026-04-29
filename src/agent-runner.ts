import { run } from '@openai/agents';
import { ZodType } from 'zod';
import { isMockMode } from './config.js';
import { runMockTemplate } from './mock-agent.js';
import { createTemplateAgent } from './templates.js';
import type {
  AcceptanceReport,
  BuildTarget,
  Direction,
  ModelEscalation,
  ProjectState,
  TemplateName,
} from './types.js';

type AgentRunInput<T> = {
  template: TemplateName;
  model: string;
  schema: ZodType<T>;
  prompt: string;
  state: ProjectState;
  choice?: Direction;
  notes?: string;
  taskId?: string;
  feedback?: string;
  target?: BuildTarget;
  report?: AcceptanceReport;
  escalation?: ModelEscalation;
};

export async function runTemplate<T>(input: AgentRunInput<T>): Promise<T> {
  if (isMockMode()) {
    return input.schema.parse(
      runMockTemplate(input.template, {
        idea: input.state.idea,
        projectId: input.state.projectId,
        choice: input.choice,
        notes: input.notes,
        taskId: input.taskId,
        feedback: input.feedback,
        target: input.target,
        report: input.report,
      }),
    );
  }

  if (!process.env.OPENAI_API_KEY) {
    throw new Error(
      'OPENAI_API_KEY is required. Set it in .env, or set GAME_TEAM_MOCK=1 for local dry runs.',
    );
  }

  const agent = createTemplateAgent(input.template, input.model);
  const firstOutput = await runAgentOnce(
    agent,
    [
      `Project state:\n${JSON.stringify(input.state, null, 2)}`,
      input.escalation
        ? `Model escalation:\n${JSON.stringify(input.escalation, null, 2)}`
        : '',
      input.prompt,
    ]
      .filter(Boolean)
      .join('\n\n---\n\n'),
  );

  const parsed = input.schema.safeParse(firstOutput);
  if (parsed.success) {
    return parsed.data;
  }

  const repairedOutput = await runAgentOnce(
    agent,
    [
      'Your previous output did not match the required schema.',
      `Schema validation error:\n${parsed.error.message}`,
      `Previous output:\n${JSON.stringify(firstOutput, null, 2)}`,
      'Return a corrected structured output only. Do not add explanation.',
    ].join('\n\n'),
  );

  const repairedParsed = input.schema.safeParse(repairedOutput);
  if (repairedParsed.success) {
    return repairedParsed.data;
  }

  throw new Error(
    [
      `Agent output for ${input.template} was still invalid after one repair attempt.`,
      `Initial validation error: ${parsed.error.message}`,
      `Repair validation error: ${repairedParsed.error.message}`,
    ].join('\n'),
  );
}

async function runAgentOnce(agent: ReturnType<typeof createTemplateAgent>, prompt: string): Promise<unknown> {
  const result = await run(agent, prompt);
  return result.finalOutput;
}
