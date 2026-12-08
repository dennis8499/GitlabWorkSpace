import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readWebviewAssets } from '../../scripts/webview-assets.mjs';

async function classicBundle(entry, sources) {
  const { rolldown } = await import('rolldown');
  const bundle = await rolldown({ input: entry, logLevel: 'silent', plugins: [{ name: 'jsdom-generated-modules',
    resolveId(id, importer) {
      if (!sources) return;
      const resolved = importer ? path.resolve(path.dirname(importer), id) : path.resolve(id);
      return sources.has(resolved) ? resolved : undefined;
    },
    async load(id) {
      if (sources && !sources.has(id)) return;
      const code = sources?.get(id) ?? await readFile(id, 'utf8');
      return code.replaceAll('import.meta.url', 'document.baseURI');
    }
  }] });
  try {
    const result = await bundle.generate({ format: 'iife', codeSplitting: false });
    return result.output.find(item => item.type === 'chunk' && item.isEntry).code;
  } finally { await bundle.close(); }
}

function withAssets(html, script, assets, rootId) {
  return {
    html, script,
    async mount(window) {
      const wasm = new Map([...assets].filter(([name]) => name.endsWith('.wasm')));
      if (wasm.size === 0) {
        window.eval(script);
        return;
      }

      Object.assign(window, {
        TextDecoder, TextEncoder, Response,
        fetch: async input => {
          const url = new URL(input instanceof URL ? input.href : String(input), window.document.baseURI);
          const body = url.origin === window.location.origin && wasm.get(url.pathname.slice(1));
          if (!body) throw new Error(`Unexpected asset in Webview test: ${url}`);
          return new Response(body, { headers: { 'Content-Type': 'application/wasm' } });
        }
      });
      window.eval(script);
      const root = window.document.getElementById(rootId);
      if (!root) throw new Error('The Webview fixture is missing its root.');
      if (root.firstElementChild) return;
      await new Promise((resolve, reject) => {
        const observer = new window.MutationObserver(() => {
          if (!root.firstElementChild) return;
          observer.disconnect();
          clearTimeout(timeout);
          resolve();
        });
        const timeout = setTimeout(() => {
          observer.disconnect();
          reject(new Error('The Webview did not mount after loading WASM.'));
        }, 3000);
        observer.observe(root, { childList: true });
      });
    }
  };
}

export async function inMemoryWebviewFixture(result, base, html, rootId) {
  // Rebundle emitted bytes in memory for JSDOM. Real chunk loading and CSP are
  // verified separately in the Chromium renderer probes and Extension Host.
  const sources = new Map(result.output.filter(item => item.type === 'chunk').map(item => [path.resolve(base, item.fileName), item.code]));
  const assets = new Map(result.output.filter(item => item.type === 'asset').map(item => [item.fileName, item.source]));
  const entry = result.output.find(item => item.type === 'chunk' && item.isEntry);
  return withAssets(html, await classicBundle(path.resolve(base, entry.fileName), sources), assets, rootId);
}

/** Source mode isolates UI regression runs from generated extension assets. */
export async function webviewBundle(kind, testEntry, sourceOverrides) {
  const base = fileURLToPath(new URL('../../resources/issue-webview/', import.meta.url));
  const html = await readFile(path.join(base, `${kind}.html`), 'utf8');
  const rootId = kind === 'dashboard' ? 'workspace' : 'app';
  if (!sourceOverrides && (testEntry || process.env.GITLAB_WORKSPACE_UI_SOURCE !== '1')) {
    const entry = testEntry ? path.resolve(testEntry) : path.join(base, `${kind}.js`);
    const script = await classicBundle(entry);
    const assets = kind === 'dashboard' ? await readWebviewAssets(base) : new Map();
    if (kind === 'issue-test') {
      for (const asset of ['workspace_core_bg.wasm', 'issue_panel_view_bg.wasm']) {
        if (script.includes(asset)) assets.set(asset, await readFile(path.join(path.dirname(entry), asset)));
      }
    }
    return withAssets(html, script, assets, rootId);
  }
  const { build } = await import('vite');
  const result = await build({ configFile: process.env.GITLAB_WORKSPACE_UI_CONFIG ?? fileURLToPath(new URL(`../../vite.${kind}.config.mjs`, import.meta.url)),
    ...sourceOverrides, logLevel: 'silent', build: { write: false, emptyOutDir: false } });
  return inMemoryWebviewFixture(result, base, html, rootId);
}
