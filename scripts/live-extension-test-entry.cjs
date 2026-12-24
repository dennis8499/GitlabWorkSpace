const { createRequire } = require('node:module');
const path = require('node:path');
const testCliRequire = createRequire(require.resolve('@vscode/test-cli'));
const Mocha = testCliRequire('mocha');

// VS Code 1.90 embeds Node 20.9, which has no global WebSocket. The CDP
// test driver uses the browser-style API supplied by Playwright's bundled ws.
if (typeof globalThis.WebSocket === 'undefined') {
  globalThis.WebSocket = require('playwright-core/lib/utilsBundle').ws;
}

exports.run = function run() {
  const mocha = new Mocha({ ui: 'tdd', timeout: 120_000, color: false });
  const directory = path.join(__dirname, '..', 'out', 'test', 'extension');
  const benchmark = process.env.GLW_LIVE_BENCHMARK === '1';
  const files = process.env.GLW_NATIVE_DIFF_ONLY === '1'
    ? ['nativeDiff.test.js']
    : process.env.GLW_LOCAL_GRAPH_WORKER === '1'
      ? ['liveValidation.test.js']
      : process.env.GLW_LIVE_FIXTURE === 'acceptance' || benchmark
    ? ['liveValidation.test.js']
    : ['activation.test.js', 'groupWorkflow.test.js', 'liveValidation.test.js', 'nativeDiff.test.js'];
  if (benchmark) mocha.grep('authenticates in SecretStorage and renders the real GitLab Workspace Webview through CDP');
  for (const file of files) {
    mocha.addFile(path.join(directory, file));
  }
  return new Promise((resolve, reject) => {
    mocha.run((failures) => failures ? reject(new Error(`${failures} Extension Host validation test(s) failed.`)) : resolve());
  });
};
