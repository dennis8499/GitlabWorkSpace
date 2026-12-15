import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type { PythonRuntime } from './pythonRuntime';
import type { WikiDoctorResult } from './workspaceProtocol';
import { WIKI_DOCTOR, wikiFeatures, workflowKitPythonCommand, type VerifiedWorkflowKitInstallation } from './workflowKitRunner';

export function parseWikiDoctor(text: string, exitCode: number, root: string): WikiDoctorResult {
  const result = JSON.parse(text);
  const invalid = new Error('無法確認 Wiki Doctor 的檢查結果。');
  if (result?.schema !== 'codebase-wiki-doctor/v1' || typeof result.root !== 'string' || !path.isAbsolute(result.root) ||
      path.relative(root, result.root) || result.exit_code !== exitCode || result.ok !== (exitCode === 0) ||
      !Array.isArray(result.checks) || !result.checks.length || result.checks.length > 500) throw invalid;
  const checks: WikiDoctorResult['checks'] = result.checks.map((item: Record<string, unknown>) => {
    if (typeof item?.check !== 'string' || typeof item.action !== 'string' || typeof item.status !== 'string' ||
        !['pass', 'info', 'warning', 'error'].includes(item.status) || item.detail === undefined) throw invalid;
    return { name: item.check, status: item.status, action: item.action,
      detail: typeof item.detail === 'string' ? item.detail : JSON.stringify(item.detail) };
  });
  if (exitCode !== (checks.some(c => c.status === 'error') ? 2 : checks.some(c => c.status === 'warning') ? 1 : 0)) throw invalid;
  return { checks, status: exitCode === 2 ? '有錯誤' : exitCode === 1 ? '有警告' : '通過' };
}

export async function inspectWiki({ marker, runner }: VerifiedWorkflowKitInstallation, python: PythonRuntime, check: () => void) {
  if (!runner?.read_only_inspection || runner.wiki_doctor !== 1 || !(await wikiFeatures(marker)).wikiDoctor) {
    throw new Error('目前安裝不支援唯讀 Wiki Doctor。');
  }
  const command = await workflowKitPythonCommand(python, runner, ['-X', 'utf8', '-B', path.join(marker.root, WIKI_DOCTOR),
    '--root', marker.root, '--format', 'json'], { readOnly: true, installation: marker });
  check();
  let text: string, code = 0;
  try {
    text = (await promisify(execFile)(command.executable, command.args, {
      encoding: 'utf8', env: python.env, cwd: marker.root, windowsHide: true, timeout: 120_000, maxBuffer: 2 * 1024 * 1024
    })).stdout;
  } catch (error) {
    const failure = error as { code?: number; stdout?: string };
    if ((failure.code !== 1 && failure.code !== 2) || !failure.stdout) throw new Error('Wiki Doctor 執行失敗，請檢查 Python 與工作流程包。', { cause: error });
    text = failure.stdout;
    code = failure.code;
  }
  check();
  return parseWikiDoctor(text, code, marker.root);
}
