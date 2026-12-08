import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: { alias: {
    'gitlab-workspace-wasm': fileURLToPath(new URL('./.tmp/wasm/web/workspace_core.js', import.meta.url)),
    'gitlab-workspace-issues': fileURLToPath(new URL('./.tmp/wasm/web/issue_panel_view.js', import.meta.url))
  } },
  root: 'src/webview',
  base: './',
  build: {
    outDir: '../../resources/issue-webview',
    emptyOutDir: false,
    assetsInlineLimit: name => name.endsWith('.wasm') ? false : undefined,
    cssCodeSplit: false,
    rollupOptions: {
      input: 'src/webview/issue-test.html',
      output: {
        entryFileNames: 'issue-test.js',
        chunkFileNames: 'issue-test.[name]-[hash].js',
        assetFileNames: (asset) => asset.name?.endsWith('.css') ? 'issue-test.css' : '[name][extname]'
      }
    }
  }
});
