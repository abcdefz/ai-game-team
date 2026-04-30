import { run, setTracingDisabled } from '@openai/agents';
import { setDefaultOpenAIClient, setOpenAIAPI } from '@openai/agents-openai';
import OpenAI from 'openai';
import { z, ZodType } from 'zod';
import { createAgentContext, createProjectTools } from './agent-tools.js';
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

const openAIAPI = process.env.GAME_TEAM_OPENAI_API;
if (openAIAPI === 'chat_completions' || openAIAPI === 'responses') {
  setOpenAIAPI(openAIAPI);
}
if (shouldDisableTracing()) {
  setTracingDisabled(true);
}

// DeepSeek reasoning_content round-trip: the SDK reads/writes `reasoning` but
// DeepSeek's API uses `reasoning_content`. Intercept at the HTTP layer so both
// directions see the correct field name.
if (isDeepSeek()) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  setDefaultOpenAIClient(createDeepSeekClient() as any);
}

function isDeepSeek(): boolean {
  const baseUrl = process.env.OPENAI_BASE_URL?.toLowerCase() ?? '';
  return baseUrl.includes('deepseek');
}

function createDeepSeekClient(): OpenAI {
  const baseFetch = globalThis.fetch;
  const wrappedFetch: typeof globalThis.fetch = async (input, init) => {
    if (init?.body) {
      const body = JSON.parse(init.body as string);
      if (body.messages) {
        // Patch then merge: fix fields, then collapse orphan reasoning messages
        for (const msg of body.messages) {
          if (msg.role !== 'assistant') continue;

          // 1. Promote reasoning_content from content parts to message level
          if (!msg.reasoning_content && Array.isArray(msg.content)) {
            for (const part of msg.content) {
              if (part && typeof part === 'object' && 'reasoning_content' in part) {
                msg.reasoning_content = part.reasoning_content;
                delete part.reasoning_content;
                break;
              }
            }
          }

          // 2. SDK uses `reasoning` field; DeepSeek wants `reasoning_content`
          if ('reasoning' in msg) {
            if (!msg.reasoning_content) {
              msg.reasoning_content = msg.reasoning;
            }
            delete msg.reasoning;
          }

          // 3. content:null rejected by DeepSeek when tool_calls present
          if (msg.content === null && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
            msg.content = '';
          }
        }

        // Merge: carry reasoning_content from content-less orphan messages
        // onto the next assistant message that has real content.
        const merged: typeof body.messages = [];
        let carryReasoning: string | undefined;
        for (const msg of body.messages) {
          if (msg.role === 'assistant') {
            const hasBody =
              (typeof msg.content === 'string' && msg.content.length > 0) ||
              (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0);
            if (!hasBody) {
              if (msg.reasoning_content) {
                carryReasoning = msg.reasoning_content;
              }
              continue; // drop this message
            }
            if (carryReasoning && !msg.reasoning_content) {
              msg.reasoning_content = carryReasoning;
            }
            carryReasoning = undefined;
          }
          merged.push(msg);
        }
        body.messages = merged;
      }
      init = { ...init, body: JSON.stringify(body) };
    }

    const response = await baseFetch(input, init);

    // Patch response: copy `reasoning_content` → `reasoning` on assistant messages
    // so the SDK's hasReasoningContent() check passes.
    if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
      const cloned = response.clone();
      try {
        const json = await cloned.json();
        for (const choice of json.choices ?? []) {
          const msg = choice.message;
          if (msg && 'reasoning_content' in msg && !('reasoning' in msg)) {
            msg.reasoning = msg.reasoning_content;
          }
        }
        return new Response(JSON.stringify(json), {
          status: response.status,
          headers: response.headers,
        });
      } catch {
        // Non-JSON body; return original response
      }
    }
    return response;
  };

  return new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: process.env.OPENAI_BASE_URL,
    fetch: wrappedFetch,
  });
}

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

  const tools =
    input.template === 'implement-task' || input.template === 'diagnose-failure'
      ? createProjectTools()
      : [];
  const nativeStructuredOutput = supportsNativeStructuredOutput();
  const agent = createTemplateAgent(input.template, input.model, tools, {
    nativeStructuredOutput,
  });
  const context = createAgentContext(input.state);
  const toolTemplates: TemplateName[] = ['implement-task', 'diagnose-failure'];
  const maxTurns = toolTemplates.includes(input.template) ? 20 : 8;
  const firstOutput = await runAgentOnce(
    agent,
    withOutputInstructions([
      `Project state:\n${JSON.stringify(input.state, null, 2)}`,
      input.escalation
        ? `Model escalation:\n${JSON.stringify(input.escalation, null, 2)}`
        : '',
      input.prompt,
    ], input.schema, nativeStructuredOutput),
    context,
    maxTurns,
  );

  const parsed = parseAgentOutput(input.schema, firstOutput);
  if (parsed.success) {
    return parsed.data;
  }

  const repairedOutput = await runAgentOnce(
    agent,
    [
      'Your previous output did not match the required schema.',
      `Schema validation error:\n${parsed.error.message}`,
      `Previous output:\n${JSON.stringify(firstOutput, null, 2)}`,
      'Return a corrected JSON object only. Do not add explanation.',
      nativeStructuredOutput ? '' : `Required JSON schema:\n${schemaToText(input.schema)}`,
    ].join('\n\n'),
    context,
    4,
  );

  const repairedParsed = parseAgentOutput(input.schema, repairedOutput);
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

