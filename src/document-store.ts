import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ensureDir, projectDocsDir } from './paths.js';

export type DocName =
  | 'GDD.md'
  | 'TASKS.md'
  | 'ACCEPTANCE.md'
  | 'ASSETS.md'
  | 'DECISIONS.md';

export const docNames: DocName[] = [
  'GDD.md',
  'TASKS.md',
  'ACCEPTANCE.md',
  'ASSETS.md',
  'DECISIONS.md',
];

export class DocumentStore {
  constructor(private readonly projectId: string) {}

  path(docName: DocName): string {
    return join(projectDocsDir(this.projectId), docName);
  }

  async readDoc(docName: DocName): Promise<string> {
    try {
      return await readFile(this.path(docName), 'utf8');
    } catch {
      return '';
    }
  }

  async writeDoc(docName: DocName, content: string): Promise<string> {
    const path = this.path(docName);
    await ensureDir(dirname(path));
    await writeFile(path, normalizeMarkdown(content), 'utf8');
    return path;
  }

  async appendDoc(docName: DocName, section: string): Promise<string> {
    const current = await this.readDoc(docName);
    const next = current.trim()
      ? `${current.trim()}\n\n${section.trim()}\n`
      : `${section.trim()}\n`;
    return this.writeDoc(docName, next);
  }

  async loadContext(): Promise<string> {
    const sections = await Promise.all(
      docNames.map(async (docName) => {
        const content = (await this.readDoc(docName)).trim() || '(Missing)';
        return `# ${docName}\n\n${content}`;
      }),
    );
    return sections.join('\n\n---\n\n');
  }

  async updateTaskStatus(taskId: string, status: string): Promise<string> {
    const taskLine = new RegExp(
      `^(\\s*-\\s+\\[[ xX]\\]\\s+)${escapeRegExp(taskId)}(?=\\s|$)`,
    );
    const tasks = await this.readDoc('TASKS.md');
    const lines = tasks.split('\n').map((line) => {
      if (!taskLine.test(line)) {
        return line;
      }
      if (/\bstatus:\s*\w[\w-]*/i.test(line)) {
        return line.replace(/\bstatus:\s*\w[\w-]*/i, `status: ${status}`);
      }
      return `${line} (status: ${status})`;
    });
    return this.writeDoc('TASKS.md', lines.join('\n'));
  }

  async findNextTaskId(): Promise<string | undefined> {
    const tasks = await this.readDoc('TASKS.md');
    for (const line of tasks.split('\n')) {
      const match = line.match(/^\s*-\s+\[\s\]\s+(T-[A-Za-z0-9-]+)(?=\s|$)/);
      if (match?.[1] && !/\bstatus:\s*(done|blocked)\b/i.test(line)) {
        return match[1];
      }
    }
    return undefined;
  }
}

function normalizeMarkdown(content: string): string {
  return `${content.trim()}\n`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
