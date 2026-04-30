import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { tool } from '@openai/agents';
import { z } from 'zod';
import { assertInsideAllowedRoots, projectDocsDir } from './paths.js';
import type { ProjectState } from './types.js';

export type GameTeamAgentContext = {
  root: string;
  projectId: string;
  projectPath: string;
};

const maxReadBytes = 80_000;
const maxSearchBytes = 40_000;
const maxListFiles = 300;

export function createAgentContext(state: ProjectState): GameTeamAgentContext {
  return {
    root: process.cwd(),
    projectId: state.projectId,
    projectPath: state.projectPath,
  };
}

export function createProjectTools() {
  return [
    tool({
      name: 'list_project_files',
      description:
        'List files in the current project docs or Cocos game directory. Use this before deciding which files to inspect.',
      parameters: z.object({
        area: z.enum(['docs', 'game']),
      }),
      async execute(input, runContext) {
        const context = requireGameTeamContext(runContext?.context);
        const base = areaRoot(context, input.area);
        const files = await listFiles(base, context.root);
        return {
          files: files.slice(0, maxListFiles),
          truncated: files.length > maxListFiles,
        };
      },
    }),
    tool({
      name: 'read_project_file',
      description:
        'Read a UTF-8 text file from the current project docs or Cocos game directory. Pass a workspace-relative path.',
      parameters: z.object({
        path: z.string(),
      }),
      async execute(input, runContext) {
        const context = requireGameTeamContext(runContext?.context);
        const resolved = resolveReadablePath(context, input.path);
        const content = await readFile(resolved, 'utf8');
        return {
          path: input.path,
          content: content.slice(0, maxReadBytes),
          truncated: content.length > maxReadBytes,
        };
      },
    }),
    tool({
      name: 'search_project_files',
      description:
        'Search UTF-8 text files in project docs or game directory for a literal query. Use for locating relevant code or task entries.',
      parameters: z.object({
        area: z.enum(['docs', 'game']),
        query: z.string(),
      }),
      async execute(input, runContext) {
        const context = requireGameTeamContext(runContext?.context);
        const base = areaRoot(context, input.area);
        const files = await listFiles(base, context.root);
        const matches: Array<{ path: string; lines: string[] }> = [];
        for (const file of files) {
          if (matches.length >= 30) {
            break;
          }
          const resolved = resolveReadablePath(context, file);
          try {
            const content = (await readFile(resolved, 'utf8')).slice(0, maxSearchBytes);
            const lines = content
              .split('\n')
              .map((line, index) => ({ index: index + 1, line }))
              .filter(({ line }) => line.includes(input.query))
              .slice(0, 5)
              .map(({ index, line }) => `${index}: ${line}`);
            if (lines.length) {
              matches.push({ path: file, lines });
            }
          } catch {
            // Binary or unreadable files are skipped. The tool is for lightweight code context.
          }
        }
        return { matches };
      },
    }),
  ];
}

function requireGameTeamContext(context: unknown): GameTeamAgentContext {
  const parsed = z
    .object({
      root: z.string(),
      projectId: z.string(),
      projectPath: z.string(),
    })
    .safeParse(context);
  if (!parsed.success) {
    throw new Error('Game team agent context is missing.');
  }
  return parsed.data;
}

function areaRoot(context: GameTeamAgentContext, area: 'docs' | 'game'): string {
  return area === 'docs' ? projectDocsDir(context.projectId) : context.projectPath;
}

function resolveReadablePath(context: GameTeamAgentContext, path: string): string {
  return assertInsideAllowedRoots(context.root, path, [
    projectDocsDir(context.projectId),
    context.projectPath,
  ]);
}

async function listFiles(base: string, workspaceRoot: string): Promise<string[]> {
  const absoluteBase = assertInsideAllowedRoots(workspaceRoot, base, [base]);
  const output: string[] = [];
  await walk(absoluteBase, workspaceRoot, output);
  return output.sort();
}

async function walk(path: string, workspaceRoot: string, output: string[]): Promise<void> {
  if (output.length >= maxListFiles * 2) {
    return;
  }
  let entries;
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'build') {
      continue;
    }
    const child = join(path, entry.name);
    if (entry.isDirectory()) {
      await walk(child, workspaceRoot, output);
      continue;
    }
    if (!entry.isFile()) {
      continue;
    }
    try {
      const info = await stat(child);
      if (info.size > maxReadBytes * 4) {
        continue;
      }
      output.push(relative(workspaceRoot, child));
    } catch {
      // Ignore files that disappear while listing.
    }
  }
}
