import { defineConfig } from '@vscode/test-cli';
import target from './release-target.json' with { type: 'json' };

export default defineConfig({
  files: 'out/test/extension/**/*.test.js',
  workspaceFolder: process.env.GITLAB_WORKSPACE_TEST_WORKSPACE || 'test/fixtures/host.code-workspace',
  launchArgs: ['--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--log=info',
    ...(process.env.GITLAB_WORKSPACE_TEST_TMP ? [`--user-data-dir=${process.env.GITLAB_WORKSPACE_TEST_TMP}/user-data`,
      `--extensions-dir=${process.env.GITLAB_WORKSPACE_TEST_TMP}/extensions`, `--logsPath=${process.env.GITLAB_WORKSPACE_TEST_TMP}/logs`] : []),
    ...(process.env.GLW_TEST_NO_SANDBOX === '1' ? ['--no-sandbox', '--disable-gpu', '--disable-gpu-sandbox'] : [])],
  version: process.env.VSCODE_TEST_VERSION || target.vscode,
  ...(process.env.VSCODE_EXECUTABLE_PATH ? { useInstallation: { fromPath: process.env.VSCODE_EXECUTABLE_PATH } } : {}),
  mocha: {
    timeout: 20000
  }
});
