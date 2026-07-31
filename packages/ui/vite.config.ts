import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * The webview bundle is written straight into the extension package, because
 * that is the only directory a `.vsix` ships and the only one listed in the
 * webview's `localResourceRoots`.
 *
 * Asset names are pinned so the host can build its CSP-nonced HTML without
 * reading a Vite manifest at runtime.
 */
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: '../extension/dist/webview',
    emptyOutDir: true,
    // Webviews load from a vscode-webview:// origin; relative URLs would break.
    assetsDir: 'assets',
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      output: {
        entryFileNames: 'assets/index.js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/index.[ext]',
        // One file, no dynamic imports: a webview reload should not waterfall.
        manualChunks: undefined,
      },
    },
  },
});
