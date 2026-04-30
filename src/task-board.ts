import { readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DocumentStore } from './document-store.js';
import { ensureDir, projectTasksFile, tasksFile } from './paths.js';
import type { BoardTask, TaskBoardData, TaskStatus } from './types.js';

const statusLabels: Record<TaskStatus, string> = {
  specified: '需求指定',
  todo: '待开发',
  in_progress: '开发中',
  dev_done: '开发完成',
  testing: '测试中',
  test_done: '测试完成',
  pending_review: '待验证',
  accepted: '已验收',
  blocked: '阻塞',
  rework: '返工',
};

const renderOrder: TaskStatus[] = [
  'specified',
  'todo',
  'in_progress',
  'dev_done',
  'testing',
  'test_done',
  'pending_review',
  'rework',
  'blocked',
  'accepted',
];

const implementableStatuses = new Set<TaskStatus>(['specified', 'todo', 'rework']);

export class TaskBoard {
  private constructor(private data: TaskBoardData) {}

  static async load(projectId: string): Promise<TaskBoard> {
    try {
      const parsed = JSON.parse(await readFile(projectTasksFile(projectId), 'utf8')) as TaskBoardData;
      if (parsed.projectId === projectId && Array.isArray(parsed.tasks)) {
        return new TaskBoard(parsed);
      }
    } catch {
      // Missing project task board is normal before planning.
    }
    try {
      const parsed = JSON.parse(await readFile(tasksFile, 'utf8')) as TaskBoardData;
      if (parsed.projectId === projectId && Array.isArray(parsed.tasks)) {
        return new TaskBoard(parsed);
      }
    } catch {
      // Missing legacy task board is normal before planning.
    }
    const docs = new DocumentStore(projectId);
    const existingTasks = await docs.readDoc('TASKS.md');
    const migrated = parseMarkdownTasks(existingTasks, new Date().toISOString(), 'todo');
    if (migrated.length) {
      return new TaskBoard({
        projectId,
        tasks: migrated,
        updatedAt: new Date().toISOString(),
      });
    }
    return new TaskBoard({
      projectId,
      tasks: [],
      updatedAt: new Date().toISOString(),
    });
  }

  static fromMarkdown(projectId: string, markdown: string): TaskBoard {
    const now = new Date().toISOString();
    return new TaskBoard({
      projectId,
      tasks: parseMarkdownTasks(markdown, now, 'todo'),
      updatedAt: now,
    });
  }

  get tasks(): BoardTask[] {
    return this.data.tasks;
  }

  find(id: string): BoardTask | undefined {
    return this.data.tasks.find((task) => task.id === id);
  }

  nextImplementableTaskId(): string | undefined {
    return this.data.tasks.find((task) => implementableStatuses.has(task.status))?.id;
  }

  hasTasksReadyForBuild(): boolean {
    return this.data.tasks.some((task) => task.status === 'dev_done');
  }

  hasPendingReview(): boolean {
    return this.data.tasks.some((task) => task.status === 'pending_review');
  }

  blockedTaskIds(): string[] {
    return this.data.tasks
      .filter((task) => task.status === 'blocked')
      .map((task) => task.id);
  }

  setStatus(id: string, status: TaskStatus, note?: string): void {
    const task = this.find(id);
    if (!task) {
      throw new Error(`Task ${id} was not found in task board.`);
    }
    task.status = status;
    task.updatedAt = new Date().toISOString();
    if (note) {
      task.notes = [...(task.notes ?? []), note];
    }
    this.touch();
  }

  moveStatus(from: TaskStatus, to: TaskStatus, note?: string): string[] {
    const changed: string[] = [];
    for (const task of this.data.tasks) {
      if (task.status !== from) {
        continue;
      }
      task.status = to;
      task.updatedAt = new Date().toISOString();
      if (note) {
        task.notes = [...(task.notes ?? []), note];
      }
      changed.push(task.id);
    }
    if (changed.length) {
      this.touch();
    }
    return changed;
  }

  moveBlockedToRework(ids: string[], maxReworkCount: number, note?: string): string[] {
    const converted: string[] = [];
    const idSet = new Set(ids);
    for (const task of this.data.tasks) {
      if (task.status !== 'blocked' || !idSet.has(task.id)) {
        continue;
      }
      const nextReworkCount = (task.reworkCount ?? 0) + 1;
      task.reworkCount = nextReworkCount;
      task.updatedAt = new Date().toISOString();
      if (nextReworkCount > maxReworkCount) {
        task.notes = [
          ...(task.notes ?? []),
          `Rework limit reached (${maxReworkCount}). Manual attention required.`,
        ];
        continue;
      }
      task.status = 'rework';
      if (note) {
        task.notes = [...(task.notes ?? []), note];
      }
      converted.push(task.id);
    }
    if (converted.length) {
      this.touch();
    }
    return converted;
  }