async function runAgentOnce(
  agent: ReturnType<typeof createTemplateAgent>,
  prompt: string,
  context: ReturnType<typeof createAgentContext>,
  maxTurns = 8,
): Promise<unknown> {
  const result = await run(agent, prompt, { context, maxTurns });
  return result.finalOutput;
}

function supportsNativeStructuredOutput(): boolean {
  if (process.env.GAME_TEAM_NATIVE_STRUCTURED_OUTPUT === '0') {
    return false;
  }
  const baseUrl = process.env.OPENAI_BASE_URL?.toLowerCase() ?? '';
  if (baseUrl.includes('deepseek')) {
    return false;
  }
  return true;
}

function shouldDisableTracing(): boolean {
  if (process.env.OPENAI_AGENTS_DISABLE_TRACING === '1' || process.env.OPENAI_AGENTS_DISABLE_TRACING === 'true') {
    return true;
  }
  if (process.env.GAME_TEAM_DISABLE_TRACING === '0') {
    return false;
  }
  const baseUrl = process.env.OPENAI_BASE_URL?.toLowerCase() ?? '';
  return Boolean(baseUrl && !baseUrl.includes('api.openai.com'));
}

function withOutputInstructions<T>(
  parts: string[],
  schema: ZodType<T>,
  nativeStructuredOutput: boolean,
): string {
  const joined = parts.filter(Boolean).join('\n\n---\n\n');
  if (nativeStructuredOutput) {
    return joined;
  }
  return [
    joined,
    [
      'Return exactly one valid JSON object matching this schema.',
      'Do not wrap it in Markdown fences. Do not add explanation or prose.',
      `Required JSON schema:\n${schemaToText(schema)}`,
    ].join('\n'),
  ].join('\n\n---\n\n');
}

function parseAgentOutput<T>(
  schema: ZodType<T>,
  output: unknown,
): ReturnType<ZodType<T>['safeParse']> {
  const direct = schema.safeParse(output);
  if (direct.success || typeof output !== 'string') {
    return direct;
  }

  try {
    return schema.safeParse(JSON.parse(extractJsonObject(output)));
  } catch {
    return direct;
  }
}

function extractJsonObject(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    return candidate;
  }
  return candidate.slice(start, end + 1);
}

function schemaToText<T>(schema: ZodType<T>): string {
  try {
    return JSON.stringify(z.toJSONSchema(schema), null, 2);
  } catch {
    return String(schema);
  }
}
