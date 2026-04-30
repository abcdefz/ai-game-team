import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DocumentStore } from './document-store.js';
import { ensureDir, projectArtifactsDir } from './paths.js';
import type { AcceptanceReport, DiagnosisReport } from './types.js';

export async function saveAcceptanceReport(
  report: AcceptanceReport,
): Promise<string> {
  const dir = join(projectArtifactsDir(report.projectId), 'reports');
  await ensureDir(dir);
  const path = join(
    dir,
    `${new Date().toISOString().replace(/[:.]/g, '-')}-${report.target}.json`,
  );
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const docs = new DocumentStore(report.projectId);
  await docs.appendDoc(
    'ACCEPTANCE.md',
    `## ${new Date().toISOString()} ${report.target} build

- Status: ${report.status}
- Checks:
${report.checks.map((check) => `  - ${check.status}: ${check.summary}`).join('\n')}
- Bugs:
${report.bugs.map((bug) => `  - ${bug}`).join('\n') || '  - None recorded'}
- Manual checks:
${report.manualChecks.map((item) => `  - ${item}`).join('\n')}
- Report: ${path}
`,
  );

  return path;
}

export async function saveDiagnosisReport(report: DiagnosisReport): Promise<string> {
  const dir = join(projectArtifactsDir(report.projectId), 'reports');
  await ensureDir(dir);
  const path = join(
    dir,
    `${new Date().toISOString().replace(/[:.]/g, '-')}-diagnosis.json`,
  );
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return path;
}