  addTasksFromMarkdown(markdown: string, status: TaskStatus): string[] {
    const now = new Date().toISOString();
    const existing = new Set(this.data.tasks.map((task) => task.id));
    const existingTitles = new Set(
      this.data.tasks.map((task) => normalizeTitleForDedupe(task.title)),
    );
    const parsed: BoardTask[] = [];
    for (const task of parseMarkdownTasks(markdown, now, status)) {
      const normalizedTitle = normalizeTitleForDedupe(task.title);
      if (existing.has(task.id) || existingTitles.has(normalizedTitle)) {
        continue;
      }
      existing.add(task.id);
      existingTitles.add(normalizedTitle);
      parsed.push(task);
    }
    this.data.tasks.push(...parsed);
    if (parsed.length) {
      this.touch();
    }
    return parsed.map((task) => task.id);
  }

  async save(): Promise<void> {
    const path = projectTasksFile(this.data.projectId);
    await ensureDir(dirname(path));
    await writeFile(path, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8');
  }

  async syncMarkdown(): Promise<string> {
    const docs = new DocumentStore(this.data.projectId);
    return docs.writeDoc('TASKS.md', this.renderMarkdown());
  }

  renderMarkdown(): string {
    const sections = renderOrder
      .map((status) => {
        const tasks = this.data.tasks.filter((task) => task.status === status);
        if (!tasks.length) {
          return undefined;
        }
        return [
          `## ${statusLabels[status]}`,
          '',
          ...tasks.map((task) => renderTask(task)),
        ].join('\n');
      })
      .filter(Boolean);

    return ['# Tasks', '', ...sections].join('\n\n');
  }

  summary(): string {
    return renderOrder
      .map((status) => {
        const count = this.data.tasks.filter((task) => task.status === status).length;
        return count ? `${statusLabels[status]}: ${count}` : undefined;
      })
      .filter(Boolean)
      .join(', ');
  }

  private touch(): void {
    this.data.updatedAt = new Date().toISOString();
  }
}

function parseMarkdownTasks(
  markdown: string,
  now: string,
  defaultStatus: TaskStatus,
): BoardTask[] {
  const tasks: BoardTask[] = [];
  for (const line of markdown.split('\n')) {
    const match = line.match(/^\s*-\s+\[[ xX]\]\s+(T-[A-Za-z0-9-]+)\s+(.+)$/);
    if (!match?.[1] || !match[2]) {
      continue;
    }
    const id = match[1];
    const rawTitle = match[2].trim();
    const priority = rawTitle.match(/\bpriority:\s*([A-Za-z0-9-]+)/i)?.[1];
    const rawStatus = rawTitle.match(/\bstatus:\s*([A-Za-z0-9_-]+)/i)?.[1];
    const title = rawTitle.replace(/\s*\([^)]*\bstatus:\s*[^)]*\)\s*$/i, '').trim();
    tasks.push({
      id,
      title,
      priority,
      status: mapMarkdownStatus(rawStatus) ?? defaultStatus,
      createdAt: now,
      updatedAt: now,
    });
  }
  return tasks;
}

function mapMarkdownStatus(status: string | undefined): TaskStatus | undefined {
  switch (status) {
    case 'specified':
    case 'todo':
    case 'in_progress':
    case 'dev_done':
    case 'testing':
    case 'test_done':
    case 'pending_review':
    case 'accepted':
    case 'blocked':
    case 'rework':
      return status;
    case 'done':
      return 'dev_done';
    case 'in-progress':
      return 'in_progress';
    default:
      return undefined;
  }
}

function renderTask(task: BoardTask): string {
  const attrs = [
    task.priority ? `priority: ${task.priority}` : undefined,
    `status: ${task.status}`,
  ]
    .filter(Boolean)
    .join(', ');
  const notes = task.notes?.length ? ` - ${task.notes[task.notes.length - 1]}` : '';
  return `- [ ] ${task.id} ${task.title} (${attrs})${notes}`;
}

function normalizeTitleForDedupe(title: string): string {
  return title.toLowerCase().replace(/\s+/g, ' ').trim();
}
